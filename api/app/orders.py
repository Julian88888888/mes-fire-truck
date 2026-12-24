from datetime import UTC, date, datetime, timedelta
from decimal import Decimal
from zoneinfo import ZoneInfo

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import and_, func, or_, select, text
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.audit import record_audit
from app.auth import get_session, require_route, require_user
from app.models import (
    ExecutorQueueItem,
    Order,
    OrderStep,
    OrderStepAssignee,
    OrderStepExclusion,
    Part,
    PartRouteStep,
    Role,
    User,
    UserOperation,
)
from app.operator_undo import (
    push_created_undo,
    push_deleted_undo,
    push_undo,
    seal_deleted_undo,
    seal_undo,
)
from app.pages import allows
from app.schemas import (
    ExecutorLoadOut,
    OrderCreate,
    OrderLaunchIn,
    OrderListOut,
    OrderOut,
    OrderStatusPatch,
    OrderStepOut,
    StepAssigneeOut,
    StepAssignIn,
    StepCandidateOut,
    StepFinishIn,
    StepHandoffIn,
    StepStartIn,
)

router = APIRouter()


async def _maybe_undo(session: AsyncSession, actor: User, kind: str, order_id: int) -> None:
    if allows(actor.role.code, "operator.undo"):
        await push_undo(session, actor, kind, order_id)


async def _seal_undo(session: AsyncSession, actor: User, order_id: int) -> None:
    if allows(actor.role.code, "operator.undo"):
        await session.flush()
        await seal_undo(session, actor, order_id)


async def _maybe_created_undo(session: AsyncSession, actor: User, order_id: int) -> None:
    if allows(actor.role.code, "operator.undo"):
        await push_created_undo(session, actor, order_id)
        await session.flush()
        await seal_undo(session, actor, order_id)


async def _maybe_deleted_undo(session: AsyncSession, actor: User, order: Order) -> None:
    if allows(actor.role.code, "operator.undo"):
        await push_deleted_undo(session, actor, order)

CAPACITY_MINUTES = 960
SHOP_TZ = ZoneInfo("Europe/Kyiv")
OPEN_STEP = ("assigned", "in_progress")


def _like(value: str) -> str:
    escaped = value.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
    return f"%{escaped}%"
LOAD_STEP = ("waiting", "assigned", "in_progress")
ACTIVE_ORDER = ("in_progress",)
LOCK_KEY = 871234


def _today() -> date:
    return datetime.now(SHOP_TZ).date()


def _now() -> datetime:
    return datetime.now(UTC)


def _person_name(user: User | None) -> str | None:
    if user is None:
        return None
    return " ".join(part for part in (user.surname, user.name) if part)


def _team_users(step: OrderStep) -> list[User]:
    people = [row.user for row in step.team if row.user is not None]
    people.sort(key=lambda user: (user.surname, user.employee_code, user.id))
    return people


def _team_ids(step: OrderStep) -> set[int]:
    return {row.user_id for row in step.team}


def _excluded_ids(step: OrderStep) -> set[int]:
    return {row.user_id for row in step.exclusions}


def _exclude_from_step(step: OrderStep, user_id: int) -> None:
    if user_id not in _excluded_ids(step):
        step.exclusions.append(OrderStepExclusion(step_id=step.id, user_id=user_id))


def _include_on_step(step: OrderStep, user_id: int) -> None:
    for row in list(step.exclusions):
        if row.user_id == user_id:
            step.exclusions.remove(row)


def _team_label(step: OrderStep) -> str | None:
    if step.status == "in_progress" and step.assignee is not None:
        return _person_name(step.assignee)
    names = [_person_name(user) for user in _team_users(step)]
    named = [name for name in names if name]
    if named:
        return ", ".join(named)
    return _person_name(step.assignee)


def _on_team(step: OrderStep, user_id: int) -> bool:
    return user_id in _team_ids(step) or step.assignee_id == user_id


def _elapsed_seconds(started: datetime | None, now: datetime) -> int:
    if started is None:
        return 0
    return max(0, int((now - started).total_seconds()))


def freeze_clock(step: OrderStep, now: datetime | None = None) -> None:
    moment = now or _now()
    if step.clock_started_at is None:
        return
    total = (step.spent_minutes or 0) * 60 + _elapsed_seconds(step.clock_started_at, moment)
    step.spent_minutes = total // 60
    step.spent_seconds = total % 60
    step.clock_started_at = None


def start_clock(step: OrderStep, now: datetime | None = None) -> None:
    if step.clock_started_at is not None:
        return
    moment = now or _now()
    remainder = step.spent_seconds or 0
    step.clock_started_at = moment - timedelta(seconds=remainder)


async def lock_dispatch(session: AsyncSession) -> None:
    await session.execute(text("SELECT pg_advisory_xact_lock(:key)"), {"key": LOCK_KEY})


async def _busy_in_progress_step(
    session: AsyncSession,
    assignee_id: int,
    *,
    except_step_id: int | None = None,
) -> int | None:
    statement = (
        select(OrderStep.id)
        .join(Order, Order.id == OrderStep.order_id)
        .where(
            OrderStep.assignee_id == assignee_id,
            OrderStep.status == "in_progress",
            Order.status == "in_progress",
        )
    )
    if except_step_id is not None:
        statement = statement.where(OrderStep.id != except_step_id)
    return await session.scalar(statement)


def _step_audit_value(step_no: int, qty_good: int, qty_scrap: int, scrap_note: str) -> str:
    value = f"{step_no}: {qty_good}/{qty_scrap}"
    note = scrap_note.strip()
    if qty_scrap > 0 and note:
        return f"{value} · {note}"
    return value


def _assignee_audit_value(step: OrderStep) -> str | None:
    if step.assignee_id is None:
        return None
    name = _person_name(step.assignee) or ""
    return f"{step.assignee_id}:{name}"


def _qty_current(order: Order) -> int:
    closed = [step for step in order.steps if step.status == "done"]
    if not closed:
        return order.quantity
    last = max(closed, key=lambda step: step.step_no)
    return last.qty_good or 0


def _qty_scrap(order: Order) -> int:
    return sum(step.qty_scrap or 0 for step in order.steps)


def _qty_finished(order: Order) -> int | None:
    if order.status != "done":
        return None
    done = [step for step in order.steps if step.status == "done"]
    if not done:
        return 0
    last = max(done, key=lambda step: step.step_no)
    return last.qty_good or 0


def _current_step(order: Order) -> OrderStep | None:
    open_steps = [
        step
        for step in order.steps
        if step.status in {"queued", "assigned", "in_progress"}
    ]
    if not open_steps:
        return None
    return min(open_steps, key=lambda step: step.step_no)


def to_step(step: OrderStep) -> OrderStepOut:
    order = step.order
    part = None if order is None else order.part
    return OrderStepOut(
        id=step.id,
        order_id=step.order_id,
        order_number="" if order is None else order.number,
        part_code="" if part is None else part.code,
        part_name="" if part is None else part.name,
        step_no=step.step_no,
        operation_id=step.operation_id,
        operation_code=step.operation_code,
        operation_name=step.operation_name,
        norm_minutes=step.norm_minutes,
        qty_in=step.qty_in,
        qty_good=step.qty_good,
        qty_scrap=step.qty_scrap,
        scrap_note=step.scrap_note,
        planned_minutes=step.planned_minutes,
        assignee_id=step.assignee_id,
        assignee_name=_team_label(step),
        assignees=[
            StepAssigneeOut(id=user.id, surname=user.surname, name=user.name)
            for user in _team_users(step)
        ],
        status=step.status,  # type: ignore[arg-type]
        assigned_at=step.assigned_at,
        started_at=step.started_at,
        clock_started_at=step.clock_started_at,
        finished_at=step.finished_at,
        broken=bool(step.broken),
        spent_minutes=int(step.spent_minutes or 0),
    )


def to_order(order: Order, *, with_steps: bool = False) -> OrderOut:
    current = _current_step(order)
    current_operation = None
    if current is not None:
        current_operation = f"{current.operation_code} {current.operation_name}"
    return OrderOut(
        id=order.id,
        number=order.number,
        part_id=order.part_id,
        part_code=order.part.code,
        part_name=order.part.name,
        quantity=order.quantity,
        planned_on=order.planned_on,
        status=order.status,  # type: ignore[arg-type]
        hot=bool(order.hot),
        project=order.project or "",
        material=order.material or "",
        qty_current=_qty_current(order),
        qty_scrap=_qty_scrap(order),
        qty_finished=_qty_finished(order),
        current_step_no=None if current is None else current.step_no,
        current_operation=current_operation,
        current_assignee=None if current is None else _team_label(current),
        last_handoff_step_no=order.last_handoff_step_no,
        last_handoff_from=order.last_handoff_from,
        last_handoff_to=order.last_handoff_to,
        created_at=order.created_at,
        steps=[to_step(step) for step in sorted(order.steps, key=lambda row: row.step_no)]
        if with_steps
        else [],
    )


async def _order_or_404(session: AsyncSession, order_id: int) -> Order:
    order = await session.scalar(
        select(Order)
        .options(
            selectinload(Order.part),
            selectinload(Order.steps).selectinload(OrderStep.assignee),
            selectinload(Order.steps).selectinload(OrderStep.team).selectinload(OrderStepAssignee.user),
            selectinload(Order.steps).selectinload(OrderStep.exclusions),
        )
        .where(Order.id == order_id)
    )
    if order is None:
        raise HTTPException(status_code=404, detail="Такого завдання немає.")
    return order


async def _step_or_404(session: AsyncSession, step_id: int) -> OrderStep:
    step = await session.scalar(
        select(OrderStep)
        .options(
            selectinload(OrderStep.order).selectinload(Order.part),
            selectinload(OrderStep.order).selectinload(Order.steps).selectinload(OrderStep.assignee),
            selectinload(OrderStep.order)
            .selectinload(Order.steps)
            .selectinload(OrderStep.team)
            .selectinload(OrderStepAssignee.user)
            .selectinload(User.role),
            selectinload(OrderStep.assignee),
            selectinload(OrderStep.team).selectinload(OrderStepAssignee.user).selectinload(User.role),
            selectinload(OrderStep.order).selectinload(Order.steps).selectinload(OrderStep.exclusions),
            selectinload(OrderStep.exclusions),
        )
        .where(OrderStep.id == step_id)
    )
    if step is None:
        raise HTTPException(status_code=404, detail="Такої операції немає.")
    return step


async def _next_number(session: AsyncSession) -> str:
    value = await session.scalar(text("SELECT nextval('orders_number_seq')"))
    return f"Н-{int(value):04d}"


async def _open_minutes(session: AsyncSession) -> dict[int, tuple[Decimal, int]]:
    taken = await session.execute(
        select(
            OrderStep.assignee_id,
            func.coalesce(func.sum(OrderStep.planned_minutes), 0),
            func.count(OrderStep.id),
        )
        .join(Order, Order.id == OrderStep.order_id)
        .where(
            Order.status == "in_progress",
            OrderStep.status == "in_progress",
            OrderStep.assignee_id.is_not(None),
        )
        .group_by(OrderStep.assignee_id)
    )
    loads: dict[int, tuple[Decimal, int]] = {
        int(user_id): (Decimal(minutes), int(count))
        for user_id, minutes, count in taken.all()
        if user_id is not None
    }
    team_rows = await session.execute(
        select(
            OrderStep.id,
            OrderStep.planned_minutes,
            OrderStepAssignee.user_id,
        )
        .join(OrderStep, OrderStep.id == OrderStepAssignee.step_id)
        .join(Order, Order.id == OrderStep.order_id)
        .where(
            Order.status == "in_progress",
            OrderStep.status.in_(("waiting", "assigned")),
        )
    )
    members: dict[int, list[int]] = {}
    planned: dict[int, Decimal] = {}
    for step_id, minutes, user_id in team_rows.all():
        planned[int(step_id)] = Decimal(minutes or 0)
        members.setdefault(int(step_id), []).append(int(user_id))
    for step_id, people in members.items():
        share = planned[step_id] / len(people)
        for user_id in people:
            previous = loads.get(user_id, (Decimal("0"), 0))
            loads[user_id] = (previous[0] + share, previous[1] + 1)
    return loads


async def _last_assigned(session: AsyncSession) -> dict[int, datetime]:
    rows = await session.execute(
        select(OrderStep.assignee_id, func.max(OrderStep.assigned_at))
        .where(OrderStep.assignee_id.is_not(None), OrderStep.assigned_at.is_not(None))
        .group_by(OrderStep.assignee_id)
    )
    return {int(user_id): assigned_at for user_id, assigned_at in rows.all() if user_id is not None}


async def _candidates(session: AsyncSession, operation_id: int) -> list[User]:
    result = await session.scalars(
        select(User)
        .join(Role, Role.id == User.role_id)
        .join(UserOperation, UserOperation.user_id == User.id)
        .where(
            Role.code == "executor",
            User.status == "active",
            UserOperation.operation_id == operation_id,
        )
        .order_by(User.employee_code)
    )
    return list(result.unique())


async def pick_assignee(session: AsyncSession, operation_id: int) -> User | None:
    people = [user for user in await _candidates(session, operation_id) if user.absence == "none"]
    if not people:
        return None
    loads = await _open_minutes(session)
    last = await _last_assigned(session)
    far_past = datetime.min.replace(tzinfo=UTC)

    def key(user: User) -> tuple[Decimal, int, datetime, str]:
        minutes, count = loads.get(user.id, (Decimal("0"), 0))
        assigned_at = last.get(user.id, far_past)
        return (minutes, count, assigned_at, user.employee_code)

    return min(people, key=key)


def _clear_assignment(step: OrderStep, *, keep_exclusions: bool = False) -> None:
    freeze_clock(step)
    step.assignee_id = None
    step.assignee = None
    step.assigned_at = None
    step.started_at = None
    step.broken = False
    step.team.clear()
    if not keep_exclusions:
        step.exclusions.clear()
    if step.status in OPEN_STEP:
        step.status = "queued"


async def fill_step_team(session: AsyncSession, step: OrderStep) -> None:
    await _restore_capable_team(session, step)
    await session.flush()
    if step.status in {"queued", "assigned"}:
        step.status = "assigned" if step.team else "queued"
        if step.team and step.assigned_at is None:
            step.assigned_at = _now()
        if not step.team:
            step.assigned_at = None
        if step.assignee_id is not None and step.assignee_id not in _team_ids(step):
            step.assignee_id = None
            step.assignee = None


async def _restore_capable_team(session: AsyncSession, step: OrderStep) -> None:
    excluded = _excluded_ids(step)
    have = _team_ids(step)
    for person in await _candidates(session, step.operation_id):
        if person.absence != "none" or person.id in have or person.id in excluded:
            continue
        step.team.append(OrderStepAssignee(step_id=step.id, user_id=person.id, user=person))
        have.add(person.id)
    if step.status in {"queued", "assigned"} and step.team and step.assigned_at is None:
        step.assigned_at = _now()


def _set_plan(step: OrderStep, qty_in: int) -> None:
    step.qty_in = qty_in
    step.planned_minutes = (step.norm_minutes * qty_in).quantize(Decimal("0.0001"))


async def _assignee_fits(session: AsyncSession, step: OrderStep) -> bool:
    if step.assignee_id is None:
        return False
    assignee = await session.scalar(
        select(User).options(selectinload(User.role)).where(User.id == step.assignee_id)
    )
    if (
        assignee is None
        or assignee.status != "active"
        or assignee.absence != "none"
        or assignee.role.code != "executor"
    ):
        return False
    has_operation = await session.scalar(
        select(UserOperation.user_id).where(
            UserOperation.user_id == assignee.id,
            UserOperation.operation_id == step.operation_id,
        )
    )
    return has_operation is not None


async def assign_step(session: AsyncSession, step: OrderStep) -> None:
    if step.status not in {"queued", "assigned"}:
        return
    freeze_clock(step)
    step.started_at = None
    step.clock_started_at = None
    step.broken = False
    step.assignee_id = None
    step.assignee = None
    await fill_step_team(session, step)


async def plan_waiting_step(session: AsyncSession, step: OrderStep, qty_in: int) -> None:
    if step.status != "waiting":
        return
    _set_plan(step, qty_in)
    await fill_step_team(session, step)
    step.status = "waiting"
    step.started_at = None
    await session.flush()


async def open_step(session: AsyncSession, step: OrderStep, qty_in: int) -> None:
    _set_plan(step, qty_in)
    step.started_at = None
    step.clock_started_at = None
    step.broken = False
    step.assignee_id = None
    step.assignee = None
    step.status = "queued"
    await fill_step_team(session, step)


async def plan_order_chain(session: AsyncSession, order: Order) -> None:
    if order.status not in {"in_progress", "paused"}:
        return
    qty_in = _qty_current(order)
    for step in sorted(order.steps, key=lambda row: row.step_no):
        if step.status == "waiting":
            await plan_waiting_step(session, step, qty_in)


async def redispatch(session: AsyncSession) -> None:
    await lock_dispatch(session)
    stale = list(
        await session.scalars(
            select(OrderStep)
            .join(Order, Order.id == OrderStep.order_id)
            .options(
                selectinload(OrderStep.order),
                selectinload(OrderStep.assignee).selectinload(User.role),
                selectinload(OrderStep.team).selectinload(OrderStepAssignee.user).selectinload(User.role),
                selectinload(OrderStep.exclusions),
            )
            .where(
                Order.status.in_(("in_progress", "paused")),
                OrderStep.status.in_(("queued", "assigned", "waiting", "in_progress")),
            )
        )
    )
    user_ids = {row.user_id for step in stale for row in step.team}
    user_ids.update(step.assignee_id for step in stale if step.assignee_id is not None)
    assigned_pairs: set[tuple[int, int]] = set()
    if user_ids:
        rows = await session.execute(
            select(UserOperation.user_id, UserOperation.operation_id).where(
                UserOperation.user_id.in_(user_ids)
            )
        )
        assigned_pairs = {(int(user_id), int(operation_id)) for user_id, operation_id in rows.all()}
    for step in stale:
        if step.status == "in_progress":
            assignee = step.assignee
            unfit = (
                assignee is None
                or assignee.status != "active"
                or assignee.absence != "none"
                or assignee.role.code != "executor"
                or (assignee.id, step.operation_id) not in assigned_pairs
            )
            if unfit:
                freeze_clock(step)
                step.status = "assigned"
                step.assignee_id = None
                step.assignee = None
                step.started_at = None
                step.broken = False
        for row in list(step.team):
            person = row.user
            unfit_member = (
                person is None
                or person.status != "active"
                or person.absence != "none"
                or person.role.code != "executor"
                or (row.user_id, step.operation_id) not in assigned_pairs
            )
            if unfit_member:
                step.team.remove(row)
        if step.status in {"queued", "assigned", "waiting", "in_progress"}:
            await _restore_capable_team(session, step)
        if step.status in {"queued", "assigned"} and not step.team:
            await fill_step_team(session, step)
        elif step.status == "waiting" and not step.team:
            await fill_step_team(session, step)
            step.status = "waiting"
        elif step.status == "queued" and step.team:
            step.status = "assigned"
    queued = list(
        await session.scalars(
            select(OrderStep)
            .join(Order, Order.id == OrderStep.order_id)
            .options(
                selectinload(OrderStep.team).selectinload(OrderStepAssignee.user),
                selectinload(OrderStep.exclusions),
            )
            .where(
                Order.status.in_(("in_progress", "paused")),
                OrderStep.status == "queued",
            )
            .order_by(OrderStep.order_id, OrderStep.step_no)
        )
    )
    for step in queued:
        await assign_step(session, step)
        await session.flush()
    waiting_orders = list(
        await session.scalars(
            select(Order)
            .options(
                selectinload(Order.steps).selectinload(OrderStep.assignee),
                selectinload(Order.steps).selectinload(OrderStep.team).selectinload(OrderStepAssignee.user),
                selectinload(Order.steps).selectinload(OrderStep.exclusions),
            )
            .where(Order.status.in_(("in_progress", "paused")))
        )
    )
    for order in waiting_orders:
        await plan_order_chain(session, order)
        await session.flush()


async def _route_for_launch(session: AsyncSession, part: Part) -> list[PartRouteStep]:
    if not part.is_active:
        raise HTTPException(status_code=422, detail="Деталь вимкнено.")
    steps = list(
        await session.scalars(
            select(PartRouteStep)
            .options(selectinload(PartRouteStep.operation))
            .where(PartRouteStep.part_id == part.id)
            .order_by(PartRouteStep.step_no)
        )
    )
    if not steps:
        raise HTTPException(status_code=422, detail="У деталі немає маршруту.")
    for step in steps:
        if not step.operation.is_active:
            raise HTTPException(status_code=422, detail="Операція вимкнена.")
    return steps


@router.get("/api/orders", response_model=OrderListOut)
async def list_orders(
    q: str = "",
    status: str = "all",
    unassigned: bool = False,
    assignee_id: int | None = None,
    drafts: bool = False,
    limit: int = 50,
    offset: int = 0,
    session: AsyncSession = Depends(get_session),
    _: User = Depends(require_route("orders.list")),
) -> OrderListOut:
    if status not in {"all", "draft", "in_progress", "paused", "done", "cancelled"}:
        raise HTTPException(status_code=422, detail="Оберіть фільтр стану.")
    if limit < 1 or limit > 200:
        raise HTTPException(status_code=422, detail="Ліміт має бути від 1 до 200.")
    if offset < 0:
        raise HTTPException(status_code=422, detail="Зсув не може бути від’ємним.")
    statement = select(Order).options(
        selectinload(Order.part),
        selectinload(Order.steps).selectinload(OrderStep.assignee),
        selectinload(Order.steps).selectinload(OrderStep.team).selectinload(OrderStepAssignee.user),
        selectinload(Order.steps).selectinload(OrderStep.exclusions),
    )
    if status != "all":
        statement = statement.where(Order.status == status)
    elif not drafts:
        statement = statement.where(Order.status != "draft")
    if unassigned:
        statement = statement.where(
            Order.status == "in_progress",
            Order.steps.any(
                (OrderStep.status == "queued")
                | (
                    OrderStep.status.in_(("waiting", "assigned"))
                    & ~OrderStep.team.any()
                )
            ),
        )
    if assignee_id is not None:
        statement = statement.where(
            Order.steps.any(
                (OrderStep.assignee_id == assignee_id)
                | OrderStep.team.any(OrderStepAssignee.user_id == assignee_id)
            )
        )
    if q.strip():
        pattern = _like(q.strip())
        statement = statement.join(Part, Part.id == Order.part_id).where(
            Order.number.ilike(pattern, escape="\\")
            | Part.code.ilike(pattern, escape="\\")
            | Part.name.ilike(pattern, escape="\\")
            | Order.project.ilike(pattern, escape="\\")
            | Order.material.ilike(pattern, escape="\\")
        )
    total = await session.scalar(select(func.count()).select_from(statement.subquery()))
    rows = list(
        await session.scalars(statement.order_by(Order.id.desc()).limit(limit).offset(offset))
    )
    return OrderListOut(
        items=[to_order(row, with_steps=True) for row in rows],
        total=int(total or 0),
        limit=limit,
        offset=offset,
    )


@router.get("/api/orders/load", response_model=list[ExecutorLoadOut])
async def list_load(
    session: AsyncSession = Depends(get_session),
    _: User = Depends(require_route("orders.load")),
) -> list[ExecutorLoadOut]:
    people = list(
        await session.scalars(
            select(User)
            .join(Role, Role.id == User.role_id)
            .where(Role.code == "executor", User.status == "active")
            .order_by(User.surname, User.employee_code)
        )
    )
    loads = await _open_minutes(session)
    result = []
    for person in people:
        minutes, count = loads.get(person.id, (Decimal("0"), 0))
        result.append(
            ExecutorLoadOut(
                id=person.id,
                surname=person.surname,
                name=person.name,
                employee_code=person.employee_code,
                absence=person.absence,  # type: ignore[arg-type]
                open_minutes=minutes,
                capacity_minutes=CAPACITY_MINUTES,
                open_steps=count,
            )
        )
    return result


async def _copy_route(session: AsyncSession, order: Order, route: list[PartRouteStep]) -> None:
    for route_step in route:
        session.add(
            OrderStep(
                order_id=order.id,
                step_no=route_step.step_no,
                operation_id=route_step.operation_id,
                operation_code=route_step.operation.code,
                operation_name=route_step.operation.name,
                norm_minutes=route_step.norm_minutes,
                status="waiting",
            )
        )
    await session.flush()


async def _launch_order(session: AsyncSession, order: Order) -> None:
    if order.status != "draft":
        raise HTTPException(status_code=422, detail="Запустити можна лише незапущене завдання.")
    part = order.part if order.part is not None else await session.get(Part, order.part_id)
    if part is None:
        raise HTTPException(status_code=404, detail="Такої деталі немає.")
    await _route_for_launch(session, part)
    order.status = "in_progress"
    steps = sorted(order.steps, key=lambda row: row.step_no)
    if not steps:
        raise HTTPException(status_code=422, detail="У деталі немає маршруту.")
    first = steps[0]
    first.status = "queued"
    await open_step(session, first, order.quantity)
    await session.flush()
    for step in steps[1:]:
        await plan_waiting_step(session, step, order.quantity)
    await session.flush()


@router.post("/api/orders", response_model=list[OrderOut], status_code=201)
async def create_orders(
    payload: OrderCreate,
    session: AsyncSession = Depends(get_session),
    current: User = Depends(require_route("orders.create")),
) -> list[OrderOut]:
    await lock_dispatch(session)
    created: list[Order] = []
    planned_on = _today()
    for item in payload.items:
        part = await session.get(Part, item.part_id)
        if part is None:
            raise HTTPException(status_code=404, detail="Такої деталі немає.")
        route = await _route_for_launch(session, part)
        order = Order(
            number=await _next_number(session),
            part_id=part.id,
            quantity=item.quantity,
            planned_on=planned_on,
            status="draft",
            hot=item.hot,
            project=item.project.strip(),
            material=item.material.strip(),
            created_by=current.id,
        )
        session.add(order)
        await session.flush()
        order.part = part
        await _copy_route(session, order, route)
        record_audit(
            session,
            actor_id=current.id,
            entity_type="order",
            entity_id=order.id,
            action="created",
            new_value=order.number,
        )
        created.append(order)
        await _maybe_created_undo(session, current, order.id)
    if payload.launch:
        for order in created:
            loaded = await _order_or_404(session, order.id)
            await _maybe_undo(session, current, "launch", loaded.id)
            await _launch_order(session, loaded)
            record_audit(
                session,
                actor_id=current.id,
                entity_type="order",
                entity_id=order.id,
                action="updated",
                field="status",
                old_value="draft",
                new_value="in_progress",
            )
            await _seal_undo(session, current, order.id)
    await session.commit()
    result = []
    for order in created:
        result.append(to_order(await _order_or_404(session, order.id), with_steps=True))
    return result


@router.post("/api/orders/launch", response_model=list[OrderOut])
async def launch_orders(
    payload: OrderLaunchIn,
    session: AsyncSession = Depends(get_session),
    current: User = Depends(require_route("orders.update")),
) -> list[OrderOut]:
    await lock_dispatch(session)
    launched: list[Order] = []
    for order_id in payload.ids:
        order = await _order_or_404(session, order_id)
        await _maybe_undo(session, current, "launch", order.id)
        await _launch_order(session, order)
        record_audit(
            session,
            actor_id=current.id,
            entity_type="order",
            entity_id=order.id,
            action="updated",
            field="status",
            old_value="draft",
            new_value="in_progress",
        )
        await _seal_undo(session, current, order.id)
        launched.append(order)
    await session.commit()
    return [to_order(await _order_or_404(session, order.id), with_steps=True) for order in launched]


@router.get("/api/orders/{order_id}", response_model=OrderOut)
async def read_order(
    order_id: int,
    session: AsyncSession = Depends(get_session),
    _: User = Depends(require_route("orders.read")),
) -> OrderOut:
    order = await _order_or_404(session, order_id)
    return to_order(order, with_steps=True)


@router.patch("/api/orders/{order_id}", response_model=OrderOut)
async def patch_order(
    order_id: int,
    payload: OrderStatusPatch,
    session: AsyncSession = Depends(get_session),
    current: User = Depends(require_route("orders.update")),
) -> OrderOut:
    await lock_dispatch(session)
    order = await _order_or_404(session, order_id)
    await _maybe_undo(session, current, "order", order.id)
    if payload.status is None and payload.hot is None:
        raise HTTPException(status_code=422, detail="Немає що змінити.")
    if payload.hot is not None and payload.hot != order.hot:
        old_hot = order.hot
        order.hot = payload.hot
        record_audit(
            session,
            actor_id=current.id,
            entity_type="order",
            entity_id=order.id,
            action="updated",
            field="hot",
            old_value="так" if old_hot else "ні",
            new_value="так" if payload.hot else "ні",
        )
    if payload.status is None:
        await _seal_undo(session, current, order.id)
        await session.commit()
        return to_order(await _order_or_404(session, order_id), with_steps=True)
    if order.status == "draft":
        raise HTTPException(status_code=422, detail="Спочатку запустіть завдання.")
    if order.status in {"done", "cancelled"}:
        raise HTTPException(status_code=422, detail="Це завдання уже закрито.")
    if payload.status == order.status:
        raise HTTPException(status_code=422, detail="Завдання уже в цьому стані.")
    if payload.status == "in_progress" and order.status != "paused":
        raise HTTPException(status_code=422, detail="Відновити можна лише призупинене завдання.")
    if payload.status == "paused" and order.status != "in_progress":
        raise HTTPException(status_code=422, detail="Призупинити можна лише завдання у роботі.")
    if payload.status == "in_progress":
        for row in order.steps:
            if row.status == "in_progress" and row.assignee_id is not None:
                busy = await _busy_in_progress_step(
                    session,
                    row.assignee_id,
                    except_step_id=row.id,
                )
                if busy is not None:
                    raise HTTPException(
                        status_code=422,
                        detail="У людини вже є інша операція у роботі.",
                    )
    old = order.status
    order.status = payload.status
    now = _now()
    if payload.status == "paused":
        for step in order.steps:
            if step.status == "in_progress" and not step.broken:
                freeze_clock(step, now)
    if payload.status == "in_progress":
        for step in order.steps:
            if step.status == "in_progress" and not step.broken:
                start_clock(step, now)
    if payload.status == "cancelled":
        for step in order.steps:
            if step.status in {"waiting", "queued", "assigned", "in_progress"}:
                waiting = step.status == "waiting"
                _clear_assignment(step)
                step.status = "waiting" if waiting else "queued"
    record_audit(
        session,
        actor_id=current.id,
        entity_type="order",
        entity_id=order.id,
        action="updated",
        field="status",
        old_value=old,
        new_value=payload.status,
    )
    if payload.status == "in_progress":
        await redispatch(session)
    await _seal_undo(session, current, order.id)
    await session.commit()
    return to_order(await _order_or_404(session, order_id), with_steps=True)


@router.delete("/api/orders/{order_id}", status_code=204)
async def delete_order(
    order_id: int,
    session: AsyncSession = Depends(get_session),
    current: User = Depends(require_route("orders.delete")),
) -> None:
    await lock_dispatch(session)
    order = await _order_or_404(session, order_id)
    await _maybe_deleted_undo(session, current, order)
    record_audit(
        session,
        actor_id=current.id,
        entity_type="order",
        entity_id=order.id,
        action="deleted",
        old_value=order.number,
    )
    await session.delete(order)
    await session.flush()
    if allows(current.role.code, "operator.undo"):
        await seal_deleted_undo(session, current, order_id)
    await session.commit()


@router.get("/api/order-steps/{step_id}/candidates", response_model=list[StepCandidateOut])
async def list_candidates(
    step_id: int,
    session: AsyncSession = Depends(get_session),
    _: User = Depends(require_route("order_steps.assign")),
) -> list[StepCandidateOut]:
    step = await _step_or_404(session, step_id)
    loads = await _open_minutes(session)
    people = await _candidates(session, step.operation_id)
    result = []
    for person in people:
        if person.id in _team_ids(step):
            continue
        minutes, _count = loads.get(person.id, (Decimal("0"), 0))
        result.append(
            StepCandidateOut(
                id=person.id,
                surname=person.surname,
                name=person.name,
                employee_code=person.employee_code,
                absence=person.absence,  # type: ignore[arg-type]
                open_minutes=minutes,
                can_assign=person.absence == "none",
            )
        )
    return result


@router.post("/api/order-steps/{step_id}/assign", response_model=OrderOut)
async def assign_manually(
    step_id: int,
    payload: StepAssignIn,
    session: AsyncSession = Depends(get_session),
    current: User = Depends(require_route("order_steps.assign")),
) -> OrderOut:
    await lock_dispatch(session)
    step = await _step_or_404(session, step_id)
    await _maybe_undo(session, current, "assign", step.order_id)
    if step.order.status != "in_progress":
        raise HTTPException(status_code=422, detail="Завдання не в роботі.")
    if step.status not in {"waiting", "queued", "assigned", "in_progress"}:
        raise HTTPException(status_code=422, detail="Цю операцію не можна передати.")
    person = await session.scalar(
        select(User).options(selectinload(User.role)).where(User.id == payload.user_id)
    )
    if person is None:
        raise HTTPException(status_code=404, detail="Такої людини немає.")
    if person.role.code != "executor" or person.status != "active":
        raise HTTPException(status_code=422, detail="Призначати можна лише виконавцю.")
    if person.absence != "none":
        raise HTTPException(status_code=422, detail="Людина зараз відсутня.")
    has_operation = await session.scalar(
        select(UserOperation.user_id).where(
            UserOperation.user_id == person.id,
            UserOperation.operation_id == step.operation_id,
        )
    )
    if has_operation is None:
        raise HTTPException(status_code=422, detail="Людина не виконує цю операцію.")
    if step.status == "in_progress" and person.id != step.assignee_id:
        busy = await _busy_in_progress_step(session, person.id, except_step_id=step.id)
        if busy is not None:
            raise HTTPException(status_code=422, detail="У людини вже є операція у роботі.")
    old = _team_label(step)
    now = _now()
    _include_on_step(step, person.id)
    if person.id not in _team_ids(step):
        step.team.append(OrderStepAssignee(step_id=step.id, user_id=person.id, user=person))
    if step.status == "in_progress" and person.id != step.assignee_id:
        freeze_clock(step, now)
        step.status = "assigned"
        step.started_at = None
        step.broken = False
        step.assignee_id = None
        step.assignee = None
        step.order.last_handoff_step_no = step.step_no
        step.order.last_handoff_from = old
        step.order.last_handoff_to = _person_name(person)
    elif old and _person_name(person) != old:
        step.order.last_handoff_step_no = step.step_no
        step.order.last_handoff_from = old
        step.order.last_handoff_to = _person_name(person)
    if step.status == "queued":
        step.status = "assigned"
    step.assigned_at = now
    record_audit(
        session,
        actor_id=current.id,
        entity_type="order",
        entity_id=step.order_id,
        action="updated",
        field="assignee",
        old_value=old,
        new_value=_person_name(person),
    )
    await _seal_undo(session, current, step.order_id)
    await session.commit()
    return to_order(await _order_or_404(session, step.order_id), with_steps=True)


def _require_finish_quantities(step: OrderStep, payload: StepFinishIn) -> None:
    if step.qty_in is None:
        raise HTTPException(status_code=422, detail="Операцію ще не відкрито.")
    if payload.qty_good + payload.qty_scrap != step.qty_in:
        raise HTTPException(
            status_code=422,
            detail="Придатні й брак разом мають дорівнювати кількості операції.",
        )
    if payload.qty_scrap > 0 and not payload.scrap_note.strip():
        raise HTTPException(status_code=422, detail="Вкажіть причину браку.")


async def _apply_finish(
    session: AsyncSession,
    step: OrderStep,
    payload: StepFinishIn,
    actor: User,
) -> None:
    _require_finish_quantities(step, payload)
    now = _now()
    freeze_clock(step, now)
    step.qty_good = payload.qty_good
    step.qty_scrap = payload.qty_scrap
    step.scrap_note = payload.scrap_note.strip()
    step.status = "done"
    step.broken = False
    step.finished_at = now
    if step.started_at is None:
        step.started_at = step.finished_at
    step.finished_by = actor.id
    order = step.order
    later = [row for row in order.steps if row.step_no > step.step_no]
    if payload.qty_good == 0:
        for row in later:
            _clear_assignment(row)
            row.status = "skipped"
            row.qty_in = 0
            row.planned_minutes = Decimal("0")
        order.status = "done"
        return
    next_step = min(later, key=lambda row: row.step_no) if later else None
    if next_step is None:
        order.status = "done"
        return
    await open_step(session, next_step, payload.qty_good)


async def _resolve_starter(
    session: AsyncSession,
    step: OrderStep,
    current: User,
    requested_id: int | None,
) -> User:
    can_manage = allows(current.role.code, "order_steps.finish")
    if can_manage:
        worker_id = requested_id
        if worker_id is None:
            busy_ids = set()
            for member in _team_users(step):
                if (
                    member.status != "active"
                    or member.absence != "none"
                    or member.role.code != "executor"
                ):
                    continue
                if await _busy_in_progress_step(session, member.id, except_step_id=step.id) is None:
                    return member
                busy_ids.add(member.id)
            if _team_users(step):
                raise HTTPException(
                    status_code=422,
                    detail="Спочатку завершіть операцію, яка уже в роботі.",
                )
            raise HTTPException(status_code=422, detail="Немає виконавця для цієї операції.")
        worker = await session.scalar(
            select(User).options(selectinload(User.role)).where(User.id == worker_id)
        )
        if worker is None:
            raise HTTPException(status_code=404, detail="Такої людини немає.")
        return worker
    if requested_id is not None and requested_id != current.id:
        raise HTTPException(status_code=403, detail="Немає доступу.")
    return current


@router.post("/api/order-steps/{step_id}/start", response_model=OrderStepOut)
async def start_step(
    step_id: int,
    payload: StepStartIn | None = None,
    session: AsyncSession = Depends(get_session),
    current: User = Depends(require_route("order_steps.start")),
) -> OrderStepOut:
    await lock_dispatch(session)
    step = await _step_or_404(session, step_id)
    await _maybe_undo(session, current, "start", step.order_id)
    worker = await _resolve_starter(
        session, step, current, None if payload is None else payload.user_id
    )
    if worker.absence != "none":
        raise HTTPException(status_code=422, detail="Людина зараз відсутня.")
    if not _on_team(step, worker.id):
        raise HTTPException(status_code=403, detail="Немає доступу.")
    if worker.role.code != "executor" or worker.status != "active":
        raise HTTPException(status_code=422, detail="Призначати можна лише виконавцю.")
    has_operation = await session.scalar(
        select(UserOperation.user_id).where(
            UserOperation.user_id == worker.id,
            UserOperation.operation_id == step.operation_id,
        )
    )
    if has_operation is None:
        raise HTTPException(status_code=422, detail="Людина не виконує цю операцію.")
    if step.order.status != "in_progress":
        raise HTTPException(status_code=422, detail="Завдання не в роботі.")
    if step.status != "assigned":
        raise HTTPException(status_code=422, detail="Операція уже не очікує початку.")
    busy = await _busy_in_progress_step(session, worker.id, except_step_id=step.id)
    if busy is not None:
        raise HTTPException(
            status_code=422,
            detail="Спочатку завершіть операцію, яка уже в роботі.",
        )
    now = _now()
    step.status = "in_progress"
    step.assignee_id = worker.id
    step.assignee = worker
    step.started_at = now
    step.broken = False
    start_clock(step, now)
    record_audit(
        session,
        actor_id=current.id,
        entity_type="order",
        entity_id=step.order_id,
        action="updated",
        field="started",
        old_value=_assignee_audit_value(step),
        new_value=str(step.step_no),
    )
    await _seal_undo(session, current, step.order_id)
    await session.commit()
    return to_step(await _step_or_404(session, step_id))


@router.post("/api/order-steps/{step_id}/finish", response_model=OrderOut)
async def finish_step(
    step_id: int,
    payload: StepFinishIn,
    session: AsyncSession = Depends(get_session),
    current: User = Depends(require_user),
) -> OrderOut:
    can_manage = allows(current.role.code, "order_steps.finish")
    can_own = allows(current.role.code, "order_steps.finish_own")
    if not can_manage and not can_own:
        raise HTTPException(status_code=403, detail="Немає доступу.")
    await lock_dispatch(session)
    step = await _step_or_404(session, step_id)
    await _maybe_undo(session, current, "finish", step.order_id)
    if step.order.status != "in_progress":
        raise HTTPException(status_code=422, detail="Завдання не в роботі.")
    if step.status not in {"assigned", "in_progress"}:
        raise HTTPException(status_code=422, detail="Цю операцію не можна закрити.")
    if not can_manage:
        if step.status == "in_progress" and step.assignee_id != current.id:
            raise HTTPException(status_code=403, detail="Немає доступу.")
        if step.status != "in_progress" and not _on_team(step, current.id):
            raise HTTPException(status_code=403, detail="Немає доступу.")
    if step.status != "in_progress":
        raise HTTPException(status_code=422, detail="Спочатку візьміть операцію в роботу.")
    if step.broken:
        raise HTTPException(status_code=422, detail="Спочатку полагодьте операцію.")
    await _apply_finish(session, step, payload, current)
    record_audit(
        session,
        actor_id=current.id,
        entity_type="order",
        entity_id=step.order_id,
        action="updated",
        field="step",
        old_value=_assignee_audit_value(step),
        new_value=_step_audit_value(step.step_no, payload.qty_good, payload.qty_scrap, payload.scrap_note),
    )
    await redispatch(session)
    await _seal_undo(session, current, step.order_id)
    await session.commit()
    return to_order(await _order_or_404(session, step.order_id), with_steps=True)


@router.patch("/api/order-steps/{step_id}/quantities", response_model=OrderOut)
async def correct_quantities(
    step_id: int,
    payload: StepFinishIn,
    session: AsyncSession = Depends(get_session),
    current: User = Depends(require_route("order_steps.correct")),
) -> OrderOut:
    await lock_dispatch(session)
    step = await _step_or_404(session, step_id)
    await _maybe_undo(session, current, "quantities", step.order_id)
    if step.order.status not in {"in_progress", "paused", "done"}:
        raise HTTPException(
            status_code=422,
            detail="Виправити можна лише завдання в роботі, на паузі або вже закрите.",
        )
    if step.status != "done":
        raise HTTPException(status_code=422, detail="Виправити можна лише закриту операцію.")
    _require_finish_quantities(step, payload)
    later = sorted(
        [row for row in step.order.steps if row.step_no > step.step_no],
        key=lambda row: row.step_no,
    )
    next_step = later[0] if later else None
    if next_step is not None and next_step.status in {"in_progress", "done"}:
        raise HTTPException(
            status_code=422,
            detail="Наступну операцію уже взяли в роботу.",
        )
    step.qty_good = payload.qty_good
    step.qty_scrap = payload.qty_scrap
    step.scrap_note = payload.scrap_note.strip()
    order = step.order
    if payload.qty_good == 0:
        for row in later:
            _clear_assignment(row, keep_exclusions=True)
            row.status = "skipped"
            row.qty_in = 0
            row.planned_minutes = Decimal("0")
        order.status = "done"
    else:
        if order.status == "done" and all(
            row.status in {"done", "skipped"} for row in order.steps
        ):
            order.status = "in_progress"
        if next_step is not None:
            for row in later[1:]:
                if row.status == "skipped":
                    row.status = "waiting"
                    row.qty_in = None
                    row.planned_minutes = None
            if next_step.status in {"skipped", "waiting", "queued", "assigned"}:
                _clear_assignment(next_step, keep_exclusions=True)
                await open_step(session, next_step, payload.qty_good)
        elif order.status != "cancelled":
            order.status = "done"
    record_audit(
        session,
        actor_id=current.id,
        entity_type="order",
        entity_id=step.order_id,
        action="updated",
        field="quantities",
        new_value=_step_audit_value(step.step_no, payload.qty_good, payload.qty_scrap, payload.scrap_note),
    )
    await redispatch(session)
    await _seal_undo(session, current, step.order_id)
    await session.commit()
    return to_order(await _order_or_404(session, step.order_id), with_steps=True)


@router.get("/api/me/tasks", response_model=list[OrderStepOut])
async def my_tasks(
    session: AsyncSession = Depends(get_session),
    current: User = Depends(require_route("order_steps.mine")),
) -> list[OrderStepOut]:
    rows = list(
        await session.scalars(
            select(OrderStep)
            .join(Order, Order.id == OrderStep.order_id)
            .options(
                selectinload(OrderStep.assignee),
                selectinload(OrderStep.order).selectinload(Order.part),
                selectinload(OrderStep.team).selectinload(OrderStepAssignee.user),
            )
            .where(
                Order.status == "in_progress",
                OrderStep.status.in_(OPEN_STEP),
                or_(
                    OrderStep.assignee_id == current.id,
                    and_(
                        OrderStep.status == "assigned",
                        OrderStep.team.any(OrderStepAssignee.user_id == current.id),
                    ),
                ),
            )
        )
    )
    positions = {
        item.step_id: item.position
        for item in await session.scalars(
            select(ExecutorQueueItem).where(ExecutorQueueItem.user_id == current.id)
        )
    }
    rows.sort(key=lambda row: (positions.get(row.id, 10_000), row.assigned_at or row.id, row.id))
    return [to_step(row) for row in rows]


@router.post("/api/order-steps/{step_id}/break", response_model=OrderOut)
async def break_step(
    step_id: int,
    session: AsyncSession = Depends(get_session),
    current: User = Depends(require_route("order_steps.finish")),
) -> OrderOut:
    await lock_dispatch(session)
    step = await _step_or_404(session, step_id)
    await _maybe_undo(session, current, "break", step.order_id)
    if step.order.status != "in_progress":
        raise HTTPException(status_code=422, detail="Завдання не в роботі.")
    if step.status != "in_progress":
        raise HTTPException(status_code=422, detail="Поломку можна відмітити лише на операції в роботі.")
    if step.broken:
        raise HTTPException(status_code=422, detail="Операцію уже позначено як поломку.")
    freeze_clock(step)
    step.broken = True
    record_audit(
        session,
        actor_id=current.id,
        entity_type="order",
        entity_id=step.order_id,
        action="updated",
        field="broken",
        new_value=str(step.step_no),
    )
    await _seal_undo(session, current, step.order_id)
    await session.commit()
    return to_order(await _order_or_404(session, step.order_id), with_steps=True)


@router.post("/api/order-steps/{step_id}/repair", response_model=OrderOut)
async def repair_step(
    step_id: int,
    session: AsyncSession = Depends(get_session),
    current: User = Depends(require_route("order_steps.finish")),
) -> OrderOut:
    await lock_dispatch(session)
    step = await _step_or_404(session, step_id)
    await _maybe_undo(session, current, "repair", step.order_id)
    if step.order.status != "in_progress":
        raise HTTPException(status_code=422, detail="Завдання не в роботі.")
    if step.status != "in_progress" or not step.broken:
        raise HTTPException(status_code=422, detail="Ця операція не на поломці.")
    step.broken = False
    start_clock(step)
    record_audit(
        session,
        actor_id=current.id,
        entity_type="order",
        entity_id=step.order_id,
        action="updated",
        field="broken",
        old_value=str(step.step_no),
        new_value="",
    )
    await _seal_undo(session, current, step.order_id)
    await session.commit()
    return to_order(await _order_or_404(session, step.order_id), with_steps=True)


@router.post("/api/order-steps/{step_id}/release", response_model=OrderOut)
async def release_step(
    step_id: int,
    session: AsyncSession = Depends(get_session),
    current: User = Depends(require_route("order_steps.release")),
) -> OrderOut:
    await lock_dispatch(session)
    step = await _step_or_404(session, step_id)
    await _maybe_undo(session, current, "release", step.order_id)
    if step.order.status != "in_progress":
        raise HTTPException(status_code=422, detail="Завдання не в роботі.")
    if step.status != "in_progress":
        raise HTTPException(status_code=422, detail="Зняти можна лише операцію в роботі.")
    freeze_clock(step)
    step.status = "assigned"
    step.assignee_id = None
    step.assignee = None
    step.started_at = None
    step.broken = False
    await redispatch(session)
    record_audit(
        session,
        actor_id=current.id,
        entity_type="order",
        entity_id=step.order_id,
        action="updated",
        field="released",
        new_value=str(step.step_no),
    )
    await _seal_undo(session, current, step.order_id)
    await session.commit()
    return to_order(await _order_or_404(session, step.order_id), with_steps=True)


@router.post("/api/order-steps/{step_id}/handoff", response_model=OrderOut)
async def handoff_step(
    step_id: int,
    payload: StepHandoffIn,
    session: AsyncSession = Depends(get_session),
    current: User = Depends(require_route("order_steps.handoff")),
) -> OrderOut:
    await lock_dispatch(session)
    step = await _step_or_404(session, step_id)
    await _maybe_undo(session, current, "handoff", step.order_id)
    if step.status == "in_progress":
        raise HTTPException(status_code=422, detail="Спочатку зніміть операцію з роботи.")
    if step.status in {"done", "skipped"}:
        raise HTTPException(status_code=422, detail="Цю операцію не можна передати.")
    if payload.from_user_id == payload.to_user_id:
        raise HTTPException(status_code=422, detail="Оберіть іншого виконавця.")
    if payload.from_user_id not in _team_ids(step) and step.order.status != "draft":
        raise HTTPException(status_code=422, detail="Цей виконавець не стоїть на операції.")
    person = await session.scalar(
        select(User).options(selectinload(User.role)).where(User.id == payload.to_user_id)
    )
    if person is None:
        raise HTTPException(status_code=404, detail="Такої людини немає.")
    if person.role.code != "executor" or person.status != "active":
        raise HTTPException(status_code=422, detail="Призначати можна лише виконавцю.")
    if person.absence != "none":
        raise HTTPException(status_code=422, detail="Людина зараз відсутня.")
    has_operation = await session.scalar(
        select(UserOperation.user_id).where(
            UserOperation.user_id == person.id,
            UserOperation.operation_id == step.operation_id,
        )
    )
    if has_operation is None:
        raise HTTPException(status_code=422, detail="Людина не виконує цю операцію.")
    source = await session.get(User, payload.from_user_id)
    targets = [step]
    if step.order.status == "draft":
        targets = list(step.order.steps)
    for row_step in targets:
        for row in list(row_step.team):
            if row.user_id == payload.from_user_id:
                row_step.team.remove(row)
        _exclude_from_step(row_step, payload.from_user_id)
        can_do = await session.scalar(
            select(UserOperation.user_id).where(
                UserOperation.user_id == person.id,
                UserOperation.operation_id == row_step.operation_id,
            )
        )
        if can_do is not None and person.id not in _team_ids(row_step):
            _include_on_step(row_step, person.id)
            row_step.team.append(
                OrderStepAssignee(step_id=row_step.id, user_id=person.id, user=person)
            )
    if step.status == "queued" and step.team:
        step.status = "assigned"
    old = _person_name(source)
    new = _person_name(person)
    step.order.last_handoff_step_no = step.step_no
    step.order.last_handoff_from = old
    step.order.last_handoff_to = new
    record_audit(
        session,
        actor_id=current.id,
        entity_type="order",
        entity_id=step.order_id,
        action="updated",
        field="assignee",
        old_value=old,
        new_value=f"{old} → {new}" if old and new else new,
    )
    await _seal_undo(session, current, step.order_id)
    await session.commit()
    return to_order(await _order_or_404(session, step.order_id), with_steps=True)
