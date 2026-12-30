import re
from datetime import UTC, datetime, timedelta

from fastapi import APIRouter, Depends
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app import clock
from app.auth import get_session, require_route
from app.models import AuditEvent, Operation, Order, OrderStep, Part, PartsImportRun, User
from app.schemas import AccountingHistoryOut

router = APIRouter()
WINDOW = timedelta(hours=48)
_CLOSE_SNAPSHOT = re.compile(r"^(\d+):\s*(\d+)/(\d+)(?: · (.*))?$")
_ASSIGNEE_SNAPSHOT = re.compile(r"^(\d+):(.*)$")

STATUS_LABEL = {
    "draft": "чернетка",
    "in_progress": "у роботі",
    "paused": "призупинено",
    "done": "закрито",
    "cancelled": "скасовано",
}


def _person_name(user: User | None) -> str | None:
    if user is None:
        return None
    return f"{user.surname} {user.name}".strip() or user.surname


def _since() -> datetime:
    # Той самий годинник, що ставить час подіям журналу.
    return clock.now() - WINDOW


def _parse_close(value: str | None) -> tuple[int, int, int, str] | None:
    match = _CLOSE_SNAPSHOT.fullmatch(value or "")
    if match is None:
        return None
    return int(match.group(1)), int(match.group(2)), int(match.group(3)), match.group(4) or ""


def _parse_assignee(value: str | None) -> tuple[int, str] | None:
    match = _ASSIGNEE_SNAPSHOT.fullmatch(value or "")
    if match is None:
        return None
    return int(match.group(1)), match.group(2)


def _aware(moment: datetime | None) -> datetime | None:
    if moment is None:
        return None
    return moment if moment.tzinfo is not None else moment.replace(tzinfo=UTC)


def _legacy_step_assignee(event: AuditEvent, step: OrderStep | None) -> tuple[User | None, int | None, str]:
    if step is None or step.assignee is None:
        return None, None, "без виконавця"
    if event.field == "started":
        started = _aware(step.started_at)
        created = _aware(event.created_at)
        if started is None or created is None or abs((started - created).total_seconds()) > 2:
            return None, None, "без виконавця"
    elif event.field == "step" and step.status != "done":
        return None, None, "без виконавця"
    person = step.assignee
    return person, person.id, _person_name(person) or "без виконавця"


def _event_assignee(
    event: AuditEvent, users: dict[int, User], step: OrderStep | None
) -> tuple[User | None, int | None, str]:
    parsed = _parse_assignee(event.old_value)
    if parsed is None:
        return _legacy_step_assignee(event, step)
    user_id, name = parsed
    person = users.get(user_id)
    return person, user_id, name or _person_name(person) or "без виконавця"


def _step_by_no(order: Order | None, step_no: int) -> OrderStep | None:
    if order is None:
        return None
    return next((step for step in order.steps if step.step_no == step_no), None)


def _row(
    *,
    id: str,
    created_at: datetime,
    kind: str,
    action: str,
    title: str,
    detail: str,
    actor_name: str | None = None,
    order: Order | None = None,
    part: Part | None = None,
    user: User | None = None,
    operation: Operation | None = None,
    user_id: int | None = None,
    user_name: str | None = None,
) -> AccountingHistoryOut:
    part_row = part or (order.part if order is not None else None)
    return AccountingHistoryOut(
        id=id,
        created_at=created_at,
        kind=kind,  # type: ignore[arg-type]
        action=action,
        title=title,
        detail=detail,
        actor_name=actor_name,
        order_id=None if order is None else order.id,
        order_number=None if order is None else order.number,
        part_id=None if part_row is None else part_row.id,
        part_code=None if part_row is None else part_row.code,
        part_name=None if part_row is None else part_row.name,
        user_id=user_id if user_id is not None else (None if user is None else user.id),
        user_name=user_name if user_name is not None else _person_name(user),
        operation_id=None if operation is None else operation.id,
    )


@router.get("/api/accounting/history", response_model=list[AccountingHistoryOut])
async def accounting_history(
    session: AsyncSession = Depends(get_session),
    _: User = Depends(require_route("accounting.history")),
) -> list[AccountingHistoryOut]:
    since = _since()
    rows: list[AccountingHistoryOut] = []

    events = list(
        await session.scalars(
            select(AuditEvent)
            .options(selectinload(AuditEvent.actor))
            .where(AuditEvent.created_at >= since)
            .order_by(AuditEvent.created_at.desc(), AuditEvent.id.desc())
        )
    )
    order_ids = {event.entity_id for event in events if event.entity_type == "order"}
    part_ids = {event.entity_id for event in events if event.entity_type == "part"}
    user_ids = {event.entity_id for event in events if event.entity_type == "user"}
    user_ids.update(
        parsed[0]
        for event in events
        if event.entity_type == "order" and event.field in {"started", "step"}
        for parsed in [_parse_assignee(event.old_value)]
        if parsed is not None
    )
    operation_ids = {event.entity_id for event in events if event.entity_type == "operation"}

    orders = {
        row.id: row
        for row in await session.scalars(
            select(Order)
            .options(
                selectinload(Order.part),
                selectinload(Order.steps).selectinload(OrderStep.assignee),
            )
            .where(Order.id.in_(order_ids or {0}))
        )
    }
    parts = {
        row.id: row
        for row in await session.scalars(select(Part).where(Part.id.in_(part_ids or {0})))
    }
    users = {
        row.id: row
        for row in await session.scalars(select(User).where(User.id.in_(user_ids or {0})))
    }
    operations = {
        row.id: row
        for row in await session.scalars(select(Operation).where(Operation.id.in_(operation_ids or {0})))
    }

    for event in events:
        actor = _person_name(event.actor)
        if event.entity_type == "order":
            order = orders.get(event.entity_id)
            if event.field == "started":
                step_no = int(event.new_value) if (event.new_value or "").isdigit() else 0
                step = _step_by_no(order, step_no)
                person, person_id, person_name = _event_assignee(event, users, step)
                operation_name = "" if step is None else step.operation_name
                number = order.number if order is not None else ""
                rows.append(
                    _row(
                        id=f"audit-{event.id}",
                        created_at=event.created_at,
                        kind="step",
                        action="started",
                        title="Операцію взято в роботу",
                        detail=f"{number} · операція {step_no} · {operation_name} · {person_name}".strip(" ·"),
                        actor_name=actor,
                        order=order,
                        user=person,
                        user_id=person_id,
                        user_name=person_name if person_id is not None else None,
                    )
                )
                continue
            if event.field == "step":
                parsed = _parse_close(event.new_value)
                step_no, qty_good, qty_scrap, scrap_note = parsed or (0, 0, 0, "")
                step = _step_by_no(order, step_no)
                person, person_id, person_name = _event_assignee(event, users, step)
                operation_name = "" if step is None else step.operation_name
                number = order.number if order is not None else ""
                if parsed is None and step is not None:
                    qty_good = step.qty_good or 0
                    qty_scrap = step.qty_scrap or 0
                    scrap_note = step.scrap_note or ""
                elif qty_scrap > 0 and not scrap_note and step is not None:
                    scrap_note = step.scrap_note or ""
                if qty_scrap > 0:
                    title = "Брак"
                    detail = (
                        f"{number} · операція {step_no} · {operation_name} · "
                        f"{person_name} · {qty_scrap} шт · {scrap_note or 'причина не вказана'}"
                    )
                    action = "scrap"
                else:
                    title = "Операцію закрито"
                    detail = (
                        f"{number} · операція {step_no} · {operation_name} · "
                        f"{person_name} · придатних {qty_good}"
                    )
                    action = "finished"
                rows.append(
                    _row(
                        id=f"audit-{event.id}",
                        created_at=event.created_at,
                        kind="step",
                        action=action,
                        title=title,
                        detail=detail,
                        actor_name=actor,
                        order=order,
                        user=person,
                        user_id=person_id,
                        user_name=person_name if person_id is not None else None,
                    )
                )
                continue
            title, detail, action = _order_audit_text(event, order)
            rows.append(
                _row(
                    id=f"audit-{event.id}",
                    created_at=event.created_at,
                    kind="order",
                    action=action,
                    title=title,
                    detail=detail,
                    actor_name=actor,
                    order=order,
                )
            )
        elif event.entity_type == "user":
            user = users.get(event.entity_id)
            title, detail, action = _user_audit_text(event, user)
            rows.append(
                _row(
                    id=f"audit-{event.id}",
                    created_at=event.created_at,
                    kind="user",
                    action=action,
                    title=title,
                    detail=detail,
                    actor_name=actor,
                    user=user,
                )
            )
        elif event.entity_type == "part":
            part = parts.get(event.entity_id)
            title, detail, action = _part_audit_text(event, part)
            rows.append(
                _row(
                    id=f"audit-{event.id}",
                    created_at=event.created_at,
                    kind="part",
                    action=action,
                    title=title,
                    detail=detail,
                    actor_name=actor,
                    part=part,
                )
            )
        elif event.entity_type == "operation":
            operation = operations.get(event.entity_id)
            title, detail, action = _operation_audit_text(event, operation)
            rows.append(
                _row(
                    id=f"audit-{event.id}",
                    created_at=event.created_at,
                    kind="operation",
                    action=action,
                    title=title,
                    detail=detail,
                    actor_name=actor,
                    operation=operation,
                )
            )

    imports = list(
        await session.scalars(
            select(PartsImportRun)
            .options(selectinload(PartsImportRun.actor))
            .where(PartsImportRun.created_at >= since)
        )
    )
    for run in imports:
        rows.append(
            _row(
                id=f"import-{run.id}",
                created_at=run.created_at,
                kind="import",
                action="imported",
                title="Імпорт довідника",
                detail=(
                    f"{run.filename} · нових {run.inserted} · оновлених {run.updated_parts} · "
                    f"операцій {run.new_operations}"
                ),
                actor_name=_person_name(run.actor),
            )
        )

    rows.sort(key=lambda row: (row.created_at, row.id), reverse=True)
    return rows


def _order_audit_text(event: AuditEvent, order: Order | None) -> tuple[str, str, str]:
    number = order.number if order is not None else (event.new_value or event.old_value or "")
    part = ""
    if order is not None:
        part = f" · {order.part.code} {order.part.name}"
    if event.action == "created":
        return "Наряд створено", f"{number}{part}", "order_created"
    if event.action == "deleted":
        return "Наряд видалено", event.old_value or number, "order_deleted"
    if event.field == "status":
        if event.old_value == "draft" and event.new_value == "in_progress":
            return "Наряд запущено", f"{number}{part}", "order_launched"
        new_label = STATUS_LABEL.get(event.new_value or "", event.new_value or "")
        return "Стан наряду змінено", f"{number} · {new_label}{part}", "order_status"
    if event.field == "hot":
        return "Терміновість наряду", f"{number} · {event.new_value}{part}", "order_hot"
    if event.field == "assignee":
        return "Виконавця призначено", f"{number} · {event.new_value}{part}", "order_assignee"
    if event.field == "quantities":
        return "Кількості виправлено", f"{number} · {event.new_value}{part}", "order_quantities"
    if event.field == "released":
        return "Операцію знято з роботи", f"{number} · операція {event.new_value}{part}", "order_released"
    if event.field == "out_of_order":
        return (
            "Узято не ту операцію, яку запропоновано",
            f"{number} замість {event.old_value} · {event.new_value}{part}",
            "order_out_of_order",
        )
    if event.field == "ready_on":
        return (
            "Дата готовності змінилася",
            f"{number} · {event.old_value} → {event.new_value}{part}",
            "order_ready",
        )
    if event.field == "scrap":
        return "Брак записано", f"{number} · операція {event.new_value}{part}", "order_scrap"
    if event.field == "scrap_returned":
        return (
            "Деталі скасованої партії чекають рішення",
            f"{number} · {event.new_value}{part}",
            "order_scrap_returned",
        )
    if event.field == "scrap_decision":
        if not event.new_value:
            return (
                "Рішення щодо браку скасовано",
                f"{number} · операція {event.old_value}{part}",
                "order_scrap_reopened",
            )
        return (
            "Рішення щодо браку",
            f"{number} · операція {event.new_value}{part}",
            "order_scrap_decision",
        )
    if event.field == "stop_reason":
        return (
            "Причину зупинки записано",
            f"{number} · операція {event.new_value}{part}",
            "order_stop_reason",
        )
    if event.field == "broken" and "·" in (event.new_value or ""):
        return "Операцію зупинено", f"{number} · операція {event.new_value}{part}", "order_stopped"
    if event.field == "broken":
        if event.new_value:
            return "Поломка операції", f"{number} · операція {event.new_value}{part}", "order_broken"
        return "Операцію продовжено", f"{number} · операція {event.old_value}{part}", "order_repaired"
    return "Наряд змінено", f"{number}{part}", "order_updated"


def _user_audit_text(event: AuditEvent, user: User | None) -> tuple[str, str, str]:
    name = _person_name(user) or event.old_value or event.new_value or ""
    if event.action == "created":
        return "Людину додано", name, "user_created"
    if event.action == "deleted":
        return "Людину видалено", name, "user_deleted"
    return "Людину змінено", f"{name} · {event.field}: {event.old_value or '—'} → {event.new_value or '—'}", "user_updated"


def _part_audit_text(event: AuditEvent, part: Part | None) -> tuple[str, str, str]:
    label = f"{part.code} · {part.name}" if part is not None else (event.new_value or "")
    if event.action == "created":
        return "Деталь додано", label, "part_created"
    if event.field == "route":
        return "Маршрут змінено", label, "part_route"
    if event.field == "name":
        return "Деталь змінено", f"{label} · {event.old_value} → {event.new_value}", "part_updated"
    return "Деталь змінено", f"{label} · {event.field or event.action}", "part_updated"


def _operation_audit_text(event: AuditEvent, operation: Operation | None) -> tuple[str, str, str]:
    label = operation.name if operation is not None else (event.new_value or event.old_value or "")
    if event.action == "created":
        return "Операцію додано", event.new_value or label, "operation_created"
    field = "група" if event.field == "group" else event.field
    return "Операцію змінено", f"{label} · {field}: {event.old_value or '—'} → {event.new_value or '—'}", "operation_updated"
