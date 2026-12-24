import json
from datetime import date, datetime
from decimal import Decimal

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.models import (
    ExecutorQueueItem,
    OperatorUndo,
    Order,
    OrderStep,
    OrderStepAssignee,
    OrderStepExclusion,
    User,
    UserOperation,
)


def _dump_dt(value: datetime | None) -> str | None:
    return None if value is None else value.isoformat()


def _load_dt(value: str | None) -> datetime | None:
    return None if not value else datetime.fromisoformat(value)


def _dump_date(value: date) -> str:
    return value.isoformat()


def _load_date(value: str) -> date:
    return date.fromisoformat(value)


def snapshot_order(order: Order) -> dict[str, object]:
    return {
        "id": order.id,
        "status": order.status,
        "hot": bool(order.hot),
        "last_handoff_step_no": order.last_handoff_step_no,
        "last_handoff_from": order.last_handoff_from,
        "last_handoff_to": order.last_handoff_to,
        "steps": [
            {
                "id": step.id,
                "status": step.status,
                "assignee_id": step.assignee_id,
                "assigned_at": _dump_dt(step.assigned_at),
                "started_at": _dump_dt(step.started_at),
                "clock_started_at": _dump_dt(step.clock_started_at),
                "finished_at": _dump_dt(step.finished_at),
                "finished_by": step.finished_by,
                "broken": bool(step.broken),
                "spent_minutes": int(step.spent_minutes or 0),
                "spent_seconds": int(step.spent_seconds or 0),
                "qty_in": step.qty_in,
                "qty_good": step.qty_good,
                "qty_scrap": step.qty_scrap,
                "scrap_note": step.scrap_note,
                "planned_minutes": None
                if step.planned_minutes is None
                else str(step.planned_minutes),
                "team": sorted(row.user_id for row in step.team),
                "excluded": sorted(row.user_id for row in step.exclusions),
            }
            for step in sorted(order.steps, key=lambda item: item.id)
        ],
    }


def snapshot_deleted_order(order: Order, queue: list[ExecutorQueueItem]) -> dict[str, object]:
    payload = snapshot_order(order)
    payload.update(
        {
            "number": order.number,
            "part_id": order.part_id,
            "quantity": order.quantity,
            "planned_on": _dump_date(order.planned_on),
            "project": order.project,
            "material": order.material,
            "created_by": order.created_by,
            "created_at": _dump_dt(order.created_at),
            "queue": [
                {"user_id": row.user_id, "step_id": row.step_id, "position": row.position}
                for row in sorted(queue, key=lambda item: (item.user_id, item.position, item.step_id))
            ],
        }
    )
    steps = []
    by_id = {step.id: step for step in order.steps}
    for item in payload["steps"]:  # type: ignore[union-attr]
        step = by_id[int(item["id"])]
        steps.append(
            {
                **item,
                "step_no": step.step_no,
                "operation_id": step.operation_id,
                "operation_code": step.operation_code,
                "operation_name": step.operation_name,
                "norm_minutes": str(step.norm_minutes),
            }
        )
    payload["steps"] = steps
    return payload


def snapshot_queue(executor_id: int, items: list[ExecutorQueueItem]) -> dict[str, object]:
    ordered = sorted(items, key=lambda row: (row.position, row.step_id))
    return {
        "scope": "queue",
        "executor_id": executor_id,
        "step_ids": [row.step_id for row in ordered],
    }


def _unwrap(payload: dict[str, object]) -> tuple[dict[str, object], dict[str, object] | None]:
    before = payload.get("before")
    if isinstance(before, dict):
        after = payload.get("after")
        return before, after if isinstance(after, dict) else None
    return payload, None


async def _order_for_undo(session: AsyncSession, order_id: int) -> Order | None:
    return await session.scalar(
        select(Order)
        .options(
            selectinload(Order.steps)
            .selectinload(OrderStep.team)
            .selectinload(OrderStepAssignee.user)
            .selectinload(User.role),
            selectinload(Order.steps).selectinload(OrderStep.exclusions),
            selectinload(Order.part),
        )
        .where(Order.id == order_id)
    )


async def _queue_items(session: AsyncSession, executor_id: int) -> list[ExecutorQueueItem]:
    return list(
        await session.scalars(
            select(ExecutorQueueItem).where(ExecutorQueueItem.user_id == executor_id)
        )
    )


async def _order_queue_items(session: AsyncSession, order: Order) -> list[ExecutorQueueItem]:
    step_ids = [step.id for step in order.steps]
    if not step_ids:
        return []
    return list(
        await session.scalars(select(ExecutorQueueItem).where(ExecutorQueueItem.step_id.in_(step_ids)))
    )


async def _latest_row(session: AsyncSession, actor_id: int) -> OperatorUndo | None:
    return await session.scalar(
        select(OperatorUndo)
        .where(OperatorUndo.actor_id == actor_id)
        .order_by(OperatorUndo.id.desc())
        .limit(1)
    )


def _add_undo(session: AsyncSession, actor: User, kind: str, before: dict[str, object]) -> None:
    session.add(
        OperatorUndo(
            actor_id=actor.id,
            kind=kind,
            snapshot=json.dumps({"before": before}, ensure_ascii=False),
        )
    )


async def push_undo(session: AsyncSession, actor: User, kind: str, order_id: int) -> None:
    from app.orders import _order_or_404

    order = await _order_or_404(session, order_id)
    _add_undo(session, actor, kind, snapshot_order(order))


async def push_created_undo(session: AsyncSession, actor: User, order_id: int) -> None:
    _add_undo(session, actor, "create", {"id": order_id, "missing": True})


async def push_deleted_undo(session: AsyncSession, actor: User, order: Order) -> None:
    queue = await _order_queue_items(session, order)
    _add_undo(session, actor, "delete", snapshot_deleted_order(order, queue))


async def push_queue_undo(
    session: AsyncSession, actor: User, executor_id: int, items: list[ExecutorQueueItem]
) -> None:
    _add_undo(session, actor, "queue", snapshot_queue(executor_id, items))


async def _seal_latest(
    session: AsyncSession, actor: User, after: dict[str, object], matches
) -> None:
    row = await _latest_row(session, actor.id)
    if row is None:
        return
    payload = json.loads(row.snapshot)
    before, _after = _unwrap(payload)
    if not matches(before):
        return
    row.snapshot = json.dumps({"before": before, "after": after}, ensure_ascii=False)


async def seal_undo(session: AsyncSession, actor: User, order_id: int) -> None:
    order = await _order_for_undo(session, order_id)
    if order is None:
        return
    await _seal_latest(
        session,
        actor,
        snapshot_order(order),
        lambda before: int(before.get("id") or 0) == order_id,
    )


async def seal_deleted_undo(session: AsyncSession, actor: User, order_id: int) -> None:
    await _seal_latest(
        session,
        actor,
        {"id": order_id, "missing": True},
        lambda before: int(before.get("id") or 0) == order_id,
    )


async def seal_queue_undo(session: AsyncSession, actor: User, executor_id: int) -> None:
    items = await _queue_items(session, executor_id)
    await _seal_latest(
        session,
        actor,
        snapshot_queue(executor_id, items),
        lambda before: before.get("scope") == "queue"
        and int(before.get("executor_id") or 0) == executor_id,
    )


async def _latest_undo(session: AsyncSession, actor_id: int) -> OperatorUndo | None:
    return await _latest_row(session, actor_id)


async def _undo_matches(session: AsyncSession, row: OperatorUndo) -> bool:
    before, after = _unwrap(json.loads(row.snapshot))
    if before.get("scope") == "queue":
        current = snapshot_queue(
            int(before["executor_id"]), await _queue_items(session, int(before["executor_id"]))
        )
        if after is None:
            return True
        return current == after
    order_id = int(before["id"])
    order = await _order_for_undo(session, order_id)
    if after is not None and after.get("missing"):
        return order is None
    if order is None:
        return False
    if after is None:
        return True
    return snapshot_order(order) == after


async def discard_stale_undo(session: AsyncSession, actor_id: int) -> None:
    while True:
        row = await _latest_undo(session, actor_id)
        if row is None or await _undo_matches(session, row):
            return
        await session.delete(row)
        await session.flush()


async def _operation_pairs(
    session: AsyncSession, user_ids: set[int]
) -> set[tuple[int, int]]:
    if not user_ids:
        return set()
    rows = await session.execute(
        select(UserOperation.user_id, UserOperation.operation_id).where(
            UserOperation.user_id.in_(user_ids)
        )
    )
    return {(int(user_id), int(operation_id)) for user_id, operation_id in rows.all()}


def _person_fits(person: User | None, operation_id: int, pairs: set[tuple[int, int]]) -> bool:
    return (
        person is not None
        and person.status == "active"
        and person.absence == "none"
        and person.role.code == "executor"
        and (person.id, operation_id) in pairs
    )


async def _drop_unfit_members(session: AsyncSession, order: Order) -> None:
    from app.orders import fill_step_team, freeze_clock

    user_ids = {row.user_id for step in order.steps for row in step.team}
    user_ids.update(step.assignee_id for step in order.steps if step.assignee_id is not None)
    pairs = await _operation_pairs(session, user_ids)
    for step in order.steps:
        if step.status not in {"waiting", "queued", "assigned", "in_progress"}:
            continue
        for member in list(step.team):
            person = member.user
            if person is None:
                person = await session.scalar(
                    select(User).options(selectinload(User.role)).where(User.id == member.user_id)
                )
            if not _person_fits(person, step.operation_id, pairs):
                step.team.remove(member)
        if step.assignee_id is not None:
            assignee = await session.scalar(
                select(User).options(selectinload(User.role)).where(User.id == step.assignee_id)
            )
            team_ids = {row.user_id for row in step.team}
            unfit = (
                not _person_fits(assignee, step.operation_id, pairs)
                or step.assignee_id not in team_ids
            )
            if unfit and step.status == "in_progress":
                freeze_clock(step)
                step.status = "assigned" if step.team else "queued"
                step.assignee_id = None
                step.assignee = None
                step.started_at = None
                step.broken = False
        if not step.team and step.status in {"queued", "assigned"}:
            step.status = "queued"
            step.assignee_id = None
            step.assignee = None
            step.assigned_at = None
            await fill_step_team(session, step)
        elif not step.team and step.status == "waiting":
            await fill_step_team(session, step)
            step.status = "waiting"


def _apply_step_snapshot(step: OrderStep, item: dict[str, object]) -> None:
    step.status = str(item["status"])
    step.assignee_id = item["assignee_id"]  # type: ignore[assignment]
    step.assigned_at = _load_dt(item["assigned_at"])  # type: ignore[arg-type]
    step.started_at = _load_dt(item["started_at"])  # type: ignore[arg-type]
    step.clock_started_at = _load_dt(item["clock_started_at"])  # type: ignore[arg-type]
    step.finished_at = _load_dt(item["finished_at"])  # type: ignore[arg-type]
    step.finished_by = item["finished_by"]  # type: ignore[assignment]
    step.broken = bool(item["broken"])
    step.spent_minutes = int(item["spent_minutes"])
    step.spent_seconds = int(item["spent_seconds"])
    step.qty_in = item["qty_in"]  # type: ignore[assignment]
    step.qty_good = item["qty_good"]  # type: ignore[assignment]
    step.qty_scrap = item["qty_scrap"]  # type: ignore[assignment]
    step.scrap_note = item["scrap_note"] or ""
    planned = item["planned_minutes"]
    step.planned_minutes = None if planned is None else Decimal(str(planned))
    wanted = {int(user_id) for user_id in item["team"]}  # type: ignore[union-attr]
    for member in list(step.team):
        if member.user_id not in wanted:
            step.team.remove(member)
    have = {member.user_id for member in step.team}
    for user_id in wanted:
        if user_id not in have:
            step.team.append(OrderStepAssignee(step_id=step.id, user_id=user_id))
    excluded = {int(user_id) for user_id in item.get("excluded", [])}  # type: ignore[union-attr]
    for row in list(step.exclusions):
        if row.user_id not in excluded:
            step.exclusions.remove(row)
    have_excluded = {row.user_id for row in step.exclusions}
    for user_id in excluded:
        if user_id not in have_excluded:
            step.exclusions.append(OrderStepExclusion(step_id=step.id, user_id=user_id))


async def _restore_order(session: AsyncSession, before: dict[str, object]) -> None:
    order = await _order_for_undo(session, int(before["id"]))
    if order is None:
        return
    order.status = str(before["status"])
    order.hot = bool(before["hot"])
    order.last_handoff_step_no = before["last_handoff_step_no"]  # type: ignore[assignment]
    order.last_handoff_from = before["last_handoff_from"]  # type: ignore[assignment]
    order.last_handoff_to = before["last_handoff_to"]  # type: ignore[assignment]
    by_id = {step.id: step for step in order.steps}
    for item in before["steps"]:  # type: ignore[union-attr]
        step = by_id.get(int(item["id"]))
        if step is None:
            continue
        _apply_step_snapshot(step, item)
    await session.flush()
    loaded = await _order_for_undo(session, order.id)
    if loaded is not None:
        await _drop_unfit_members(session, loaded)


async def _recreate_order(session: AsyncSession, before: dict[str, object]) -> None:
    created_at = _load_dt(before.get("created_at"))  # type: ignore[arg-type]
    order = Order(
        id=int(before["id"]),
        number=str(before["number"]),
        part_id=int(before["part_id"]),
        quantity=int(before["quantity"]),
        planned_on=_load_date(str(before["planned_on"])),
        status=str(before["status"]),
        hot=bool(before["hot"]),
        project=str(before.get("project") or ""),
        material=str(before.get("material") or ""),
        last_handoff_step_no=before["last_handoff_step_no"],  # type: ignore[arg-type]
        last_handoff_from=before["last_handoff_from"],  # type: ignore[arg-type]
        last_handoff_to=before["last_handoff_to"],  # type: ignore[arg-type]
        created_by=before.get("created_by"),  # type: ignore[arg-type]
    )
    if created_at is not None:
        order.created_at = created_at
    session.add(order)
    await session.flush()
    for item in before["steps"]:  # type: ignore[union-attr]
        step = OrderStep(
            id=int(item["id"]),
            order_id=order.id,
            step_no=int(item["step_no"]),
            operation_id=int(item["operation_id"]),
            operation_code=str(item["operation_code"]),
            operation_name=str(item["operation_name"]),
            norm_minutes=Decimal(str(item["norm_minutes"])),
            status=str(item["status"]),
            scrap_note=str(item.get("scrap_note") or ""),
        )
        session.add(step)
        await session.flush()
        step.status = str(item["status"])
        step.assignee_id = item["assignee_id"]  # type: ignore[assignment]
        step.assigned_at = _load_dt(item["assigned_at"])  # type: ignore[arg-type]
        step.started_at = _load_dt(item["started_at"])  # type: ignore[arg-type]
        step.clock_started_at = _load_dt(item["clock_started_at"])  # type: ignore[arg-type]
        step.finished_at = _load_dt(item["finished_at"])  # type: ignore[arg-type]
        step.finished_by = item["finished_by"]  # type: ignore[assignment]
        step.broken = bool(item["broken"])
        step.spent_minutes = int(item["spent_minutes"])
        step.spent_seconds = int(item["spent_seconds"])
        step.qty_in = item["qty_in"]  # type: ignore[assignment]
        step.qty_good = item["qty_good"]  # type: ignore[assignment]
        step.qty_scrap = item["qty_scrap"]  # type: ignore[assignment]
        step.scrap_note = item["scrap_note"] or ""
        planned = item["planned_minutes"]
        step.planned_minutes = None if planned is None else Decimal(str(planned))
        for user_id in item["team"]:  # type: ignore[union-attr]
            session.add(OrderStepAssignee(step_id=step.id, user_id=int(user_id)))
        for user_id in item.get("excluded", []):  # type: ignore[union-attr]
            session.add(OrderStepExclusion(step_id=step.id, user_id=int(user_id)))
    await session.flush()
    for row in before.get("queue") or []:  # type: ignore[union-attr]
        session.add(
            ExecutorQueueItem(
                user_id=int(row["user_id"]),
                step_id=int(row["step_id"]),
                position=int(row["position"]),
            )
        )
    await session.flush()
    loaded = await _order_for_undo(session, order.id)
    if loaded is not None:
        await _drop_unfit_members(session, loaded)


async def _restore_queue(session: AsyncSession, before: dict[str, object]) -> None:
    executor_id = int(before["executor_id"])
    existing = await _queue_items(session, executor_id)
    for item in existing:
        await session.delete(item)
    await session.flush()
    for index, step_id in enumerate(before.get("step_ids") or []):  # type: ignore[union-attr]
        session.add(
            ExecutorQueueItem(user_id=executor_id, step_id=int(step_id), position=index)
        )


async def pop_undo(session: AsyncSession, actor: User) -> bool:
    await discard_stale_undo(session, actor.id)
    row = await _latest_undo(session, actor.id)
    if row is None:
        return False
    before, after = _unwrap(json.loads(row.snapshot))
    if before.get("scope") == "queue":
        await _restore_queue(session, before)
        await session.delete(row)
        return True
    if after is not None and after.get("missing"):
        await _recreate_order(session, before)
        await session.delete(row)
        return True
    if before.get("missing"):
        order = await _order_for_undo(session, int(before["id"]))
        if order is None:
            await session.delete(row)
            await session.flush()
            return await pop_undo(session, actor)
        await session.delete(order)
        await session.delete(row)
        return True
    order = await _order_for_undo(session, int(before["id"]))
    if order is None:
        await session.delete(row)
        await session.flush()
        return await pop_undo(session, actor)
    await _restore_order(session, before)
    await session.delete(row)
    return True


async def has_undo(session: AsyncSession, actor_id: int) -> bool:
    await discard_stale_undo(session, actor_id)
    row = await _latest_undo(session, actor_id)
    return row is not None
