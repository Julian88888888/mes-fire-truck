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

    applied = await client.post("/api/parts/import", headers=admin, files=_file(_xlsx(SAMPLE)))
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
    first = await client.post("/api/parts/import", headers=admin, files=_file(_xlsx(SAMPLE)))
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

    applied = await client.post("/api/parts/import", headers=admin, files=_file(_xlsx(changed)))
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
    applied = await client.post("/api/parts/import", headers=admin, files=_file(_xlsx(rows)))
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

    applied = await client.post(
        "/api/parts/import",
        headers=admin,
        files=_file(_xlsx([("240-17-00-02_Шайба центрирующая (лист 10)", "Відрізна", 4, 2)])),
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
    blocked = await client.post(
        "/api/parts/import",
        headers=admin,
        files=_file(_xlsx([("IMP-00-00-01_Втулка", "Балансування", 1.5, 2)])),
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

    applied = await client.post("/api/parts/import", headers=admin, files=_file(_xlsx(rows)))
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

    applied = await client.post(
        "/api/parts/import",
        headers=admin,
        files=_file(_xlsx([("REN-01_Втулка нова", "Відрізна", 7, 2)])),
    )
    assert applied.status_code == 200
    assert applied.json()["updated_parts"] == 1

    listed = await client.get("/api/parts?q=REN-01", headers=admin)
    assert listed.json()["items"][0]["name"] == "Втулка нова"
    route = await client.get(f"/api/parts/{part_id}/route", headers=admin)
    assert float(route.json()[0]["norm_minutes"]) == 7

    from_file = await client.post(
        "/api/parts/import",
        headers=admin,
        files=_file(_xlsx([("REN-01_Втулка з файлу", "Відрізна", 8, 3)])),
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

    applied = await client.post(
        "/api/parts/import",
        headers=admin,
        files=_file(_xlsx([("VAR-01_Шпилька", "Відрізна", 1, 2)])),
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
