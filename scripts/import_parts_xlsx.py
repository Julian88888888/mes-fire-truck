"""Import parts catalog and routes from the shop Excel workbook.

Host (needs openpyxl):
  python scripts/import_parts_xlsx.py dump "C:\\path\\to\\file.xlsx" parts_import.json

API container (psycopg already installed; mount scripts only for this run):
  docker compose run --rm --no-deps \\
    -v "${PWD}/scripts:/scripts:ro" \\
    -v "${PWD}/parts_import.json:/data/parts_import.json" \\
    --entrypoint python api /scripts/import_parts_xlsx.py load /data/parts_import.json

Default load inserts only new part codes. Existing catalog rows stay untouched.
  --replace     overwrite name and route of existing codes
  --reactivate  turn disabled parts/operations back on (off by default)

Or one-shot on the host if ALEMBIC_DATABASE_URL points at localhost:5434 and
psycopg is installed:
  python scripts/import_parts_xlsx.py import "C:\\path\\to\\file.xlsx"
"""

from __future__ import annotations

import argparse
import importlib.util
import json
import os
import sys
from collections import defaultdict
from decimal import Decimal, InvalidOperation
from pathlib import Path


DEFAULT_XLSX = Path.home() / "Downloads" / "Новая таблица (5).xlsx"
SHEET_NAME = "Довідник деталей"
EMPTY_COMPLEXITY = {"", "сфц"}


class CatalogImportError(Exception):
    """Row or catalog problem that must stop the import."""


def _load_dotenv(path: Path) -> None:
    if not path.is_file():
        return
    for line in path.read_text(encoding="utf-8").splitlines():
        raw = line.strip()
        if not raw or raw.startswith("#") or "=" not in raw:
            continue
        key, value = raw.split("=", 1)
        key = key.strip()
        value = value.strip().strip('"').strip("'")
        os.environ.setdefault(key, value)


def split_part(raw: str) -> tuple[str, str]:
    text = raw.strip()
    if "_" in text:
        code, name = text.rsplit("_", 1)
        code = code.strip() or text
        name = name.strip() or code
        return code[:64], name[:200]
    return text[:64], text[:200]


def parse_complexity(value: object, where: str) -> int | None:
    if value is None:
        return None
    if isinstance(value, bool):
        raise CatalogImportError(f"{where}: некоректна складність.")
    if isinstance(value, int):
        if 1 <= value <= 5:
            return value
        raise CatalogImportError(f"{where}: складність має бути від 1 до 5.")
    if isinstance(value, float):
        if value.is_integer() and 1 <= int(value) <= 5:
            return int(value)
        raise CatalogImportError(f"{where}: складність має бути цілим числом від 1 до 5.")
    text = str(value).strip().replace(",", ".")
    if text.casefold() in EMPTY_COMPLEXITY:
        return None
    try:
        number = Decimal(text)
    except (InvalidOperation, ValueError) as exc:
        raise CatalogImportError(f"{where}: некоректна складність «{value}».") from exc
    if number != number.to_integral_value() or not (1 <= int(number) <= 5):
        raise CatalogImportError(f"{where}: складність має бути цілим числом від 1 до 5.")
    return int(number)


def parse_step_no(value: object, where: str) -> int:
    if value is None or isinstance(value, bool):
        raise CatalogImportError(f"{where}: номер кроку має бути цілим числом більше 0.")
    if isinstance(value, int):
        number = value
    elif isinstance(value, float):
        if not value.is_integer():
            raise CatalogImportError(f"{where}: номер кроку має бути цілим числом більше 0.")
        number = int(value)
    else:
        text = str(value).strip()
        if not text.isdigit():
            raise CatalogImportError(f"{where}: номер кроку має бути цілим числом більше 0.")
        number = int(text)
    if number <= 0:
        raise CatalogImportError(f"{where}: номер кроку має бути цілим числом більше 0.")
    return number


def parse_norm(value: object, where: str) -> str:
    if value is None or value == "":
        raise CatalogImportError(f"{where}: порожня норма.")
    if isinstance(value, bool):
        raise CatalogImportError(f"{where}: некоректна норма.")
    if isinstance(value, (int, float, Decimal)):
        number = Decimal(str(value))
    else:
        text = str(value).strip().replace(",", ".")
        if not text:
            raise CatalogImportError(f"{where}: порожня норма.")
        try:
            number = Decimal(text)
        except (InvalidOperation, ValueError) as exc:
            raise CatalogImportError(f"{where}: некоректна норма «{value}».") from exc
    if number < 0:
        raise CatalogImportError(f"{where}: норма не може бути від’ємною.")
    return format(number, "f")


def read_xlsx(path: Path) -> dict[str, object]:
    try:
        import openpyxl
    except ImportError as exc:  # pragma: no cover
        raise SystemExit("Потрібен пакет openpyxl: pip install openpyxl") from exc

    wb = openpyxl.load_workbook(path, data_only=True, read_only=True)
    if SHEET_NAME not in wb.sheetnames:
        raise SystemExit(f"Немає аркуша «{SHEET_NAME}». Є: {wb.sheetnames}")
    ws = wb[SHEET_NAME]

    operation_names: set[str] = set()
    parts: dict[str, dict[str, object]] = {}
    steps_by_part: dict[str, list[dict[str, object]]] = defaultdict(list)
    errors: list[str] = []

    null_complexity = 0
    zero_norms = 0
    rows = 0

    for index, row in enumerate(ws.iter_rows(min_row=2, values_only=True), start=2):
        part_raw, op_raw, norm_raw, complexity_raw = row[0], row[1], row[2], row[3]
        if part_raw is None and op_raw is None:
            continue
        where = f"Рядок {index}"
        if part_raw is None or op_raw is None:
            errors.append(f"{where}: порожня деталь або операція.")
            continue
        part_key = str(part_raw).strip()
        op_name = str(op_raw).strip()
        if not part_key or not op_name:
            errors.append(f"{where}: порожня деталь або операція.")
            continue

        try:
            complexity = parse_complexity(complexity_raw, where)
            norm = parse_norm(norm_raw, where)
        except CatalogImportError as exc:
            errors.append(str(exc))
            continue

        base_code, name = split_part(part_key)
        code = base_code
        existing = parts.get(code)
        if existing is not None and existing["source"] != part_key:
            n = 2
            while True:
                suffix = f"#{n}"
                candidate = f"{base_code[: 64 - len(suffix)]}{suffix}"
                other = parts.get(candidate)
                if other is None or other["source"] == part_key:
                    code = candidate
                    break
                n += 1
        if code not in parts:
            parts[code] = {"code": code, "name": name, "source": part_key}
        operation_names.add(op_name)

        if complexity is None:
            null_complexity += 1
        if Decimal(norm) == 0:
            zero_norms += 1

        steps_by_part[code].append(
            {
                "operation_name": op_name,
                "norm_minutes": norm,
                "complexity": complexity,
            }
        )
        rows += 1

    wb.close()
    if errors:
        preview = "\n".join(errors[:20])
        extra = f"\n… ще {len(errors) - 20}" if len(errors) > 20 else ""
        raise SystemExit(f"Імпорт зупинено, помилок: {len(errors)}\n{preview}{extra}")

    payload = {
        "operations": [{"name": name} for name in sorted(operation_names)],
        "parts": [],
        "stats": {
            "rows": rows,
            "parts": len(parts),
            "operations": len(operation_names),
            "steps": sum(len(steps) for steps in steps_by_part.values()),
            "complexity_null": null_complexity,
            "norm_zero": zero_norms,
        },
    }
    for code, part in sorted(parts.items()):
        steps = []
        for step_no, step in enumerate(steps_by_part[code], start=1):
            steps.append(
                {
                    "step_no": step_no,
                    "operation_name": step["operation_name"],
                    "norm_minutes": step["norm_minutes"],
                    "complexity": step["complexity"],
                }
            )
        payload["parts"].append(
            {
                "code": part["code"],
                "name": part["name"],
                "steps": steps,
            }
        )
    return payload


def database_url() -> str:
    root = Path(__file__).resolve().parents[1]
    _load_dotenv(root / ".env")
    url = os.environ.get("IMPORT_DATABASE_URL") or os.environ.get("ALEMBIC_DATABASE_URL")
    if not url:
        raise SystemExit("Не задано ALEMBIC_DATABASE_URL або IMPORT_DATABASE_URL.")
    in_docker = Path("/.dockerenv").exists()
    if "@db:5432/" in url and "IMPORT_DATABASE_URL" not in os.environ and not in_docker:
        url = url.replace("@db:5432/", "@127.0.0.1:5434/")
    for prefix in ("postgresql+psycopg://", "postgresql+asyncpg://", "postgres+psycopg://"):
        if url.startswith(prefix):
            url = "postgresql://" + url[len(prefix) :]
            break
    return url


def _clip_audit(value: str) -> str:
    clipped = _clip_audit_value(value)
    return value if clipped is None else clipped


def _clip_audit_value(value: str | None) -> str | None:
    candidates = [
        Path("/app/app/audit_limits.py"),
        Path(__file__).resolve().parents[1] / "api" / "app" / "audit_limits.py",
    ]
    for path in candidates:
        if path.is_file():
            spec = importlib.util.spec_from_file_location("audit_limits", path)
            if spec is None or spec.loader is None:
                continue
            module = importlib.util.module_from_spec(spec)
            spec.loader.exec_module(module)
            return module.clip_audit_value(value)
    raise SystemExit("Не знайдено api/app/audit_limits.py для обрізання журналу.")


def _audit(
    cur: object,
    *,
    entity_type: str,
    entity_id: int,
    action: str,
    field: str = "",
    old_value: str | None = None,
    new_value: str | None = None,
) -> None:
    cur.execute(
        """
        INSERT INTO audit_events
          (actor_id, entity_type, entity_id, action, field, old_value, new_value)
        VALUES (NULL, %s, %s, %s, %s, %s, %s)
        """,
        (
            entity_type,
            entity_id,
            action,
            field,
            None if old_value is None else _clip_audit(old_value),
            None if new_value is None else _clip_audit(new_value),
        ),
    )


def _route_snapshot(cur: object, part_id: int) -> list[dict[str, object]]:
    cur.execute(
        """
        SELECT s.step_no, o.code, s.norm_minutes, s.complexity
        FROM part_route_steps s
        JOIN operations o ON o.id = s.operation_id
        WHERE s.part_id = %s
        ORDER BY s.step_no, s.id
        """,
        (part_id,),
    )
    rows = []
    for step_no, code, norm, complexity in cur.fetchall():
        text = format(Decimal(str(norm)), "f")
        if "." in text:
            text = text.rstrip("0").rstrip(".")
        rows.append(
            {
                "step_no": step_no,
                "operation_code": code,
                "norm_minutes": text or "0",
                "complexity": complexity,
            }
        )
    return rows


def _normalized_steps(part: dict[str, object]) -> list[dict[str, object]]:
    steps = part.get("steps")
    if not isinstance(steps, list):
        raise SystemExit(f"Деталь {part.get('code')}: немає списку кроків.")
    normalized: list[dict[str, object]] = []
    seen: set[int] = set()
    for step in steps:
        if not isinstance(step, dict):
            raise SystemExit(f"Деталь {part.get('code')}: некоректний крок.")
        where = f"Деталь {part.get('code')}, крок {step.get('step_no')}"
        try:
            step_no = parse_step_no(step.get("step_no"), where)
            complexity = parse_complexity(step.get("complexity"), where)
            norm = parse_norm(step.get("norm_minutes"), where)
        except CatalogImportError as exc:
            raise SystemExit(str(exc)) from exc
        if step_no in seen:
            raise SystemExit(f"Деталь {part.get('code')}: номер кроку {step_no} повторюється.")
        seen.add(step_no)
        name = str(step.get("operation_name") or "").strip()
        if not name:
            raise SystemExit(f"{where}: порожня операція.")
        normalized.append(
            {
                "step_no": step_no,
                "operation_name": name,
                "norm_minutes": norm,
                "complexity": complexity,
            }
        )
    return normalized


def apply_payload(
    payload: dict[str, object],
    *,
    replace: bool = False,
    reactivate: bool = False,
) -> None:
    try:
        import psycopg
    except ImportError as exc:  # pragma: no cover
        raise SystemExit("Потрібен пакет psycopg: pip install 'psycopg[binary]'") from exc

    url = database_url()
    parts = payload["parts"]
    assert isinstance(parts, list)

    inserted_parts = 0
    skipped_parts = 0
    replaced_parts = 0

    with psycopg.connect(url) as conn:
        with conn.cursor() as cur:
            planned: list[tuple[dict[str, object], str]] = []
            for part in parts:
                if not isinstance(part, dict):
                    raise SystemExit("Некоректний рядок деталі в JSON.")
                code = str(part.get("code") or "").strip()
                name = str(part.get("name") or "").strip()
                if not code or not name:
                    raise SystemExit("У JSON є деталь без коду або назви.")
                cur.execute("SELECT id FROM parts WHERE code = %s", (code,))
                exists = cur.fetchone() is not None
                if exists and not replace:
                    skipped_parts += 1
                    continue
                planned.append((part, "replace" if exists else "insert"))

            needed_names: set[str] = set()
            normalized_by_code: dict[str, list[dict[str, object]]] = {}
            for part, _kind in planned:
                steps = _normalized_steps(part)
                normalized_by_code[str(part["code"])] = steps
                for step in steps:
                    needed_names.add(str(step["operation_name"]))

            op_ids: dict[str, int] = {}
            cur.execute("SELECT code FROM operations")
            highest = 0
            for (code,) in cur.fetchall():
                if str(code).isdigit():
                    highest = max(highest, int(code))

            for name in sorted(needed_names):
                cur.execute(
                    "SELECT id, code, is_active FROM operations WHERE name = %s ORDER BY id",
                    (name,),
                )
                found = cur.fetchall()
                if len(found) > 1:
                    raise SystemExit(
                        f"Операція «{name}» має кілька рядків у каталозі. Уточніть код."
                    )
                if found:
                    op_id, _op_code, is_active = found[0]
                    if not is_active:
                        if not reactivate:
                            raise SystemExit(
                                f"Операція «{name}» вимкнена. Увімкніть її або додайте --reactivate."
                            )
                        cur.execute(
                            """
                            UPDATE operations
                            SET is_active = true, updated_at = now()
                            WHERE id = %s
                            """,
                            (op_id,),
                        )
                        _audit(
                            cur,
                            entity_type="operation",
                            entity_id=op_id,
                            action="updated",
                            field="status",
                            old_value="disabled",
                            new_value="active",
                        )
                    op_ids[name] = op_id
                    continue
                highest += 1
                code = f"{highest:03d}" if highest < 1000 else str(highest)
                cur.execute(
                    """
                    INSERT INTO operations (code, name, description, is_active)
                    VALUES (%s, %s, '', true)
                    RETURNING id
                    """,
                    (code, name),
                )
                op_id = cur.fetchone()[0]
                op_ids[name] = op_id
                _audit(
                    cur,
                    entity_type="operation",
                    entity_id=op_id,
                    action="created",
                )

            for part, kind in planned:
                code = str(part["code"])
                name = str(part["name"])
                steps = normalized_by_code[code]
                if kind == "insert":
                    cur.execute(
                        """
                        INSERT INTO parts (code, name, description, is_active)
                        VALUES (%s, %s, '', true)
                        RETURNING id
                        """,
                        (code, name),
                    )
                    part_id = cur.fetchone()[0]
                    _audit(cur, entity_type="part", entity_id=part_id, action="created")
                    _write_route(cur, part_id, steps, op_ids)
                    new_snapshot = _route_snapshot(cur, part_id)
                    _audit(
                        cur,
                        entity_type="part",
                        entity_id=part_id,
                        action="updated",
                        field="route",
                        old_value=json.dumps([], ensure_ascii=False),
                        new_value=json.dumps(new_snapshot, ensure_ascii=False),
                    )
                    inserted_parts += 1
                    continue

                cur.execute(
                    "SELECT id, name, is_active FROM parts WHERE code = %s",
                    (code,),
                )
                existing = cur.fetchone()
                assert existing is not None
                part_id, old_name, is_active = existing
                if not is_active and not reactivate:
                    raise SystemExit(
                        f"Деталь {code} вимкнена. Увімкніть її або додайте --reactivate."
                    )
                if not is_active and reactivate:
                    cur.execute(
                        """
                        UPDATE parts
                        SET is_active = true, updated_at = now()
                        WHERE id = %s
                        """,
                        (part_id,),
                    )
                    _audit(
                        cur,
                        entity_type="part",
                        entity_id=part_id,
                        action="updated",
                        field="status",
                        old_value="disabled",
                        new_value="active",
                    )
                if old_name != name:
                    cur.execute(
                        """
                        UPDATE parts
                        SET name = %s, updated_at = now()
                        WHERE id = %s
                        """,
                        (name, part_id),
                    )
                    _audit(
                        cur,
                        entity_type="part",
                        entity_id=part_id,
                        action="updated",
                        field="name",
                        old_value=old_name,
                        new_value=name,
                    )
                old_snapshot = _route_snapshot(cur, part_id)
                _write_route(cur, part_id, steps, op_ids)
                new_snapshot = _route_snapshot(cur, part_id)
                if old_snapshot != new_snapshot:
                    _audit(
                        cur,
                        entity_type="part",
                        entity_id=part_id,
                        action="updated",
                        field="route",
                        old_value=json.dumps(old_snapshot, ensure_ascii=False),
                        new_value=json.dumps(new_snapshot, ensure_ascii=False),
                    )
                replaced_parts += 1
        conn.commit()

    stats = payload.get("stats", {})
    print(
        "Імпорт завершено:",
        f"inserted={inserted_parts}",
        f"skipped={skipped_parts}",
        f"replaced={replaced_parts}",
        f"parts={stats.get('parts')}",
        f"operations={stats.get('operations')}",
        f"steps={stats.get('steps')}",
        f"complexity_null={stats.get('complexity_null')}",
        f"norm_zero={stats.get('norm_zero')}",
    )


def _write_route(
    cur: object,
    part_id: int,
    steps: list[dict[str, object]],
    op_ids: dict[str, int],
) -> None:
    cur.execute("DELETE FROM part_route_steps WHERE part_id = %s", (part_id,))
    for step in steps:
        op_name = str(step["operation_name"])
        if op_name not in op_ids:
            raise SystemExit(f"Немає операції «{op_name}» для кроку маршруту.")
        cur.execute(
            """
            INSERT INTO part_route_steps
              (part_id, step_no, operation_id, norm_minutes, complexity)
            VALUES (%s, %s, %s, %s, %s)
            """,
            (
                part_id,
                step["step_no"],
                op_ids[op_name],
                step["norm_minutes"],
                step["complexity"],
            ),
        )


def cmd_dump(xlsx: Path, out: Path) -> None:
    payload = read_xlsx(xlsx)
    out.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")
    stats = payload["stats"]
    print(
        "Dump:",
        f"rows={stats['rows']}",
        f"parts={stats['parts']}",
        f"operations={stats['operations']}",
        f"steps={stats['steps']}",
        f"→ {out}",
    )


def cmd_load(path: Path, *, replace: bool, reactivate: bool) -> None:
    payload = json.loads(path.read_text(encoding="utf-8"))
    apply_payload(payload, replace=replace, reactivate=reactivate)


def cmd_import(xlsx: Path, *, replace: bool, reactivate: bool) -> None:
    apply_payload(read_xlsx(xlsx), replace=replace, reactivate=reactivate)


def _add_write_flags(parser: argparse.ArgumentParser) -> None:
    parser.add_argument(
        "--replace",
        action="store_true",
        help="Overwrite name and route of existing part codes",
    )
    parser.add_argument(
        "--reactivate",
        action="store_true",
        help="Re-enable disabled parts and operations",
    )


def main(argv: list[str] | None = None) -> None:
    parser = argparse.ArgumentParser(description="Import parts routes from Excel")
    sub = parser.add_subparsers(dest="command", required=True)

    dump = sub.add_parser("dump", help="Excel → JSON")
    dump.add_argument("xlsx", nargs="?", type=Path, default=DEFAULT_XLSX)
    dump.add_argument("out", nargs="?", type=Path, default=Path("parts_import.json"))

    load = sub.add_parser("load", help="JSON → database")
    load.add_argument("json_path", type=Path)
    _add_write_flags(load)

    imp = sub.add_parser("import", help="Excel → database")
    imp.add_argument("xlsx", nargs="?", type=Path, default=DEFAULT_XLSX)
    _add_write_flags(imp)

    args = parser.parse_args(argv)
    try:
        if args.command == "dump":
            cmd_dump(args.xlsx, args.out)
        elif args.command == "load":
            cmd_load(args.json_path, replace=args.replace, reactivate=args.reactivate)
        elif args.command == "import":
            cmd_import(args.xlsx, replace=args.replace, reactivate=args.reactivate)
        else:  # pragma: no cover
            parser.error(args.command)
    except CatalogImportError as exc:
        raise SystemExit(str(exc)) from exc


if __name__ == "__main__":
    main(sys.argv[1:])
