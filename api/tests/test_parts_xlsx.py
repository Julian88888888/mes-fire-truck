from io import BytesIO

import openpyxl
import pytest
from app.parts_xlsx import (
    CatalogImportError,
    collapse_repeated_route,
    order_import_route,
    read_xlsx_bytes,
    variant_code,
)


def _workbook(rows: list[tuple[object, object, object, object]]) -> bytes:
    book = openpyxl.Workbook()
    sheet = book.active
    sheet.title = "Довідник деталей"
    sheet.append(["деталь", "операція", "норма, хв.", "Складність"])
    for row in rows:
        sheet.append(list(row))
    buffer = BytesIO()
    book.save(buffer)
    return buffer.getvalue()


def test_variant_code_uses_name_instead_of_hash() -> None:
    code = variant_code("240-17-00-02", "Шайба центрирующая (лист 10)")
    assert code == "240-17-00-02·Шайба центрирующая (лист 10)"
    assert "#" not in code
    assert len(variant_code("X" * 60, "Дуже довга назва варіанта деталі")) <= 64


def test_same_drawing_keeps_both_names_without_hash() -> None:
    payload = read_xlsx_bytes(
        _workbook(
            [
                ("240-17-00-02_Шайба центрирующая", "Відрізна", 1, 2),
                ("240-17-00-02_Шайба центрирующая (лист 10)", "Відрізна", 3, 2),
            ]
        )
    )
    codes = {part["name"]: part["code"] for part in payload["parts"]}
    assert codes["Шайба центрирующая"] == "240-17-00-02"
    assert codes["Шайба центрирующая (лист 10)"] == "240-17-00-02·Шайба центрирующая (лист 10)"
    assert all("#" not in part["code"] for part in payload["parts"])


def test_partial_hash_variant_gets_stable_code() -> None:
    payload = read_xlsx_bytes(
        _workbook([("240-17-00-02_Шайба центрирующая (лист 10)", "Відрізна", 1, None)]),
        existing=[
            {"code": "240-17-00-02", "name": "Шайба центрирующая"},
            {"code": "240-17-00-02#2", "name": "Шайба центрирующая (лист 10)"},
        ],
    )
    assert payload["parts"][0]["code"] == "240-17-00-02·Шайба центрирующая (лист 10)"
    assert "#" not in payload["parts"][0]["code"]


def test_single_file_variant_keeps_its_catalog_code() -> None:
    payload = read_xlsx_bytes(
        _workbook([("FPN30-10-04_Шпилька", "Відрізна", 1, None)]),
        existing=[
            {"code": "FPN30-10-04", "name": "Шпилька (накатка нарізі)"},
            {"code": "FPN30-10-04·Шпилька", "name": "Шпилька"},
        ],
    )
    assert payload["parts"][0]["code"] == "FPN30-10-04·Шпилька"
    assert payload["parts"][0]["name"] == "Шпилька"


def test_single_renamed_drawing_keeps_drawing_code() -> None:
    payload = read_xlsx_bytes(
        _workbook([("REN-01_Втулка з файлу", "Відрізна", 1, None)]),
        existing=[{"code": "REN-01", "name": "Втулка нова"}],
    )
    assert payload["parts"][0]["code"] == "REN-01"


def test_existing_drawing_code_keeps_its_name_as_primary() -> None:
    payload = read_xlsx_bytes(
        _workbook(
            [
                ("FPN30-10-04_Шпилька", "Відрізна", 1, None),
                ("FPN30-10-04_Шпилька (накатка нарізі)", "Відрізна", 2, None),
            ]
        ),
        existing=[{"code": "FPN30-10-04", "name": "Шпилька (накатка нарізі)"}],
    )
    codes = {part["name"]: part["code"] for part in payload["parts"]}
    assert codes["Шпилька (накатка нарізі)"] == "FPN30-10-04"
    assert codes["Шпилька"] == "FPN30-10-04·Шпилька"


def test_fully_doubled_route_collapses_once() -> None:
    steps = [
        {"operation_name": "Відрізна", "norm_minutes": "1", "complexity": 1},
        {"operation_name": "Токарна", "norm_minutes": "2", "complexity": 1},
        {"operation_name": "Відрізна", "norm_minutes": "1", "complexity": 1},
        {"operation_name": "Токарна", "norm_minutes": "2", "complexity": 1},
    ]
    collapsed = collapse_repeated_route(steps)
    assert collapsed == steps[:2]
    payload = read_xlsx_bytes(
        _workbook(
            [
                ("NVE24-00-10_Проставка", "Відрізна", 1, 1),
                ("NVE24-00-10_Проставка", "Токарна", 2, 1),
                ("NVE24-00-10_Проставка", "Відрізна", 1, 1),
                ("NVE24-00-10_Проставка", "Токарна", 2, 1),
            ]
        )
    )
    assert payload["stats"]["collapsed_routes"] == 1
    assert [step["operation_name"] for step in payload["parts"][0]["steps"]] == [
        "Відрізна",
        "Токарна",
    ]


def test_consecutive_identical_operations_stay() -> None:
    payload = read_xlsx_bytes(
        _workbook(
            [
                ("ABC_Втулка", "Токарна з ЧПК (П5)", 1, 2),
                ("ABC_Втулка", "Токарна з ЧПК (П5)", 1.5, 2),
            ]
        )
    )
    assert [step["step_no"] for step in payload["parts"][0]["steps"]] == [1, 2]
    assert payload["stats"]["collapsed_routes"] == 0


def test_empty_norm_becomes_zero() -> None:
    payload = read_xlsx_bytes(_workbook([("ABC_Втулка", "Відрізна", None, 1)]))
    assert payload["parts"][0]["steps"][0]["norm_minutes"] == "0"
    assert payload["stats"]["norm_zero"] == 1


def test_part_without_operation_is_kept_without_steps() -> None:
    payload = read_xlsx_bytes(_workbook([("NOROUTE_Кришка", None, None, None)]))
    assert payload["parts"][0]["code"] == "NOROUTE"
    assert payload["parts"][0]["name"] == "Кришка"
    assert payload["parts"][0]["steps"] == []
    assert payload["stats"]["parts"] == 1
    assert payload["stats"]["steps"] == 0


def test_empty_part_with_operation_is_rejected() -> None:
    try:
        read_xlsx_bytes(_workbook([(None, "Відрізна", 1, 1)]))
    except CatalogImportError as exc:
        assert "порожня деталь" in str(exc)
    else:
        raise AssertionError("має зупинити розбір")


def test_1c_steps_are_sorted_by_step_no() -> None:
    book = openpyxl.Workbook()
    sheet = book.active
    sheet.title = "TDSheet"
    sheet.cell(1, 2, "РС")
    sheet.cell(1, 20, "№ операції")
    sheet.cell(1, 22, "Операція")
    sheet.cell(1, 23, "Підрозділ")
    sheet.cell(1, 25, "Норма часу Тшт на одиницю")
    sheet.cell(1, 27, "Одиниця виміру норми часу")
    sheet.cell(2, 2, "SORT-01_Втулка")
    sheet.cell(2, 20, 2)
    sheet.cell(2, 22, "Токарна")
    sheet.cell(2, 23, "204. Механічний цех")
    sheet.cell(2, 25, 3)
    sheet.cell(2, 27, "хв")
    sheet.cell(3, 2, "SORT-01_Втулка")
    sheet.cell(3, 20, 1)
    sheet.cell(3, 22, "Відрізна")
    sheet.cell(3, 23, "204. Механічний цех")
    sheet.cell(3, 25, 2)
    sheet.cell(3, 27, "хв")
    buffer = BytesIO()
    book.save(buffer)
    payload = read_xlsx_bytes(buffer.getvalue())
    steps = payload["parts"][0]["steps"]
    assert [step["step_no"] for step in steps] == [1, 2]
    assert [step["operation_name"] for step in steps] == ["Відрізна", "Токарна"]


def _ordered_names(*names: str) -> list[str]:
    steps = [{"operation_name": name, "norm_minutes": "1", "complexity": None} for name in names]
    return [str(step["operation_name"]) for step in order_import_route(steps)]


@pytest.mark.parametrize(
    "names",
    [
        ("Зварювання", "Термічна", "Токарна"),
        ("Заготівельна", "Токарна", "Шліфувальна"),
        ("Відрізна", "Розмітка", "Свердлувальна", "Зачищення"),
        ("Відрізна", "Токарна", "Відрізна", "Токарна"),
        ("Токарна з ЧПК", "Відрізна"),
        ("Токарна", "Зачищення", "Відрізна"),
        ("Зачищення", "Нарізання різьби", "Контроль"),
        ("Зачищення",),
        (),
    ],
)
def test_order_import_route_keeps_file_order(names) -> None:
    assert _ordered_names(*names) == list(names)


def test_order_import_route_puts_cut_before_opening_deburr() -> None:
    assert _ordered_names("Зачищення", "Пило-відрізна", "Токарна", "Зачищення") == [
        "Пило-відрізна",
        "Зачищення",
        "Токарна",
        "Зачищення",
    ]


@pytest.mark.parametrize("cut", ["Різання", "Заготівельна(різання)", "Відрізна", "Розрізування"])
def test_order_import_route_recognises_cut_names(cut) -> None:
    assert _ordered_names("Зачищення", cut) == [cut, "Зачищення"]


def test_shop_sheet_keeps_file_order() -> None:
    payload = read_xlsx_bytes(
        _workbook(
            [
                ("ORD-01_Вал", "Пило-відрізна", 1, 1),
                ("ORD-01_Вал", "Фрезерна", 4, 1),
                ("ORD-01_Вал", "Термічна", 2, 1),
                ("ORD-01_Вал", "Токарна", 3, 1),
            ]
        )
    )
    steps = payload["parts"][0]["steps"]
    assert [step["operation_name"] for step in steps] == [
        "Пило-відрізна",
        "Фрезерна",
        "Термічна",
        "Токарна",
    ]
    assert [step["step_no"] for step in steps] == [1, 2, 3, 4]


def test_1c_swaps_opening_deburr_and_keeps_step_numbers() -> None:
    book = openpyxl.Workbook()
    sheet = book.active
    sheet.title = "TDSheet"
    sheet.cell(1, 2, "РС")
    sheet.cell(1, 20, "№ операції")
    sheet.cell(1, 22, "Операція")
    sheet.cell(1, 23, "Підрозділ")
    sheet.cell(1, 25, "Норма часу Тшт на одиницю")
    sheet.cell(1, 27, "Одиниця виміру норми часу")
    rows = [
        (10, "Зачищення"),
        (20, "Відрізна"),
        (30, "Термічна"),
        (40, "Токарна"),
    ]
    for index, (step_no, name) in enumerate(rows, start=2):
        sheet.cell(index, 2, "ORD-02_Втулка")
        sheet.cell(index, 20, step_no)
        sheet.cell(index, 22, name)
        sheet.cell(index, 23, "204. Механічний цех")
        sheet.cell(index, 25, 1)
        sheet.cell(index, 27, "хв")
    buffer = BytesIO()
    book.save(buffer)
    steps = read_xlsx_bytes(buffer.getvalue())["parts"][0]["steps"]
    assert [step["operation_name"] for step in steps] == [
        "Відрізна",
        "Зачищення",
        "Термічна",
        "Токарна",
    ]
    assert [step["step_no"] for step in steps] == [10, 20, 30, 40]
