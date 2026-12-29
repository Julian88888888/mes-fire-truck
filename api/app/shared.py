"""Спільна відповідь на однакові запити, які сторінки повторюють щопівхвилини.

Прогноз однаковий для всіх, тож рахується раз на кілька секунд, а не на кожного, хто дивиться.
Будь-який запис у базу одразу робить його застарілим. Пам'ять своя в кожного процесу сервера:
якби їх стало кілька, чужу зміну було б видно щонайбільше за FRESH.
"""

from __future__ import annotations

from collections.abc import Awaitable, Callable
from datetime import datetime, timedelta

from sqlalchemy import event
from sqlalchemy.orm import ORMExecuteState, Session

from app import clock

FRESH = timedelta(seconds=10)
_WROTE = "shared_wrote"
_values: dict[str, tuple[datetime, object]] = {}
_version = 0


def forget() -> None:
    global _version
    _version += 1
    _values.clear()


@event.listens_for(Session, "after_flush")
def _after_flush(session: Session, _context: object) -> None:
    session.info[_WROTE] = True


@event.listens_for(Session, "do_orm_execute")
def _on_execute(state: ORMExecuteState) -> None:
    if state.is_insert or state.is_update or state.is_delete:
        state.session.info[_WROTE] = True


@event.listens_for(Session, "after_commit")
def _after_commit(session: Session) -> None:
    if session.info.pop(_WROTE, False):
        forget()


@event.listens_for(Session, "after_rollback")
def _after_rollback(session: Session) -> None:
    session.info.pop(_WROTE, None)


async def shared[T](key: str, build: Callable[[], Awaitable[T]]) -> T:
    """Лише для читання: у транзакції, яка вже щось змінила, рахуйте напряму."""
    now = clock.now()
    known = _values.get(key)
    if known is not None and abs(now - known[0]) < FRESH:
        return known[1]  # type: ignore[return-value]
    version = _version
    value = await build()
    # Якщо тим часом хтось записав зміни, результат уже міг застаріти.
    if version == _version:
        _values[key] = (now, value)
    return value
