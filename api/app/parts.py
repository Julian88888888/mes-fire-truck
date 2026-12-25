from datetime import UTC, datetime
from decimal import Decimal

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import delete, exists, func, or_, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import aliased, selectinload

from app.audit import audit_json, record_audit
from app.auth import get_session, require_route
from app.models import AuditEvent, Operation, Part, PartRouteStep, User
from app.parts_xlsx import VARIANT_SEP
from app.schemas import (
    AuditEventOut,
    PartCreate,
    PartListOut,
    PartOut,
    PartRoutePreviewStep,
    PartRouteStepIn,
    PartRouteStepOut,
    PartUpdate,
)

router = APIRouter()


def _status_label(is_active: bool) -> str:
    return "active" if is_active else "disabled"


def to_part(
    part: Part,
    route_step_count: int = 0,
    max_complexity: int | None = None,
    route_preview: list[PartRoutePreviewStep] | None = None,
) -> PartOut:
    return PartOut(
        id=part.id,
        code=part.code,
        name=part.name,
        description=part.description,
        is_active=part.is_active,
        route_step_count=route_step_count,
        max_complexity=max_complexity,
        route_preview=route_preview or [],
        created_at=part.created_at,
        updated_at=part.updated_at,
    )


async def _route_stats(
    session: AsyncSession, part_ids: list[int]
) -> dict[int, tuple[int, int | None]]:
    if not part_ids:
        return {}
    rows = await session.execute(
        select(
            PartRouteStep.part_id,
            func.count(),
            func.max(PartRouteStep.complexity),
        )
        .where(PartRouteStep.part_id.in_(part_ids))
        .group_by(PartRouteStep.part_id)
    )
    return {
        part_id: (count, max_complexity)
        for part_id, count, max_complexity in rows.all()
    }


async def _route_previews(
    session: AsyncSession, part_ids: list[int]
) -> dict[int, list[PartRoutePreviewStep]]:
    if not part_ids:
        return {}
    rows = await session.execute(
        select(
            PartRouteStep.part_id,
            PartRouteStep.step_no,
            Operation.name,
            PartRouteStep.norm_minutes,
        )
        .join(Operation, Operation.id == PartRouteStep.operation_id)
        .where(PartRouteStep.part_id.in_(part_ids))
        .order_by(PartRouteStep.part_id, PartRouteStep.step_no, PartRouteStep.id)
    )
    previews: dict[int, list[PartRoutePreviewStep]] = {part_id: [] for part_id in part_ids}
    for part_id, step_no, operation_name, norm_minutes in rows.all():
        previews[part_id].append(
            PartRoutePreviewStep(
                step_no=step_no,
                operation_name=operation_name,
                norm_minutes=norm_minutes,
            )
        )
    return previews


def _escape_like_prefix(column):
    return func.replace(
        func.replace(func.replace(column, "\\", "\\\\"), "%", "\\%"),
        "_",
        "\\_",
    )


def _dupes_clause(active: str):
    other = aliased(Part)
    variant_match = other.code.like(
        func.concat(_escape_like_prefix(Part.code), VARIANT_SEP, "%"),
        escape="\\",
    )
    variant_filters = [variant_match]
    if active == "true":
        variant_filters.append(other.is_active.is_(True))
    elif active == "false":
        variant_filters.append(other.is_active.is_(False))
    return or_(
        Part.code.contains(VARIANT_SEP),
        exists(select(other.id).where(*variant_filters)),
    )


def to_step(row: PartRouteStep) -> PartRouteStepOut:
    return PartRouteStepOut(
        id=row.id,
        step_no=row.step_no,
        operation_id=row.operation_id,
        operation_code=row.operation.code,
        operation_name=row.operation.name,
        norm_minutes=row.norm_minutes,
        complexity=row.complexity,
    )


def _actor_display(user: User | None) -> str | None:
    if user is None:
        return None
    full = f"{user.surname} {user.name}".strip()
    return full or user.surname


def to_audit(event: AuditEvent) -> AuditEventOut:
    return AuditEventOut(
        id=event.id,
        created_at=event.created_at,
        actor_id=event.actor_id,
        actor_name=_actor_display(event.actor),
        entity_type=event.entity_type,
        entity_id=event.entity_id,
        action=event.action,
        field=event.field,
        old_value=event.old_value,
        new_value=event.new_value,
    )


def _clean_code(value: str) -> str:
    code = value.strip()
    if not code:
        raise HTTPException(status_code=422, detail="Вкажіть код.")
    return code


def _clean_name(value: str) -> str:
    name = value.strip()
    if not name:
        raise HTTPException(status_code=422, detail="Вкажіть назву.")
    return name


def _like(value: str) -> str:
    escaped = value.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
    return f"%{escaped}%"


def _touch(part: Part) -> None:
    part.updated_at = datetime.now(UTC)


def _norm_minutes_str(value: Decimal) -> str:
    text = format(value, "f")
    if "." in text:
        text = text.rstrip("0").rstrip(".")
    return text or "0"


def _route_snapshot(steps: list[PartRouteStepOut]) -> list[dict[str, object]]:
    return [
        {
            "step_no": step.step_no,
            "operation_code": step.operation_code,
            "norm_minutes": _norm_minutes_str(step.norm_minutes),
            "complexity": step.complexity,
        }
        for step in steps
    ]


async def _part_or_404(session: AsyncSession, part_id: int) -> Part:
    part = await session.get(Part, part_id)
    if part is None:
        raise HTTPException(status_code=404, detail="Такої деталі немає.")
    return part


async def _route_steps(session: AsyncSession, part_id: int) -> list[PartRouteStepOut]:
    result = await session.scalars(
        select(PartRouteStep)
        .options(selectinload(PartRouteStep.operation))
        .where(PartRouteStep.part_id == part_id)
        .order_by(PartRouteStep.step_no, PartRouteStep.id)
    )
    return [to_step(row) for row in result]


@router.get("/api/parts", response_model=PartListOut)
async def list_parts(
    q: str = "",
    active: str = "true",
    has_route: str = "all",
    dupes: str = "false",
    operation_id: int | None = None,
    limit: int = 50,
    offset: int = 0,
    sort: str = "code",
    order: str = "asc",
    session: AsyncSession = Depends(get_session),
    _: User = Depends(require_route("parts.list")),
) -> PartListOut:
    if active not in {"true", "false", "all"}:
        raise HTTPException(status_code=422, detail="Оберіть фільтр стану.")
    if has_route not in {"true", "false", "all"}:
        raise HTTPException(status_code=422, detail="Оберіть фільтр маршруту.")
    if dupes not in {"true", "false"}:
        raise HTTPException(status_code=422, detail="Оберіть фільтр дублікатів.")
    if limit < 1 or limit > 200:
        raise HTTPException(status_code=422, detail="Ліміт має бути від 1 до 200.")
    if offset < 0:
        raise HTTPException(status_code=422, detail="Зсув не може бути від’ємним.")
    columns = {
        "code": Part.code,
        "name": Part.name,
    }
    column = columns.get(sort)
    if column is None or order not in {"asc", "desc"}:
        raise HTTPException(status_code=422, detail="Оберіть сортування.")
    statement = select(Part)
    if active == "true":
        statement = statement.where(Part.is_active.is_(True))
    elif active == "false":
        statement = statement.where(Part.is_active.is_(False))
    route_exists = exists().where(PartRouteStep.part_id == Part.id)
    if has_route == "true":
        statement = statement.where(route_exists)
    elif has_route == "false":
        statement = statement.where(~route_exists)
    if dupes == "true":
        statement = statement.where(_dupes_clause(active))
    if operation_id is not None:
        statement = statement.where(
            exists().where(
                PartRouteStep.part_id == Part.id,
                PartRouteStep.operation_id == operation_id,
            )
        )
    needle = q.strip()
    if needle:
        pattern = _like(needle)
        statement = statement.where(
            or_(
                Part.code.ilike(pattern, escape="\\"),
                Part.name.ilike(pattern, escape="\\"),
            )
        )
    ranked = column.desc() if order == "desc" else column.asc()
    total = int(await session.scalar(select(func.count()).select_from(statement.subquery())) or 0)
    parts = list(
        await session.scalars(statement.order_by(ranked, Part.id).limit(limit).offset(offset))
    )
    part_ids = [part.id for part in parts]
    stats = await _route_stats(session, part_ids)
    previews = await _route_previews(session, part_ids)
    items = [
        to_part(
            part,
            stats.get(part.id, (0, None))[0],
            stats.get(part.id, (0, None))[1],
            previews.get(part.id, []),
        )
        for part in parts
    ]
    return PartListOut(items=items, total=total, limit=limit, offset=offset)


@router.post("/api/parts", response_model=PartOut, status_code=201)
async def create_part(
    payload: PartCreate,
    session: AsyncSession = Depends(get_session),
    current: User = Depends(require_route("parts.create")),
) -> PartOut:
    part = Part(
        code=_clean_code(payload.code),
        name=_clean_name(payload.name),
        description=payload.description.strip(),
        is_active=True,
    )
    session.add(part)
    try:
        await session.flush()
        record_audit(
            session,
            actor_id=current.id,
            entity_type="part",
            entity_id=part.id,
            action="created",
        )
        await session.commit()
    except IntegrityError:
        await session.rollback()
        raise HTTPException(status_code=409, detail="Такий код уже є.") from None
    created = await session.get(Part, part.id)
    assert created is not None
    return to_part(created, 0)


@router.put("/api/parts/{part_id}", response_model=PartOut)
async def update_part(
    part_id: int,
    payload: PartUpdate,
    session: AsyncSession = Depends(get_session),
    current: User = Depends(require_route("parts.update")),
) -> PartOut:
    part = await _part_or_404(session, part_id)
    if not part.is_active and not payload.is_active:
        raise HTTPException(status_code=422, detail="Деталь вимкнено.")
    next_code = _clean_code(payload.code)
    next_name = _clean_name(payload.name)
    next_description = payload.description.strip()
    if part.code != next_code:
        record_audit(
            session,
            actor_id=current.id,
            entity_type="part",
            entity_id=part.id,
            action="updated",
            field="code",
            old_value=part.code,
            new_value=next_code,
        )
        part.code = next_code
    if part.name != next_name:
        record_audit(
            session,
            actor_id=current.id,
            entity_type="part",
            entity_id=part.id,
            action="updated",
            field="name",
            old_value=part.name,
            new_value=next_name,
        )
        part.name = next_name
    if part.description != next_description:
        record_audit(
            session,
            actor_id=current.id,
            entity_type="part",
            entity_id=part.id,
            action="updated",
            field="description",
            old_value=part.description,
            new_value=next_description,
        )
        part.description = next_description
    if part.is_active != payload.is_active:
        record_audit(
            session,
            actor_id=current.id,
            entity_type="part",
            entity_id=part.id,
            action="updated",
            field="status",
            old_value=_status_label(part.is_active),
            new_value=_status_label(payload.is_active),
        )
        part.is_active = payload.is_active
    _touch(part)
    try:
        await session.commit()
    except IntegrityError:
        await session.rollback()
        raise HTTPException(status_code=409, detail="Такий код уже є.") from None
    updated = await session.get(Part, part.id)
    assert updated is not None
    stats = await _route_stats(session, [updated.id])
    previews = await _route_previews(session, [updated.id])
    count, max_complexity = stats.get(updated.id, (0, None))
    return to_part(updated, count, max_complexity, previews.get(updated.id, []))


@router.delete("/api/parts/{part_id}", status_code=204)
async def delete_part(
    part_id: int,
    session: AsyncSession = Depends(get_session),
    current: User = Depends(require_route("parts.delete")),
) -> None:
    part = await _part_or_404(session, part_id)
    if not part.is_active:
        raise HTTPException(status_code=422, detail="Деталь уже вимкнено.")
    record_audit(
        session,
        actor_id=current.id,
        entity_type="part",
        entity_id=part.id,
        action="updated",
        field="status",
        old_value="active",
        new_value="disabled",
    )
    part.is_active = False
    _touch(part)
    await session.commit()


@router.get("/api/parts/{part_id}/route", response_model=list[PartRouteStepOut])
async def read_part_route(
    part_id: int,
    session: AsyncSession = Depends(get_session),
    _: User = Depends(require_route("parts.route.read")),
) -> list[PartRouteStepOut]:
    await _part_or_404(session, part_id)
    return await _route_steps(session, part_id)


@router.put("/api/parts/{part_id}/route", response_model=list[PartRouteStepOut])
async def replace_part_route(
    part_id: int,
    payload: list[PartRouteStepIn],
    session: AsyncSession = Depends(get_session),
    current: User = Depends(require_route("parts.route.replace")),
) -> list[PartRouteStepOut]:
    part = await _part_or_404(session, part_id)
    if not part.is_active:
        raise HTTPException(status_code=422, detail="Деталь вимкнено.")
    seen_steps: set[int] = set()
    operation_ids: set[int] = set()
    for item in payload:
        if item.step_no in seen_steps:
            raise HTTPException(status_code=422, detail="Номер операції вже є в маршруті.")
        seen_steps.add(item.step_no)
        operation_ids.add(item.operation_id)
        if item.norm_minutes < Decimal("0"):
            raise HTTPException(status_code=422, detail="Норма не може бути від'ємною.")
    operations: dict[int, Operation] = {}
    if operation_ids:
        found = list(
            await session.scalars(select(Operation).where(Operation.id.in_(operation_ids)))
        )
        operations = {operation.id: operation for operation in found}
    for operation_id in operation_ids:
        operation = operations.get(operation_id)
        if operation is None:
            raise HTTPException(status_code=422, detail="Такої операції немає.")
        if not operation.is_active:
            raise HTTPException(status_code=422, detail="Операція вимкнена.")
    previous = await _route_steps(session, part_id)
    old_snapshot = _route_snapshot(previous)
    new_snapshot = [
        {
            "step_no": item.step_no,
            "operation_code": operations[item.operation_id].code,
            "norm_minutes": _norm_minutes_str(item.norm_minutes),
            "complexity": item.complexity,
        }
        for item in sorted(payload, key=lambda row: row.step_no)
    ]
    await session.execute(delete(PartRouteStep).where(PartRouteStep.part_id == part_id))
    for item in payload:
        session.add(
            PartRouteStep(
                part_id=part_id,
                step_no=item.step_no,
                operation_id=item.operation_id,
                norm_minutes=item.norm_minutes,
                complexity=item.complexity,
            )
        )
    if old_snapshot != new_snapshot:
        record_audit(
            session,
            actor_id=current.id,
            entity_type="part",
            entity_id=part_id,
            action="updated",
            field="route",
            old_value=audit_json(old_snapshot),
            new_value=audit_json(new_snapshot),
        )
    part = await session.get(Part, part_id)
    if part is not None:
        _touch(part)
    await session.commit()
    return await _route_steps(session, part_id)


@router.get("/api/parts/{part_id}/history", response_model=list[AuditEventOut])
async def part_history(
    part_id: int,
    session: AsyncSession = Depends(get_session),
    _: User = Depends(require_route("parts.history")),
) -> list[AuditEventOut]:
    await _part_or_404(session, part_id)
    result = await session.scalars(
        select(AuditEvent)
        .options(selectinload(AuditEvent.actor))
        .where(AuditEvent.entity_type == "part", AuditEvent.entity_id == part_id)
        .order_by(AuditEvent.created_at.desc(), AuditEvent.id.desc())
    )
    return [to_audit(event) for event in result]
