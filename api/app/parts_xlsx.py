"""Parse the shop parts workbook and assign stable catalog codes."""

from __future__ import annotations

from collections import defaultdict
from decimal import Decimal, InvalidOperation
from io import BytesIO
from pathlib import Path

SHEET_NAME = "Довідник деталей"
EMPTY_COMPLEXITY = {"", "сфц"}
CODE_LIMIT = 64
VARIANT_SEP = "·"


class CatalogImportError(Exception):
    """Row or catalog problem that must stop the import."""


def split_part(raw: str) -> tuple[str, str]:
    text = raw.strip()
    if "_" in text:
        code, name = text.rsplit("_", 1)
        code = code.strip() or text
        name = name.strip() or code
        return code[:CODE_LIMIT], name[:200]
    return text[:CODE_LIMIT], text[:200]


def drawing_code(code: str) -> str:
    text = code.strip()
    if VARIANT_SEP in text:
        return text.split(VARIANT_SEP, 1)[0]
    if "#" in text:
        return text.split("#", 1)[0]
    return text


def variant_code(drawing: str, name: str) -> str:
    suffix = " ".join(name.split())
    room = CODE_LIMIT - len(VARIANT_SEP)
    base = drawing[: max(1, room - 1)]
    clipped = suffix[: max(1, CODE_LIMIT - len(base) - len(VARIANT_SEP))]
    return f"{base}{VARIANT_SEP}{clipped}"[:CODE_LIMIT]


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


def parse_norm(value: object, where: str) -> str:
    if value is None or value == "":
        return "0"
    if isinstance(value, bool):
        raise CatalogImportError(f"{where}: некоректна норма.")
    if isinstance(value, (int, float, Decimal)):
        number = Decimal(str(value))
    else:
        text = str(value).strip().replace(",", ".")
        if not text:
            return "0"
        try:
            number = Decimal(text)
        except (InvalidOperation, ValueError) as exc:
            raise CatalogImportError(f"{where}: некоректна норма «{value}».") from exc
    if number < 0:
        raise CatalogImportError(f"{where}: норма не може бути від’ємною.")
    return format(number, "f")


def collapse_repeated_route(steps: list[dict[str, object]]) -> list[dict[str, object]]:
    count = len(steps)
    if count >= 2 and count % 2 == 0:
        half = count // 2
        left = [
            (step["operation_name"], step["norm_minutes"], step["complexity"])
            for step in steps[:half]
        ]
        right = [
            (step["operation_name"], step["norm_minutes"], step["complexity"])
            for step in steps[half:]
        ]
        if left == right:
            return steps[:half]
    return steps


def assign_variant_codes(
    variants: list[dict[str, object]],
    existing: list[dict[str, str]] | None = None,
) -> None:
    by_drawing: dict[str, list[dict[str, object]]] = defaultdict(list)
    for variant in variants:
        by_drawing[str(variant["drawing"])].append(variant)

    catalog = existing or []
    by_drawing_existing: dict[str, list[dict[str, str]]] = defaultdict(list)
    primary_name: dict[str, str] = {}
    for row in catalog:
        code = row["code"]
        drawing = drawing_code(code)
        by_drawing_existing[drawing].append(row)
        if code == drawing:
            primary_name[drawing] = row["name"]

    used: set[str] = set()
    for drawing, group in by_drawing.items():
        if len(group) == 1:
            only = group[0]
            name = str(only["name"])
            catalog_rows = by_drawing_existing.get(drawing, [])
            same = next((row for row in catalog_rows if row["name"] == name), None)
            preferred = primary_name.get(drawing)
            if same is not None and "#" not in same["code"]:
                only["code"] = same["code"]
            elif same is not None:
                code = variant_code(drawing, name)
                n = 2
                while code in used:
                    extra = f"~{n}"
                    code = variant_code(drawing, name)[: CODE_LIMIT - len(extra)] + extra
                    n += 1
                only["code"] = code
            elif preferred is None or preferred == name:
                only["code"] = drawing
            elif len(catalog_rows) > 1:
                code = variant_code(drawing, name)
                n = 2
                while code in used:
                    extra = f"~{n}"
                    code = variant_code(drawing, name)[: CODE_LIMIT - len(extra)] + extra
                    n += 1
                only["code"] = code
            else:
                only["code"] = drawing
            used.add(str(only["code"]))
            continue
        preferred = primary_name.get(drawing)
        primary = next((item for item in group if item["name"] == preferred), None)
        if primary is None:
            primary = sorted(group, key=lambda item: (len(str(item["name"])), str(item["source"])))[0]
        for item in group:
            if item is primary:
                code = drawing
            else:
                code = variant_code(drawing, str(item["name"]))
                n = 2
                while code in used:
                    extra = f"~{n}"
                    code = variant_code(drawing, str(item["name"]))[: CODE_LIMIT - len(extra)] + extra
                    n += 1
            item["code"] = code
            used.add(code)


def read_xlsx_bytes(
    data: bytes,
    existing: list[dict[str, str]] | None = None,
) -> dict[str, object]:
    try:
        import openpyxl
    except ImportError as exc:  # pragma: no cover
        raise CatalogImportError("На сервері немає розбору Excel.") from exc

    try:
        workbook = openpyxl.load_workbook(BytesIO(data), data_only=True, read_only=True)
    except Exception as exc:
        raise CatalogImportError("Не вдалося прочитати файл Excel.") from exc

    if SHEET_NAME not in workbook.sheetnames:
        names = ", ".join(workbook.sheetnames)
        workbook.close()
        raise CatalogImportError(f"Немає аркуша «{SHEET_NAME}». Є: {names}")
    sheet = workbook[SHEET_NAME]

    variants: dict[str, dict[str, object]] = {}
    steps_by_source: dict[str, list[dict[str, object]]] = defaultdict(list)
    errors: list[str] = []
    rows = 0
    null_complexity = 0
    zero_norms = 0

    for index, row in enumerate(sheet.iter_rows(min_row=2, values_only=True), start=2):
        part_raw = row[0] if row else None
        op_raw = row[1] if row and len(row) > 1 else None
        norm_raw = row[2] if row and len(row) > 2 else None
        complexity_raw = row[3] if row and len(row) > 3 else None
        if part_raw is None and op_raw is None:
            continue
        where = f"Рядок {index}"
        if part_raw is None or op_raw is None:
            errors.append(f"{where}: порожня деталь або операція.")
            continue
        source = str(part_raw).strip()
        op_name = str(op_raw).strip()
        if not source or not op_name:
            errors.append(f"{where}: порожня деталь або операція.")
            continue
        try:
            complexity = parse_complexity(complexity_raw, where)
            norm = parse_norm(norm_raw, where)
        except CatalogImportError as exc:
            errors.append(str(exc))
            continue
        drawing, name = split_part(source)
        if source not in variants:
            variants[source] = {"drawing": drawing, "name": name, "source": source}
        steps_by_source[source].append(
            {
                "operation_name": op_name,
                "norm_minutes": norm,
                "complexity": complexity,
            }
        )
        if complexity is None:
            null_complexity += 1
        if Decimal(norm) == 0:
            zero_norms += 1
        rows += 1

    workbook.close()
    if errors:
        preview = "\n".join(errors[:20])
        extra = f"\n… ще {len(errors) - 20}" if len(errors) > 20 else ""
        raise CatalogImportError(f"Імпорт зупинено, помилок: {len(errors)}\n{preview}{extra}")

    prepared = list(variants.values())
    assign_variant_codes(prepared, existing)
    operation_names: set[str] = set()
    parts: list[dict[str, object]] = []
    collapsed = 0
    for variant in sorted(prepared, key=lambda item: str(item["code"])):
        raw_steps = collapse_repeated_route(steps_by_source[str(variant["source"])])
        if len(raw_steps) < len(steps_by_source[str(variant["source"])]):
            collapsed += 1
        steps = []
        for step_no, step in enumerate(raw_steps, start=1):
            operation_names.add(str(step["operation_name"]))
            steps.append(
                {
                    "step_no": step_no,
                    "operation_name": step["operation_name"],
                    "norm_minutes": step["norm_minutes"],
                    "complexity": step["complexity"],
                }
            )
        parts.append(
            {
                "code": variant["code"],
                "name": variant["name"],
                "drawing": variant["drawing"],
                "source": variant["source"],
                "steps": steps,
            }
        )
    return {
        "operations": [{"name": name} for name in sorted(operation_names)],
        "parts": parts,
        "stats": {
            "rows": rows,
            "parts": len(parts),
            "operations": len(operation_names),
            "steps": sum(len(part["steps"]) for part in parts),
            "complexity_null": null_complexity,
            "norm_zero": zero_norms,
            "collapsed_routes": collapsed,
        },
    }


def read_xlsx_path(
    path: Path,
    existing: list[dict[str, str]] | None = None,
) -> dict[str, object]:
    return read_xlsx_bytes(path.read_bytes(), existing)
