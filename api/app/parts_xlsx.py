"""Parse the shop parts workbook and assign stable catalog codes."""

from __future__ import annotations

import re
import zipfile
from collections import defaultdict
from decimal import Decimal, InvalidOperation
from io import BytesIO
from pathlib import Path

SHEET_NAME = "Довідник деталей"
TD_SHEET_NAME = "TDSheet"
EMPTY_COMPLEXITY = {"", "сфц"}
CODE_LIMIT = 64
VARIANT_SEP = "·"
MECH_SHOP = "механічний цех"
OP_PREFIX = re.compile(r"^\d+_")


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


def _fold_operation(name: str) -> str:
    return " ".join(str(name).casefold().replace("ё", "е").split())


def _is_cut_operation(name: str) -> bool:
    folded = _fold_operation(name)
    return any(
        token in folded
        for token in (
            "різан",
            "відріз",
            "отрез",
            "пило-",
            "розрізуван",
            "заготівельна(різ",
        )
    )


def _is_deburr_operation(name: str) -> bool:
    folded = _fold_operation(name)
    return "зачищ" in folded or "зачист" in folded


def _is_turn_operation(name: str) -> bool:
    return "токар" in _fold_operation(name)


def _is_cnc_operation(name: str) -> bool:
    folded = _fold_operation(name)
    return "чпк" in folded or "чпу" in folded


def import_route_rank(name: str) -> int:
    if _is_cut_operation(name):
        return 0
    if _is_deburr_operation(name):
        return 1
    if _is_turn_operation(name) and _is_cnc_operation(name):
        return 2
    if _is_turn_operation(name):
        return 3
    return 4


def order_import_route(steps: list[dict[str, object]]) -> list[dict[str, object]]:
    indexed = list(enumerate(steps))
    indexed.sort(key=lambda item: (import_route_rank(str(item[1]["operation_name"])), item[0]))
    return [step for _, step in indexed]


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


def _header_key(value: object) -> str:
    return " ".join(str(value or "").split()).casefold()


def normalize_xlsx_bytes(data: bytes) -> bytes:
    try:
        source = zipfile.ZipFile(BytesIO(data))
    except zipfile.BadZipFile:
        return data
    names = source.namelist()
    rename = {
        name: "xl/sharedStrings.xml"
        for name in names
        if name.lower() == "xl/sharedstrings.xml" and name != "xl/sharedStrings.xml"
    }
    if not rename:
        source.close()
        return data
    rewritten = BytesIO()
    with zipfile.ZipFile(rewritten, "w") as target:
        for info in source.infolist():
            payload = source.read(info.filename)
            filename = rename.get(info.filename, info.filename)
            if info.filename == "[Content_Types].xml":
                payload = payload.replace(b"SharedStrings.xml", b"sharedStrings.xml")
            target.writestr(filename, payload)
    source.close()
    return rewritten.getvalue()


def _load_workbook(data: bytes):
    try:
        import openpyxl
    except ImportError as exc:  # pragma: no cover
        raise CatalogImportError("На сервері немає розбору Excel.") from exc
    payload = normalize_xlsx_bytes(data)
    try:
        return openpyxl.load_workbook(BytesIO(payload), data_only=True, read_only=True)
    except Exception as exc:
        raise CatalogImportError("Не вдалося прочитати файл Excel.") from exc


def _raise_row_errors(errors: list[str]) -> None:
    if not errors:
        return
    preview = "\n".join(errors[:20])
    extra = f"\n… ще {len(errors) - 20}" if len(errors) > 20 else ""
    raise CatalogImportError(f"Імпорт зупинено, помилок: {len(errors)}\n{preview}{extra}")


def _payload_from_variants(
    variants: dict[str, dict[str, object]],
    steps_by_source: dict[str, list[dict[str, object]]],
    existing: list[dict[str, str]] | None,
    *,
    rows: int,
    null_complexity: int,
    zero_norms: int,
    keep_step_no: bool,
) -> dict[str, object]:
    prepared = list(variants.values())
    assign_variant_codes(prepared, existing)
    operation_names: set[str] = set()
    parts: list[dict[str, object]] = []
    collapsed = 0
    for variant in sorted(prepared, key=lambda item: str(item["code"])):
        source = str(variant["source"])
        source_steps = list(steps_by_source[source])
        if keep_step_no:
            source_steps = sorted(
                source_steps,
                key=lambda step: int(step.get("step_no") or 0),
            )
        raw_steps = order_import_route(collapse_repeated_route(source_steps))
        route_collapsed = len(raw_steps) < len(source_steps)
        if route_collapsed:
            collapsed += 1
        steps = []
        numbers = [int(step["step_no"]) for step in raw_steps if step.get("step_no")]
        keep_numbers = (
            keep_step_no
            and len(numbers) == len(raw_steps)
            and len(numbers) == len(set(numbers))
        )
        ordered_numbers = sorted(numbers) if keep_numbers else list(range(1, len(raw_steps) + 1))
        for index, step in enumerate(raw_steps):
            operation_names.add(str(step["operation_name"]))
            steps.append(
                {
                    "step_no": ordered_numbers[index],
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
                "source": source,
                "note": str(variant.get("note") or ""),
                "collapsed": route_collapsed,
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


def _read_catalog_sheet(sheet, existing: list[dict[str, str]] | None) -> dict[str, object]:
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
        source = "" if part_raw is None else str(part_raw).strip()
        op_name = "" if op_raw is None else str(op_raw).strip()
        if not source:
            errors.append(f"{where}: порожня деталь або операція.")
            continue
        drawing, name = split_part(source)
        if source not in variants:
            variants[source] = {"drawing": drawing, "name": name, "source": source}
        if not op_name:
            rows += 1
            continue
        try:
            complexity = parse_complexity(complexity_raw, where)
            norm = parse_norm(norm_raw, where)
        except CatalogImportError as exc:
            errors.append(str(exc))
            continue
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

    _raise_row_errors(errors)
    return _payload_from_variants(
        variants,
        steps_by_source,
        existing,
        rows=rows,
        null_complexity=null_complexity,
        zero_norms=zero_norms,
        keep_step_no=False,
    )


def _column_map(header_row: tuple[object, ...]) -> dict[str, int]:
    mapping: dict[str, int] = {}
    for index, value in enumerate(header_row):
        key = _header_key(value)
        if key and key not in mapping:
            mapping[key] = index
    return mapping


def _cell(row: tuple[object, ...], columns: dict[str, int], *names: str) -> object:
    for name in names:
        index = columns.get(_header_key(name))
        if index is not None and index < len(row):
            return row[index]
    return None


def _parse_step_no(value: object, where: str) -> int:
    if value is None or value == "":
        raise CatalogImportError(f"{where}: немає номера операції.")
    if isinstance(value, bool):
        raise CatalogImportError(f"{where}: некоректний номер операції.")
    if isinstance(value, int):
        if value > 0:
            return value
        raise CatalogImportError(f"{where}: номер операції має бути додатним.")
    if isinstance(value, float) and value.is_integer() and int(value) > 0:
        return int(value)
    text = str(value).strip()
    if text.isdigit() and int(text) > 0:
        return int(text)
    raise CatalogImportError(f"{where}: некоректний номер операції «{value}».")


def _format_norm(number: Decimal) -> str:
    text = format(number, "f")
    if "." in text:
        text = text.rstrip("0").rstrip(".")
    return text or "0"


def _norm_minutes(value: object, unit: object, where: str) -> str:
    text = parse_norm(value, where)
    unit_key = _header_key(unit)
    if unit_key.startswith("сек"):
        minutes = (Decimal(text) / Decimal(60)).quantize(Decimal("0.0001"))
        return _format_norm(minutes)
    return text


def _filled(value: object) -> bool:
    return value is not None and str(value).strip() != ""


def _step_norm(values: tuple[object, ...], columns: dict[str, int], where: str) -> str:
    unit_norm = _cell(values, columns, "Норма часу на одиницю")
    if _filled(unit_norm):
        return _norm_minutes(unit_norm, _cell(values, columns, "Од.вим."), where)
    return _norm_minutes(
        _cell(values, columns, "Норма часу Тшт на одиницю"),
        _cell(values, columns, "Одиниця виміру норми часу"),
        where,
    )


def _clean_operation_name(raw: str) -> str:
    return OP_PREFIX.sub("", raw).strip() or raw


def _is_mech_shop(shop: str) -> bool:
    return MECH_SHOP in shop.casefold()


def _find_1c_sheet(workbook):
    if TD_SHEET_NAME in workbook.sheetnames:
        return workbook[TD_SHEET_NAME]
    for name in workbook.sheetnames:
        sheet = workbook[name]
        header = next(sheet.iter_rows(min_row=1, max_row=1, values_only=True), ())
        columns = _column_map(tuple(header or ()))
        if _header_key("РС") in columns and _header_key("Операція") in columns and (
            _header_key("Норма часу Тшт на одиницю") in columns
            or _header_key("Норма часу на одиницю") in columns
        ):
            return sheet
    return None


def _read_1c_sheet(sheet, existing: list[dict[str, str]] | None) -> dict[str, object]:
    header = next(sheet.iter_rows(min_row=1, max_row=1, values_only=True), ())
    columns = _column_map(tuple(header or ()))
    needed = ["РС", "Операція"]
    missing = [name for name in needed if _header_key(name) not in columns]
    if missing:
        raise CatalogImportError("У файлі 1С немає колонок: " + ", ".join(missing) + ".")
    if (
        _header_key("Норма часу на одиницю") not in columns
        and _header_key("Норма часу Тшт на одиницю") not in columns
    ):
        raise CatalogImportError(
            "У файлі 1С немає колонок: Норма часу на одиницю, Норма часу Тшт на одиницю."
        )
    if _header_key("Підрозділ") not in columns and _header_key("Підрозділ етапу") not in columns:
        raise CatalogImportError("У файлі 1С немає колонки «Підрозділ».")
    has_tv = _header_key("Операци ТВ") in columns

    variants: dict[str, dict[str, object]] = {}
    steps_by_source: dict[str, list[dict[str, object]]] = defaultdict(list)
    dropped_by_source: dict[str, list[str]] = defaultdict(list)
    seen_steps: set[tuple[str, int, str, str]] = set()
    errors: list[str] = []
    rows = 0
    null_complexity = 0
    zero_norms = 0

    for index, row in enumerate(sheet.iter_rows(min_row=2, values_only=True), start=2):
        values = tuple(row or ())
        source = str(_cell(values, columns, "РС") or "").strip()
        op_raw = str(_cell(values, columns, "Операція") or "").strip()
        tv_raw = str(_cell(values, columns, "Операци ТВ") or "").strip() if has_tv else ""
        if not source and not op_raw and not tv_raw:
            continue
        where = f"Рядок {index}"
        if not source:
            errors.append(f"{where}: порожня деталь або операція.")
            continue
        if has_tv:
            if not tv_raw:
                continue
            op_name = _clean_operation_name(tv_raw)
        else:
            if not op_raw:
                continue
            op_name = _clean_operation_name(op_raw)
        shop = str(_cell(values, columns, "Підрозділ", "Підрозділ етапу") or "").strip()
        drawing, name = split_part(source)
        if not _is_mech_shop(shop):
            if op_name not in dropped_by_source[source]:
                dropped_by_source[source].append(op_name)
            continue
        try:
            step_no = _parse_step_no(_cell(values, columns, "№ операції"), where)
            norm = _step_norm(values, columns, where)
        except CatalogImportError as exc:
            errors.append(str(exc))
            continue
        key = (source, step_no, op_name, shop)
        if key in seen_steps:
            continue
        seen_steps.add(key)
        if source not in variants:
            variants[source] = {"drawing": drawing, "name": name, "source": source}
        steps_by_source[source].append(
            {
                "step_no": step_no,
                "operation_name": op_name,
                "norm_minutes": norm,
                "complexity": None,
            }
        )
        null_complexity += 1
        if Decimal(norm) == 0:
            zero_norms += 1
        rows += 1

    _raise_row_errors(errors)
    for source, variant in variants.items():
        dropped = dropped_by_source.get(source) or []
        if dropped:
            variant["note"] = "Прибрано операції інших цехів: " + ", ".join(dropped)
    return _payload_from_variants(
        variants,
        steps_by_source,
        existing,
        rows=rows,
        null_complexity=null_complexity,
        zero_norms=zero_norms,
        keep_step_no=True,
    )


def read_xlsx_bytes(
    data: bytes,
    existing: list[dict[str, str]] | None = None,
) -> dict[str, object]:
    workbook = _load_workbook(data)
    try:
        if SHEET_NAME in workbook.sheetnames:
            return _read_catalog_sheet(workbook[SHEET_NAME], existing)
        sheet = _find_1c_sheet(workbook)
        if sheet is not None:
            return _read_1c_sheet(sheet, existing)
        names = ", ".join(workbook.sheetnames)
        raise CatalogImportError(
            f"Немає аркуша «{SHEET_NAME}» і немає таблиці 1С. Є: {names}"
        )
    finally:
        workbook.close()


def read_xlsx_path(
    path: Path,
    existing: list[dict[str, str]] | None = None,
) -> dict[str, object]:
    return read_xlsx_bytes(path.read_bytes(), existing)
