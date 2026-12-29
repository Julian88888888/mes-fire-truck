"""Зупинки, які чекають механіка або майстра: від кого, причина й «Усунено»."""

from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import or_, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app import clock
from app.audit import record_audit
from app.auth import get_session, require_route
from app.models import Order, OrderStep, OrderStepStop, User
from app.orders import _maybe_undo, _person_name, _resume, _seal_undo, lock_dispatch
from app.schemas import StopOut, StopReasonIn
from app.stepclock import BLOCKERS, STOP_LABEL, UNKNOWN

router = APIRouter()

# Виконавець міг продовжити роботу сам, але причину все одно треба записати.
_NEEDS_ATTENTION = or_(
    OrderStepStop.ended_at.is_(None) & OrderStepStop.reason.in_(BLOCKERS),
    OrderStepStop.reason == UNKNOWN,
)


@router.get("/api/stops", response_model=list[StopOut])
async def list_stops(
    session: AsyncSession = Depends(get_session),
    _user: User = Depends(require_route("stops.list")),
) -> list[StopOut]:
    rows = await session.execute(
        select(OrderStepStop, OrderStep, Order, User)
        .join(OrderStep, OrderStep.id == OrderStepStop.step_id)
        .join(Order, Order.id == OrderStep.order_id)
        .outerjoin(User, User.id == OrderStepStop.stopped_by)
        .options(selectinload(Order.part))
        .where(_NEEDS_ATTENTION, Order.status != "cancelled")
        .order_by(
            OrderStepStop.ended_at.is_not(None),
            Order.hot.desc(),
            OrderStepStop.started_at,
            OrderStepStop.id,
        )
    )
    return [
        StopOut(
            id=stop.id,
            step_id=step.id,
            order_number=order.number,
            part_code=order.part.code,
            part_name=order.part.name,
            hot=bool(order.hot),
            step_no=step.step_no,
            operation_name=step.operation_name,
            reason=stop.reason,  # type: ignore[arg-type]
            note=stop.note,
            who=_person_name(user),
            started_at=stop.started_at,
            ended_at=stop.ended_at,
        )
        for stop, step, order, user in rows
    ]


async def _stop_or_404(session: AsyncSession, stop_id: int) -> tuple[OrderStepStop, OrderStep]:
    row = (
        await session.execute(
            select(OrderStepStop, OrderStep)
            .join(OrderStep, OrderStep.id == OrderStepStop.step_id)
            .where(OrderStepStop.id == stop_id, _NEEDS_ATTENTION)
        )
    ).first()
    if row is None:
        raise HTTPException(status_code=404, detail="Цю зупинку вже закрито.")
    return row[0], row[1]


@router.put("/api/stops/{stop_id}/reason", status_code=204)
async def write_reason(
    stop_id: int,
    payload: StopReasonIn,
    session: AsyncSession = Depends(get_session),
    current: User = Depends(require_route("stops.fix")),
) -> None:
    note = payload.note.strip()
    if payload.reason == "other" and not note:
        raise HTTPException(status_code=422, detail="Напишіть, що сталося.")
    await lock_dispatch(session)
    stop, step = await _stop_or_404(session, stop_id)
    await _maybe_undo(session, current, "reason", step.order_id)
    old = _reason_text(stop)
    stop.reason = payload.reason
    stop.note = note
    stop.reason_by = current.id
    stop.reason_at = clock.now()
    record_audit(
        session,
        actor_id=current.id,
        entity_type="order",
        entity_id=step.order_id,
        action="updated",
        field="stop_reason",
        old_value=f"{step.step_no} · {old}",
        new_value=f"{step.step_no} · {_reason_text(stop)}",
    )
    await _seal_undo(session, current, step.order_id)
    await session.commit()


def _reason_text(stop: OrderStepStop) -> str:
    return ": ".join(part for part in (STOP_LABEL[stop.reason], stop.note) if part)


@router.post("/api/stops/{stop_id}/fix", status_code=204)
async def fix_stop(
    stop_id: int,
    session: AsyncSession = Depends(get_session),
    current: User = Depends(require_route("stops.fix")),
) -> None:
    await lock_dispatch(session)
    stop, step = await _stop_or_404(session, stop_id)
    if stop.ended_at is not None:
        raise HTTPException(status_code=422, detail="Операція вже працює. Запишіть лише причину.")
    if stop.reason == UNKNOWN:
        raise HTTPException(status_code=422, detail="Спершу вкажіть причину.")
    await _resume(session, step.id, current, own=False)
