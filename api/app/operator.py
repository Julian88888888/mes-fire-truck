from decimal import Decimal

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.auth import get_session, require_route
from app.models import (
    ExecutorQueueItem,
    Order,
    OrderStep,
    OrderStepAssignee,
    Role,
    User,
    UserOperation,
)
from app.operator_undo import has_undo, pop_undo, push_queue_undo, seal_queue_undo
from app.orders import (
    _busy_in_progress_step,
    _current_step,
    _person_name,
    _team_users,
    lock_dispatch,
)
from app.pages import allows
from app.schemas import (
    OperatorExecutorOut,
    OperatorQueueOrderIn,
    OperatorQueueOut,
    OperatorQueueRowOut,
    StepAssigneeOut,
)

router = APIRouter()


def _executor_out(person: User, busy: bool, operation_ids: list[int]) -> OperatorExecutorOut:
    return OperatorExecutorOut(
        id=person.id,
        surname=person.surname,
        name=person.name,
        employee_code=person.employee_code,
        absence=person.absence,  # type: ignore[arg-type]
        busy=busy,
        operation_ids=operation_ids,
    )


async def _executors(session: AsyncSession) -> list[User]:
    return list(
        await session.scalars(
            select(User)
            .join(Role, Role.id == User.role_id)
            .where(Role.code == "executor", User.status == "active")
            .order_by(User.surname, User.employee_code)
        )
    )


async def _capable_ops(session: AsyncSession, user_id: int) -> set[int]:
    rows = await session.scalars(
        select(UserOperation.operation_id).where(UserOperation.user_id == user_id)
    )
    return {int(value) for value in rows}


def _row_from_step(
    order: Order,
    step: OrderStep,
    *,
    current: OrderStep | None,
    position: int | None,
) -> OperatorQueueRowOut:
    current_who = None
    if current is not None:
        current_who = _person_name(current.assignee) or ", ".join(
            name for name in (_person_name(user) for user in _team_users(current)) if name
        )
    return OperatorQueueRowOut(
        step_id=step.id,
        order_id=order.id,
        order_number=order.number,
        part_name=order.part.name,
        project=order.project or "",
        quantity=order.quantity,
        step_no=step.step_no,
        step_count=len(order.steps),
        hot=bool(order.hot),
        launched=order.status != "draft",
        order_status=order.status,  # type: ignore[arg-type]
        step_status=step.status,  # type: ignore[arg-type]
        broken=bool(step.broken),
        taken_by_id=step.assignee_id,
        taken_by_name=_person_name(step.assignee),
        team=[
            StepAssigneeOut(id=user.id, surname=user.surname, name=user.name)
            for user in _team_users(step)
        ],
        operation_id=step.operation_id,
        norm_minutes=step.norm_minutes,
        planned_minutes=step.planned_minutes,
        spent_minutes=int(step.spent_minutes or 0),
        clock_started_at=step.clock_started_at,
        current_step_no=None if current is None else current.step_no,
        current_who=current_who,
        qty_in=step.qty_in,
        position=position,
    )


@router.get("/api/operator/executors", response_model=list[OperatorExecutorOut])
async def list_operator_executors(
    session: AsyncSession = Depends(get_session),
    _: User = Depends(require_route("operator.executors")),
) -> list[OperatorExecutorOut]:
    people = await _executors(session)
    result = []
    for person in people:
        busy = await _busy_in_progress_step(session, person.id) is not None
        result.append(_executor_out(person, busy, sorted(await _capable_ops(session, person.id))))
    return result


async def _operator_queue(
    session: AsyncSession,
    current: User,
    executor_id: int,
) -> OperatorQueueOut:
    person = await session.scalar(
        select(User).options(selectinload(User.role)).where(User.id == executor_id)
    )
    if person is None or person.role.code != "executor":
        raise HTTPException(status_code=404, detail="Такого виконавця немає.")
    busy = await _busy_in_progress_step(session, person.id) is not None
    capable = await _capable_ops(session, person.id)
    positions = {
        item.step_id: item.position
        for item in await session.scalars(
            select(ExecutorQueueItem).where(ExecutorQueueItem.user_id == person.id)
        )
    }
    orders = list(
        await session.scalars(
            select(Order)
            .options(
                selectinload(Order.part),
                selectinload(Order.steps).selectinload(OrderStep.assignee),
                selectinload(Order.steps)
                .selectinload(OrderStep.team)
                .selectinload(OrderStepAssignee.user),
                selectinload(Order.steps).selectinload(OrderStep.exclusions),
            )
            .where(Order.status.in_(("draft", "in_progress", "paused", "done")))
            .order_by(Order.id)
        )
    )
    rows: list[OperatorQueueRowOut] = []
    for order in orders:
        current_step = _current_step(order)
        if order.status == "draft":
            visible = any(
                step.operation_id in capable
                and person.id not in {row.user_id for row in step.exclusions}
                for step in order.steps
            )
            if not visible or not order.steps:
                continue
            first = min(order.steps, key=lambda row: row.step_no)
            rows.append(
                _row_from_step(order, first, current=first, position=positions.get(first.id))
            )
            continue
        for step in sorted(order.steps, key=lambda row: row.step_no):
            on_team = person.id in {row.user_id for row in step.team}
            took = step.assignee_id == person.id or step.finished_by == person.id
            if step.status == "done" and took:
                rows.append(
                    _row_from_step(
                        order, step, current=current_step, position=positions.get(step.id)
                    )
                )
                continue
            if not on_team and not took:
                continue
            if step.status in {"skipped"}:
                continue
            if step.status == "done":
                continue
            rows.append(
                _row_from_step(order, step, current=current_step, position=positions.get(step.id))
            )
    rows.sort(key=lambda row: (row.position is None, row.position or 0, row.order_id, row.step_no))
    queue_rows = [
        row
        for row in rows
        if row.launched
        and row.order_status == "in_progress"
        and row.step_status in {"assigned", "queued"}
        and row.current_step_no == row.step_no
        and row.taken_by_id is None
    ]
    minutes = sum((row.planned_minutes or row.norm_minutes) for row in queue_rows)
    can_undo = await has_undo(session, current.id)
    return OperatorQueueOut(
        executor=_executor_out(person, busy, sorted(capable)),
        rows=rows,
        queue_count=len(queue_rows),
        queue_minutes=Decimal(minutes),
        can_undo=can_undo,
    )


@router.get("/api/operator/queue", response_model=OperatorQueueOut)
async def read_operator_queue(
    executor_id: int,
    session: AsyncSession = Depends(get_session),
    current: User = Depends(require_route("operator.queue")),
) -> OperatorQueueOut:
    await lock_dispatch(session)
    payload = await _operator_queue(session, current, executor_id)
    await session.commit()
    return payload


@router.put("/api/operator/queue/order", response_model=OperatorQueueOut)
async def save_operator_queue_order(
    payload: OperatorQueueOrderIn,
    session: AsyncSession = Depends(get_session),
    current: User = Depends(require_route("operator.queue.order")),
) -> OperatorQueueOut:
    await lock_dispatch(session)
    person = await session.scalar(
        select(User).options(selectinload(User.role)).where(User.id == payload.executor_id)
    )
    if person is None or person.role.code != "executor":
        raise HTTPException(status_code=404, detail="Такого виконавця немає.")
    if len(payload.step_ids) != len(set(payload.step_ids)):
        raise HTTPException(status_code=422, detail="Операції черги не повинні повторюватися.")
    visible = await _operator_queue(session, current, payload.executor_id)
    allowed = {row.step_id for row in visible.rows}
    if any(step_id not in allowed for step_id in payload.step_ids):
        raise HTTPException(
            status_code=422,
            detail="У черзі є операція, якої немає в цього виконавця.",
        )
    existing = list(
        await session.scalars(
            select(ExecutorQueueItem).where(ExecutorQueueItem.user_id == payload.executor_id)
        )
    )
    if allows(current.role.code, "operator.undo"):
        await push_queue_undo(session, current, payload.executor_id, existing)
    for item in existing:
        await session.delete(item)
    await session.flush()
    for index, step_id in enumerate(payload.step_ids):
        session.add(
            ExecutorQueueItem(user_id=payload.executor_id, step_id=step_id, position=index)
        )
    await session.flush()
    if allows(current.role.code, "operator.undo"):
        await seal_queue_undo(session, current, payload.executor_id)
    await session.commit()
    await lock_dispatch(session)
    visible = await _operator_queue(session, current, payload.executor_id)
    await session.commit()
    return visible


@router.post("/api/operator/undo")
async def undo_operator_action(
    session: AsyncSession = Depends(get_session),
    current: User = Depends(require_route("operator.undo")),
) -> dict[str, bool]:
    await lock_dispatch(session)
    restored = await pop_undo(session, current)
    if not restored:
        raise HTTPException(status_code=422, detail="Немає дії для скасування.")
    await session.commit()
    return {"ok": True}
