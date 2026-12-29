"""Черга виконавця: що робити зараз, що далі і чого поки не можна."""

from __future__ import annotations

from datetime import timedelta

from fastapi import APIRouter, Depends
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app import clock
from app.auth import get_session, require_route
from app.forecast import Forecast, build_forecast, rank, seconds_left
from app.models import Order, OrderStep, User
from app.orders import _person_name
from app.schemas import PerformerDoneOut, PerformerQueueOut, PerformerTaskOut
from app.scrap_log import recorded
from app.shared import shared
from app.shopcal import at_minute, shop_day
from app.stepclock import STOP_LABEL, current_stop

router = APIRouter()
SOON = timedelta(minutes=30)


def _blocked(order: Order, step: OrderStep) -> str | None:
    """Чому операцію зараз не можна робити; None — можна."""
    if order.status == "paused":
        return "Наряд на паузі"
    if step.broken:
        stop = current_stop(step)
        return STOP_LABEL[stop.reason] if stop is not None else "Операцію зупинено"
    if step.status not in {"assigned", "in_progress"}:
        previous = [
            row
            for row in order.steps
            if row.step_no < step.step_no and row.status not in {"done", "skipped"}
        ]
        if not previous:
            return "Ще не відкрито"
        current = min(previous, key=lambda row: row.step_no)
        who = f", {_person_name(current.assignee)}" if current.assignee is not None else ""
        return f"Чекає: {current.operation_name}{who}"
    return None


def _task(
    order: Order, step: OrderStep, forecast: Forecast, blocked: str | None = None
) -> PerformerTaskOut:
    start, end = forecast.steps.get(step.id, (None, None))
    stop = current_stop(step)
    return PerformerTaskOut(
        step_id=step.id,
        order_id=order.id,
        order_number=order.number,
        part_code=order.part.code,
        part_name=order.part.name,
        project=order.project or "",
        hot=bool(order.hot),
        step_no=step.step_no,
        operation_name=step.operation_name,
        qty_in=step.qty_in,
        planned_minutes=step.planned_minutes,
        spent_minutes=int(step.spent_minutes or 0),
        clock_started_at=step.clock_started_at,
        status=step.status,  # type: ignore[arg-type]
        started=step.started_at is not None,
        broken=bool(step.broken),
        scrap_recorded=recorded(step),
        stop_reason=stop.reason if step.broken and stop is not None else None,
        blocked=blocked,
        start_at=start,
        end_at=end,
    )


def _soon_urgent(
    forecast: Forecast, ready: list[tuple[Order, OrderStep]], waiting: list[tuple[Order, OrderStep]]
) -> tuple[int, str]:
    """Яку з готових узяти, якщо термінова ось-ось звільниться, і підказка про це."""
    coming = []
    for order, step in waiting:
        if not order.hot or order.status != "in_progress":
            continue
        previous = [row.id for row in order.steps if row.step_no < step.step_no]
        ends = [forecast.steps[row_id][1] for row_id in previous if row_id in forecast.steps]
        if ends and max(ends) <= forecast.now + SOON:
            coming.append((max(ends), order))
    if not coming or not ready or ready[0][0].hot:
        return 0, ""
    free_at, urgent = min(coming, key=lambda row: (row[0], row[1].id))
    gap = max(0.0, (free_at - forecast.now).total_seconds())
    name = f"{urgent.number} {urgent.part.name}"
    if seconds_left(ready[0][1], forecast.now) <= gap:
        return 0, ""
    for index, (_order, step) in enumerate(ready):
        if step.planned_minutes and seconds_left(step, forecast.now) <= gap:
            return index, f"Скоро звільниться термінова {name}, тому спершу коротша робота."
    return 0, f"Скоро звільниться термінова {name}. Уточніть у майстра, чи починати довгу роботу."


async def _done_today(session: AsyncSession, person: User) -> list[PerformerDoneOut]:
    rows = await session.scalars(
        select(OrderStep)
        .options(selectinload(OrderStep.order).selectinload(Order.part))
        .where(
            OrderStep.assignee_id == person.id,
            OrderStep.status == "done",
            OrderStep.finished_at >= at_minute(shop_day(clock.now()), 0),
        )
        .order_by(OrderStep.finished_at.desc(), OrderStep.id.desc())
    )
    return [
        PerformerDoneOut(
            step_id=step.id,
            order_number=step.order.number,
            part_code=step.order.part.code,
            part_name=step.order.part.name,
            operation_name=step.operation_name,
            qty_good=step.qty_good or 0,
            qty_scrap=step.qty_scrap or 0,
        )
        for step in rows
    ]


async def performer_queue(
    session: AsyncSession, person: User, *, fresh: bool = False
) -> PerformerQueueOut:
    """`fresh` — для запиту, який сам змінює дані: спільний прогноз йому не підходить."""
    if fresh:
        forecast = await build_forecast(session)
    else:
        forecast = await shared("forecast", lambda: build_forecast(session))
    now = clock.now()
    kind = forecast.calendar.kind_at(person.id, now)
    result = PerformerQueueOut(
        time_kind=kind,  # type: ignore[arg-type]
        time_until=None if kind == "work" else forecast.calendar.next_work(person.id, now),
    )
    ready, waiting = [], []
    for plan in forecast.orders.values():
        for step in plan.order.steps:
            if step.assignee_id != person.id or step.status in {"done", "skipped"}:
                continue
            blocked = _blocked(plan.order, step)
            if step.status == "in_progress" and blocked is None:
                result.now = _task(plan.order, step, forecast)
            elif blocked is None:
                ready.append((plan.order, step))
            else:
                waiting.append((plan.order, step))

    def place(row: tuple[Order, OrderStep]) -> tuple:
        order, step = row
        return rank(order, step, forecast.positions.get((person.id, step.id)))

    ready.sort(key=place)
    waiting.sort(key=place)
    if ready:
        index, result.hint = _soon_urgent(forecast, ready, waiting)
        ready.insert(0, ready.pop(index))
        result.next = _task(*ready[0], forecast)
    result.later = [_task(order, step, forecast) for order, step in ready[1:]]
    result.blocked = [
        _task(order, step, forecast, _blocked(order, step)) for order, step in waiting
    ]
    return result


@router.get("/api/me/queue", response_model=PerformerQueueOut)
async def my_queue(
    session: AsyncSession = Depends(get_session),
    current: User = Depends(require_route("order_steps.mine")),
) -> PerformerQueueOut:
    result = await performer_queue(session, current)
    result.done_today = await _done_today(session, current)
    return result
