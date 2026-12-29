"""Спільна відповідь на однакові запити, які сторінки повторюють щопівхвилини.

Прогноз однаковий для всіх, тож рахується раз на кілька секунд, а не на кожного, хто дивиться.
Будь-який запис у базу одразу робить його застарілим, а відкриті сторінки отримують сигнал
(`live.py`). Пам'ять своя в кожного процесу сервера:
якби їх стало кілька, чужу зміну було б видно щонайбільше за FRESH.
"""

from __future__ import annotations

import asyncio
from collections.abc import Awaitable, Callable
from datetime import datetime, timedelta

from sqlalchemy import event
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import ORMExecuteState, Session

from app import clock, live
from app.db import Session as NewSession

FRESH = timedelta(seconds=10)
_WROTE = "shared_wrote"
_values: dict[str, tuple[datetime, object]] = {}
_building: dict[str, tuple[int, asyncio.Task]] = {}
_version = 0


def forget() -> None:
    global _version
    _version += 1
    _values.clear()


@event.listens_for(Session, "after_flush")
def _after_flush(session: Session, _context: object) -> None:
    tables = session.info.setdefault(_WROTE, set())
    for row in (*session.new, *session.dirty, *session.deleted):
        tables.add(row.__tablename__)


@event.listens_for(Session, "do_orm_execute")
def _on_execute(state: ORMExecuteState) -> None:
    if state.is_insert or state.is_update or state.is_delete:
        state.session.info.setdefault(_WROTE, set()).add(state.statement.table.name)


@event.listens_for(Session, "after_commit")
def _after_commit(session: Session) -> None:
    tables = session.info.pop(_WROTE, None)
    if tables is not None:
        forget()
        live.publish(tables)


@event.listens_for(Session, "after_rollback")
def _after_rollback(session: Session) -> None:
    session.info.pop(_WROTE, None)


async def _build(key: str, build: Callable[[AsyncSession], Awaitable[object]]) -> object:
    now, version = clock.now(), _version
    async with NewSession() as session:
        value = await build(session)
    # Якщо тим часом хтось записав зміни, результат уже міг застаріти.
    if version == _version:
        _values[key] = (now, value)
    return value


def _finished(key: str, task: asyncio.Task) -> None:
    if _building.get(key, (0, None))[1] is task:
        del _building[key]
    if not task.cancelled():
        # Якщо всі, хто чекав, уже пішли, помилку ніхто не прочитає.
        task.exception()


async def shared[T](
    key: str, session: AsyncSession, build: Callable[[AsyncSession], Awaitable[T]]
) -> T:
    """Лише для читання: у транзакції, яка вже щось змінила, рахуйте напряму.

    Після сигналу про зміну всі сторінки питають водночас, тому рахує один, а решта чекає.
    Сесія в розрахунку своя: той, хто почав, може піти раніше за інших.
    """
    known = _values.get(key)
    if known is not None and abs(clock.now() - known[0]) < FRESH:
        return known[1]  # type: ignore[return-value]
    # Ті, хто чекає, не мають тримати з'єднань із базою: інакше розрахунку його не вистачить.
    await session.commit()
    version, task = _building.get(key, (None, None))
    # Розрахунок, початий до останнього запису, вже міг його не побачити.
    if task is None or version != _version or task.get_loop() is not asyncio.get_running_loop():
        task = asyncio.create_task(_build(key, build))
        _building[key] = (_version, task)
        task.add_done_callback(lambda done: _finished(key, done))
    return await asyncio.shield(task)  # type: ignore[return-value]
