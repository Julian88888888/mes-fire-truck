"""Сигнал відкритим сторінкам «дані змінилися», щоб вони самі взяли свіжі.

У сигналі лише назви розділів: самі дані сторінка бере звичайним запитом, зі своїми правами.
Підписники живуть у пам'яті процесу. Якщо процесів сервера стане кілька, сигнал треба буде
передавати між ними (наприклад, через LISTEN/NOTIFY), а поки виручають таймери сторінок.
"""

from __future__ import annotations

import asyncio
from collections.abc import AsyncIterator, Iterable

from fastapi import APIRouter, Header, HTTPException
from fastapi.responses import StreamingResponse
from sqlalchemy.exc import SQLAlchemyError

from app.auth import require_user
from app.db import Session

router = APIRouter()

# Проксі закриває мовчазне з'єднання за хвилину; заразом перевіряємо, чи людину не вимкнули.
PING_SECONDS = 20.0
# Кілька змін поспіль ідуть одним сигналом.
GATHER_SECONDS = 0.3

TOPICS = ("orders", "people", "catalog", "timesheet")
_TABLES: dict[str, str | None] = {
    # Історія завжди пишеться разом зі зміною, про яку розповідає.
    "audit_events": None,
    "orders": "orders",
    "projects": "orders",
    "order_steps": "orders",
    "order_step_assignees": "orders",
    "order_step_exclusions": "orders",
    "order_step_stops": "orders",
    "order_scraps": "orders",
    "executor_queue_items": "orders",
    "operator_undo": "orders",
    "roles": "people",
    "professions": "people",
    "sections": "people",
    "section_masters": "people",
    "users": "people",
    "user_operations": "people",
    "operations": "catalog",
    "parts": "catalog",
    "part_route_steps": "catalog",
    "parts_import_runs": "catalog",
    "work_schedules": "timesheet",
    "work_schedule_versions": "timesheet",
    "work_schedule_breaks": "timesheet",
    "user_schedules": "timesheet",
    "absences": "timesheet",
    "extra_work": "timesheet",
}


class Subscriber:
    def __init__(self) -> None:
        self.topics: set[str] = set()
        self.changed = asyncio.Event()


_subscribers: set[Subscriber] = set()


def publish(tables: Iterable[str]) -> None:
    """Викликається після коміту, у потоці циклу подій."""
    topics: set[str] = set()
    for table in tables:
        # Нова таблиця, про яку тут забули, оновить усе: зайвий запит кращий за старі дані.
        topic = _TABLES.get(table, "*")
        if topic == "*":
            topics.update(TOPICS)
        elif topic is not None:
            topics.add(topic)
    if not topics:
        return
    for subscriber in _subscribers:
        subscriber.topics |= topics
        subscriber.changed.set()


async def _allowed(authorization: str | None) -> None:
    # Сесію закриваємо одразу: з'єднання зі сторінкою живе годинами й не має тримати базу.
    async with Session() as session:
        await require_user(authorization, session)


async def _stream(authorization: str | None) -> AsyncIterator[str]:
    loop = asyncio.get_running_loop()
    subscriber = Subscriber()
    _subscribers.add(subscriber)
    try:
        yield ": ok\n\n"
        check_at = loop.time() + PING_SECONDS
        while True:
            try:
                async with asyncio.timeout_at(check_at):
                    await subscriber.changed.wait()
                    await asyncio.sleep(GATHER_SECONDS)
            except TimeoutError:
                try:
                    await _allowed(authorization)
                except (HTTPException, SQLAlchemyError, OSError):
                    return
                check_at = loop.time() + PING_SECONDS
                yield ": ping\n\n"
                continue
            topics = ",".join(sorted(subscriber.topics))
            subscriber.topics.clear()
            subscriber.changed.clear()
            yield f"data: {topics}\n\n"
    finally:
        _subscribers.discard(subscriber)


@router.get("/api/events", response_class=StreamingResponse)
async def events(authorization: str | None = Header(default=None)) -> StreamingResponse:
    """Назви розділів, де щойно щось змінилося. Доступно кожному, хто увійшов."""
    await _allowed(authorization)
    return StreamingResponse(
        _stream(authorization),
        media_type="text/event-stream",
        # Без другого заголовка nginx збирає відповідь у буфер і нічого не віддає.
        headers={"Cache-Control": "no-store", "X-Accel-Buffering": "no"},
    )
