"""Записи браку операції: скільки, чому і чи вирішив майстер, що з ним робити."""

from __future__ import annotations

from datetime import datetime

from fastapi import HTTPException

from app.models import OrderScrap, OrderStep


def recorded(step: OrderStep) -> int:
    """Скільки браку записано, також поки операція ще в роботі."""
    return sum(row.qty for row in step.scraps)


def scrap_of(step: OrderStep) -> int:
    return recorded(step) if step.qty_scrap is None else step.qty_scrap


def add_scrap(step: OrderStep, qty: int, reason: str, actor_id: int, now: datetime) -> OrderScrap:
    row = OrderScrap(
        qty=qty,
        reason=reason,
        created_by=actor_id,
        created_at=now,
        rework_qty=0,
        replace_qty=0,
        writeoff_qty=0,
    )
    step.scraps.append(row)
    return row


def reasons_text(step: OrderStep) -> str:
    return ", ".join(dict.fromkeys(row.reason for row in step.scraps))[:500]


def correct_scrap(step: OrderStep, qty: int, reason: str, actor_id: int, now: datetime) -> None:
    """Виправлення закритої операції. Те, що майстер уже вирішив, не змінюється."""
    change = qty - (step.qty_scrap or 0)
    waiting = [row for row in step.scraps if row.decided_at is None]
    if change > 0:
        add_scrap(step, change, reason, actor_id, now)
        return
    if change == 0:
        if not step.scraps or reason in {"", step.scrap_note, reasons_text(step)}:
            return
        if len(step.scraps) != 1 or not waiting:
            raise HTTPException(
                status_code=422,
                detail="Причину тут не змінити: брак має кілька записів або рішення майстра.",
            )
        waiting[0].reason = reason
        return
    extra = -change
    # Брак, записаний до появи рішень, окремих рядків не має.
    if sum(row.qty for row in waiting) < extra and len(waiting) != len(step.scraps):
        raise HTTPException(
            status_code=422,
            detail="За цим браком уже є рішення майстра. Спершу його треба скасувати.",
        )
    for row in reversed(waiting):
        taken = min(extra, row.qty)
        extra -= taken
        if taken == row.qty:
            step.scraps.remove(row)
        else:
            row.qty -= taken
        if not extra:
            return
