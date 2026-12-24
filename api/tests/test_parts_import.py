import json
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
) -> dict[str, str]:
    form = {
        "mode": mode,
        "reactivate": "true" if reactivate else "false",
        "selected_codes": json.dumps(selected or []),
    }
    if preview_token is not None:
        form["preview_token"] = preview_token
    return form


async def _preview(
    client,
    headers: dict[str, str],
    data: bytes,
    *,
    mode: str = "all",
    reactivate: bool = False,
    selected: list[str] | None = None,
):
    return await client.post(
        "/api/parts/import/preview",
        headers=headers,
        files=_file(data),
        data=_import_form(mode=mode, reactivate=reactivate, selected=selected),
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
        ),
    )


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
async def test_import_requires_login(client) -> None:
    preview = await client.post("/api/parts/import/preview", files=_file(_xlsx(SAMPLE)))
    assert preview.status_code == 401
    applied = await client.post("/api/parts/import", files=_file(_xlsx(SAMPLE)))
    assert applied.status_code == 401
    history = await client.get("/api/parts/import/history")
    assert history.status_code == 401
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
        steps=[("Відрізна", "1", 2), ("Токарна", "3", 1)],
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
                    ("DIF-03_Порядок", "Токарна", 3, 1),
                    ("DIF-03_Порядок", "Відрізна", 1, 2),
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
    assert new_body["warning_items"] == []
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
