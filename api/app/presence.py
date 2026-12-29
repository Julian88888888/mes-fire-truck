"""Графіки, відсутності й додатковий час із бази та стан людини «зараз».

`users.absence` — похідне поле: його ставить лише `sync_presence` за записами
`absences`, а розподіл роботи читає готове значення.
"""

from __future__ import annotations

from datetime import date, datetime, time, timedelta

from sqlalchemy import or_, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.dispatch import PRESENT
from app.models import (
    AuditEvent,
    Order,
    OrderStep,
    User,
)
from app.orders import SHOP_TZ, freeze_clock, lock_dispatch, redispatch, start_clock
from app.shopcal import LOOK_BACK_DAYS, Calendar, load_calendar, shop_now
from app.stepclock import settle_clocks


async def recent_calendar(
    session: AsyncSession, now: datetime, user_ids: set[int] | None = None
) -> Calendar:
    return await load_calendar(
        session,
        now.date() - timedelta(days=LOOK_BACK_DAYS),
        now.date(),
        user_ids=user_ids,
        with_extra=False,
    )


async def absence_details(
    session: AsyncSession, users: list[User]
) -> dict[int, tuple[date | None, time | None]]:
    """До якого дня або о котрій: для підпису «Відпустка до …», «З 14:00»."""
    away = {user.id for user in users if user.absence != PRESENT}
    if not away:
        return {}
    now = shop_now()
    calendar = await recent_calendar(session, now, away)
    result: dict[int, tuple[date | None, time | None]] = {}
    for user_id in away:
        state, row = calendar.state(user_id, now)
        if row is None:
            continue
        clock = {"coming": row.time_to, "left": row.time_from}.get(state)
        result[user_id] = (row.date_to, clock)
    return result


async def sync_presence(session: AsyncSession, now: datetime | None = None) -> bool:
    """Підганяє `users.absence` під дати й години; роботу перерозподіляє лише при змінах."""
    await lock_dispatch(session)
    await session.flush()
    moment = now or shop_now()
    calendar = await recent_calendar(session, moment)
    changed: dict[int, str] = {}
    for user in await session.scalars(select(User)):
        state = calendar.state(user.id, moment)[0] if user.status == "active" else PRESENT
        if user.absence != state:
            user.absence = state
            changed[user.id] = state
    if not changed:
        return False
    await session.flush()
    steps = await session.scalars(
        select(OrderStep)
        .join(Order, Order.id == OrderStep.order_id)
        .options(selectinload(OrderStep.assignee))
        .where(
            Order.status == "in_progress",
            OrderStep.status == "in_progress",
            OrderStep.broken.is_(False),
            OrderStep.assignee_id.in_(changed),
        )
    )
    for step in steps:
        if changed[step.assignee_id] == PRESENT:
            start_clock(step)
        else:
            freeze_clock(step)
    await session.flush()
    await redispatch(session)
    await settle_clocks(session)
    return True


async def employment(session: AsyncSession, users: list[User]) -> dict[int, list[tuple[date, bool]]]:
    """Коли людину додали, вимкнули й увімкнули — за журналом.

    Без запису про створення вважаємо, що людина працювала завжди.
    """
    marks: dict[int, list[tuple[date, bool]]] = {user.id: [] for user in users}
    events = await session.scalars(
        select(AuditEvent)
        .where(AuditEvent.entity_type == "user", AuditEvent.entity_id.in_(marks))
        .where(
            or_(
                AuditEvent.action == "created",
                (AuditEvent.action == "updated") & (AuditEvent.field == "status"),
            )
        )
        .order_by(AuditEvent.created_at, AuditEvent.id)
    )
    for event in events:
        day = event.created_at.astimezone(SHOP_TZ).date()
        if event.action == "created":
            marks[event.entity_id] = [(date.min, False), (day, True)]
        elif event.new_value == "disabled":
            # День вимкнення ще рахуємо.
            marks[event.entity_id].append((day + timedelta(days=1), False))
        else:
            marks[event.entity_id].append((day, True))
    for user in users:
        # Створену одразу вимкненою людину в табель не рахуємо.
        if user.status == "disabled" and not any(not on for day, on in marks[user.id] if day != date.min):
            marks[user.id] = [(date.min, False)]
        elif not marks[user.id]:
            marks[user.id] = [(date.min, True)]
    return marks


def employed_on(marks: list[tuple[date, bool]], day: date) -> bool:
    state = marks[0][1] if marks[0][0] == date.min else True
    for start, value in marks:
        if start <= day:
            state = value
    return state
