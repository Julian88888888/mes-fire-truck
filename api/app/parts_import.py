import hashlib
import hmac
import json
from datetime import UTC, datetime
from decimal import Decimal
from io import BytesIO

from fastapi import APIRouter, Depends, File, Form, HTTPException, UploadFile
from fastapi.responses import Response
from openpyxl import Workbook
from sqlalchemy import delete, select, text
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.audit import audit_json, record_audit
from app.auth import get_session, require_route
from app.models import Operation, Part, PartRouteStep, PartsImportRun, User
from app.parts_route_diff import diff_routes
from app.parts_xlsx import SHEET_NAME, CatalogImportError, drawing_code, read_xlsx_bytes
from app.schemas import PartsImportOut, PartsImportRunOut
from app.settings import get_settings

router = APIRouter()
MAX_IMPORT_BYTES = 5 * 1024 * 1024
IMPORT_LOCK_KEY = 871235
IMPORT_CHUNK = 64 * 1024
IMPORT_MODES = frozenset({"all", "new_only", "routes_only", "selected"})
STALE_PREVIEW = "Файл або довідник змінився. Перегляньте файл ще раз."


def _norm_text(value: object) -> str:
    text = format(Decimal(str(value)), "f")
    if "." in text:
        text = text.rstrip("0").rstrip(".")
    return text or "0"


def _status_label(is_active: bool) -> str:
    return "active" if is_active else "disabled"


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


def parse_mode(mode: str) -> str:
    if mode not in IMPORT_MODES:
        raise HTTPException(status_code=422, detail="Невідомий режим імпорту.")
    return mode


def parse_selected_codes(raw: str) -> list[str]:
    try:
        data = json.loads(raw or "[]")
    except json.JSONDecodeError as exc:
        raise HTTPException(status_code=422, detail="Некоректний список кодів.") from exc
    if not isinstance(data, list) or not all(isinstance(item, str) for item in data):
        raise HTTPException(status_code=422, detail="Некоректний список кодів.")
    return data


def _in_scope(
    item: dict[str, object],
    current: Part | None,
    mode: str,
    selected: set[str],
) -> bool:
    if mode == "all":
        return True
    if mode == "new_only":
        return current is None
    if mode == "routes_only":
        return current is not None
    return str(item["code"]) in selected


def _file_sha(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def _sign_preview(
    file_sha: str,
    catalog_sha: str,
    mode: str,
    reactivate: bool,
    selected: list[str],
) -> str:
    payload = json.dumps(
        {
            "file": file_sha,
            "catalog": catalog_sha,
            "mode": mode,
            "reactivate": reactivate,
            "selected": sorted(selected),
        },
        separators=(",", ":"),
        sort_keys=True,
    )
    secret = get_settings().jwt_secret.encode()
    return hmac.new(secret, payload.encode(), hashlib.sha256).hexdigest()


def _catalog_sha(
    payload: dict[str, object],
    parts: list[Part],
    operations: list[Operation],
) -> str:
    affected_ids: set[int] = set()
    file_names: set[str] = set()
    items = payload["parts"]
    assert isinstance(items, list)
    for item in items:
        assert isinstance(item, dict)
        current = find_existing(item, parts)
        if current is not None:
            affected_ids.add(current.id)
        holder = next((part for part in parts if part.code == str(item["code"])), None)
        if holder is not None:
            affected_ids.add(holder.id)
        steps = item["steps"]
        assert isinstance(steps, list)
        for step in steps:
            assert isinstance(step, dict)
            file_names.add(str(step["operation_name"]))
    part_rows = []
    for part in sorted((row for row in parts if row.id in affected_ids), key=lambda row: row.id):
        steps = sorted(part.route_steps, key=lambda step: (step.step_no, step.id))
        part_rows.append(
            {
                "id": part.id,
                "code": part.code,
                "name": part.name,
                "is_active": part.is_active,
                "updated_at": part.updated_at.isoformat(),
                "steps": [
                    {
                        "id": step.id,
                        "step_no": step.step_no,
                        "operation_id": step.operation_id,
                        "norm": _norm_text(step.norm_minutes),
                        "complexity": step.complexity,
                    }
                    for step in steps
                ],
            }
        )
    op_rows = [
        {"id": row.id, "name": row.name, "is_active": row.is_active}
        for row in operations
        if row.name in file_names
    ]
    blob = json.dumps(
        {"parts": part_rows, "operations": op_rows},
        separators=(",", ":"),
        sort_keys=True,
    )
    return hashlib.sha256(blob.encode()).hexdigest()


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


def _part_item(
    *,
    code: str,
    name: str,
    part_id: int | None,
    note: str = "",
    route_diff: dict[str, object] | None = None,
) -> dict[str, object]:
    return {
        "code": code,
        "name": name,
        "part_id": part_id,
        "note": note,
        "route_diff": route_diff,
    }


def _current_route_steps(
    current: Part,
    operations: dict[int, Operation],
) -> list[dict[str, object]]:
    ordered = sorted(current.route_steps, key=lambda step: (step.step_no, step.id))
    rows: list[dict[str, object]] = []
    for step in ordered:
        operation = operations.get(step.operation_id)
        rows.append(
            {
                "step_no": step.step_no,
                "operation_name": "" if operation is None else operation.name,
                "norm_minutes": step.norm_minutes,
                "complexity": step.complexity,
            }
        )
    return rows


def _warning_note(steps: list[dict[str, object]]) -> str:
    notes: list[str] = []
    if any(step.get("complexity") is None for step in steps):
        notes.append("порожня складність")
    if any(Decimal(str(step["norm_minutes"])) == 0 for step in steps):
        notes.append("нульова норма")
    return ", ".join(notes)


def _scoped_operations(
    payload: dict[str, object],
    parts: list[Part],
    mode: str,
    selected: set[str],
) -> list[dict[str, object]]:
    names: set[str] = set()
    items = payload["parts"]
    assert isinstance(items, list)
    for item in items:
        assert isinstance(item, dict)
        current = find_existing(item, parts)
        if not _in_scope(item, current, mode, selected):
            continue
        steps = item["steps"]
        assert isinstance(steps, list)
        for step in steps:
            assert isinstance(step, dict)
            names.add(str(step["operation_name"]))
    return [{"name": name} for name in sorted(names)]


async def preview_catalog(
    session: AsyncSession,
    data: bytes,
    *,
    mode: str = "all",
    reactivate: bool = False,
    selected_codes: list[str] | None = None,
) -> dict[str, object]:
    mode = parse_mode(mode)
    selected = selected_codes or []
    selected_set = set(selected)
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
    error_items: list[dict[str, object]] = []
    new_part_items: list[dict[str, object]] = []
    updated_part_items: list[dict[str, object]] = []
    renamed_part_items: list[dict[str, object]] = []
    warning_items: list[dict[str, object]] = []
    file_codes = set()
    items = payload["parts"]
    assert isinstance(items, list)
    if mode == "selected":
        if not selected:
            message = "Оберіть хоча б один код."
            blocked.append(message)
            error_items.append({"message": message, "kind": "selected_empty"})
        file_codes = {str(item["code"]) for item in items if isinstance(item, dict)}
        for code in selected:
            if code not in file_codes:
                message = f"Коду {code} немає у файлі."
                blocked.append(message)
                error_items.append({"message": message, "kind": "unknown_code", "code": code})

    for item in items:
        assert isinstance(item, dict)
        current = find_existing(item, parts)
        target = str(item["code"])
        name = str(item["name"])
        new_steps = item["steps"]
        assert isinstance(new_steps, list)
        in_scope = _in_scope(item, current, mode, selected_set)
        warning = _warning_note(new_steps)
        if warning and in_scope:
            warning_items.append(
                _part_item(
                    code=target,
                    name=name,
                    part_id=None if current is None else current.id,
                    note=warning,
                    route_diff=diff_routes(
                        [] if current is None else _current_route_steps(current, operations_by_id),
                        new_steps,
                    ),
                )
            )
        holder = next((part for part in parts if part.code == target), None)
        if holder is not None and (current is None or holder.id != current.id):
            if in_scope and mode != "routes_only":
                message = f"Код {target} уже є."
                blocked.append(message)
                error_items.append(
                    {
                        "message": message,
                        "kind": "occupied_code",
                        "code": target,
                        "holder_part_id": holder.id,
                        "holder_code": holder.code,
                        "holder_name": holder.name,
                    }
                )
            if current is not None:
                matched_ids.add(current.id)
            continue
        if current is None:
            if in_scope:
                new_parts += 1
                new_part_items.append(
                    _part_item(
                        code=target,
                        name=name,
                        part_id=None,
                        note="нова деталь",
                        route_diff=diff_routes([], new_steps),
                    )
                )
            continue
        matched_ids.add(current.id)
        if not in_scope:
            continue
        if not current.is_active:
            if not reactivate:
                message = f"Деталь {current.code} вимкнена."
                blocked.append(message)
                error_items.append(
                    {
                        "message": message,
                        "kind": "disabled_part",
                        "code": current.code,
                        "holder_part_id": current.id,
                        "holder_code": current.code,
                        "holder_name": current.name,
                    }
                )
                continue
        current_steps = _current_route_steps(current, operations_by_id)
        same = (
            current.name == item["name"]
            and current.code == item["code"]
            and _same_route(current.route_steps, new_steps, operations_by_id)
        )
        route_diff = diff_routes(current_steps, new_steps)
        if current.code != item["code"]:
            renamed_parts += 1
            renamed_part_items.append(
                _part_item(
                    code=target,
                    name=name,
                    part_id=current.id,
                    note=f"було {current.code}",
                    route_diff=route_diff,
                )
            )
        if same:
            unchanged_parts += 1
        else:
            updated_parts += 1
            updated_part_items.append(
                _part_item(
                    code=target,
                    name=name,
                    part_id=current.id,
                    note="оновлення",
                    route_diff=route_diff,
                )
            )

    new_operations = 0
    scoped_ops = _scoped_operations(payload, parts, mode, selected_set)
    scoped_names = {str(item["name"]) for item in scoped_ops}
    operations_payload = payload["operations"]
    assert isinstance(operations_payload, list)
    for item in operations_payload:
        assert isinstance(item, dict)
        op_name = str(item["name"])
        found = operations_by_name.get(op_name, [])
        in_scope = op_name in scoped_names
        if len(found) > 1:
            if in_scope:
                message = f"Операція «{op_name}» має кілька рядків у каталозі."
                blocked.append(message)
                error_items.append({"message": message, "kind": "duplicate_operation", "code": None})
        elif found and not found[0].is_active:
            if in_scope and not reactivate:
                message = f"Операція «{op_name}» вимкнена."
                blocked.append(message)
                error_items.append(
                    {
                        "message": message,
                        "kind": "disabled_operation",
                        "code": found[0].code,
                        "holder_part_id": None,
                        "holder_code": found[0].code,
                        "holder_name": found[0].name,
                    }
                )
        elif not found:
            if in_scope:
                new_operations += 1

    stats = payload["stats"]
    assert isinstance(stats, dict)
    absent = [part for part in parts if part.id not in matched_ids]
    catalog_sha = _catalog_sha(payload, parts, operations)
    return {
        "rows": stats["rows"],
        "parts": stats["parts"],
        "operations": stats["operations"],
        "steps": stats["steps"],
        "collapsed_routes": stats["collapsed_routes"],
        "complexity_null": stats.get("complexity_null", 0),
        "norm_zero": stats.get("norm_zero", 0),
        "new_parts": new_parts,
        "updated_parts": updated_parts,
        "unchanged_parts": unchanged_parts,
        "renamed_parts": renamed_parts,
        "absent_parts": len(absent),
        "new_operations": new_operations,
        "errors": blocked,
        "error_items": error_items,
        "new_part_items": new_part_items,
        "updated_part_items": updated_part_items,
        "renamed_part_items": renamed_part_items,
        "absent_part_items": [
            _part_item(
                code=part.code,
                name=part.name,
                part_id=part.id,
                note="немає у файлі",
            )
            for part in absent
        ],
        "warning_items": warning_items,
        "preview_token": _sign_preview(
            _file_sha(data),
            catalog_sha,
            mode,
            reactivate,
            selected,
        ),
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


def _tokens_match(given: str, expected: str) -> bool:
    if not given or not expected or len(given) != len(expected):
        return False
    return hmac.compare_digest(given, expected)


async def apply_catalog(
    session: AsyncSession,
    data: bytes,
    actor_id: int,
    *,
    preview_token: str,
    mode: str = "all",
    reactivate: bool = False,
    selected_codes: list[str] | None = None,
    filename: str = "catalog.xlsx",
) -> dict[str, object]:
    mode = parse_mode(mode)
    selected = selected_codes or []
    if not preview_token:
        raise HTTPException(status_code=422, detail="Потрібен попередній перегляд.")
    preview = await preview_catalog(
        session,
        data,
        mode=mode,
        reactivate=reactivate,
        selected_codes=selected,
    )
    if not _tokens_match(preview_token, str(preview["preview_token"])):
        raise HTTPException(status_code=409, detail=STALE_PREVIEW)
    if preview["errors"]:
        raise HTTPException(status_code=422, detail="\n".join(preview["errors"]))
    await lock_import(session)
    preview = await preview_catalog(
        session,
        data,
        mode=mode,
        reactivate=reactivate,
        selected_codes=selected,
    )
    if not _tokens_match(preview_token, str(preview["preview_token"])):
        raise HTTPException(status_code=409, detail=STALE_PREVIEW)
    if preview["errors"]:
        raise HTTPException(status_code=422, detail="\n".join(preview["errors"]))
    payload = await parse_catalog(session, data)
    parts = await _existing_parts(session)
    selected_set = set(selected)
    scoped_parts = []
    items = payload["parts"]
    assert isinstance(items, list)
    for item in items:
        assert isinstance(item, dict)
        current = find_existing(item, parts)
        if _in_scope(item, current, mode, selected_set):
            scoped_parts.append(item)
    payload = {
        **payload,
        "parts": scoped_parts,
        "operations": _scoped_operations(payload, parts, mode, selected_set),
    }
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
        await _write_catalog(
            session, payload, by_name, highest, actor_id, op_ids, reactivate
        )
        operations = list(await session.scalars(select(Operation).order_by(Operation.id)))
        operations_by_id = {row.id: row for row in operations}
        inserted = await _write_parts(
            session,
            payload,
            parts,
            op_ids,
            actor_id,
            operations_by_id,
            mode,
            reactivate,
        )
        session.add(
            PartsImportRun(
                actor_id=actor_id,
                filename=filename[:255] or "catalog.xlsx",
                mode=mode,
                reactivate=reactivate,
                inserted=inserted,
                updated_parts=int(preview["updated_parts"]),
                new_operations=int(preview["new_operations"]),
            )
        )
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
    reactivate: bool,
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
            operation = found[0]
            if not operation.is_active:
                if not reactivate:
                    raise HTTPException(status_code=422, detail=f"Операція «{name}» вимкнена.")
                operation.is_active = True
                operation.updated_at = datetime.now(UTC)
                record_audit(
                    session,
                    actor_id=actor_id,
                    entity_type="operation",
                    entity_id=operation.id,
                    action="updated",
                    field="status",
                    old_value=_status_label(False),
                    new_value=_status_label(True),
                )
            op_ids[name] = operation.id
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
    operations_by_id: dict[int, Operation],
    mode: str,
    reactivate: bool,
) -> int:
    inserted = 0
    items = payload["parts"]
    assert isinstance(items, list)
    for item in items:
        assert isinstance(item, dict)
        current = find_existing(item, parts)
        steps = item["steps"]
        assert isinstance(steps, list)
        created = False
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
            created = True
        else:
            if not current.is_active:
                if not reactivate:
                    raise HTTPException(
                        status_code=422,
                        detail=f"Деталь {current.code} вимкнена.",
                    )
                current.is_active = True
                current.updated_at = datetime.now(UTC)
                record_audit(
                    session,
                    actor_id=actor_id,
                    entity_type="part",
                    entity_id=current.id,
                    action="updated",
                    field="status",
                    old_value=_status_label(False),
                    new_value=_status_label(True),
                )
            if mode != "routes_only":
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
        if not created and _same_route(current.route_steps, steps, operations_by_id):
            continue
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
    mode: str = Form("all"),
    reactivate: bool = Form(False),
    selected_codes: str = Form("[]"),
    session: AsyncSession = Depends(get_session),
    _: User = Depends(require_route("parts.import.preview")),
) -> PartsImportOut:
    return PartsImportOut(
        **await preview_catalog(
            session,
            await _read_upload(file),
            mode=mode,
            reactivate=reactivate,
            selected_codes=parse_selected_codes(selected_codes),
        )
    )


@router.post("/api/parts/import", response_model=PartsImportOut)
async def apply_parts_import(
    file: UploadFile = File(...),
    preview_token: str = Form(""),
    mode: str = Form("all"),
    reactivate: bool = Form(False),
    selected_codes: str = Form("[]"),
    session: AsyncSession = Depends(get_session),
    current: User = Depends(require_route("parts.import")),
) -> PartsImportOut:
    return PartsImportOut(
        **await apply_catalog(
            session,
            await _read_upload(file),
            current.id,
            preview_token=preview_token,
            mode=mode,
            reactivate=reactivate,
            selected_codes=parse_selected_codes(selected_codes),
            filename=file.filename or "catalog.xlsx",
        )
    )


@router.get("/api/parts/import/history", response_model=list[PartsImportRunOut])
async def list_parts_import_history(
    session: AsyncSession = Depends(get_session),
    _: User = Depends(require_route("parts.import.history")),
) -> list[PartsImportRunOut]:
    rows = list(
        await session.scalars(
            select(PartsImportRun).order_by(
                PartsImportRun.created_at.desc(),
                PartsImportRun.id.desc(),
            ).limit(20)
        )
    )
    return [
        PartsImportRunOut(
            id=row.id,
            created_at=row.created_at,
            actor_id=row.actor_id,
            filename=row.filename,
            mode=row.mode,
            reactivate=row.reactivate,
            inserted=row.inserted,
            updated_parts=row.updated_parts,
            new_operations=row.new_operations,
        )
        for row in rows
    ]


XLSX_MEDIA = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
CATALOG_HEADER = ["деталь", "операція", "норма, хв.", "Складність"]


def _xlsx_bytes(rows: list[tuple[object, object, object, object]]) -> bytes:
    book = Workbook()
    sheet = book.active
    sheet.title = SHEET_NAME
    sheet.append(CATALOG_HEADER)
    for row in rows:
        sheet.append(list(row))
    buffer = BytesIO()
    book.save(buffer)
    return buffer.getvalue()


def _xlsx_response(data: bytes, filename: str) -> Response:
    return Response(
        content=data,
        media_type=XLSX_MEDIA,
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )


def _export_norm(value: object) -> object:
    text = _norm_text(value)
    if "." in text:
        return float(text)
    return int(text)


@router.get("/api/parts/import/template")
async def download_parts_import_template(
    _: User = Depends(require_route("parts.import.template")),
) -> Response:
    return _xlsx_response(_xlsx_bytes([]), "shablon-dovidnyk-detalei.xlsx")


@router.get("/api/parts/import/export")
async def export_parts_catalog(
    session: AsyncSession = Depends(get_session),
    _: User = Depends(require_route("parts.import.export")),
) -> Response:
    parts = list(
        await session.scalars(
            select(Part)
            .where(Part.is_active.is_(True))
            .options(selectinload(Part.route_steps).selectinload(PartRouteStep.operation))
            .order_by(Part.code)
        )
    )
    rows: list[tuple[object, object, object, object]] = []
    for part in parts:
        source = f"{drawing_code(part.code)}_{part.name}"
        steps = sorted(part.route_steps, key=lambda step: (step.step_no, step.id))
        if not steps:
            rows.append((source, None, None, None))
            continue
        for step in steps:
            rows.append(
                (
                    source,
                    step.operation.name,
                    _export_norm(step.norm_minutes),
                    step.complexity,
                )
            )
    return _xlsx_response(_xlsx_bytes(rows), "dovidnyk-detalei.xlsx")
