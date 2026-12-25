import json
import zipfile
from io import BytesIO

import openpyxl
import pytest
from tests.helpers import insert_user


async def login(client, code: str) -> dict[str, str]:
    response = await client.post("/api/auth/login", json={"employee_code": code})
    assert response.status_code == 200
    return {"Authorization": f"Bearer {response.json()['token']}"}


def _xlsx(rows: list[tuple[object, object, object, object]]) -> bytes:
    book = openpyxl.Workbook()
    sheet = book.active
    sheet.title = "Довідник деталей"
    sheet.append(["деталь", "операція", "норма, хв.", "Складність"])
    for row in rows:
        sheet.append(list(row))
    buffer = BytesIO()
    book.save(buffer)
    return buffer.getvalue()


def _file(data: bytes, name: str = "catalog.xlsx") -> dict[str, tuple[str, bytes, str]]:
    return {
        "file": (
            name,
            data,
            "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        )
    }


def _import_form(
    *,
    mode: str = "all",
    reactivate: bool = False,
    selected: list[str] | None = None,
    preview_token: str | None = None,
    overrides: list[dict[str, object]] | None = None,
) -> dict[str, str]:
    form = {
        "mode": mode,
        "reactivate": "true" if reactivate else "false",
        "selected_codes": json.dumps(selected or []),
    }
    if preview_token is not None:
        form["preview_token"] = preview_token
    if overrides is not None:
        form["overrides"] = json.dumps(overrides)
    return form


async def _preview(
    client,
    headers: dict[str, str],
    data: bytes,
    *,
    mode: str = "all",
    reactivate: bool = False,
    selected: list[str] | None = None,
    overrides: list[dict[str, object]] | None = None,
):
    return await client.post(
        "/api/parts/import/preview",
        headers=headers,
        files=_file(data),
        data=_import_form(
            mode=mode,
            reactivate=reactivate,
            selected=selected,
            overrides=overrides,
        ),
    )


async def _apply(
    client,
    headers: dict[str, str],
    data: bytes,
    *,
    mode: str = "all",
    reactivate: bool = False,
    selected: list[str] | None = None,
    preview_token: str | None = None,
    overrides: list[dict[str, object]] | None = None,
):
    token = preview_token
    if token is None:
        preview = await _preview(
            client,
            headers,
            data,
            mode=mode,
            reactivate=reactivate,
            selected=selected,
        )
        assert preview.status_code == 200, preview.text
        token = preview.json()["preview_token"]
    return await client.post(
        "/api/parts/import",
        headers=headers,
        files=_file(data),
        data=_import_form(
            mode=mode,
            reactivate=reactivate,
            selected=selected,
            preview_token=token,
            overrides=overrides,
        ),
    )


def _xlsx_1c(
    rows: list[tuple[object, ...]],
    *,
    capital_shared_strings: bool = False,
) -> bytes:
    book = openpyxl.Workbook()
    sheet = book.active
    sheet.title = "TDSheet"
    headers = {
        2: "РС",
        20: "№ операції",
        22: "Операція",
        23: "Підрозділ",
        25: "Норма часу Тшт на одиницю",
        27: "Одиниця виміру норми часу",
        34: "Норма часу на одиницю",
        36: "Од.вим.",
    }
    if any(len(row) >= 9 for row in rows):
        headers[37] = "Операци ТВ"
    for column, title in headers.items():
        sheet.cell(1, column, title)
    for index, row in enumerate(rows, start=2):
        part, step_no, operation, shop, norm, unit = row[:6]
        sheet.cell(index, 2, part)
        sheet.cell(index, 20, step_no)
        sheet.cell(index, 22, operation)
        sheet.cell(index, 23, shop)
        sheet.cell(index, 25, norm)
        sheet.cell(index, 27, unit)
        if len(row) >= 8:
            sheet.cell(index, 34, row[6])
            sheet.cell(index, 36, row[7])
        if len(row) >= 9:
            sheet.cell(index, 37, row[8])
    buffer = BytesIO()
    book.save(buffer)
    data = buffer.getvalue()
    if not capital_shared_strings:
        return data
    source = zipfile.ZipFile(BytesIO(data))
    rewritten = BytesIO()
    with zipfile.ZipFile(rewritten, "w") as target:
        for info in source.infolist():
            payload = source.read(info.filename)
            name = info.filename
            if name == "xl/sharedStrings.xml":
                name = "xl/SharedStrings.xml"
            elif name == "[Content_Types].xml":
                payload = payload.replace(b"sharedStrings.xml", b"SharedStrings.xml")
            target.writestr(name, payload)
    source.close()
    return rewritten.getvalue()


MECH = "204. Механічний цех"
SFC = "207.Складально-фарбувальний цех"
GALVAN = "205.2 Дільниця гальванопокриття"


SAMPLE = [
    ("IMP-00-00-01_Втулка", "Балансування", 1.5, 2),
    ("IMP-00-00-02_Вал", "Відрізна", 2, None),
]


@pytest.mark.asyncio
async def test_preview_and_apply_insert_new_parts(client, admin) -> None:
    preview = await client.post(
        "/api/parts/import/preview",
        headers=admin,
        files=_file(_xlsx(SAMPLE)),
    )
    assert preview.status_code == 200
    body = preview.json()
    assert body["parts"] == 2
    assert body["new_parts"] == 2
    assert body["updated_parts"] == 0
    assert body["errors"] == []

    applied = await _apply(client, admin, _xlsx(SAMPLE))
    assert applied.status_code == 200
    assert applied.json()["inserted"] == 2

    listed = await client.get("/api/parts?q=IMP-00-00-01", headers=admin)
    assert listed.json()["total"] == 1
    part_id = listed.json()["items"][0]["id"]
    route = await client.get(f"/api/parts/{part_id}/route", headers=admin)
    assert route.json()[0]["operation_name"] == "Балансування"
    assert route.json()[0]["norm_minutes"] == "1.5000" or float(route.json()[0]["norm_minutes"]) == 1.5


@pytest.mark.asyncio
async def test_apply_updates_route_and_keeps_missing_parts(client, admin) -> None:
    first = await _apply(client, admin, _xlsx(SAMPLE))
    assert first.status_code == 200

    changed = [
        ("IMP-00-00-01_Втулка", "Балансування", 9, 3),
        ("IMP-00-00-03_Кришка", "Відрізна", 1, 1),
    ]
    preview = await client.post(
        "/api/parts/import/preview",
        headers=admin,
        files=_file(_xlsx(changed)),
    )
    assert preview.status_code == 200
    assert preview.json()["new_parts"] == 1
    assert preview.json()["updated_parts"] == 1
    assert preview.json()["absent_parts"] == 1

    applied = await _apply(client, admin, _xlsx(changed))
    assert applied.status_code == 200

    listed = await client.get("/api/parts?q=IMP-00-00-01", headers=admin)
    part_id = listed.json()["items"][0]["id"]
    route = await client.get(f"/api/parts/{part_id}/route", headers=admin)
    assert float(route.json()[0]["norm_minutes"]) == 9
    assert route.json()[0]["complexity"] == 3

    leftover = await client.get("/api/parts?q=IMP-00-00-02", headers=admin)
    assert leftover.json()["total"] == 1
    created = await client.get("/api/parts?q=IMP-00-00-03", headers=admin)
    assert created.json()["total"] == 1


@pytest.mark.asyncio
async def test_import_renames_hash_variant_to_stable_code(client, admin) -> None:
    created = await client.post(
        "/api/parts",
        headers=admin,
        json={"code": "240-17-00-02", "name": "Шайба центрирующая", "description": ""},
    )
    assert created.status_code == 201
    variant = await client.post(
        "/api/parts",
        headers=admin,
        json={
            "code": "240-17-00-02#2",
            "name": "Шайба центрирующая (лист 10)",
            "description": "",
        },
    )
    assert variant.status_code == 201

    rows = [
        ("240-17-00-02_Шайба центрирующая", "Відрізна", 1, 2),
        ("240-17-00-02_Шайба центрирующая (лист 10)", "Відрізна", 4, 2),
    ]
    applied = await _apply(client, admin, _xlsx(rows))
    assert applied.status_code == 200

    listed = await client.get("/api/parts?q=240-17-00-02&limit=20", headers=admin)
    codes = {item["name"]: item["code"] for item in listed.json()["items"]}
    assert codes["Шайба центрирующая"] == "240-17-00-02"
    assert codes["Шайба центрирующая (лист 10)"] == "240-17-00-02·Шайба центрирующая (лист 10)"
    assert all("#" not in item["code"] for item in listed.json()["items"])


@pytest.mark.asyncio
async def test_partial_import_renames_hash_variant_to_stable_code(client, admin) -> None:
    created = await client.post(
        "/api/parts",
        headers=admin,
        json={"code": "240-17-00-02", "name": "Шайба центрирующая", "description": ""},
    )
    assert created.status_code == 201
    variant = await client.post(
        "/api/parts",
        headers=admin,
        json={
            "code": "240-17-00-02#2",
            "name": "Шайба центрирующая (лист 10)",
            "description": "",
        },
    )
    assert variant.status_code == 201

    applied = await _apply(
        client,
        admin,
        _xlsx([("240-17-00-02_Шайба центрирующая (лист 10)", "Відрізна", 4, 2)]),
    )
    assert applied.status_code == 200

    listed = await client.get("/api/parts?q=240-17-00-02&limit=20", headers=admin)
    codes = {item["name"]: item["code"] for item in listed.json()["items"]}
    assert codes["Шайба центрирующая"] == "240-17-00-02"
    assert codes["Шайба центрирующая (лист 10)"] == "240-17-00-02·Шайба центрирующая (лист 10)"
    assert all("#" not in item["code"] for item in listed.json()["items"])


@pytest.mark.asyncio
async def test_import_treats_empty_norm_as_zero_and_rejects_disabled_part(client, admin) -> None:
    preview = await client.post(
        "/api/parts/import/preview",
        headers=admin,
        files=_file(_xlsx([("IMP-00-00-01_Втулка", "Балансування", None, 2)])),
    )
    assert preview.status_code == 200
    assert preview.json()["new_parts"] == 1

    created = await client.post(
        "/api/parts",
        headers=admin,
        json={"code": "IMP-00-00-01", "name": "Втулка", "description": ""},
    )
    part_id = created.json()["id"]
    disabled = await client.put(
        f"/api/parts/{part_id}",
        headers=admin,
        json={"code": "IMP-00-00-01", "name": "Втулка", "description": "", "is_active": False},
    )
    assert disabled.status_code == 200
    blocked = await _apply(
        client,
        admin,
        _xlsx([("IMP-00-00-01_Втулка", "Балансування", 1.5, 2)]),
    )
    assert blocked.status_code == 422
    assert "вимкнена" in blocked.json()["detail"]


@pytest.mark.asyncio
async def test_executor_cannot_import_parts(client, admin) -> None:
    insert_user(
        surname="Вик",
        name="Онавець",
        phone="+380501112233",
        role_id=4,
        employee_code="EXEC88",
    )
    headers = await login(client, "EXEC88")
    preview = await client.post(
        "/api/parts/import/preview",
        headers=headers,
        files=_file(_xlsx(SAMPLE)),
    )
    assert preview.status_code == 403
    assert preview.json()["detail"] == "Немає доступу."
    applied = await client.post(
        "/api/parts/import",
        headers=headers,
        files=_file(_xlsx(SAMPLE)),
    )
    assert applied.status_code == 403


@pytest.mark.asyncio
async def test_manager_and_technologist_can_preview_import(client) -> None:
    insert_user(
        surname="Мен",
        name="Еджер",
        phone="+380501110002",
        role_id=2,
        employee_code="MGR001",
    )
    insert_user(
        surname="Тех",
        name="Нолог",
        phone="+380501110003",
        role_id=3,
        employee_code="TECH01",
    )
    for code in ("MGR001", "TECH01"):
        headers = await login(client, code)
        preview = await client.post(
            "/api/parts/import/preview",
            headers=headers,
            files=_file(_xlsx(SAMPLE)),
        )
        assert preview.status_code == 200
        assert preview.json()["new_parts"] == 2


@pytest.mark.asyncio
async def test_import_accepts_file_over_5_mib_and_rejects_over_10_mib(client, admin) -> None:
    mid = await client.post(
        "/api/parts/import/preview",
        headers=admin,
        files=_file(b"x" * (5 * 1024 * 1024 + 1)),
    )
    assert mid.status_code == 422
    assert mid.json()["detail"] == "Не вдалося прочитати файл Excel."

    too_big = await client.post(
        "/api/parts/import/preview",
        headers=admin,
        files=_file(b"x" * (10 * 1024 * 1024 + 1)),
    )
    assert too_big.status_code == 422
    assert too_big.json()["detail"] == "Файл завеликий."


@pytest.mark.asyncio
async def test_import_requires_login(client) -> None:
    preview = await client.post("/api/parts/import/preview", files=_file(_xlsx(SAMPLE)))
    assert preview.status_code == 401
    applied = await client.post("/api/parts/import", files=_file(_xlsx(SAMPLE)))
    assert applied.status_code == 401
    history = await client.get("/api/parts/import/history")
    assert history.status_code == 401
    detail = await client.get("/api/parts/import/history/1")
    assert detail.status_code == 401
    exported = await client.get("/api/parts/import/export")
    assert exported.status_code == 401
    template = await client.get("/api/parts/import/template")
    assert template.status_code == 401


@pytest.mark.asyncio
async def test_import_matches_drawing_and_name_before_occupied_code(client, admin) -> None:
    occupied = await client.post(
        "/api/parts",
        headers=admin,
        json={"code": "FIND-01·Шайба", "name": "Чужа", "description": ""},
    )
    assert occupied.status_code == 201
    occupied_id = occupied.json()["id"]
    saved = await client.put(
        f"/api/parts/{occupied_id}/route",
        headers=admin,
        json=[
            {
                "step_no": 1,
                "operation_id": (
                    await client.get("/api/operations?active=all&sort=code&order=asc", headers=admin)
                ).json()[0]["id"],
                "norm_minutes": "3",
            }
        ],
    )
    assert saved.status_code == 200
    rightful = await client.post(
        "/api/parts",
        headers=admin,
        json={"code": "FIND-01#2", "name": "Шайба", "description": ""},
    )
    assert rightful.status_code == 201
    primary = await client.post(
        "/api/parts",
        headers=admin,
        json={"code": "FIND-01", "name": "Ааа", "description": ""},
    )
    assert primary.status_code == 201

    rows = [
        ("FIND-01_Ааа", "Відрізна", 1, 2),
        ("FIND-01_Шайба", "Відрізна", 4, 2),
    ]
    preview = await client.post(
        "/api/parts/import/preview",
        headers=admin,
        files=_file(_xlsx(rows)),
    )
    assert preview.status_code == 200
    assert preview.json()["errors"] == ["Код FIND-01·Шайба уже є."]

    applied = await _apply(client, admin, _xlsx(rows))
    assert applied.status_code == 422
    assert applied.json()["detail"] == "Код FIND-01·Шайба уже є."

    leftover = await client.get("/api/parts?q=FIND-01&limit=20", headers=admin)
    by_name = {item["name"]: item for item in leftover.json()["items"]}
    assert by_name["Чужа"]["code"] == "FIND-01·Шайба"
    assert by_name["Шайба"]["code"] == "FIND-01#2"
    occupied_route = await client.get(f"/api/parts/{occupied_id}/route", headers=admin)
    assert float(occupied_route.json()[0]["norm_minutes"]) == 3


@pytest.mark.asyncio
async def test_import_matches_renamed_part_by_code_and_updates_name(client, admin) -> None:
    created = await client.post(
        "/api/parts",
        headers=admin,
        json={"code": "REN-01", "name": "Втулка", "description": ""},
    )
    assert created.status_code == 201
    part_id = created.json()["id"]
    renamed = await client.put(
        f"/api/parts/{part_id}",
        headers=admin,
        json={"code": "REN-01", "name": "Втулка нова", "description": "", "is_active": True},
    )
    assert renamed.status_code == 200

    applied = await _apply(
        client,
        admin,
        _xlsx([("REN-01_Втулка нова", "Відрізна", 7, 2)]),
    )
    assert applied.status_code == 200
    assert applied.json()["updated_parts"] == 1

    listed = await client.get("/api/parts?q=REN-01", headers=admin)
    assert listed.json()["items"][0]["name"] == "Втулка нова"
    route = await client.get(f"/api/parts/{part_id}/route", headers=admin)
    assert float(route.json()[0]["norm_minutes"]) == 7

    from_file = await _apply(
        client,
        admin,
        _xlsx([("REN-01_Втулка з файлу", "Відрізна", 8, 3)]),
    )
    assert from_file.status_code == 200
    listed_again = await client.get("/api/parts?q=REN-01", headers=admin)
    assert listed_again.json()["items"][0]["name"] == "Втулка з файлу"
    route_again = await client.get(f"/api/parts/{part_id}/route", headers=admin)
    assert float(route_again.json()[0]["norm_minutes"]) == 8


@pytest.mark.asyncio
async def test_import_partial_variant_keeps_primary_drawing_code(client, admin) -> None:
    primary = await client.post(
        "/api/parts",
        headers=admin,
        json={"code": "VAR-01", "name": "Шпилька (накатка нарізі)", "description": ""},
    )
    assert primary.status_code == 201
    primary_id = primary.json()["id"]
    variant = await client.post(
        "/api/parts",
        headers=admin,
        json={"code": "VAR-01·Шпилька", "name": "Шпилька", "description": ""},
    )
    assert variant.status_code == 201
    variant_id = variant.json()["id"]
    operations = (
        await client.get("/api/operations?active=all&sort=code&order=asc", headers=admin)
    ).json()
    cut = next(row for row in operations if row["name"] == "Відрізна")
    saved = await client.put(
        f"/api/parts/{primary_id}/route",
        headers=admin,
        json=[{"step_no": 1, "operation_id": cut["id"], "norm_minutes": "2"}],
    )
    assert saved.status_code == 200

    applied = await _apply(
        client,
        admin,
        _xlsx([("VAR-01_Шпилька", "Відрізна", 1, 2)]),
    )
    assert applied.status_code == 200
    assert applied.json()["updated_parts"] == 1

    listed = await client.get("/api/parts?q=VAR-01&limit=20", headers=admin)
    codes = {item["name"]: item["code"] for item in listed.json()["items"]}
    assert codes["Шпилька (накатка нарізі)"] == "VAR-01"
    assert codes["Шпилька"] == "VAR-01·Шпилька"
    primary_route = await client.get(f"/api/parts/{primary_id}/route", headers=admin)
    assert float(primary_route.json()[0]["norm_minutes"]) == 2
    variant_route = await client.get(f"/api/parts/{variant_id}/route", headers=admin)
    assert float(variant_route.json()[0]["norm_minutes"]) == 1


@pytest.mark.asyncio
async def test_preview_reports_occupied_variant_code(client, admin) -> None:
    primary = await client.post(
        "/api/parts",
        headers=admin,
        json={"code": "FIND-01", "name": "Ааа", "description": ""},
    )
    assert primary.status_code == 201
    occupied = await client.post(
        "/api/parts",
        headers=admin,
        json={"code": "FIND-01·Шайба", "name": "Чужа", "description": ""},
    )
    assert occupied.status_code == 201

    preview = await client.post(
        "/api/parts/import/preview",
        headers=admin,
        files=_file(_xlsx([("FIND-01_Шайба", "Відрізна", 4, 2)])),
    )
    assert preview.status_code == 200
    assert preview.json()["errors"] == ["Код FIND-01·Шайба уже є."]
    assert preview.json()["new_parts"] == 0


async def _ops(client, admin) -> dict[str, int]:
    rows = (
        await client.get("/api/operations?active=all&sort=code&order=asc", headers=admin)
    ).json()
    return {row["name"]: row["id"] for row in rows}


async def _create_part_with_route(
    client,
    admin,
    *,
    code: str,
    name: str,
    steps: list[tuple[str, str, int | None]],
) -> int:
    created = await client.post(
        "/api/parts",
        headers=admin,
        json={"code": code, "name": name, "description": ""},
    )
    assert created.status_code == 201
    part_id = created.json()["id"]
    operations = await _ops(client, admin)
    saved = await client.put(
        f"/api/parts/{part_id}/route",
        headers=admin,
        json=[
            {
                "step_no": index,
                "operation_id": operations[op_name],
                "norm_minutes": norm,
                "complexity": complexity,
            }
            for index, (op_name, norm, complexity) in enumerate(steps, start=1)
        ],
    )
    assert saved.status_code == 200
    return part_id


def _item(items: list[dict[str, object]], code: str) -> dict[str, object]:
    return next(item for item in items if item["code"] == code)


@pytest.mark.asyncio
async def test_preview_lists_new_updated_renamed_absent_and_warnings(client, admin) -> None:
    await _create_part_with_route(
        client,
        admin,
        code="LST-01",
        name="Втулка",
        steps=[("Відрізна", "2", 1)],
    )
    leftover = await client.post(
        "/api/parts",
        headers=admin,
        json={"code": "LST-02", "name": "Кришка", "description": ""},
    )
    assert leftover.status_code == 201
    variant = await client.post(
        "/api/parts",
        headers=admin,
        json={"code": "LST-03#2", "name": "Шайба лист", "description": ""},
    )
    assert variant.status_code == 201
    primary = await client.post(
        "/api/parts",
        headers=admin,
        json={"code": "LST-03", "name": "Шайба", "description": ""},
    )
    assert primary.status_code == 201

    preview = await client.post(
        "/api/parts/import/preview",
        headers=admin,
        files=_file(
            _xlsx(
                [
                    ("LST-01_Втулка", "Відрізна", 8, 1),
                    ("LST-03_Шайба", "Відрізна", 1, 2),
                    ("LST-03_Шайба лист", "Відрізна", None, None),
                    ("LST-04_Нова", "Відрізна", 1, 1),
                ]
            )
        ),
    )
    assert preview.status_code == 200
    body = preview.json()
    assert body["rows"] == 4
    assert body["operations"] == 1
    assert body["steps"] == 4
    assert body["complexity_null"] == 1
    assert body["norm_zero"] == 1
    assert [item["code"] for item in body["new_part_items"]] == ["LST-04"]
    updated_codes = {item["code"] for item in body["updated_part_items"]}
    assert "LST-01" in updated_codes
    changed = _item(body["updated_part_items"], "LST-01")
    assert changed["route_diff"]["steps"][0]["kind"] == "changed"
    assert changed["route_diff"]["steps"][0]["norm_before"] == "2"
    assert changed["route_diff"]["steps"][0]["norm_after"] == "8"
    renamed_codes = {item["code"] for item in body["renamed_part_items"]}
    assert "LST-03·Шайба лист" in renamed_codes
    absent_codes = {item["code"] for item in body["absent_part_items"]}
    assert "LST-02" in absent_codes
    warning_codes = {item["code"] for item in body["warning_items"]}
    assert "LST-03·Шайба лист" in warning_codes


@pytest.mark.asyncio
async def test_preview_route_diff_added_removed_moved_and_duplicates(client, admin) -> None:
    added_id = await _create_part_with_route(
        client, admin, code="DIF-01", name="Додати", steps=[("Відрізна", "1", 2)]
    )
    removed_id = await _create_part_with_route(
        client,
        admin,
        code="DIF-02",
        name="Прибрати",
        steps=[("Відрізна", "1", 2), ("Токарна", "3", 1)],
    )
    moved_id = await _create_part_with_route(
        client,
        admin,
        code="DIF-03",
        name="Порядок",
        steps=[("Маркування", "1", 2), ("Свердлувальна", "3", 1)],
    )
    dup_id = await _create_part_with_route(
        client,
        admin,
        code="DIF-04",
        name="Дубль",
        steps=[("Токарна", "1", 2), ("Токарна", "1.5", 2)],
    )
    assert added_id and removed_id and moved_id and dup_id

    preview = await client.post(
        "/api/parts/import/preview",
        headers=admin,
        files=_file(
            _xlsx(
                [
                    ("DIF-01_Додати", "Відрізна", 1, 2),
                    ("DIF-01_Додати", "Токарна", 3, 1),
                    ("DIF-02_Прибрати", "Відрізна", 1, 2),
                    ("DIF-03_Порядок", "Свердлувальна", 3, 1),
                    ("DIF-03_Порядок", "Маркування", 1, 2),
                    ("DIF-04_Дубль", "Токарна", 1, 2),
                    ("DIF-04_Дубль", "Токарна", 4, 3),
                ]
            )
        ),
    )
    assert preview.status_code == 200
    items = {item["code"]: item for item in preview.json()["updated_part_items"]}
    assert [step["kind"] for step in items["DIF-01"]["route_diff"]["steps"]] == ["same", "added"]
    assert any(step["kind"] == "removed" for step in items["DIF-02"]["route_diff"]["steps"])
    assert [step["kind"] for step in items["DIF-03"]["route_diff"]["steps"]] == ["moved", "moved"]
    dup_steps = items["DIF-04"]["route_diff"]["steps"]
    assert [step["kind"] for step in dup_steps] == ["same", "changed"]
    assert dup_steps[1]["norm_after"] == "4"


@pytest.mark.asyncio
async def test_apply_does_not_rewrite_unchanged_route_steps(client, admin) -> None:
    part_id = await _create_part_with_route(
        client,
        admin,
        code="KEEP-01",
        name="Втулка",
        steps=[("Відрізна", "2", 1), ("Токарна", "3", 2)],
    )
    before = await client.get(f"/api/parts/{part_id}/route", headers=admin)
    before_ids = [row["id"] for row in before.json()]

    applied = await _apply(
        client,
        admin,
        _xlsx(
            [
                ("KEEP-01_Втулка", "Відрізна", 2, 1),
                ("KEEP-01_Втулка", "Токарна", 3, 2),
            ]
        ),
    )
    assert applied.status_code == 200
    assert applied.json()["unchanged_parts"] == 1
    after = await client.get(f"/api/parts/{part_id}/route", headers=admin)
    assert [row["id"] for row in after.json()] == before_ids


@pytest.mark.asyncio
async def test_occupied_code_does_not_count_matched_part_as_absent(client, admin) -> None:
    holder = await client.post(
        "/api/parts",
        headers=admin,
        json={"code": "ABS-01·Шайба", "name": "Чужа", "description": ""},
    )
    assert holder.status_code == 201
    rightful = await client.post(
        "/api/parts",
        headers=admin,
        json={"code": "ABS-01#2", "name": "Шайба", "description": ""},
    )
    assert rightful.status_code == 201
    preview = await client.post(
        "/api/parts/import/preview",
        headers=admin,
        files=_file(_xlsx([("ABS-01_Шайба", "Відрізна", 4, 2)])),
    )
    assert preview.status_code == 200
    assert preview.json()["errors"]
    absent_codes = {item["code"] for item in preview.json()["absent_part_items"]}
    assert "ABS-01#2" not in absent_codes
    error = preview.json()["error_items"][0]
    assert error["holder_code"] == "ABS-01·Шайба"
    assert error["holder_name"] == "Чужа"
    assert error["holder_part_id"] == holder.json()["id"]


@pytest.mark.asyncio
async def test_preview_returns_token_and_apply_requires_it(client, admin) -> None:
    preview = await _preview(client, admin, _xlsx(SAMPLE))
    assert preview.status_code == 200
    assert preview.json()["preview_token"]
    missing = await client.post(
        "/api/parts/import",
        headers=admin,
        files=_file(_xlsx(SAMPLE)),
        data=_import_form(),
    )
    assert missing.status_code == 422
    listed = await client.get("/api/parts?q=IMP-00-00-01", headers=admin)
    assert listed.json()["total"] == 0


@pytest.mark.asyncio
async def test_apply_stale_token_returns_409_and_keeps_catalog(client, admin) -> None:
    first = await _apply(client, admin, _xlsx(SAMPLE))
    assert first.status_code == 200
    changed = [
        ("IMP-00-00-01_Втулка", "Балансування", 9, 3),
        ("IMP-00-00-02_Вал", "Відрізна", 2, None),
    ]
    preview = await _preview(client, admin, _xlsx(changed))
    assert preview.status_code == 200
    token = preview.json()["preview_token"]
    listed = await client.get("/api/parts?q=IMP-00-00-01", headers=admin)
    part = listed.json()["items"][0]
    renamed = await client.put(
        f"/api/parts/{part['id']}",
        headers=admin,
        json={
            "code": part["code"],
            "name": "Втулка змінена",
            "description": "",
            "is_active": True,
        },
    )
    assert renamed.status_code == 200
    stale = await _apply(
        client,
        admin,
        _xlsx(changed),
        preview_token=token,
    )
    assert stale.status_code == 409
    route = await client.get(f"/api/parts/{part['id']}/route", headers=admin)
    assert float(route.json()[0]["norm_minutes"]) == 1.5
    again = await client.get("/api/parts?q=IMP-00-00-01", headers=admin)
    assert again.json()["items"][0]["name"] == "Втулка змінена"


@pytest.mark.asyncio
async def test_preview_counts_only_rows_in_mode_scope(client, admin) -> None:
    applied = await _apply(client, admin, _xlsx(SAMPLE))
    assert applied.status_code == 200
    mixed = [
        ("IMP-00-00-01_Втулка", "Балансування", 9, None),
        ("IMP-00-00-03_Кришка", "Нова-імпорт-операція", 1, 1),
    ]
    new_only = await _preview(client, admin, _xlsx(mixed), mode="new_only")
    assert new_only.status_code == 200
    new_body = new_only.json()
    assert new_body["new_parts"] == 1
    assert new_body["updated_parts"] == 0
    assert new_body["unchanged_parts"] == 0
    assert new_body["renamed_parts"] == 0
    assert [item["code"] for item in new_body["new_part_items"]] == ["IMP-00-00-03"]
    assert new_body["updated_part_items"] == []
    assert [item["code"] for item in new_body["warning_items"]] == ["IMP-00-00-03"]
    assert "немає в спеціалізаціях" in new_body["warning_items"][0]["note"]
    assert new_body["new_operations"] == 1

    routes_only = await _preview(client, admin, _xlsx(mixed), mode="routes_only")
    assert routes_only.status_code == 200
    routes_body = routes_only.json()
    assert routes_body["new_parts"] == 0
    assert routes_body["updated_parts"] == 1
    assert routes_body["new_part_items"] == []
    assert [item["code"] for item in routes_body["updated_part_items"]] == ["IMP-00-00-01"]
    assert [item["code"] for item in routes_body["warning_items"]] == ["IMP-00-00-01"]
    assert routes_body["new_operations"] == 0

    selected = await _preview(
        client,
        admin,
        _xlsx(mixed),
        mode="selected",
        selected=["IMP-00-00-01"],
    )
    assert selected.status_code == 200
    selected_body = selected.json()
    assert selected_body["new_parts"] == 0
    assert selected_body["updated_parts"] == 1
    assert selected_body["new_operations"] == 0
    assert [item["code"] for item in selected_body["updated_part_items"]] == ["IMP-00-00-01"]


@pytest.mark.asyncio
async def test_apply_new_only_skips_existing_parts(client, admin) -> None:
    first = await _apply(client, admin, _xlsx(SAMPLE))
    assert first.status_code == 200
    mixed = [
        ("IMP-00-00-01_Втулка", "Балансування", 9, 3),
        ("IMP-00-00-03_Кришка", "Відрізна", 1, 1),
    ]
    applied = await _apply(client, admin, _xlsx(mixed), mode="new_only")
    assert applied.status_code == 200
    listed = await client.get("/api/parts?q=IMP-00-00-01", headers=admin)
    part_id = listed.json()["items"][0]["id"]
    route = await client.get(f"/api/parts/{part_id}/route", headers=admin)
    assert float(route.json()[0]["norm_minutes"]) == 1.5
    created = await client.get("/api/parts?q=IMP-00-00-03", headers=admin)
    assert created.json()["total"] == 1
    leftover = await client.get("/api/parts?q=IMP-00-00-02", headers=admin)
    assert leftover.json()["total"] == 1


@pytest.mark.asyncio
async def test_apply_routes_only_keeps_name_code_and_skips_new(client, admin) -> None:
    part_id = await _create_part_with_route(
        client,
        admin,
        code="RTE-01",
        name="Втулка",
        steps=[("Відрізна", "2", 1)],
    )
    rows = [
        ("RTE-01_Інша назва", "Відрізна", 8, 2),
        ("RTE-02_Кришка", "Відрізна", 1, 1),
    ]
    applied = await _apply(client, admin, _xlsx(rows), mode="routes_only")
    assert applied.status_code == 200
    listed = await client.get("/api/parts?q=RTE-01", headers=admin)
    assert listed.json()["items"][0]["name"] == "Втулка"
    assert listed.json()["items"][0]["code"] == "RTE-01"
    route = await client.get(f"/api/parts/{part_id}/route", headers=admin)
    assert float(route.json()[0]["norm_minutes"]) == 8
    created = await client.get("/api/parts?q=RTE-02", headers=admin)
    assert created.json()["total"] == 0


@pytest.mark.asyncio
async def test_apply_selected_updates_only_chosen_codes(client, admin) -> None:
    first = await _apply(client, admin, _xlsx(SAMPLE))
    assert first.status_code == 200
    changed = [
        ("IMP-00-00-01_Втулка", "Балансування", 9, 3),
        ("IMP-00-00-02_Вал", "Відрізна", 7, 1),
    ]
    applied = await _apply(
        client,
        admin,
        _xlsx(changed),
        mode="selected",
        selected=["IMP-00-00-01"],
    )
    assert applied.status_code == 200
    first_part = await client.get("/api/parts?q=IMP-00-00-01", headers=admin)
    second_part = await client.get("/api/parts?q=IMP-00-00-02", headers=admin)
    first_route = await client.get(
        f"/api/parts/{first_part.json()['items'][0]['id']}/route",
        headers=admin,
    )
    second_route = await client.get(
        f"/api/parts/{second_part.json()['items'][0]['id']}/route",
        headers=admin,
    )
    assert float(first_route.json()[0]["norm_minutes"]) == 9
    assert float(second_route.json()[0]["norm_minutes"]) == 2
    unknown = await _apply(
        client,
        admin,
        _xlsx(changed),
        mode="selected",
        selected=["NO-SUCH"],
    )
    assert unknown.status_code == 422


@pytest.mark.asyncio
async def test_reactivate_enables_disabled_part_and_operation(client, admin) -> None:
    part_id = await _create_part_with_route(
        client,
        admin,
        code="REA-01",
        name="Втулка",
        steps=[("Відрізна", "2", 1)],
    )
    disabled_part = await client.put(
        f"/api/parts/{part_id}",
        headers=admin,
        json={"code": "REA-01", "name": "Втулка", "description": "", "is_active": False},
    )
    assert disabled_part.status_code == 200
    operations = (
        await client.get("/api/operations?active=all&sort=code&order=asc", headers=admin)
    ).json()
    cutoff = next(row for row in operations if row["name"] == "Відрізна")
    disabled_op = await client.put(
        f"/api/operations/{cutoff['id']}",
        headers=admin,
        json={
            "name": cutoff["name"],
            "description": cutoff["description"],
            "is_active": False,
        },
    )
    assert disabled_op.status_code == 200
    rows = [("REA-01_Втулка", "Відрізна", 5, 2)]
    blocked = await _apply(client, admin, _xlsx(rows))
    assert blocked.status_code == 422
    applied = await _apply(client, admin, _xlsx(rows), reactivate=True)
    assert applied.status_code == 200
    listed = await client.get("/api/parts?q=REA-01&active=all", headers=admin)
    assert listed.json()["items"][0]["is_active"] is True
    active_ops = (
        await client.get("/api/operations?active=true&sort=code&order=asc", headers=admin)
    ).json()
    assert any(row["name"] == "Відрізна" for row in active_ops)
    route = await client.get(f"/api/parts/{part_id}/route", headers=admin)
    assert float(route.json()[0]["norm_minutes"]) == 5


@pytest.mark.asyncio
async def test_apply_rejects_changed_mode_for_same_token(client, admin) -> None:
    preview = await _preview(client, admin, _xlsx(SAMPLE), mode="all")
    assert preview.status_code == 200
    mismatched = await _apply(
        client,
        admin,
        _xlsx(SAMPLE),
        mode="new_only",
        preview_token=preview.json()["preview_token"],
    )
    assert mismatched.status_code == 409
    listed = await client.get("/api/parts?q=IMP-00-00-01", headers=admin)
    assert listed.json()["total"] == 0


@pytest.mark.asyncio
async def test_export_roundtrip_preview_has_no_catalog_changes(client, admin) -> None:
    applied = await _apply(client, admin, _xlsx(SAMPLE))
    assert applied.status_code == 200
    bare = await client.post(
        "/api/parts",
        headers=admin,
        json={"code": "EXP-00", "name": "Без маршруту", "description": ""},
    )
    assert bare.status_code == 201
    disabled = await client.post(
        "/api/parts",
        headers=admin,
        json={"code": "EXP-OFF", "name": "Вимкнена", "description": ""},
    )
    part_id = disabled.json()["id"]
    turned_off = await client.put(
        f"/api/parts/{part_id}",
        headers=admin,
        json={"code": "EXP-OFF", "name": "Вимкнена", "description": "", "is_active": False},
    )
    assert turned_off.status_code == 200

    exported = await client.get("/api/parts/import/export", headers=admin)
    assert exported.status_code == 200
    book = openpyxl.load_workbook(BytesIO(exported.content))
    assert book.sheetnames == ["Довідник деталей"]
    rows = list(book.active.iter_rows(values_only=True))
    assert rows[0] == ("деталь", "операція", "норма, хв.", "Складність")
    sources = {row[0] for row in rows[1:]}
    assert "EXP-00_Без маршруту" in sources
    assert "EXP-OFF_Вимкнена" not in sources
    bare_row = next(row for row in rows[1:] if row[0] == "EXP-00_Без маршруту")
    assert bare_row[1] in (None, "")

    preview = await _preview(client, admin, exported.content)
    assert preview.status_code == 200
    body = preview.json()
    assert body["new_parts"] == 0
    assert body["updated_parts"] == 0
    assert body["renamed_parts"] == 0
    kept = await client.get("/api/parts?q=EXP-00", headers=admin)
    route = await client.get(
        f"/api/parts/{kept.json()['items'][0]['id']}/route",
        headers=admin,
    )
    assert route.json() == []


@pytest.mark.asyncio
async def test_import_template_has_only_header(client, admin) -> None:
    template = await client.get("/api/parts/import/template", headers=admin)
    assert template.status_code == 200
    book = openpyxl.load_workbook(BytesIO(template.content))
    assert book.sheetnames == ["Довідник деталей"]
    rows = list(book.active.iter_rows(values_only=True))
    assert rows == [("деталь", "операція", "норма, хв.", "Складність")]


@pytest.mark.asyncio
async def test_executor_cannot_export_or_template(client, admin) -> None:
    insert_user(
        surname="Вик",
        name="Онавець",
        phone="+380501112244",
        role_id=4,
        employee_code="EXEC89",
    )
    headers = await login(client, "EXEC89")
    exported = await client.get("/api/parts/import/export", headers=headers)
    template = await client.get("/api/parts/import/template", headers=headers)
    history = await client.get("/api/parts/import/history", headers=headers)
    assert exported.status_code == 403
    assert template.status_code == 403
    assert history.status_code == 403


@pytest.mark.asyncio
async def test_import_history_appears_only_after_successful_apply(client, admin) -> None:
    empty = await client.get("/api/parts/import/history", headers=admin)
    assert empty.status_code == 200
    assert empty.json() == []

    blocked = await _apply(
        client,
        admin,
        _xlsx([("IMP-00-00-01_Втулка", "Балансування", 1.5, 2)]),
        preview_token="not-a-real-token",
    )
    assert blocked.status_code == 409
    still_empty = await client.get("/api/parts/import/history", headers=admin)
    assert still_empty.json() == []

    applied = await _apply(client, admin, _xlsx(SAMPLE))
    assert applied.status_code == 200
    history = await client.get("/api/parts/import/history", headers=admin)
    assert history.status_code == 200
    rows = history.json()
    assert len(rows) == 1
    assert rows[0]["filename"] == "catalog.xlsx"
    assert rows[0]["mode"] == "all"
    assert rows[0]["reactivate"] is False
    assert rows[0]["inserted"] == 2
    assert rows[0]["updated_parts"] == 0


@pytest.mark.asyncio
async def test_import_history_detail_lists_inserted_and_updated_parts(client, admin) -> None:
    preview = await _preview(client, admin, _xlsx(SAMPLE))
    assert preview.status_code == 200
    empty = await client.get("/api/parts/import/history", headers=admin)
    assert empty.json() == []

    applied = await _apply(client, admin, _xlsx(SAMPLE))
    assert applied.status_code == 200, applied.text
    history = await client.get("/api/parts/import/history", headers=admin)
    run_id = history.json()[0]["id"]
    detail = await client.get(f"/api/parts/import/history/{run_id}", headers=admin)
    assert detail.status_code == 200, detail.text
    body = detail.json()
    assert body["filename"] == "catalog.xlsx"
    assert [item["code"] for item in body["inserted_items"]] == [
        "IMP-00-00-01",
        "IMP-00-00-02",
    ]
    assert {item["name"] for item in body["inserted_items"]} == {"Втулка", "Вал"}
    assert all(item["part_id"] for item in body["inserted_items"])
    assert body["updated_items"] == []

    changed = [
        ("IMP-00-00-01_Втулка", "Балансування", 9, 3),
        ("IMP-00-00-02_Вал", "Відрізна", 2, None),
    ]
    second = await _apply(client, admin, _xlsx(changed))
    assert second.status_code == 200, second.text
    latest = (await client.get("/api/parts/import/history", headers=admin)).json()[0]
    updated = await client.get(f"/api/parts/import/history/{latest['id']}", headers=admin)
    assert updated.status_code == 200, updated.text
    payload = updated.json()
    assert payload["inserted_items"] == []
    assert [item["code"] for item in payload["updated_items"]] == ["IMP-00-00-01"]
    assert payload["updated_items"][0]["name"] == "Втулка"


@pytest.mark.asyncio
async def test_import_history_detail_keeps_only_selected_codes(client, admin) -> None:
    data = _xlsx(
        [
            ("SEL-01_Втулка", "Відрізна", 2, 1),
            ("SEL-02_Вал", "Токарна", 3, 2),
        ]
    )
    applied = await _apply(client, admin, data, mode="selected", selected=["SEL-01"])
    assert applied.status_code == 200, applied.text
    run_id = (await client.get("/api/parts/import/history", headers=admin)).json()[0]["id"]
    detail = await client.get(f"/api/parts/import/history/{run_id}", headers=admin)
    assert [item["code"] for item in detail.json()["inserted_items"]] == ["SEL-01"]
    assert detail.json()["updated_items"] == []


@pytest.mark.asyncio
async def test_import_history_detail_missing_run_is_404(client, admin) -> None:
    missing = await client.get("/api/parts/import/history/999999", headers=admin)
    assert missing.status_code == 404
    assert missing.json()["detail"] == "Такого застосування немає."


@pytest.mark.asyncio
async def test_executor_cannot_read_import_history_detail(client, admin) -> None:
    applied = await _apply(client, admin, _xlsx(SAMPLE))
    assert applied.status_code == 200
    run_id = (await client.get("/api/parts/import/history", headers=admin)).json()[0]["id"]
    insert_user(
        surname="Вик",
        name="Онавець",
        phone="+380501112245",
        role_id=4,
        employee_code="EXEC90",
    )
    headers = await login(client, "EXEC90")
    denied = await client.get(f"/api/parts/import/history/{run_id}", headers=headers)
    assert denied.status_code == 403
    assert denied.json()["detail"] == "Немає доступу."


@pytest.mark.asyncio
async def test_preview_1c_keeps_mechanical_shop_and_reads_capital_shared_strings(
    client, admin
) -> None:
    data = _xlsx_1c(
        [
            ("WASHER-01_Шайба", 1, "005_Пило-відрізна", MECH, 0.5, "хв"),
            ("WASHER-01_Шайба", 2, "010_Зачищення", MECH, 12, "сек"),
            ("WASHER-01_Шайба", 1, "030_Отримання покриттів", GALVAN, 0.1, "хв"),
            ("BODY-01_Кузов", 1, "Комплектування", SFC, 1, "хв"),
        ],
        capital_shared_strings=True,
    )
    preview = await _preview(client, admin, data)
    assert preview.status_code == 200, preview.text
    body = preview.json()
    assert body["errors"] == []
    assert body["parts"] == 1
    assert body["new_parts"] == 1
    item = body["new_part_items"][0]
    assert item["code"] == "WASHER-01"
    assert item["name"] == "Шайба"
    assert item["source"] == "WASHER-01_Шайба"
    assert "інших цехів" in item["note"]
    assert [step["operation_name"] for step in item["steps"]] == [
        "Пило-відрізна",
        "Зачищення",
    ]
    assert [step["step_no"] for step in item["steps"]] == [1, 2]
    assert float(item["steps"][0]["norm_minutes"]) == 0.5
    assert float(item["steps"][1]["norm_minutes"]) == 0.2
    assert item["steps"][0]["complexity"] is None


@pytest.mark.asyncio
async def test_apply_1c_writes_only_mechanical_route(client, admin) -> None:
    data = _xlsx_1c(
        [
            ("WASHER-01_Шайба", 1, "005_Пило-відрізна", MECH, 0.5, "хв"),
            ("WASHER-01_Шайба", 2, "010_Зачищення", MECH, 12, "сек"),
            ("WASHER-01_Шайба", 1, "030_Отримання покриттів", GALVAN, 0.1, "хв"),
            ("BODY-01_Кузов", 1, "Комплектування", SFC, 1, "хв"),
        ]
    )
    applied = await _apply(client, admin, data)
    assert applied.status_code == 200, applied.text
    listed = await client.get("/api/parts?q=WASHER-01", headers=admin)
    assert listed.json()["total"] == 1
    part_id = listed.json()["items"][0]["id"]
    route = await client.get(f"/api/parts/{part_id}/route", headers=admin)
    names = [row["operation_name"] for row in route.json()]
    assert names == ["Пило-відрізна", "Зачищення"]
    assert float(route.json()[1]["norm_minutes"]) == 0.2
    missing = await client.get("/api/parts?q=BODY-01", headers=admin)
    assert missing.json()["total"] == 0


@pytest.mark.asyncio
async def test_apply_uses_preview_overrides_for_name_and_route(client, admin) -> None:
    data = _xlsx_1c(
        [
            ("WASHER-01_Шайба", 1, "005_Пило-відрізна", MECH, 0.5, "хв"),
            ("WASHER-01_Шайба", 2, "010_Зачищення", MECH, 0.2, "хв"),
        ]
    )
    preview = await _preview(client, admin, data)
    assert preview.status_code == 200, preview.text
    applied = await _apply(
        client,
        admin,
        data,
        preview_token=preview.json()["preview_token"],
        overrides=[
            {
                "source": "WASHER-01_Шайба",
                "code": "WASHER-01",
                "name": "Шайба цехова",
                "steps": [
                    {
                        "step_no": 1,
                        "operation_name": "Пило-відрізна",
                        "norm_minutes": "1.5",
                        "complexity": 2,
                    },
                    {
                        "step_no": 2,
                        "operation_name": "Розмітка",
                        "norm_minutes": "3",
                        "complexity": None,
                    },
                ],
            }
        ],
    )
    assert applied.status_code == 200, applied.text
    listed = await client.get("/api/parts?q=WASHER-01", headers=admin)
    item = listed.json()["items"][0]
    assert item["name"] == "Шайба цехова"
    route = await client.get(f"/api/parts/{item['id']}/route", headers=admin)
    names = [row["operation_name"] for row in route.json()]
    assert names == ["Пило-відрізна", "Розмітка"]
    assert float(route.json()[0]["norm_minutes"]) == 1.5
    assert route.json()[0]["complexity"] == 2


@pytest.mark.asyncio
async def test_preview_1c_prefers_norm_per_unit_column(client, admin) -> None:
    data = _xlsx_1c(
        [
            ("WASHER-01_Шайба", 1, "005_Пило-відрізна", MECH, 0.1, "сек", 6.3, "хв"),
            ("WASHER-01_Шайба", 2, "010_Зачищення", MECH, 0.1, "сек", None, None),
        ],
    )
    preview = await _preview(client, admin, data)
    assert preview.status_code == 200, preview.text
    item = preview.json()["new_part_items"][0]
    assert item["steps"][0]["norm_minutes"] == "6.3"
    assert item["steps"][1]["norm_minutes"] == "0.0017"


@pytest.mark.asyncio
async def test_preview_1c_rounds_fractional_seconds_to_catalog_scale(client, admin) -> None:
    data = _xlsx_1c(
        [("WASHER-01_Шайба", 1, "005_Пило-відрізна", MECH, 0.1, "сек")],
    )
    preview = await _preview(client, admin, data)
    assert preview.status_code == 200, preview.text
    item = preview.json()["new_part_items"][0]
    assert item["steps"][0]["norm_minutes"] == "0.0017"


@pytest.mark.asyncio
async def test_catalog_sheet_import_still_works_after_1c_support(client, admin) -> None:
    preview = await _preview(client, admin, _xlsx(SAMPLE))
    assert preview.status_code == 200
    assert preview.json()["new_parts"] == 2
    applied = await _apply(client, admin, _xlsx(SAMPLE))
    assert applied.status_code == 200
    assert applied.json()["inserted"] == 2


async def _executor_with_operations(client, admin, operations: list[str]) -> None:
    insert_user(
        surname="Різальник",
        name="",
        phone="+380501110077",
        role_id=4,
        employee_code="EXEC77",
        qualification_level=2,
    )
    people = await client.get("/api/users", headers=admin)
    person = next(row for row in people.json() if row["employee_code"] == "EXEC77")
    catalog = {
        row["name"]: row
        for row in (
            await client.get("/api/operations?active=all&sort=code&order=asc", headers=admin)
        ).json()
    }
    saved = await client.put(
        f"/api/users/{person['id']}/operations",
        headers=admin,
        json=[{"operation_id": catalog[name]["id"]} for name in operations],
    )
    assert saved.status_code == 200, saved.text


@pytest.mark.asyncio
async def test_preview_1c_uses_tv_operation_and_skips_empty_tv(client, admin) -> None:
    data = _xlsx_1c(
        [
            (
                "WASHER-01_Шайба",
                1,
                "005_Пило-відрізна",
                MECH,
                0.2,
                "хв",
                0.6,
                "хв",
                "005_Пило-відрізна",
            ),
            (
                "WASHER-01_Шайба",
                2,
                "010_Зачищення",
                MECH,
                0.1,
                "хв",
                0.4,
                "хв",
                "010_Зачищення",
            ),
            (
                "WASHER-01_Шайба",
                3,
                "015_Контроль",
                MECH,
                0.1,
                "хв",
                8.2,
                "хв",
                "020_Токарно-револьверна",
            ),
            (
                "WASHER-01_Шайба",
                4,
                "020_Токарно-револьверна",
                MECH,
                1.3,
                "хв",
                None,
                None,
                None,
            ),
            ("WASHER-01_Шайба", 5, "025_Контроль", MECH, 0.1, "хв", None, None, None),
            (
                "WASHER-01_Шайба",
                1,
                "030_Отримання покриттів",
                GALVAN,
                0.1,
                "хв",
                3.2,
                "хв",
                "030_Отримання покриттів",
            ),
            (
                "WASHER-01_Шайба",
                None,
                None,
                None,
                None,
                None,
                1.2,
                "хв",
                "Відрізна",
            ),
        ]
    )
    preview = await _preview(client, admin, data)
    assert preview.status_code == 200, preview.text
    item = preview.json()["new_part_items"][0]
    assert [step["operation_name"] for step in item["steps"]] == [
        "Пило-відрізна",
        "Зачищення",
        "Токарно-револьверна",
    ]
    assert [step["norm_minutes"] for step in item["steps"]] == ["0.6", "0.4", "8.2"]
    assert "Контроль" not in [step["operation_name"] for step in item["steps"]]
    assert "інших цехів" in item["note"]


@pytest.mark.asyncio
async def test_preview_flags_operations_missing_from_executor_skills(client, admin) -> None:
    await _executor_with_operations(client, admin, ["Пило-відрізна"])
    data = _xlsx_1c(
        [
            (
                "BOLT-01_Болт",
                1,
                "Відрізна",
                MECH,
                0.1,
                "хв",
                0.3,
                "хв",
                "Пило-відрізна",
            ),
            (
                "BOLT-01_Болт",
                2,
                "Токарна з ЧПК",
                MECH,
                0.1,
                "хв",
                4.4,
                "хв",
                "Токарна з ЧПК",
            ),
        ]
    )
    preview = await _preview(client, admin, data)
    assert preview.status_code == 200, preview.text
    body = preview.json()
    assert body["unmatched_operations"] == 1
    assert body["cnc_operations"] == 1
    item = body["new_part_items"][0]
    assert "немає в спеціалізаціях: Токарна з ЧПК" in item["note"]
    assert "ЧПК: Токарна з ЧПК" in item["note"]
    warning = next(row for row in body["warning_items"] if row["code"] == "BOLT-01")
    assert "немає в спеціалізаціях: Токарна з ЧПК" in warning["note"]


def _xlsx_1c_unit_norm_only(rows: list[tuple[object, ...]]) -> bytes:
    book = openpyxl.Workbook()
    sheet = book.active
    sheet.title = "TDSheet"
    headers = {
        2: "РС",
        20: "№ операції",
        22: "Операція",
        23: "Підрозділ",
        34: "Норма часу на одиницю",
        36: "Од.вим.",
        37: "Операци ТВ",
    }
    for column, title in headers.items():
        sheet.cell(1, column, title)
    for index, row in enumerate(rows, start=2):
        part, step_no, operation, shop, unit_norm, unit, tv = row
        sheet.cell(index, 2, part)
        sheet.cell(index, 20, step_no)
        sheet.cell(index, 22, operation)
        sheet.cell(index, 23, shop)
        sheet.cell(index, 34, unit_norm)
        sheet.cell(index, 36, unit)
        sheet.cell(index, 37, tv)
    buffer = BytesIO()
    book.save(buffer)
    return buffer.getvalue()


@pytest.mark.asyncio
async def test_preview_1c_accepts_unit_norm_without_piece_norm_column(client, admin) -> None:
    data = _xlsx_1c_unit_norm_only(
        [
            ("WASHER-01_Шайба", 1, "Контроль", MECH, 0.6, "хв", "Пило-відрізна"),
        ]
    )
    preview = await _preview(client, admin, data)
    assert preview.status_code == 200, preview.text
    body = preview.json()
    assert body["errors"] == []
    item = body["new_part_items"][0]
    assert item["steps"][0]["operation_name"] == "Пило-відрізна"
    assert float(item["steps"][0]["norm_minutes"]) == 0.6


@pytest.mark.asyncio
async def test_preview_1c_sorts_steps_by_number_and_keeps_unchanged_route(
    client, admin
) -> None:
    first = _xlsx_1c(
        [
            ("SORT-01_Втулка", 1, "Відрізна", MECH, 2, "хв"),
            ("SORT-01_Втулка", 2, "Токарна", MECH, 3, "хв"),
        ]
    )
    applied = await _apply(client, admin, first)
    assert applied.status_code == 200, applied.text
    listed = await client.get("/api/parts?q=SORT-01", headers=admin)
    part_id = listed.json()["items"][0]["id"]
    before = await client.get(f"/api/parts/{part_id}/route", headers=admin)
    before_ids = [row["id"] for row in before.json()]
    data = _xlsx_1c(
        [
            ("SORT-01_Втулка", 2, "Токарна", MECH, 3, "хв"),
            ("SORT-01_Втулка", 1, "Відрізна", MECH, 2, "хв"),
        ]
    )
    preview = await _preview(client, admin, data)
    assert preview.status_code == 200, preview.text
    body = preview.json()
    assert body["unchanged_parts"] == 1
    assert body["updated_parts"] == 0
    again = await _apply(client, admin, data, preview_token=body["preview_token"])
    assert again.status_code == 200, again.text
    after = await client.get(f"/api/parts/{part_id}/route", headers=admin)
    assert [row["id"] for row in after.json()] == before_ids
    assert [row["step_no"] for row in after.json()] == [1, 2]


@pytest.mark.asyncio
async def test_preview_rebuilds_import_route_order(client, admin) -> None:
    data = _xlsx_1c(
        [
            ("ORD-03_Вал", 1, "Токарна", MECH, 3, "хв"),
            ("ORD-03_Вал", 2, "Маркування", MECH, 1, "хв"),
            ("ORD-03_Вал", 3, "Зачищення", MECH, 0.5, "хв"),
            ("ORD-03_Вал", 4, "Відрізна", MECH, 2, "хв"),
        ]
    )
    preview = await _preview(client, admin, data)
    assert preview.status_code == 200, preview.text
    item = preview.json()["new_part_items"][0]
    assert [step["operation_name"] for step in item["steps"]] == [
        "Відрізна",
        "Зачищення",
        "Токарна",
        "Маркування",
    ]
    assert [step["step_no"] for step in item["steps"]] == [1, 2, 3, 4]


@pytest.mark.asyncio
async def test_selected_mode_keeps_file_code_after_override(client, admin) -> None:
    data = _xlsx(
        [
            ("SEL-01_Втулка", "Відрізна", 2, 1),
            ("SEL-02_Вал", "Токарна", 3, 2),
        ]
    )
    overrides = [
        {
            "source": "SEL-01_Втулка",
            "code": "SEL-99",
            "name": "Втулка",
            "steps": [
                {
                    "step_no": 1,
                    "operation_name": "Відрізна",
                    "norm_minutes": "2",
                    "complexity": 1,
                }
            ],
        }
    ]
    preview = await _preview(
        client,
        admin,
        data,
        mode="selected",
        selected=["SEL-01"],
        overrides=overrides,
    )
    assert preview.status_code == 200, preview.text
    body = preview.json()
    assert body["errors"] == []
    assert [item["code"] for item in body["new_part_items"]] == ["SEL-99"]
    assert body["new_part_items"][0]["file_code"] == "SEL-01"
    applied = await _apply(
        client,
        admin,
        data,
        mode="selected",
        selected=["SEL-01"],
        preview_token=body["preview_token"],
        overrides=overrides,
    )
    assert applied.status_code == 200, applied.text
    created = await client.get("/api/parts?q=SEL-99", headers=admin)
    skipped = await client.get("/api/parts?q=SEL-02", headers=admin)
    assert created.json()["total"] == 1
    assert skipped.json()["total"] == 0


@pytest.mark.asyncio
async def test_override_code_keeps_existing_part_instead_of_creating_another(
    client, admin
) -> None:
    first = await _apply(client, admin, _xlsx([("CHG-01_Втулка", "Відрізна", 2, 1)]))
    assert first.status_code == 200, first.text
    listed = await client.get("/api/parts?q=CHG-01", headers=admin)
    part_id = listed.json()["items"][0]["id"]
    overrides = [
        {
            "source": "CHG-01_Втулка",
            "code": "CHG-99",
            "name": "Втулка",
            "steps": [
                {
                    "step_no": 1,
                    "operation_name": "Відрізна",
                    "norm_minutes": "2",
                    "complexity": 1,
                }
            ],
        }
    ]
    data = _xlsx([("CHG-01_Втулка", "Відрізна", 2, 1)])
    preview = await _preview(client, admin, data, overrides=overrides)
    assert preview.status_code == 200, preview.text
    body = preview.json()
    assert body["errors"] == []
    assert body["new_parts"] == 0
    assert body["renamed_parts"] == 1
    assert body["updated_part_items"][0]["part_id"] == part_id
    applied = await _apply(
        client,
        admin,
        data,
        preview_token=body["preview_token"],
        overrides=overrides,
    )
    assert applied.status_code == 200, applied.text
    renamed = await client.get("/api/parts?q=CHG-99", headers=admin)
    leftover = await client.get("/api/parts?q=CHG-01", headers=admin)
    assert renamed.json()["total"] == 1
    assert renamed.json()["items"][0]["id"] == part_id
    assert leftover.json()["total"] == 0


@pytest.mark.asyncio
async def test_override_code_to_occupied_code_does_not_write_foreign_part(
    client, admin
) -> None:
    first = await _apply(
        client,
        admin,
        _xlsx(
            [
                ("OCC-01_Втулка", "Відрізна", 2, 1),
                ("OCC-02_Вал", "Токарна", 3, 2),
            ]
        ),
    )
    assert first.status_code == 200, first.text
    overrides = [
        {
            "source": "OCC-01_Втулка",
            "code": "OCC-02",
            "name": "Втулка",
            "steps": [
                {
                    "step_no": 1,
                    "operation_name": "Відрізна",
                    "norm_minutes": "9",
                    "complexity": 1,
                }
            ],
        }
    ]
    preview = await _preview(
        client,
        admin,
        _xlsx(
            [
                ("OCC-01_Втулка", "Відрізна", 2, 1),
                ("OCC-02_Вал", "Токарна", 3, 2),
            ]
        ),
        overrides=overrides,
    )
    assert preview.status_code == 200, preview.text
    assert any(item["kind"] == "occupied_code" for item in preview.json()["error_items"])
    applied = await _apply(
        client,
        admin,
        _xlsx(
            [
                ("OCC-01_Втулка", "Відрізна", 2, 1),
                ("OCC-02_Вал", "Токарна", 3, 2),
            ]
        ),
        overrides=overrides,
    )
    assert applied.status_code == 422
    holder = await client.get("/api/parts?q=OCC-02", headers=admin)
    holder_id = holder.json()["items"][0]["id"]
    route = await client.get(f"/api/parts/{holder_id}/route", headers=admin)
    assert route.json()[0]["operation_name"] == "Токарна"
    original = await client.get("/api/parts?q=OCC-01", headers=admin)
    assert original.json()["total"] == 1


@pytest.mark.asyncio
async def test_preview_mode_scopes_route_and_norm_counters(client, admin) -> None:
    applied = await _apply(client, admin, _xlsx(SAMPLE))
    assert applied.status_code == 200
    mixed = [
        ("IMP-00-00-01_Втулка", "Балансування", 9, None),
        ("IMP-00-00-03_Кришка", "Відрізна", None, 1),
    ]
    new_only = await _preview(client, admin, _xlsx(mixed), mode="new_only")
    assert new_only.status_code == 200
    body = new_only.json()
    assert body["operations"] == 1
    assert body["steps"] == 1
    assert body["complexity_null"] == 0
    assert body["norm_zero"] == 1
    routes_only = await _preview(client, admin, _xlsx(mixed), mode="routes_only")
    scoped = routes_only.json()
    assert scoped["operations"] == 1
    assert scoped["steps"] == 1
    assert scoped["complexity_null"] == 1
    assert scoped["norm_zero"] == 0


@pytest.mark.asyncio
async def test_preview_override_recounts_complexity_and_zero_norm(client, admin) -> None:
    data = _xlsx([("CNT-01_Втулка", "Відрізна", None, None)])
    preview = await _preview(client, admin, data)
    assert preview.json()["complexity_null"] == 1
    assert preview.json()["norm_zero"] == 1
    edited = await _preview(
        client,
        admin,
        data,
        overrides=[
            {
                "source": "CNT-01_Втулка",
                "code": "CNT-01",
                "name": "Втулка",
                "steps": [
                    {
                        "step_no": 1,
                        "operation_name": "Відрізна",
                        "norm_minutes": "4",
                        "complexity": 2,
                    }
                ],
            }
        ],
    )
    assert edited.status_code == 200, edited.text
    assert edited.json()["complexity_null"] == 0
    assert edited.json()["norm_zero"] == 0


@pytest.mark.asyncio
async def test_preview_reactivate_counts_disabled_part_as_updated(client, admin) -> None:
    part_id = await _create_part_with_route(
        client,
        admin,
        code="REA-02",
        name="Втулка",
        steps=[("Відрізна", "2", 1)],
    )
    disabled = await client.put(
        f"/api/parts/{part_id}",
        headers=admin,
        json={"code": "REA-02", "name": "Втулка", "description": "", "is_active": False},
    )
    assert disabled.status_code == 200
    data = _xlsx([("REA-02_Втулка", "Відрізна", 2, 1)])
    preview = await _preview(
        client,
        admin,
        data,
        reactivate=True,
    )
    assert preview.status_code == 200, preview.text
    body = preview.json()
    assert body["unchanged_parts"] == 0
    assert body["updated_parts"] == 1
    applied = await _apply(
        client,
        admin,
        data,
        reactivate=True,
        preview_token=body["preview_token"],
    )
    assert applied.status_code == 200, applied.text
    run_id = (await client.get("/api/parts/import/history", headers=admin)).json()[0]["id"]
    detail = await client.get(f"/api/parts/import/history/{run_id}", headers=admin)
    assert [item["code"] for item in detail.json()["updated_items"]] == ["REA-02"]


@pytest.mark.asyncio
async def test_preview_routes_only_ignores_name_only_change(client, admin) -> None:
    await _create_part_with_route(
        client,
        admin,
        code="RTE-03",
        name="Втулка",
        steps=[("Відрізна", "2", 1)],
    )
    data = _xlsx([("RTE-03_Інша назва", "Відрізна", 2, 1)])
    preview = await _preview(
        client,
        admin,
        data,
        mode="routes_only",
    )
    assert preview.status_code == 200, preview.text
    body = preview.json()
    assert body["updated_parts"] == 0
    assert body["unchanged_parts"] == 1
    applied = await _apply(
        client,
        admin,
        data,
        mode="routes_only",
        preview_token=body["preview_token"],
    )
    assert applied.status_code == 200, applied.text
    run_id = (await client.get("/api/parts/import/history", headers=admin)).json()[0]["id"]
    detail = await client.get(f"/api/parts/import/history/{run_id}", headers=admin)
    assert detail.json()["updated_items"] == []
    listed = await client.get("/api/parts?q=RTE-03", headers=admin)
    assert listed.json()["items"][0]["name"] == "Втулка"


@pytest.mark.asyncio
async def test_preview_routes_only_ignores_code_and_name_overrides(client, admin) -> None:
    await _create_part_with_route(
        client,
        admin,
        code="RTE-04",
        name="Втулка",
        steps=[("Відрізна", "2", 1)],
    )
    data = _xlsx([("RTE-04_Втулка", "Токарна", 5, 2)])
    overrides = [
        {
            "source": "RTE-04_Втулка",
            "code": "RTE-99",
            "name": "Інша назва",
            "steps": [
                {
                    "step_no": 1,
                    "operation_name": "Токарна",
                    "norm_minutes": "5",
                    "complexity": 2,
                }
            ],
        }
    ]
    preview = await _preview(client, admin, data, mode="routes_only", overrides=overrides)
    assert preview.status_code == 200, preview.text
    body = preview.json()
    assert body["errors"] == []
    assert body["renamed_parts"] == 0
    assert body["updated_part_items"][0]["code"] == "RTE-04"
    assert body["updated_part_items"][0]["name"] == "Втулка"
    applied = await _apply(
        client,
        admin,
        data,
        mode="routes_only",
        preview_token=body["preview_token"],
        overrides=overrides,
    )
    assert applied.status_code == 200, applied.text
    listed = await client.get("/api/parts?q=RTE-04", headers=admin)
    assert listed.json()["items"][0]["code"] == "RTE-04"
    assert listed.json()["items"][0]["name"] == "Втулка"
    missing = await client.get("/api/parts?q=RTE-99", headers=admin)
    assert missing.json()["total"] == 0


@pytest.mark.asyncio
async def test_preview_override_recounts_collapsed_routes(client, admin) -> None:
    data = _xlsx(
        [
            ("COL-01_Втулка", "Відрізна", 1, 1),
            ("COL-01_Втулка", "Токарна", 2, 1),
            ("COL-01_Втулка", "Відрізна", 1, 1),
            ("COL-01_Втулка", "Токарна", 2, 1),
        ]
    )
    preview = await _preview(client, admin, data)
    assert preview.status_code == 200, preview.text
    assert preview.json()["collapsed_routes"] == 1
    edited = await _preview(
        client,
        admin,
        data,
        overrides=[
            {
                "source": "COL-01_Втулка",
                "code": "COL-01",
                "name": "Втулка",
                "steps": [
                    {
                        "step_no": 1,
                        "operation_name": "Відрізна",
                        "norm_minutes": "3",
                        "complexity": 1,
                    }
                ],
            }
        ],
    )
    assert edited.status_code == 200, edited.text
    assert edited.json()["collapsed_routes"] == 0
