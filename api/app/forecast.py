"""Прогноз: хто й коли виконає кожну операцію та коли буде готовий наряд.

Черга програється наперед. Щойно людина вільна, вона бере найважливішу з уже доступних
операцій; час іде лише за її календарем. Нічого не зберігається, крім запису про зсув дати.
"""

from __future__ import annotations

import heapq
from dataclasses import dataclass, field
from datetime import UTC, date, datetime, timedelta

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app import clock
from app.audit import record_audit
from app.models import ExecutorQueueItem, Order, OrderStep, User
from app.shopcal import AHEAD_DAYS, Calendar, load_calendar, shop_day
from app.stepclock import clock_seconds, current_stop
from app.timesheet_schemas import ShiftOut

FAR = datetime.max.replace(tzinfo=UTC)
OPEN = ("waiting", "queued", "assigned", "in_progress")
SHIFT_FIELD = "ready_on"


@dataclass
class OrderPlan:
    order: Order
    ready_at: datetime | None = None
    problem: str | None = None
    approximate: bool = False


@dataclass
class Forecast:
    now: datetime
    calendar: Calendar
    positions: dict[tuple[int, int], int] = field(default_factory=dict)
    orders: dict[int, OrderPlan] = field(default_factory=dict)
    steps: dict[int, tuple[datetime, datetime]] = field(default_factory=dict)


class Planner:
    """Хто раніше закінчить, якщо отримає роботу з такою чергою."""

    def __init__(self, calendar: Calendar, now: datetime) -> None:
        self.calendar = calendar
        self.now = now

    def finish(self, person_id: int, minutes: float) -> tuple[datetime, float]:
        done = self.calendar.add_work(person_id, self.now, float(minutes) * 60)
        return done or FAR, float(minutes)


async def future_calendar(
    session: AsyncSession, now: datetime, *, back: datetime | None = None
) -> Calendar:
    return await load_calendar(
        session, shop_day(back or now), shop_day(now) + timedelta(days=AHEAD_DAYS)
    )


async def make_planner(session: AsyncSession) -> Planner:
    now = clock.now()
    return Planner(await future_calendar(session, now), now)


def seconds_left(step: OrderStep, now: datetime) -> float:
    planned = float(step.planned_minutes or 0) * 60
    return max(0.0, planned - clock_seconds(step, now))


def rank(order: Order, step: OrderStep, position: int | None) -> tuple:
    """Термінова → розпочата раніше → порядок майстра → раніше запущена."""
    return (
        not order.hot,
        step.started_at is None,
        position is None,
        position or 0,
        order.id,
        step.step_no,
    )


async def open_orders(session: AsyncSession) -> list[Order]:
    return list(
        await session.scalars(
            select(Order)
            .options(
                selectinload(Order.part),
                selectinload(Order.steps).selectinload(OrderStep.assignee),
            )
            .where(Order.status.in_(("in_progress", "paused")))
            .order_by(Order.id)
        )
    )


async def build_forecast(
    session: AsyncSession, orders: list[Order] | None = None, calendar: Calendar | None = None
) -> Forecast:
    now = clock.now()
    rows = await open_orders(session) if orders is None else orders
    result = Forecast(now, calendar or await future_calendar(session, now))
    result.positions = {
        (item.user_id, item.step_id): item.position
        for item in await session.scalars(select(ExecutorQueueItem))
    }
    _play(result, rows)
    return result


def _interrupted(step: OrderStep) -> bool:
    """Перервану заради термінової людина продовжить сама, тож дата в неї є."""
    stop = current_stop(step)
    return bool(step.broken) and stop is not None and stop.reason == "urgent"


def _play(result: Forecast, orders: list[Order]) -> None:
    now, calendar = result.now, result.calendar
    free: dict[int, datetime] = {}
    chains: dict[int, list[OrderStep]] = {}
    ready_from: dict[int, datetime] = {}
    heap: list[tuple[datetime, tuple, int]] = []

    def begin(user_id: int, order_id: int) -> datetime | None:
        return calendar.next_work(user_id, max(free.get(user_id, now), ready_from[order_id]))

    def offer(order_id: int) -> None:
        """Ставить наступну операцію наряду в загальну чергу або закриває прогноз наряду."""
        plan, chain = result.orders[order_id], chains[order_id]
        if not chain:
            plan.ready_at = ready_from[order_id]
            return
        step = chain[0]
        if step.assignee_id is None:
            plan.problem = "unassigned"
            return
        start = begin(step.assignee_id, order_id)
        if start is None:
            plan.problem = "away"
            return
        place = result.positions.get((step.assignee_id, step.id))
        heapq.heappush(heap, (start, rank(plan.order, step, place), order_id))

    def book(step: OrderStep, start: datetime) -> bool:
        plan = result.orders[step.order_id]
        plan.approximate = plan.approximate or not step.planned_minutes
        left = seconds_left(step, now)
        end = calendar.add_work(step.assignee_id, start, left) if left else start
        if end is None:
            plan.problem = "away"
            return False
        result.steps[step.id] = (start, end)
        ready_from[step.order_id] = end
        free[step.assignee_id] = max(end, free.get(step.assignee_id, now))
        chains[step.order_id].pop(0)
        return True

    running: list[int] = []
    for order in orders:
        plan = result.orders[order.id] = OrderPlan(order)
        ready_from[order.id] = now
        chain = chains[order.id] = sorted(
            (step for step in order.steps if step.status in OPEN), key=lambda row: row.step_no
        )
        if order.status == "paused":
            plan.problem = "paused"
        elif chain and _interrupted(chain[0]):
            running.append(order.id)
        elif chain and chain[0].broken:
            plan.problem = "stopped"
        elif chain and chain[0].status == "in_progress" and chain[0].assignee_id is not None:
            if book(chain[0], now):
                running.append(order.id)
        else:
            running.append(order.id)
    # Спершу зайнятий час усіх, хто вже працює, і лише потім черга.
    for order_id in running:
        offer(order_id)
    while heap:
        start, place, order_id = heapq.heappop(heap)
        step = chains[order_id][0]
        actual = begin(step.assignee_id, order_id)
        if actual is None:
            result.orders[order_id].problem = "away"
        elif actual > start:
            # Людину тим часом зайняли: повертаємо операцію в чергу з новим часом.
            heapq.heappush(heap, (actual, place, order_id))
        elif book(step, start):
            offer(order_id)


# --- Зсуви --------------------------------------------------------------------------


async def ready_days(session: AsyncSession) -> dict[int, tuple[Order, date | None]]:
    forecast = await build_forecast(session)
    return {
        order_id: (plan.order, None if plan.ready_at is None else shop_day(plan.ready_at))
        for order_id, plan in forecast.orders.items()
    }


def _text(day: date | None) -> str:
    return "без дати" if day is None else day.strftime("%d.%m.%Y")


async def note_shifts(
    session: AsyncSession,
    actor: User,
    before: dict[int, tuple[Order, date | None]],
    reason: str,
) -> list[ShiftOut]:
    """Порівнює дні готовності до й після зміни та пише різницю в історію нарядів."""
    await session.flush()
    result = []
    for order_id, (order, after) in (await ready_days(session)).items():
        if order_id not in before or before[order_id][1] == after:
            continue
        old = before[order_id][1]
        record_audit(
            session,
            actor_id=actor.id,
            entity_type="order",
            entity_id=order_id,
            action="updated",
            field=SHIFT_FIELD,
            old_value=_text(old),
            new_value=f"{_text(after)} · {reason}",
        )
        result.append(
            ShiftOut(
                order_id=order_id,
                order_number=order.number,
                part_name=order.part.name,
                before=old,
                after=after,
            )
        )
    return result
