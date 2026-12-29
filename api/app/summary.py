"""Підсумки цеху для «Огляду» і «Дільниць». Тут лише читання."""

from collections import Counter
from datetime import timedelta
from decimal import Decimal

from fastapi import APIRouter, Depends
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth import get_session, require_route
from app.dispatch import gets_work
from app.models import OrderStep, Role, Section, User
from app.orders import CAPACITY_MINUTES, open_minutes_by_person
from app.schemas import FinishedDayOut, SectionLoadOut
from app.shopcal import at_minute, shop_day, shop_now

router = APIRouter()

WEEK_DAYS = 7


@router.get("/api/summary/finished-steps", response_model=list[FinishedDayOut])
async def finished_steps(
    session: AsyncSession = Depends(get_session),
    _: User = Depends(require_route("summary.read")),
) -> list[FinishedDayOut]:
    """Закриті операції за сім днів цеху, сьогодні останнє. Автоматично закриті теж тут."""
    today = shop_now().date()
    days = [today - timedelta(days=back) for back in range(WEEK_DAYS - 1, -1, -1)]
    moments = await session.scalars(
        select(OrderStep.finished_at).where(
            OrderStep.status == "done", OrderStep.finished_at >= at_minute(days[0], 0)
        )
    )
    counts = Counter(shop_day(moment) for moment in moments)
    return [FinishedDayOut(day=day, count=counts[day]) for day in days]


@router.get("/api/summary/sections", response_model=list[SectionLoadOut])
async def sections_load(
    session: AsyncSession = Depends(get_session),
    _: User = Depends(require_route("summary.read")),
) -> list[SectionLoadOut]:
    """Відкриті хвилини виконавців на роботі проти їхнього спільного ліміту."""
    sections = await session.scalars(select(Section).order_by(func.lower(Section.name), Section.id))
    people = await session.execute(
        select(User.id, User.section_id, User.absence)
        .join(Role, Role.id == User.role_id)
        .where(
            Role.code == "executor",
            User.status == "active",
            User.section_id.is_not(None),
        )
    )
    loads = await open_minutes_by_person(session)
    on_duty: dict[int, list[int]] = {}
    for user_id, section_id, absence in people:
        if gets_work(absence):
            on_duty.setdefault(section_id, []).append(user_id)
    result = []
    for section in sections:
        ids = on_duty.get(section.id, [])
        result.append(
            SectionLoadOut(
                id=section.id,
                name=section.name,
                is_active=section.is_active,
                on_duty_count=len(ids),
                open_minutes=sum(
                    (loads[user_id][0] for user_id in ids if user_id in loads), Decimal("0")
                ),
                capacity_minutes=CAPACITY_MINUTES * len(ids),
            )
        )
    return result
