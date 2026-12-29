"""Брак: запис виконавця, рішення майстра й поділ наряду на партії.

Придатні деталі йдуть далі одразу. Брак чекає на майстра: переробка стає нарядом `/П1`,
заміна — нарядом `/З1` з першої операції, решту списують. Партії завжди належать головному
наряду й назад не зливаються.
"""

from __future__ import annotations

from datetime import timedelta

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import or_, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app import clock
from app.audit import record_audit
from app.auth import get_session, require_route
from app.models import Order, OrderScrap, OrderStep, User
from app.orders import (
    _apply_finish,
    _assignee_audit_value,
    _launch_order,
    _order_or_404,
    _person_name,
    _step_audit_value,
    _step_or_404,
    _today,
    end_urgent,
    lock_dispatch,
    redispatch,
)
from app.pages import allows
from app.schemas import ScrapDecisionIn, ScrapIn, ScrapOut, ScrapStepOut, StepFinishIn
from app.scrap_log import add_scrap, recorded

router = APIRouter()
LETTER = {"rework": "П", "replace": "З"}
DECIDED_FOR = timedelta(days=3)


@router.post("/api/order-steps/{step_id}/scrap", status_code=204)
async def report_scrap(
    step_id: int,
    payload: ScrapIn,
    session: AsyncSession = Depends(get_session),
    current: User = Depends(require_route("order_steps.scrap_own")),
) -> None:
    """Виконавець записує брак, не закриваючи операцію."""
    reason = payload.reason.strip()
    if not reason:
        raise HTTPException(status_code=422, detail="Вкажіть причину браку.")
    await lock_dispatch(session)
    step = await _step_or_404(session, step_id)
    if step.assignee_id != current.id:
        raise HTTPException(status_code=403, detail="Немає доступу.")
    if step.order.status != "in_progress" or step.status != "in_progress" or step.broken:
        raise HTTPException(status_code=422, detail="Брак записують на операцію, яка зараз у роботі.")
    left = (step.qty_in or 0) - recorded(step)
    if payload.qty > left:
        raise HTTPException(status_code=422, detail=f"Залишилося лише {left} шт.")
    add_scrap(step, payload.qty, reason, current.id, clock.now())
    record_audit(
        session,
        actor_id=current.id,
        entity_type="order",
        entity_id=step.order_id,
        action="updated",
        field="scrap",
        new_value=f"{step.step_no} · {payload.qty} шт · {reason}",
    )
    if payload.qty == left:
        # Придатних не лишилося, тож закривати більше нічого.
        await _apply_finish(
            session, step, StepFinishIn(qty_good=0, qty_scrap=step.qty_in or 0), current
        )
        record_audit(
            session,
            actor_id=current.id,
            entity_type="order",
            entity_id=step.order_id,
            action="updated",
            field="step",
            old_value=_assignee_audit_value(step),
            new_value=_step_audit_value(step.step_no, 0, step.qty_scrap or 0, step.scrap_note),
        )
        await redispatch(session)
    await session.commit()


async def _scrap_or_404(session: AsyncSession, scrap_id: int) -> tuple[OrderScrap, OrderStep]:
    row = (
        await session.execute(
            select(OrderScrap, OrderStep.id)
            .join(OrderStep, OrderStep.id == OrderScrap.step_id)
            .where(OrderScrap.id == scrap_id)
        )
    ).first()
    if row is None:
        raise HTTPException(status_code=404, detail="Такого запису про брак уже немає.")
    return row[0], await _step_or_404(session, row[1])


def _untouched(batch: Order) -> bool:
    return all(
        step.started_at is None and step.status not in {"in_progress", "done"} and not step.scraps
        for step in batch.steps
    )


async def _batches(session: AsyncSession, scraps: list[OrderScrap]) -> dict[int, Order]:
    ids = {
        value
        for row in scraps
        for value in (row.rework_order_id, row.replace_order_id)
        if value is not None
    }
    rows = await session.scalars(
        select(Order).options(selectinload(Order.steps)).where(Order.id.in_(ids or {0}))
    )
    return {row.id: row for row in rows}


@router.get("/api/scraps", response_model=list[ScrapOut])
async def list_scraps(
    session: AsyncSession = Depends(get_session),
    current: User = Depends(require_route("scraps.list")),
) -> list[ScrapOut]:
    """Механік бачить брак для відома, майстер ще й недавні рішення, які можна скасувати."""
    wanted = OrderScrap.decided_at.is_(None)
    master = allows(current.role.code, "scraps.decide")
    if master:
        wanted = or_(wanted, OrderScrap.decided_at >= clock.now() - DECIDED_FOR)
    rows = (
        await session.execute(
            select(OrderScrap, OrderStep, Order, User)
            .join(OrderStep, OrderStep.id == OrderScrap.step_id)
            .join(Order, Order.id == OrderStep.order_id)
            .outerjoin(User, User.id == OrderScrap.created_by)
            .options(selectinload(Order.part), selectinload(OrderStep.assignee))
            .where(wanted, Order.status != "cancelled")
            .order_by(
                OrderScrap.decided_at.is_not(None),
                Order.hot.desc(),
                OrderScrap.decided_at.desc(),
                OrderScrap.created_at,
                OrderScrap.id,
            )
        )
    ).all()
    batches = await _batches(session, [row[0] for row in rows])
    roots = {order.parent_id or order.id for _scrap, _step, order, _user in rows}
    route: dict[int, list[OrderStep]] = {}
    for step in await session.scalars(
        select(OrderStep).where(OrderStep.order_id.in_(roots or {0})).order_by(OrderStep.step_no)
    ):
        route.setdefault(step.order_id, []).append(step)
    result = []
    for scrap, step, order, user in rows:
        own = [
            batches[value]
            for value in (scrap.rework_order_id, scrap.replace_order_id)
            if value in batches
        ]
        result.append(
            ScrapOut(
                id=scrap.id,
                order_number=order.number,
                part_code=order.part.code,
                part_name=order.part.name,
                hot=bool(order.hot),
                step_no=step.step_no,
                operation_name=step.operation_name,
                qty=scrap.qty,
                reason=scrap.reason,
                who=_person_name(user),
                worker=_person_name(step.assignee),
                created_at=scrap.created_at,
                decided_at=scrap.decided_at,
                rework=scrap.rework_qty,
                replace=scrap.replace_qty,
                writeoff=scrap.writeoff_qty,
                batches=[batch.number for batch in own],
                can_reopen=master
                and scrap.decided_at is not None
                and all(_untouched(batch) for batch in own),
                steps=[
                    ScrapStepOut(step_no=row.step_no, operation_name=row.operation_name)
                    for row in route.get(order.parent_id or order.id, [])
                    if row.step_no <= step.step_no
                ],
            )
        )
    return result


async def _next_batch_number(session: AsyncSession, root: Order, kind: str) -> str:
    head = f"{root.number}/{LETTER[kind]}"
    numbers = await session.scalars(
        select(Order.number).where(Order.parent_id == root.id, Order.batch_kind == kind)
    )
    return f"{head}{max((int(row.removeprefix(head)) for row in numbers), default=0) + 1}"


async def _make_batch(
    session: AsyncSession,
    actor: User,
    source: Order,
    root: Order,
    kind: str,
    qty: int,
    first_step_no: int,
) -> int:
    batch = Order(
        number=await _next_batch_number(session, root, kind),
        part_id=root.part_id,
        quantity=qty,
        planned_on=_today(),
        status="draft",
        hot=source.hot,
        project=source.project,
        material=source.material,
        created_by=actor.id,
        parent_id=root.id,
        batch_kind=kind,
    )
    session.add(batch)
    await session.flush()
    for step in sorted(root.steps, key=lambda row: row.step_no):
        if step.step_no < first_step_no:
            continue
        session.add(
            OrderStep(
                order_id=batch.id,
                # Номери операцій ті самі, що в головному наряді.
                step_no=step.step_no,
                operation_id=step.operation_id,
                operation_code=step.operation_code,
                operation_name=step.operation_name,
                norm_minutes=step.norm_minutes,
                status="waiting",
            )
        )
    await session.flush()
    record_audit(
        session,
        actor_id=actor.id,
        entity_type="order",
        entity_id=batch.id,
        action="created",
        new_value=batch.number,
    )
    # Якщо виконавця немає, партія лишиться незапущеною з поясненням, як звичайний наряд.
    await _launch_order(session, await _order_or_404(session, batch.id))
    return batch.id


@router.post("/api/scraps/{scrap_id}/decide", status_code=204)
async def decide_scrap(
    scrap_id: int,
    payload: ScrapDecisionIn,
    session: AsyncSession = Depends(get_session),
    current: User = Depends(require_route("scraps.decide")),
) -> None:
    await lock_dispatch(session)
    scrap, step = await _scrap_or_404(session, scrap_id)
    if scrap.decided_at is not None:
        raise HTTPException(status_code=422, detail="Рішення щодо цього браку вже є.")
    order = step.order
    if order.status == "cancelled":
        raise HTTPException(status_code=422, detail="Наряд скасовано.")
    if payload.rework + payload.replace + payload.writeoff != scrap.qty:
        raise HTTPException(
            status_code=422, detail=f"Разом має бути {scrap.qty} шт, як записано в браку."
        )
    root = order if order.parent_id is None else await _order_or_404(session, order.parent_id)
    numbers = sorted(row.step_no for row in root.steps)
    if payload.rework:
        allowed = [number for number in numbers if number <= step.step_no]
        if payload.rework_step_no not in allowed:
            raise HTTPException(status_code=422, detail="Оберіть операцію для переробки.")
        scrap.rework_order_id = await _make_batch(
            session, current, order, root, "rework", payload.rework, payload.rework_step_no
        )
    if payload.replace:
        scrap.replace_order_id = await _make_batch(
            session, current, order, root, "replace", payload.replace, numbers[0]
        )
    scrap.rework_qty = payload.rework
    scrap.replace_qty = payload.replace
    scrap.writeoff_qty = payload.writeoff
    scrap.decided_by = current.id
    scrap.decided_at = clock.now()
    words = {"переробити": payload.rework, "замінити": payload.replace, "списати": payload.writeoff}
    record_audit(
        session,
        actor_id=current.id,
        entity_type="order",
        entity_id=order.id,
        action="updated",
        field="scrap_decision",
        new_value=f"{step.step_no} · "
        + ", ".join(f"{word} {qty} шт" for word, qty in words.items() if qty),
    )
    await redispatch(session)
    await session.commit()


@router.post("/api/scraps/{scrap_id}/reopen", status_code=204)
async def reopen_scrap(
    scrap_id: int,
    session: AsyncSession = Depends(get_session),
    current: User = Depends(require_route("scraps.decide")),
) -> None:
    """Скасовує рішення, доки жодну з нових партій не почали."""
    await lock_dispatch(session)
    scrap, step = await _scrap_or_404(session, scrap_id)
    if scrap.decided_at is None:
        raise HTTPException(status_code=422, detail="Рішення ще немає.")
    batches = list((await _batches(session, [scrap])).values())
    if not all(_untouched(batch) for batch in batches):
        raise HTTPException(status_code=422, detail="Нову партію вже почали, рішення не скасувати.")
    scrap.rework_qty = scrap.replace_qty = scrap.writeoff_qty = 0
    scrap.rework_order_id = scrap.replace_order_id = None
    scrap.decided_by = scrap.decided_at = None
    await session.flush()
    for batch in batches:
        record_audit(
            session,
            actor_id=current.id,
            entity_type="order",
            entity_id=batch.id,
            action="deleted",
            old_value=batch.number,
        )
        await session.delete(batch)
    record_audit(
        session,
        actor_id=current.id,
        entity_type="order",
        entity_id=step.order_id,
        action="updated",
        field="scrap_decision",
        old_value=str(step.step_no),
        new_value="",
    )
    await session.flush()
    await end_urgent(session)
    await redispatch(session)
    await session.commit()
