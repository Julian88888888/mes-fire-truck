"""Лічильник операції та її зупинки.

`spent_*` — уже зарахований робочий час. `clock_started_at` — від якого моменту рахувати далі;
якщо він у майбутньому, зараз перерва чи ніч, і час піде сам. None — час стоїть, доки операцію
не продовжать.
"""

from __future__ import annotations

from collections.abc import Iterable
from datetime import date, datetime, timedelta

from sqlalchemy import or_, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app import clock
from app.dispatch import PRESENT
from app.models import Order, OrderStep, OrderStepStop
from app.shopcal import Calendar, at_minute, load_calendar, shop_day
from app.worktime import DAY_END

RELEASED = "released"
# Виконавець зупинив роботу, а причину ще ніхто не записав.
UNKNOWN = "unknown"
# Перешкода самої роботи: зі зміною людини вона не зникає.
BLOCKERS = ("breakdown", "no_material", "no_tool", "drawing", "other", UNKNOWN)
STOP_LABEL = {
    "breakdown": "Поломка",
    "no_material": "Немає матеріалу",
    "no_tool": "Немає інструмента",
    "drawing": "Питання до креслення",
    "other": "Інше",
    UNKNOWN: "Зупинка",
    "pause": "Наряд на паузі",
    "urgent": "Термінова деталь",
    RELEASED: "Знято з роботи",
}
SETTLE_AHEAD = timedelta(days=21)


def clock_seconds(step: OrderStep, now: datetime) -> int:
    """Увесь зарахований час разом із тим, що накопичилося від останнього перерахунку."""
    spent = (step.spent_minutes or 0) * 60
    rest = step.spent_seconds or 0
    if step.clock_started_at is None:
        return spent + rest
    return spent + max(rest, int((now - step.clock_started_at).total_seconds()))


def _put_seconds(step: OrderStep, seconds: int) -> None:
    step.spent_minutes, step.spent_seconds = divmod(max(0, seconds), 60)


def freeze_clock(step: OrderStep, now: datetime | None = None) -> None:
    if step.clock_started_at is None:
        return
    _put_seconds(step, clock_seconds(step, now or clock.now()))
    step.clock_started_at = None


def start_clock(step: OrderStep, now: datetime | None = None) -> None:
    if step.clock_started_at is not None:
        return
    # Поки людини немає на місці, час операції стоїть; його запустить sync_presence.
    if step.assignee is not None and step.assignee.absence != PRESENT:
        return
    moment = now or clock.now()
    step.clock_started_at = moment - timedelta(seconds=step.spent_seconds or 0)


def settle_step(calendar: Calendar, step: OrderStep, now: datetime) -> None:
    """Лишає в лічильнику тільки робочий час виконавця."""
    if step.clock_started_at is None:
        return
    since = step.clock_started_at + timedelta(seconds=step.spent_seconds or 0)
    resume = calendar.next_work(step.assignee_id, now)
    if since <= now:
        worked = calendar.work_seconds(step.assignee_id, since, now)
        if resume == now and worked >= int((now - since).total_seconds()):
            return
        _put_seconds(step, (step.spent_minutes or 0) * 60 + (step.spent_seconds or 0) + worked)
    anchor = None if resume is None else resume - timedelta(seconds=step.spent_seconds or 0)
    if step.clock_started_at != anchor:
        step.clock_started_at = anchor


async def settle_clocks(session: AsyncSession) -> None:
    """Викликається під блокуванням розподілу: перед кожною зміною й раз на хвилину."""
    await session.flush()
    steps = list(
        await session.scalars(
            select(OrderStep)
            .join(Order, Order.id == OrderStep.order_id)
            .options(selectinload(OrderStep.assignee))
            .where(
                Order.status == "in_progress",
                OrderStep.status == "in_progress",
                or_(OrderStep.clock_started_at.is_not(None), OrderStep.broken.is_(False)),
            )
        )
    )
    now = clock.now()
    for step in steps:
        # Лічильник міг стати, бо робочого часу попереду не було; тепер він міг з'явитися.
        start_clock(step, now)
    steps = [step for step in steps if step.clock_started_at is not None]
    if not steps:
        return
    first = min(now, *(step.clock_started_at for step in steps))
    calendar = await load_calendar(
        session,
        shop_day(first),
        shop_day(now + SETTLE_AHEAD),
        user_ids={step.assignee_id for step in steps if step.assignee_id is not None},
    )
    for step in steps:
        settle_step(calendar, step, now)
    await session.flush()


# --- Зупинки ----------------------------------------------------------------------


def current_stop(step: OrderStep) -> OrderStepStop | None:
    return next((row for row in step.stops if row.ended_at is None), None)


def close_stop(step: OrderStep, now: datetime, reasons: Iterable[str] | None = None) -> None:
    row = current_stop(step)
    if row is not None and (reasons is None or row.reason in reasons):
        row.ended_at = max(now, row.started_at)


async def open_stop(
    session: AsyncSession, step: OrderStep, reason: str, now: datetime, actor_id: int | None = None
) -> None:
    """Нова причина закриває попередню."""
    if current_stop(step) is not None:
        close_stop(step, now)
        # У базі відкрита зупинка одна, тому закриття має записатися першим.
        await session.flush()
    step.stops.append(OrderStepStop(reason=reason, started_at=now, stopped_by=actor_id))


async def drop_work(
    session: AsyncSession, step: OrderStep, now: datetime, *, new_person: bool = False
) -> bool:
    """Операцію зняли з роботи: час зберігається, а далі вона знову чекає в черзі.

    Якщо змінюється лише людина, пауза й перешкода лишаються. True — нова людина теж не може
    почати: після призначення операцію треба знову позначити зупиненою через `keep_blocked`.
    """
    freeze_clock(step, now)
    step.status = "assigned"
    step.started_at = None
    step.broken = False
    stop = current_stop(step)
    if new_person and stop is not None and stop.reason in (*BLOCKERS, "pause"):
        return stop.reason in BLOCKERS
    await open_stop(session, step, RELEASED, now)
    return False


def keep_blocked(step: OrderStep) -> None:
    """Перешкода лишилася, але нова людина операцію ще не починала."""
    step.status = "in_progress"
    step.broken = True


async def credit_day(
    session: AsyncSession, user_id: int, day: date, before: Calendar, after: Calendar
) -> None:
    """Погоджений чи змінений додатковий час за минулі години потрапляє і в операції людини."""
    now = clock.now()
    start, end = at_minute(day, 0), min(at_minute(day, DAY_END), now)
    if start >= end:
        return
    steps = await session.scalars(
        select(OrderStep).where(
            OrderStep.assignee_id == user_id,
            OrderStep.status.in_(("assigned", "in_progress", "done")),
            OrderStep.started_at < end,
            or_(OrderStep.finished_at.is_(None), OrderStep.finished_at > start),
        )
    )
    for step in steps:
        parts = [(max(start, step.started_at), min(end, step.finished_at or end))]
        for stop in step.stops:
            cut = (stop.started_at, stop.ended_at or now)
            parts = [
                piece
                for left, right in parts
                for piece in ((left, min(right, cut[0])), (max(left, cut[1]), right))
                if piece[0] < piece[1]
            ]
        change = sum(
            after.work_seconds(user_id, left, right) - before.work_seconds(user_id, left, right)
            for left, right in parts
        )
        if not change:
            continue
        running = step.clock_started_at is not None
        freeze_clock(step, now)
        _put_seconds(step, clock_seconds(step, now) + change)
        if running:
            step.clock_started_at = now - timedelta(seconds=step.spent_seconds or 0)
