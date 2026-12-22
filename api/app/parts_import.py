from decimal import Decimal

from fastapi import APIRouter, Depends, File, HTTPException, UploadFile
from sqlalchemy import delete, select, text
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.audit import audit_json, record_audit
from app.auth import get_session, require_route
from app.models import Operation, Part, PartRouteStep, User
from app.parts_xlsx import CatalogImportError, drawing_code, read_xlsx_bytes
from app.schemas import PartsImportOut

router = APIRouter()
MAX_IMPORT_BYTES = 5 * 1024 * 1024
IMPORT_LOCK_KEY = 871235
IMPORT_CHUNK = 64 * 1024


def _norm_text(value: object) -> str:
    text = format(Decimal(str(value)), "f")
    if "." in text:
        text = text.rstrip("0").rstrip(".")
    return text or "0"


async def _existing_parts(session: AsyncSession) -> list[Part]:
    return list(
        await session.scalars(select(Part).options(selectinload(Part.route_steps)))
    )


def find_existing(part_payload: dict[str, object], parts: list[Part]) -> Part | None:
    code = str(part_payload["code"])
    name = str(part_payload["name"])
    drawing = str(part_payload.get("drawing") or drawing_code(code))
    for part in parts:
        if drawing_code(part.code) == drawing and part.name == name:
            return part
        if part.code.startswith(f"{drawing}#") and part.name == name:
            return part
    for part in parts:
        if part.code != code:
            continue
        if part.name == name or part.code == drawing:
            return part
        return None
    return None


async def lock_import(session: AsyncSession) -> None:
    await session.execute(text("SELECT pg_advisory_xact_lock(:key)"), {"key": IMPORT_LOCK_KEY})


async def parse_catalog(session: AsyncSession, data: bytes) -> dict[str, object]:
    existing = [
        {"code": part.code, "name": part.name} for part in await _existing_parts(session)
    ]
    try:
        return read_xlsx_bytes(data, existing)
    except CatalogImportError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc


def _same_route(
    current_steps: list[PartRouteStep],
    new_steps: list[dict[str, object]],
    operations: dict[int, Operation],
) -> bool:
    ordered = sorted(current_steps, key=lambda step: (step.step_no, step.id))
    if len(ordered) != len(new_steps):
        return False
    for step, new in zip(ordered, new_steps, strict=True):
        operation = operations.get(step.operation_id)
        if operation is None or operation.name != new["operation_name"]:
            return False
        if step.step_no != new["step_no"]:
            return False
        if _norm_text(step.norm_minutes) != _norm_text(new["norm_minutes"]):
            return False
        if step.complexity != new["complexity"]:
            return False
    return True


async def preview_catalog(session: AsyncSession, data: bytes) -> dict[str, object]:
    payload = await parse_catalog(session, data)
    parts = await _existing_parts(session)
    operations = list(await session.scalars(select(Operation).order_by(Operation.id)))
    operations_by_id = {row.id: row for row in operations}
    operations_by_name: dict[str, list[Operation]] = {}
    for row in operations:
        operations_by_name.setdefault(row.name, []).append(row)

    new_parts = 0
    updated_parts = 0
    unchanged_parts = 0
    renamed_parts = 0
    matched_ids: set[int] = set()
    blocked: list[str] = []
    for item in payload["parts"]:
        assert isinstance(item, dict)
        current = find_existing(item, parts)
        target = str(item["code"])
        holder = next((part for part in parts if part.code == target), None)
        if holder is not None and (current is None or holder.id != current.id):
            blocked.append(f"Код {target} уже є.")
            continue
        if current is None:
            new_parts += 1
            continue
        matched_ids.add(current.id)
        if not current.is_active:
            blocked.append(f"Деталь {current.code} вимкнена.")
            continue
        new_steps = item["steps"]
        assert isinstance(new_steps, list)
        same = (
            current.name == item["name"]
            and current.code == item["code"]
            and _same_route(current.route_steps, new_steps, operations_by_id)
        )
        if current.code != item["code"]:
            renamed_parts += 1
        if same:
            unchanged_parts += 1
        else:
            updated_parts += 1

    new_operations = 0
    for item in payload["operations"]:
        name = str(item["name"])
        found = operations_by_name.get(name, [])
        if len(found) > 1:
            blocked.append(f"Операція «{name}» має кілька рядків у каталозі.")
        elif found and not found[0].is_active:
            blocked.append(f"Операція «{name}» вимкнена.")
        elif not found:
            new_operations += 1

    stats = payload["stats"]
    assert isinstance(stats, dict)
    return {
        "rows": stats["rows"],
        "parts": stats["parts"],
        "operations": stats["operations"],
        "steps": stats["steps"],
        "collapsed_routes": stats["collapsed_routes"],
        "new_parts": new_parts,
        "updated_parts": updated_parts,
        "unchanged_parts": unchanged_parts,
        "renamed_parts": renamed_parts,
        "absent_parts": len([part for part in parts if part.id not in matched_ids]),
        "new_operations": new_operations,
        "errors": blocked,
    }


async def _route_snapshot(session: AsyncSession, part_id: int) -> list[dict[str, object]]:
    rows = list(
        await session.scalars(
            select(PartRouteStep)
            .where(PartRouteStep.part_id == part_id)
            .options(selectinload(PartRouteStep.operation))
            .order_by(PartRouteStep.step_no, PartRouteStep.id)
        )
    )
    return [
        {
            "step_no": row.step_no,
            "operation_code": row.operation.code,
            "norm_minutes": _norm_text(row.norm_minutes),
            "complexity": row.complexity,
        }
        for row in rows
    ]


async def apply_catalog(
    session: AsyncSession,
    data: bytes,
    actor_id: int,
) -> dict[str, object]:
    await lock_import(session)
    preview = await preview_catalog(session, data)
    if preview["errors"]:
        raise HTTPException(status_code=422, detail="\n".join(preview["errors"]))
    payload = await parse_catalog(session, data)
    parts = await _existing_parts(session)
    operations = list(await session.scalars(select(Operation).order_by(Operation.id)))
    by_name: dict[str, list[Operation]] = {}
    highest = 0
    for operation in operations:
        by_name.setdefault(operation.name, []).append(operation)
        if operation.code.isdigit():
            highest = max(highest, int(operation.code))

    op_ids: dict[str, int] = {}
    inserted = 0
    try:
        await _write_catalog(session, payload, by_name, highest, actor_id, op_ids)
        inserted = await _write_parts(session, payload, parts, op_ids, actor_id)
        await session.commit()
    except IntegrityError:
        await session.rollback()
        raise HTTPException(status_code=409, detail="Такий код уже є.") from None
    preview["inserted"] = inserted
    preview["updated"] = preview["updated_parts"]
    return preview


async def _write_catalog(
    session: AsyncSession,
    payload: dict[str, object],
    by_name: dict[str, list[Operation]],
    highest: int,
    actor_id: int,
    op_ids: dict[str, int],
) -> None:
    operations = payload["operations"]
    assert isinstance(operations, list)
    for item in operations:
        assert isinstance(item, dict)
        name = str(item["name"])
        found = by_name.get(name, [])
        if len(found) > 1:
            raise HTTPException(
                status_code=422,
                detail=f"Операція «{name}» має кілька рядків у каталозі.",
            )
        if found:
            if not found[0].is_active:
                raise HTTPException(status_code=422, detail=f"Операція «{name}» вимкнена.")
            op_ids[name] = found[0].id
            continue
        highest += 1
        code = f"{highest:03d}" if highest < 1000 else str(highest)
        created = Operation(code=code, name=name, description="", is_active=True)
        session.add(created)
        await session.flush()
        record_audit(
            session,
            actor_id=actor_id,
            entity_type="operation",
            entity_id=created.id,
            action="created",
        )
        op_ids[name] = created.id
        by_name[name] = [created]


async def _write_parts(
    session: AsyncSession,
    payload: dict[str, object],
    parts: list[Part],
    op_ids: dict[str, int],
    actor_id: int,
) -> int:
    inserted = 0
    items = payload["parts"]
    assert isinstance(items, list)
    for item in items:
        assert isinstance(item, dict)
        current = find_existing(item, parts)
        steps = item["steps"]
        assert isinstance(steps, list)
        if current is None:
            part = Part(
                code=str(item["code"]),
                name=str(item["name"]),
                description="",
                is_active=True,
            )
            session.add(part)
            await session.flush()
            record_audit(
                session,
                actor_id=actor_id,
                entity_type="part",
                entity_id=part.id,
                action="created",
            )
            parts.append(part)
            current = part
            inserted += 1
        else:
            if current.code != item["code"]:
                old_code = current.code
                current.code = str(item["code"])
                record_audit(
                    session,
                    actor_id=actor_id,
                    entity_type="part",
                    entity_id=current.id,
                    action="updated",
                    field="code",
                    old_value=old_code,
                    new_value=current.code,
                )
            if current.name != item["name"]:
                old_name = current.name
                current.name = str(item["name"])
                record_audit(
                    session,
                    actor_id=actor_id,
                    entity_type="part",
                    entity_id=current.id,
                    action="updated",
                    field="name",
                    old_value=old_name,
                    new_value=current.name,
                )
        old_snapshot = await _route_snapshot(session, current.id)
        await session.execute(delete(PartRouteStep).where(PartRouteStep.part_id == current.id))
        for step in steps:
            assert isinstance(step, dict)
            session.add(
                PartRouteStep(
                    part_id=current.id,
                    step_no=int(step["step_no"]),
                    operation_id=op_ids[str(step["operation_name"])],
                    norm_minutes=Decimal(str(step["norm_minutes"])),
                    complexity=step["complexity"],
                )
            )
        await session.flush()
        new_snapshot = await _route_snapshot(session, current.id)
        if old_snapshot != new_snapshot:
            record_audit(
                session,
                actor_id=actor_id,
                entity_type="part",
                entity_id=current.id,
                action="updated",
                field="route",
                old_value=audit_json(old_snapshot),
                new_value=audit_json(new_snapshot),
            )
    return inserted


async def _read_upload(file: UploadFile) -> bytes:
    name = (file.filename or "").lower()
    if name and not name.endswith(".xlsx"):
        raise HTTPException(status_code=422, detail="Потрібен файл Excel (.xlsx).")
    chunks: list[bytes] = []
    total = 0
    while True:
        chunk = await file.read(IMPORT_CHUNK)
        if not chunk:
            break
        total += len(chunk)
        if total > MAX_IMPORT_BYTES:
            raise HTTPException(status_code=422, detail="Файл завеликий.")
        chunks.append(chunk)
    data = b"".join(chunks)
    if not data:
        raise HTTPException(status_code=422, detail="Оберіть файл Excel.")
    return data


@router.post("/api/parts/import/preview", response_model=PartsImportOut)
async def preview_parts_import(
    file: UploadFile = File(...),
    session: AsyncSession = Depends(get_session),
    _: User = Depends(require_route("parts.import.preview")),
) -> PartsImportOut:
    return PartsImportOut(**await preview_catalog(session, await _read_upload(file)))


@router.post("/api/parts/import", response_model=PartsImportOut)
async def apply_parts_import(
    file: UploadFile = File(...),
    session: AsyncSession = Depends(get_session),
    current: User = Depends(require_route("parts.import")),
) -> PartsImportOut:
    return PartsImportOut(
        **await apply_catalog(session, await _read_upload(file), current.id)
    )
