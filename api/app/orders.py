from dataclasses import replace
from datetime import UTC, date, datetime
from decimal import Decimal

from fastapi import APIRouter, Depends, HTTPException, Response
from sqlalchemy import func, inspect, or_, select, text
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app import clock
from app.audit import record_audit
from app.auth import get_session, require_route, require_user, visible_code
from app.clock import SHOP_TZ
from app.dispatch import (
    COMING,
    LEFT,
    PRESENT,
    Person,
    RouteStep,
    can_take,
    gets_work,
    is_cutter_prep,
    is_cutting,
    keeps_work,
    minutes_for,
    pick_person,
    unique_chain,
)
from app.forecast import (
    Planner,
    make_planner,
    note_shifts,
    rank,
    ready_days,
    seconds_left,
)
from app.models import (
    ExecutorQueueItem,
    Operation,
    Order,
    OrderScrap,
    OrderStep,
    OrderStepAssignee,
    OrderStepExclusion,
    OrderStepStop,
    Part,
    PartRouteStep,
    Project,
    Role,
    User,
    UserOperation,
)
from app.operator_undo import (
    forget_undo,
    push_created_undo,
    push_deleted_undo,
    push_undo,
    seal_deleted_undo,
    seal_undo,
)
from app.pages import allows
from app.projects import project_for_order
from app.schemas import (
    ExecutorLoadOut,
    OrderCreate,
    OrderFamilyOut,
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
    StepStopIn,
)
from app.scrap_log import add_scrap, correct_scrap, reasons_text, recorded, scrap_of
from app.shared import shared
from app.stepclock import (
    RELEASED,
    STOP_LABEL,
    close_stop,
    current_stop,
    drop_work,
    freeze_clock,
    keep_blocked,
    open_stop,
    settle_clocks,
    start_clock,
)
from app.timesheet_schemas import ShiftsOut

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
AWAY_DETAIL = {COMING: "Людина ще не прийшла.", LEFT: "Людина вже пішла."}
OPEN_STEP = ("assigned", "in_progress")


def _like(value: str) -> str:
    escaped = value.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
    return f"%{escaped}%"
LOAD_STEP = ("waiting", "assigned", "in_progress")
ACTIVE_ORDER = ("in_progress",)
LOCK_KEY = 871234


def _today() -> date:
    return clock.now().astimezone(SHOP_TZ).date()


def _now() -> datetime:
    return clock.now()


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
    return _person_name(step.assignee)


def _on_team(step: OrderStep, user_id: int) -> bool:
    return step.assignee_id == user_id


async def lock_dispatch(session: AsyncSession) -> None:
    """Замок розподілу. Під ним лічильники операцій одразу приводяться до робочого часу."""
    await session.execute(text("SELECT pg_advisory_xact_lock(:key)"), {"key": LOCK_KEY})
    await settle_clocks(session)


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
            # Зупинена операція людину не займає.
            OrderStep.broken.is_(False),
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
    return sum(scrap_of(step) for step in order.steps)


def _in_work(order: Order) -> int:
    """Деталі, які ще йдуть маршрутом. Записаний брак уже не з ними, хоч би де була операція."""
    if order.status == "done":
        return 0
    return _qty_current(order) - sum(
        recorded(step) for step in order.steps if step.status not in {"done", "skipped"}
    )


def scrap_waits(order_status: str, root_status: str) -> bool:
    """Брак скасованої партії теж чекає на рішення, доки живий головний наряд."""
    return order_status != "cancelled" or root_status != "cancelled"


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
    stop = current_stop(step)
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
        scrap_note=step.scrap_note or reasons_text(step),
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
        stop_reason=stop.reason if step.broken and stop is not None else None,
        scrap_recorded=recorded(step),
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
        project=order.project,
        project_id=order.project_id,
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
        dispatch_note=order.dispatch_note or "",
        people_chain=unique_chain(
            [
                name
                for step in sorted(order.steps, key=lambda row: row.step_no)
                if (name := _person_name(step.assignee))
            ]
        ),
        created_at=order.created_at,
        parent_id=order.parent_id,
        batch_kind=order.batch_kind,  # type: ignore[arg-type]
        steps=[to_step(step) for step in sorted(order.steps, key=lambda row: row.step_no)]
        if with_steps
        else [],
    )


async def _families(session: AsyncSession, orders: list[Order]) -> dict[int, OrderFamilyOut]:
    """Підсумок головних нарядів, у яких був брак: де зараз кожна замовлена деталь."""
    roots = {order.id for order in orders if order.parent_id is None and order.status != "draft"}
    if not roots:
        return {}
    groups: dict[int, list[Order]] = {}
    for member in await session.scalars(
        select(Order)
        .options(selectinload(Order.steps))
        .where(or_(Order.id.in_(roots), Order.parent_id.in_(roots)))
        .order_by(Order.id)
    ):
        groups.setdefault(member.parent_id or member.id, []).append(member)
    result = {}
    for root_id, members in groups.items():
        root = next(row for row in members if row.id == root_id)
        live = [row for row in members if row.status != "cancelled"]
        scraps = [(row, scrap) for row in members for step in row.steps for scrap in step.scraps]
        if not scraps:
            continue
        undecided = [(row, scrap) for row, scrap in scraps if scrap.decided_at is None]
        waiting = sum(
            scrap.qty for row, scrap in undecided if scrap_waits(row.status, root.status)
        )
        cancelled = sum(scrap.qty for _row, scrap in undecided) - waiting
        if root.status == "cancelled":
            cancelled += _in_work(root)
        result[root_id] = OrderFamilyOut(
            ordered=root.quantity,
            ready=sum(_qty_finished(row) or 0 for row in live),
            in_work=sum(_in_work(row) for row in live),
            written_off=sum(scrap.writeoff_qty for _row, scrap in scraps),
            waiting=waiting,
            cancelled=cancelled,
            batches=[row.number for row in live if row.parent_id is not None],
            complete=bool(live) and not waiting and all(row.status == "done" for row in live),
        )
    return result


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


async def open_minutes_by_person(session: AsyncSession) -> dict[int, tuple[Decimal, int]]:
    rows = await session.execute(
        select(
            OrderStep.assignee_id,
            func.coalesce(func.sum(OrderStep.planned_minutes), 0),
            func.count(OrderStep.id),
        )
        .join(Order, Order.id == OrderStep.order_id)
        .where(
            Order.status == "in_progress",
            OrderStep.status.in_(("waiting", "assigned", "in_progress")),
            OrderStep.assignee_id.is_not(None),
        )
        .group_by(OrderStep.assignee_id)
    )
    return {
        int(user_id): (Decimal(minutes), int(count))
        for user_id, minutes, count in rows.all()
        if user_id is not None
    }


async def _hot_minutes(session: AsyncSession) -> dict[int, Decimal]:
    """Що людина закінчить до нової термінової: поточна робота й інші термінові."""
    now = _now()
    steps = await session.scalars(
        select(OrderStep)
        .join(Order, Order.id == OrderStep.order_id)
        .where(
            Order.status == "in_progress",
            OrderStep.assignee_id.is_not(None),
            OrderStep.broken.is_(False),
            (OrderStep.status == "in_progress")
            | (Order.hot & OrderStep.status.in_(("waiting", "assigned"))),
        )
    )
    result: dict[int, Decimal] = {}
    for step in steps:
        minutes = Decimal(seconds_left(step, now)) / 60
        result[step.assignee_id] = result.get(step.assignee_id, Decimal("0")) + minutes
    return result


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
    people = [user for user in await _candidates(session, operation_id) if gets_work(user.absence)]
    if not people:
        return None
    loads = await open_minutes_by_person(session)
    last = await _last_assigned(session)
    far_past = datetime.min.replace(tzinfo=UTC)

    def key(user: User) -> tuple[Decimal, int, datetime, str]:
        minutes, count = loads.get(user.id, (Decimal("0"), 0))
        assigned_at = last.get(user.id, far_past)
        return (minutes, count, assigned_at, user.employee_code)

    return min(people, key=key)


def _clear_assignment(step: OrderStep, *, keep_exclusions: bool = False) -> None:
    now = _now()
    freeze_clock(step, now)
    close_stop(step, now)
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


async def _shop_people(session: AsyncSession) -> list[Person]:
    users = list(
        await session.scalars(
            select(User)
            .join(Role, Role.id == User.role_id)
            .options(selectinload(User.role))
            .where(Role.code == "executor")
            .order_by(User.surname, User.employee_code, User.id)
        )
    )
    skill_rows = await session.execute(
        select(UserOperation.user_id, UserOperation.operation_id, Operation.name).join(
            Operation, Operation.id == UserOperation.operation_id
        )
    )
    skills: dict[int, set[str]] = {}
    skill_ids: dict[int, set[int]] = {}
    for user_id, operation_id, name in skill_rows.all():
        skills.setdefault(int(user_id), set()).add(str(name))
        skill_ids.setdefault(int(user_id), set()).add(int(operation_id))
    return [
        Person(
            id=user.id,
            surname=user.surname,
            name=user.name,
            employee_code=user.employee_code,
            absence=user.absence,
            status=user.status,
            skills=skills.get(user.id, set()),
            skill_ids=skill_ids.get(user.id, set()),
        )
        for user in users
    ]


async def load_root_steps(session: AsyncSession, order: Order) -> None:
    """Перед `_route_steps`: партії потрібні й операції головного наряду."""
    if order.parent_id is not None and "root_steps" in inspect(order).unloaded:
        await session.refresh(order, ["root_steps"])


def _steps_before(order: Order) -> list[OrderStep]:
    """Операції головного наряду перед першою операцією партії: їх партія вже пройшла."""
    if order.parent_id is None:
        return []
    first = min((step.step_no for step in order.steps), default=0)
    return [step for step in order.root_steps if step.step_no < first]


def _route_steps(order: Order) -> list[RouteStep]:
    """Повний маршрут: хто підходить на операцію, залежить і від попередніх робіт."""
    return [
        RouteStep(
            step_no=step.step_no,
            operation_id=step.operation_id,
            operation_name=step.operation_name,
        )
        for step in _steps_before(order)
    ] + [
        RouteStep(
            step_no=step.step_no,
            operation_id=step.operation_id,
            operation_name=step.operation_name,
            excluded=_excluded_ids(step),
        )
        for step in sorted(order.steps, key=lambda row: row.step_no)
    ]


async def _part_history(session: AsyncSession, part_id: int) -> list[tuple[int, str]]:
    rows = await session.execute(
        select(OrderStep.assignee_id, OrderStep.operation_name)
        .join(Order, Order.id == OrderStep.order_id)
        .where(
            Order.part_id == part_id,
            OrderStep.status == "done",
            OrderStep.assignee_id.is_not(None),
        )
        .order_by(OrderStep.finished_at, OrderStep.id)
    )
    return [(int(user_id), str(name)) for user_id, name in rows.all() if user_id is not None]


def _load_map(loads: dict[int, tuple[Decimal, int]]) -> dict[int, Decimal]:
    return {user_id: minutes for user_id, (minutes, _count) in loads.items()}


def _put_assignee(step: OrderStep, person: User | None) -> None:
    step.team.clear()
    if person is None:
        step.assignee_id = None
        step.assignee = None
        step.assigned_at = None
        return
    if step.assignee_id != person.id and step.status in {"queued", "assigned"}:
        # Нова людина починає спочатку, хоча зарахований час лишається.
        step.started_at = None
    step.assignee_id = person.id
    step.assignee = person
    step.assigned_at = step.assigned_at or _now()
    step.team.append(OrderStepAssignee(step_id=step.id, user_id=person.id, user=person))


async def _user_by_id(session: AsyncSession, user_id: int) -> User | None:
    return await session.scalar(select(User).options(selectinload(User.role)).where(User.id == user_id))


async def fill_step_team(session: AsyncSession, step: OrderStep) -> None:
    if step.order.status == "draft":
        return
    await designate_order(session, step.order)
    await session.flush()


async def designate_order(
    session: AsyncSession,
    order: Order,
    *,
    loads: dict[int, Decimal] | None = None,
    people: list[Person] | None = None,
    planner: Planner | None = None,
) -> str:
    shop = people if people is not None else await _shop_people(session)
    history = await _part_history(session, order.part_id)
    planner = planner or await make_planner(session)
    if order.hot:
        # Термінова робота обганяє звичайну, тож звичайна черга їй не заважає.
        working = await _hot_minutes(session)
    else:
        working = dict(loads) if loads is not None else _load_map(await open_minutes_by_person(session))
    await load_root_steps(session, order)
    steps = _route_steps(order)
    assigned = {
        step.step_no: step.assignee_id
        for step in _steps_before(order)
        if step.assignee_id is not None
    }
    by_step = {step.step_no: step for step in order.steps}
    users = {
        user.id: user
        for user in await session.scalars(select(User).options(selectinload(User.role)))
    }
    for index, route_step in enumerate(steps):
        step = by_step.get(route_step.step_no)
        if step is None:
            continue
        if step.status in {"done", "skipped", "in_progress"}:
            if step.assignee_id is not None:
                assigned[step.step_no] = step.assignee_id
                worker = users.get(step.assignee_id)
                if worker is not None:
                    _put_assignee(step, worker)
            continue
        current = next((person for person in shop if person.id == step.assignee_id), None)
        keep = (
            current is not None
            and current.id not in route_step.excluded
            and current.status == "active"
            and keeps_work(current.absence)
            and (
                can_take(replace(current, absence=PRESENT), steps, index, assigned)
                or current.family_ok(route_step.operation_name)
            )
        )
        if keep and current is not None:
            worker = users.get(current.id)
            _put_assignee(step, worker)
            assigned[step.step_no] = current.id
            history.append((current.id, step.operation_name))
            if step.status in {"queued", "assigned"}:
                step.status = "assigned"
            continue
        qty = step.qty_in or order.quantity
        added = minutes_for(step.operation_name, step.norm_minutes, qty)
        chosen = pick_person(
            shop,
            steps,
            index,
            assigned,
            working,
            history,
            effort=lambda user_id, load, own=added: planner.finish(user_id, load + own),
            urgent=order.hot,
        )
        if chosen is None:
            _put_assignee(step, None)
            if step.status in {"queued", "assigned"}:
                step.status = "queued"
            continue
        worker = users.get(chosen.id)
        _put_assignee(step, worker)
        assigned[step.step_no] = chosen.id
        history.append((chosen.id, step.operation_name))
        working[chosen.id] = working.get(chosen.id, Decimal("0")) + added
        if step.status in {"queued", "assigned"}:
            step.status = "assigned"
    missing = [
        step.operation_name
        for step in sorted(order.steps, key=lambda row: row.step_no)
        if step.status not in {"done", "skipped"} and step.assignee_id is None
    ]
    if missing:
        names = [
            _person_name(step.assignee) or ""
            for step in sorted(order.steps, key=lambda row: row.step_no)
            if step.assignee_id is not None
        ]
        prefix = ", ".join(unique_chain([name for name in names if name]))
        reason = f"[Нерозподілено: {', '.join(missing)}]"
        return _clip_dispatch_note(f"{prefix} {reason}".strip())
    return ""


def _clip_dispatch_note(note: str) -> str:
    if len(note) <= 500:
        return note
    return note[:497] + "..."


async def _restore_capable_team(session: AsyncSession, step: OrderStep) -> None:
    await designate_order(session, step.order)


def _set_plan(step: OrderStep, qty_in: int) -> None:
    step.qty_in = qty_in
    step.planned_minutes = minutes_for(step.operation_name, step.norm_minutes, qty_in)


def _person_fits_step(current: Person | None, order: Order, step: OrderStep) -> bool:
    if current is None or current.status != "active" or not keeps_work(current.absence):
        return False
    steps = _route_steps(order)
    index = next((i for i, row in enumerate(steps) if row.step_no == step.step_no), None)
    if index is None:
        return False
    assigned = {
        row.step_no: row.assignee_id
        for row in [*_steps_before(order), *order.steps]
        if row.assignee_id is not None and row.step_no < step.step_no
    }
    if can_take(replace(current, absence=PRESENT), steps, index, assigned):
        return True
    return current.family_ok(step.operation_name) and current.id not in _excluded_ids(step)


async def _assignee_fits(session: AsyncSession, step: OrderStep) -> bool:
    if step.assignee_id is None:
        return False
    assignee = await session.scalar(
        select(User).options(selectinload(User.role)).where(User.id == step.assignee_id)
    )
    if (
        assignee is None
        or assignee.status != "active"
        or not keeps_work(assignee.absence)
        or assignee.role.code != "executor"
    ):
        return False
    shop = await _shop_people(session)
    current = next((person for person in shop if person.id == assignee.id), None)
    await load_root_steps(session, step.order)
    return _person_fits_step(current, step.order, step)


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
    step.status = "queued"
    await fill_step_team(session, step)
    if step.assignee_id is not None:
        step.status = "assigned"


async def _auto_finish_cutting(session: AsyncSession, order: Order) -> None:
    if order.batch_kind is not None:
        # Для партії після браку заготовку треба відрізати насправді.
        return
    while order.status == "in_progress":
        current = _current_step(order)
        if current is None or current.status not in {"assigned", "queued"}:
            return
        route_has_cutting = any(is_cutting(step.operation_name) for step in order.steps)
        if not is_cutter_prep(current.operation_name, route_has_cutting) or current.assignee is None:
            return
        qty = current.qty_in or order.quantity
        payload = StepFinishIn(qty_good=qty, qty_scrap=0, scrap_note="")
        worker = current.assignee
        if current.status != "in_progress":
            current.status = "in_progress"
            current.started_at = current.started_at or _now()
            record_audit(
                session,
                actor_id=worker.id,
                entity_type="order",
                entity_id=order.id,
                action="updated",
                field="started",
                old_value=_assignee_audit_value(current),
                new_value=str(current.step_no),
            )
        await _apply_finish(session, current, payload, worker)
        record_audit(
            session,
            actor_id=worker.id,
            entity_type="order",
            entity_id=order.id,
            action="updated",
            field="step",
            old_value=_assignee_audit_value(current),
            new_value=_step_audit_value(current.step_no, payload.qty_good, payload.qty_scrap, payload.scrap_note),
        )
        await session.flush()


async def plan_order_chain(session: AsyncSession, order: Order) -> None:
    if order.status not in {"in_progress", "paused"}:
        return
    qty_in = _qty_current(order)
    for step in sorted(order.steps, key=lambda row: row.step_no):
        if step.status == "waiting":
            await plan_waiting_step(session, step, qty_in)


async def redispatch(session: AsyncSession) -> None:
    await lock_dispatch(session)
    orders = list(
        await session.scalars(
            select(Order)
            .options(
                selectinload(Order.part),
                selectinload(Order.steps).selectinload(OrderStep.assignee).selectinload(User.role),
                selectinload(Order.steps)
                .selectinload(OrderStep.team)
                .selectinload(OrderStepAssignee.user)
                .selectinload(User.role),
                selectinload(Order.steps).selectinload(OrderStep.exclusions),
            )
            .where(Order.status.in_(("in_progress", "paused", "done")))
            .order_by(Order.hot.desc(), Order.id)
        )
    )
    await end_urgent(session)
    planner = await make_planner(session)
    people = await _shop_people(session)
    loads = _load_map(await open_minutes_by_person(session))
    shop = {person.id: person for person in people}
    for order in orders:
        blocked = []
        for step in order.steps:
            if step.status == "in_progress":
                assignee = step.assignee
                current = shop.get(step.assignee_id) if step.assignee_id is not None else None
                await load_root_steps(session, order)
                unfit = assignee is None or not _person_fits_step(current, order, step)
                if unfit:
                    if await drop_work(session, step, _now(), new_person=True):
                        blocked.append(step)
                    step.assignee_id = None
                    step.assignee = None
        note = await designate_order(
            session, order, loads=loads, people=people, planner=planner
        )
        order.dispatch_note = _clip_dispatch_note(note)
        for step in blocked:
            keep_blocked(step)
        await session.flush()
        if order.status == "in_progress":
            current = _current_step(order)
            if current is not None and current.status == "waiting":
                await open_step(session, current, current.qty_in or _qty_current(order))
            await _auto_finish_cutting(session, order)
        loads = _load_map(await open_minutes_by_person(session))
    # Термінову могли щойно зняти з людини, яка заради неї перервала роботу.
    await end_urgent(session)


async def end_urgent(session: AsyncSession) -> None:
    """Термінову закінчили чи зняли — перервана через неї робота знову чекає на людину."""
    now = _now()
    steps = await session.scalars(
        select(OrderStep)
        .join(OrderStepStop, OrderStepStop.step_id == OrderStep.id)
        .join(Order, Order.id == OrderStep.order_id)
        .where(
            Order.status == "in_progress",
            OrderStepStop.reason == "urgent",
            OrderStepStop.ended_at.is_(None),
        )
        .order_by(OrderStep.id)
    )
    for step in list(steps):
        if step.assignee_id is None or (
            await _busy_in_progress_step(session, step.assignee_id) is None
        ):
            await _wait_again(session, step, now)
    await session.flush()


async def _wait_again(session: AsyncSession, step: OrderStep, now: datetime) -> None:
    """Перешкоди вже немає, але людина ще не взялася: розпочата операція чекає в черзі."""
    step.broken = False
    step.status = "assigned" if step.assignee_id is not None else "queued"
    await open_stop(session, step, RELEASED, now)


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
) -> Response:
    if status not in {"all", "draft", "in_progress", "paused", "done", "cancelled"}:
        raise HTTPException(status_code=422, detail="Оберіть фільтр стану.")
    if limit < 1 or limit > 200:
        raise HTTPException(status_code=422, detail="Ліміт має бути від 1 до 200.")
    if offset < 0:
        raise HTTPException(status_code=422, detail="Зсув не може бути від’ємним.")

    async def build(own: AsyncSession) -> bytes:
        rows = await _order_list(own, q, status, unassigned, assignee_id, drafts, limit, offset)
        return rows.model_dump_json().encode()

    if q.strip():
        body = await build(session)
    else:
        # Список однаковий для всіх, а «Завдання» після кожної зміни беруть його цілим.
        key = f"orders.list:{status}:{unassigned}:{assignee_id}:{drafts}:{limit}:{offset}"
        body = await shared(key, session, build)
    return Response(body, media_type="application/json")


async def _order_list(
    session: AsyncSession,
    q: str,
    status: str,
    unassigned: bool,
    assignee_id: int | None,
    drafts: bool,
    limit: int,
    offset: int,
) -> OrderListOut:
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
                    & OrderStep.assignee_id.is_(None)
                )
            ),
        )
    if assignee_id is not None:
        statement = statement.where(
            Order.steps.any(
                (OrderStep.assignee_id == assignee_id) | (OrderStep.finished_by == assignee_id)
            )
        )
    if q.strip():
        pattern = _like(q.strip())
        statement = (
            statement.join(Part, Part.id == Order.part_id)
            .outerjoin(Project, Project.id == Order.project_id)
        ).where(
            Order.number.ilike(pattern, escape="\\")
            | Part.code.ilike(pattern, escape="\\")
            | Part.name.ilike(pattern, escape="\\")
            | Project.name.ilike(pattern, escape="\\")
            | Order.material.ilike(pattern, escape="\\")
        )
    total = await session.scalar(select(func.count()).select_from(statement.subquery()))
    rows = list(
        await session.scalars(statement.order_by(Order.id.desc()).limit(limit).offset(offset))
    )
    families = await _families(session, rows)
    items = [to_order(row, with_steps=True) for row in rows]
    for item in items:
        item.family = families.get(item.id)
    return OrderListOut(
        items=items,
        total=int(total or 0),
        limit=limit,
        offset=offset,
    )


@router.get("/api/orders/load", response_model=list[ExecutorLoadOut])
async def list_load(
    session: AsyncSession = Depends(get_session),
    viewer: User = Depends(require_route("orders.load")),
) -> list[ExecutorLoadOut]:
    people = list(
        await session.scalars(
            select(User)
            .join(Role, Role.id == User.role_id)
            .where(Role.code == "executor", User.status == "active")
            .order_by(User.surname, User.employee_code)
        )
    )
    loads = await open_minutes_by_person(session)
    result = []
    for person in people:
        minutes, count = loads.get(person.id, (Decimal("0"), 0))
        result.append(
            ExecutorLoadOut(
                id=person.id,
                surname=person.surname,
                name=person.name,
                employee_code=visible_code(viewer, person),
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


async def _launch_order(session: AsyncSession, order: Order) -> bool:
    if order.status != "draft":
        raise HTTPException(status_code=422, detail="Запустити можна лише незапущене завдання.")
    part = order.part if order.part is not None else await session.get(Part, order.part_id)
    if part is None:
        raise HTTPException(status_code=404, detail="Такої деталі немає.")
    if order.parent_id is None:
        await _route_for_launch(session, part)
    steps = sorted(order.steps, key=lambda row: row.step_no)
    if not steps:
        raise HTTPException(status_code=422, detail="У деталі немає маршруту.")
    for step in steps:
        _set_plan(step, order.quantity)
        step.status = "waiting"
        step.assignee_id = None
        step.assignee = None
        step.team.clear()
    steps[0].status = "queued"
    note = await designate_order(session, order)
    if note:
        for step in steps:
            _put_assignee(step, None)
            step.status = "waiting"
            step.qty_in = None
            step.planned_minutes = None
        order.status = "draft"
        order.dispatch_note = _clip_dispatch_note(note)
        await session.flush()
        return False
    order.status = "in_progress"
    order.dispatch_note = ""
    if steps[0].assignee_id is not None:
        steps[0].status = "assigned"
    await session.flush()
    await _auto_finish_cutting(session, order)
    await session.flush()
    return True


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
            project_ref=await project_for_order(
                session, current.id, name=item.project, project_id=item.project_id
            ),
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
            launched_ok = await _launch_order(session, loaded)
            if launched_ok:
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
        launched_ok = await _launch_order(session, order)
        if launched_ok:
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
    result = to_order(order, with_steps=True)
    result.family = (await _families(session, [order])).get(order.id)
    return result


async def _speed_up(session: AsyncSession, order: Order) -> None:
    """Ще не розпочате віддаємо тому, хто почне раніше. Вибір майстра не чіпаємо."""
    await session.flush()
    for step in order.steps:
        if (
            step.status in {"waiting", "queued", "assigned"}
            and step.started_at is None
            and step.step_no != order.last_handoff_step_no
        ):
            _put_assignee(step, None)
    await session.flush()
    order.dispatch_note = await designate_order(session, order)
    await session.flush()


@router.get("/api/orders/{order_id}/hot-preview", response_model=ShiftsOut)
async def preview_hot(
    order_id: int,
    session: AsyncSession = Depends(get_session),
    current: User = Depends(require_route("orders.update")),
) -> ShiftsOut:
    """Які наряди змінять день, якщо цей стане терміновим. Нічого не зберігає."""
    await lock_dispatch(session)
    order = await _order_or_404(session, order_id)
    if order.status != "in_progress" or order.hot:
        await session.rollback()
        return ShiftsOut()
    days = await ready_days(session)
    order.hot = True
    await _speed_up(session, order)
    result = ShiftsOut(shifted=await note_shifts(session, current, days, "Терміново"))
    await session.rollback()
    return result


async def _return_parts(session: AsyncSession, batch: Order, actor: User) -> None:
    """Партію скасовують: її незакінчені деталі знову чекають рішення майстра."""
    qty = _in_work(batch)
    scrap = await session.scalar(
        select(OrderScrap).where(
            or_(OrderScrap.rework_order_id == batch.id, OrderScrap.replace_order_id == batch.id)
        )
    )
    if scrap is None or qty <= 0:
        return
    if scrap.qty == qty:
        scrap.rework_qty = scrap.replace_qty = scrap.writeoff_qty = 0
        scrap.rework_order_id = scrap.replace_order_id = None
        scrap.decided_by = scrap.decided_at = None
    else:
        # Решта рішення лишається чинною, тож ці деталі стають окремим записом.
        scrap.qty -= qty
        if scrap.rework_order_id == batch.id:
            scrap.rework_qty -= qty
            scrap.rework_order_id = batch.id if scrap.rework_qty else None
        else:
            scrap.replace_qty -= qty
            scrap.replace_order_id = batch.id if scrap.replace_qty else None
        scrap = OrderScrap(
            step_id=scrap.step_id,
            qty=qty,
            reason=scrap.reason,
            created_by=scrap.created_by,
            created_at=_now(),
        )
        session.add(scrap)
        await session.flush()
    source_id = await session.scalar(
        select(OrderStep.order_id).where(OrderStep.id == scrap.step_id)
    )
    record_audit(
        session,
        actor_id=actor.id,
        entity_type="order",
        entity_id=source_id,
        action="updated",
        field="scrap_returned",
        # За цим номером майстер бачить, звідки деталі повернулися.
        old_value=str(scrap.id),
        new_value=f"{batch.number} · {qty} шт",
    )


@router.patch("/api/orders/{order_id}", response_model=OrderOut)
async def patch_order(
    order_id: int,
    payload: OrderStatusPatch,
    session: AsyncSession = Depends(get_session),
    current: User = Depends(require_route("orders.update")),
) -> OrderOut:
    await lock_dispatch(session)
    order = await _order_or_404(session, order_id)
    # Скасування партії змінює ще й брак головного наряду, тож кнопкою «Скасувати дію» його не вернути.
    drops_batch = order.parent_id is not None and payload.status == "cancelled"
    if not drops_batch:
        await _maybe_undo(session, current, "order", order.id)
    if payload.status is None and payload.hot is None:
        raise HTTPException(status_code=422, detail="Немає що змінити.")
    if payload.hot is not None and payload.hot != order.hot:
        old_hot = order.hot
        days = await ready_days(session)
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
        if payload.hot and order.status == "in_progress":
            await _speed_up(session, order)
        await note_shifts(
            session, current, days, "Терміново" if payload.hot else "Знято терміново"
        )
    if payload.status is None:
        await _seal_undo(session, current, order.id)
        await session.commit()
        return to_order(await _order_or_404(session, order_id), with_steps=True)
    if order.status == "draft" and not drops_batch:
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
            if row.status == "in_progress" and row.assignee_id is not None and not row.broken:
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
        stopped = _current_step(order)
        if stopped is not None and not stopped.broken:
            await open_stop(session, stopped, "pause", now, current.id)
    if payload.status == "in_progress":
        for step in order.steps:
            stop = current_stop(step)
            if stop is not None and stop.reason == "pause":
                begun = step.started_at is not None or step.spent_minutes or step.spent_seconds
                if step.status != "in_progress" and begun:
                    await open_stop(session, step, RELEASED, now)
                else:
                    close_stop(step, now)
            if step.status == "in_progress" and not step.broken:
                start_clock(step, now)
    if payload.status == "cancelled":
        if drops_batch:
            order.dispatch_note = ""
            await forget_undo(session, current)
            await _return_parts(session, order, current)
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
    else:
        await session.flush()
        await end_urgent(session)
    await settle_clocks(session)
    if not drops_batch:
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
    if order.parent_id is not None:
        raise HTTPException(
            status_code=422,
            detail="Партію не видаляють. Скасуйте її, і деталі повернуться майстру на рішення.",
        )
    if await session.scalar(select(Order.id).where(Order.parent_id == order.id).limit(1)):
        raise HTTPException(
            status_code=422,
            detail="Наряд поділено через брак, тому його не видаляють, а скасовують.",
        )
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
    await end_urgent(session)
    await session.commit()


@router.get("/api/order-steps/{step_id}/candidates", response_model=list[StepCandidateOut])
async def list_candidates(
    step_id: int,
    session: AsyncSession = Depends(get_session),
    viewer: User = Depends(require_route("order_steps.assign")),
) -> list[StepCandidateOut]:
    step = await _step_or_404(session, step_id)
    loads = await open_minutes_by_person(session)
    people = await _shop_people(session)
    sees_codes = allows(viewer.role.code, "users.codes")
    result = []
    for person in people:
        if person.id == step.assignee_id:
            continue
        if person.status != "active" or not person.family_ok(step.operation_name):
            continue
        minutes, _count = loads.get(person.id, (Decimal("0"), 0))
        result.append(
            StepCandidateOut(
                id=person.id,
                surname=person.surname,
                name=person.name,
                employee_code=person.employee_code if sees_codes else None,
                absence=person.absence,  # type: ignore[arg-type]
                open_minutes=minutes,
                can_assign=gets_work(person.absence),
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
    if not gets_work(person.absence):
        raise HTTPException(status_code=422, detail="Людина зараз відсутня.")
    shop = {row.id: row for row in await _shop_people(session)}
    receiver = shop.get(person.id)
    if receiver is None or not receiver.family_ok(step.operation_name):
        raise HTTPException(status_code=422, detail="Людина не виконує цю операцію.")
    if step.status == "in_progress" and not step.broken and person.id != step.assignee_id:
        busy = await _busy_in_progress_step(session, person.id, except_step_id=step.id)
        if busy is not None:
            raise HTTPException(status_code=422, detail="У людини вже є операція у роботі.")
    old = _team_label(step)
    previous_id = step.assignee_id
    now = _now()
    _include_on_step(step, person.id)
    blocked = False
    if step.status == "in_progress" and person.id != previous_id:
        blocked = await drop_work(session, step, now, new_person=True)
    _put_assignee(step, person)
    if blocked:
        keep_blocked(step)
    if old and _person_name(person) != old:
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
    await session.flush()
    await end_urgent(session)
    await _seal_undo(session, current, step.order_id)
    await session.commit()
    return to_order(await _order_or_404(session, step.order_id), with_steps=True)


def _require_finish_quantities(step: OrderStep, payload: StepFinishIn, known: int = 0) -> None:
    """`known` — брак, який уже записали з причиною, поки операція була в роботі."""
    if step.qty_in is None:
        raise HTTPException(status_code=422, detail="Операцію ще не відкрито.")
    if payload.qty_good + payload.qty_scrap != step.qty_in:
        raise HTTPException(
            status_code=422,
            detail="Придатні й брак разом мають дорівнювати кількості операції.",
        )
    if payload.qty_scrap < known:
        raise HTTPException(status_code=422, detail=f"На операцію вже записано {known} шт браку.")
    if payload.qty_scrap > known and not payload.scrap_note.strip():
        raise HTTPException(status_code=422, detail="Вкажіть причину браку.")


async def _apply_finish(
    session: AsyncSession,
    step: OrderStep,
    payload: StepFinishIn,
    actor: User,
) -> None:
    known = recorded(step)
    _require_finish_quantities(step, payload, known)
    now = _now()
    freeze_clock(step, now)
    if payload.qty_scrap > known:
        add_scrap(step, payload.qty_scrap - known, payload.scrap_note.strip(), actor.id, now)
    step.qty_good = payload.qty_good
    step.qty_scrap = payload.qty_scrap
    step.scrap_note = reasons_text(step)
    step.status = "done"
    step.broken = False
    close_stop(step, now)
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
    await _auto_finish_cutting(session, order)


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
            if step.assignee is None:
                raise HTTPException(status_code=422, detail="Немає виконавця для цієї операції.")
            if await _busy_in_progress_step(session, step.assignee.id, except_step_id=step.id) is None:
                return step.assignee
            raise HTTPException(
                status_code=422,
                detail="Спочатку завершіть операцію, яка уже в роботі.",
            )
        worker = await session.scalar(
            select(User).options(selectinload(User.role)).where(User.id == worker_id)
        )
        if worker is None:
            raise HTTPException(status_code=404, detail="Такої людини немає.")
        return worker
    if requested_id is not None and requested_id != current.id:
        raise HTTPException(status_code=403, detail="Немає доступу.")
    return current


def _begin(step: OrderStep, worker: User, now: datetime) -> None:
    close_stop(step, now)
    step.status = "in_progress"
    step.assignee_id = worker.id
    step.assignee = worker
    # Після перерви через термінову чи поломку операція має свій перший початок.
    step.started_at = step.started_at or now
    step.broken = False
    start_clock(step, now)


async def _check_turn(session: AsyncSession, step: OrderStep, current: User, note: str) -> None:
    """Виконавець бере запропоновану роботу або каже, чому іншу."""
    from app.performer import performer_queue

    offered = (await performer_queue(session, current, fresh=True)).next
    if offered is None or offered.step_id == step.id:
        return
    if not note:
        raise HTTPException(
            status_code=422,
            detail=f"Спочатку {offered.order_number} {offered.part_name}."
            " Вкажіть причину, чому берете іншу деталь.",
        )
    record_audit(
        session,
        actor_id=current.id,
        entity_type="order",
        entity_id=step.order_id,
        action="updated",
        field="out_of_order",
        old_value=offered.order_number,
        new_value=note,
    )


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
    if worker.absence != PRESENT:
        detail = AWAY_DETAIL.get(worker.absence, "Людина зараз відсутня.")
        raise HTTPException(status_code=422, detail=detail)
    if step.assignee_id != worker.id:
        raise HTTPException(status_code=403, detail="Немає доступу.")
    if worker.role.code != "executor" or worker.status != "active":
        raise HTTPException(status_code=422, detail="Призначати можна лише виконавцю.")
    if not await _assignee_fits(session, step):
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
    note = "" if payload is None else payload.note.strip()
    if not allows(current.role.code, "order_steps.finish"):
        await _check_turn(session, step, current, note)
    _begin(step, worker, _now())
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
    await settle_clocks(session)
    await _seal_undo(session, current, step.order_id)
    await session.commit()
    return to_step(await _step_or_404(session, step_id))


@router.post("/api/order-steps/{step_id}/start-now", response_model=OrderOut)
async def start_step_now(
    step_id: int,
    session: AsyncSession = Depends(get_session),
    current: User = Depends(require_route("order_steps.release")),
) -> OrderOut:
    """«Перервати зараз»: поточна робота людини чекає, термінова починається."""
    await lock_dispatch(session)
    step = await _step_or_404(session, step_id)
    await _maybe_undo(session, current, "start", step.order_id)
    worker = step.assignee
    if not step.order.hot:
        raise HTTPException(status_code=422, detail="Спочатку позначте наряд терміновим.")
    if step.order.status != "in_progress" or step.status != "assigned" or worker is None:
        raise HTTPException(status_code=422, detail="Цю операцію зараз не можна почати.")
    if worker.absence != PRESENT:
        raise HTTPException(
            status_code=422, detail=AWAY_DETAIL.get(worker.absence, "Людина зараз відсутня.")
        )
    if not await _assignee_fits(session, step):
        raise HTTPException(status_code=422, detail="Людина не виконує цю операцію.")
    days = await ready_days(session)
    now = _now()
    busy_id = await _busy_in_progress_step(session, worker.id, except_step_id=step.id)
    if busy_id is not None:
        busy = await _step_or_404(session, busy_id)
        if busy.order.hot:
            raise HTTPException(status_code=422, detail="Людина вже виконує термінову роботу.")
        await _halt(session, busy, "urgent", now, current)
    _begin(step, worker, now)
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
    await settle_clocks(session)
    await note_shifts(session, current, days, "Перервано заради термінової")
    await _seal_undo(session, current, step.order_id)
    await session.commit()
    return to_order(await _order_or_404(session, step.order_id), with_steps=True)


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
        if step.status != "in_progress" and step.assignee_id != current.id:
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
        new_value=_step_audit_value(step.step_no, payload.qty_good, payload.qty_scrap, step.scrap_note),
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
    if payload.qty_scrap <= (step.qty_scrap or 0) and not payload.scrap_note.strip():
        # Браку не більшає, тож досить уже записаних причин.
        payload = payload.model_copy(update={"scrap_note": step.scrap_note})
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
    if next_step is not None and next_step.scraps:
        raise HTTPException(status_code=422, detail="На наступній операції вже записано брак.")
    correct_scrap(step, payload.qty_scrap, payload.scrap_note.strip(), current.id, _now())
    step.qty_good = payload.qty_good
    step.qty_scrap = payload.qty_scrap
    # Записи браку мають свої причини; старий брак до появи записів — лише цю.
    known = recorded(step)
    step.scrap_note = (
        reasons_text(step) if known and known == payload.qty_scrap else payload.scrap_note.strip()
    )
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
        new_value=_step_audit_value(step.step_no, payload.qty_good, payload.qty_scrap, step.scrap_note),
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
                OrderStep.assignee_id == current.id,
                or_(
                    OrderStep.status.in_(OPEN_STEP),
                    OrderStep.status == "done",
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
    rows.sort(key=lambda row: rank(row.order, row, positions.get(row.id)))
    return [to_step(row) for row in rows]


async def _halt(
    session: AsyncSession, step: OrderStep, reason: str, now: datetime, actor: User
) -> None:
    freeze_clock(step, now)
    step.broken = True
    await open_stop(session, step, reason, now, actor.id)
    record_audit(
        session,
        actor_id=actor.id,
        entity_type="order",
        entity_id=step.order_id,
        action="updated",
        field="broken",
        new_value=str(step.step_no)
        if reason == "breakdown"
        else f"{step.step_no} · {STOP_LABEL[reason]}",
    )


async def _stop(session: AsyncSession, step_id: int, reason: str, current: User) -> OrderOut:
    await lock_dispatch(session)
    step = await _step_or_404(session, step_id)
    _check_own(step, current)
    await _maybe_undo(session, current, "break", step.order_id)
    if step.order.status != "in_progress":
        raise HTTPException(status_code=422, detail="Завдання не в роботі.")
    if step.status != "in_progress":
        raise HTTPException(status_code=422, detail="Зупинити можна лише операцію в роботі.")
    if step.broken:
        raise HTTPException(status_code=422, detail="Операцію уже зупинено.")
    await _halt(session, step, reason, _now(), current)
    await session.flush()
    await end_urgent(session)
    await _seal_undo(session, current, step.order_id)
    await session.commit()
    return to_order(await _order_or_404(session, step.order_id), with_steps=True)


async def _resume(
    session: AsyncSession, step_id: int, current: User, *, own: bool = True
) -> OrderOut:
    """`own=False` — право вже перевірив «Усунено» механіка."""
    await lock_dispatch(session)
    step = await _step_or_404(session, step_id)
    if own:
        _check_own(step, current)
    await _maybe_undo(session, current, "repair", step.order_id)
    if step.order.status != "in_progress":
        raise HTTPException(status_code=422, detail="Завдання не в роботі.")
    if step.status != "in_progress" or not step.broken:
        raise HTTPException(status_code=422, detail="Ця операція не зупинена.")
    now = _now()
    busy = None
    if step.assignee_id is not None:
        busy = await _busy_in_progress_step(session, step.assignee_id, except_step_id=step.id)
    if busy is not None or step.started_at is None:
        # Людина зайнята або ще не бралася за цю операцію.
        await _wait_again(session, step, now)
    else:
        close_stop(step, now)
        step.broken = False
        start_clock(step, now)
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
    await settle_clocks(session)
    await _seal_undo(session, current, step.order_id)
    await session.commit()
    return to_order(await _order_or_404(session, step.order_id), with_steps=True)


def _check_own(step: OrderStep, current: User) -> None:
    if allows(current.role.code, "order_steps.finish"):
        return
    if not allows(current.role.code, "order_steps.stop_own") or step.assignee_id != current.id:
        raise HTTPException(status_code=403, detail="Немає доступу.")


@router.post("/api/order-steps/{step_id}/stop", response_model=OrderOut)
async def stop_step(
    step_id: int,
    payload: StepStopIn,
    session: AsyncSession = Depends(get_session),
    current: User = Depends(require_user),
) -> OrderOut:
    return await _stop(session, step_id, payload.reason, current)


@router.post("/api/order-steps/{step_id}/resume", response_model=OrderOut)
async def resume_step(
    step_id: int,
    session: AsyncSession = Depends(get_session),
    current: User = Depends(require_user),
) -> OrderOut:
    return await _resume(session, step_id, current)


@router.post("/api/order-steps/{step_id}/break", response_model=OrderOut)
async def break_step(
    step_id: int,
    session: AsyncSession = Depends(get_session),
    current: User = Depends(require_route("order_steps.finish")),
) -> OrderOut:
    return await _stop(session, step_id, "breakdown", current)


@router.post("/api/order-steps/{step_id}/repair", response_model=OrderOut)
async def repair_step(
    step_id: int,
    session: AsyncSession = Depends(get_session),
    current: User = Depends(require_route("order_steps.finish")),
) -> OrderOut:
    return await _resume(session, step_id, current)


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
    await drop_work(session, step, _now())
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
    if step.order.status != "draft" and step.assignee_id != payload.from_user_id:
        raise HTTPException(status_code=422, detail="Цей виконавець не стоїть на операції.")
    person = await session.scalar(
        select(User).options(selectinload(User.role)).where(User.id == payload.to_user_id)
    )
    if person is None:
        raise HTTPException(status_code=404, detail="Такої людини немає.")
    if person.role.code != "executor" or person.status != "active":
        raise HTTPException(status_code=422, detail="Призначати можна лише виконавцю.")
    if not gets_work(person.absence):
        raise HTTPException(status_code=422, detail="Людина зараз відсутня.")
    shop = {row.id: row for row in await _shop_people(session)}
    receiver = shop.get(person.id)
    if receiver is None or not receiver.family_ok(step.operation_name):
        raise HTTPException(status_code=422, detail="Людина не виконує цю операцію.")
    source = await session.get(User, payload.from_user_id)
    _exclude_from_step(step, payload.from_user_id)
    _include_on_step(step, person.id)
    if step.order.status == "draft":
        _put_assignee(step, None)
        step.status = "waiting"
    else:
        target = shop.get(person.id)
        if target is not None and target.family_ok(step.operation_name):
            _put_assignee(step, person)
        elif step.assignee_id == payload.from_user_id:
            _put_assignee(step, None)
        await designate_order(session, step.order)
    if step.status == "queued" and step.assignee_id is not None:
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
