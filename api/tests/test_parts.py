import pytest
from tests.helpers import insert_user


async def login(client, code: str) -> dict[str, str]:
    response = await client.post("/api/auth/login", json={"employee_code": code})
    assert response.status_code == 200
    return {"Authorization": f"Bearer {response.json()['token']}"}


def part_body(**overrides: object) -> dict[str, object]:
    body: dict[str, object] = {
        "code": "164-00-00-04",
        "name": "Болт",
        "description": "",
    }
    body.update(overrides)
    return body


@pytest.mark.asyncio
async def test_parts_crud_and_unique_code(client, admin) -> None:
    created = await client.post("/api/parts", headers=admin, json=part_body())
    assert created.status_code == 201
    body = created.json()
    assert body["code"] == "164-00-00-04"
    assert body["name"] == "Болт"
    assert body["is_active"] is True
    part_id = body["id"]

    duplicate = await client.post("/api/parts", headers=admin, json=part_body(name="Інший"))
    assert duplicate.status_code == 409
    assert duplicate.json()["detail"] == "Такий код уже є."

    listed = await client.get("/api/parts?q=164", headers=admin)
    assert listed.status_code == 200
    assert [row["code"] for row in listed.json()] == ["164-00-00-04"]

    updated = await client.put(
        f"/api/parts/{part_id}",
        headers=admin,
        json={
            "code": "ПНК-00-22-01",
            "name": "Корпус",
            "description": "Опис",
            "is_active": True,
        },
    )
    assert updated.status_code == 200
    assert updated.json()["code"] == "ПНК-00-22-01"
    assert updated.json()["name"] == "Корпус"

    hidden = await client.delete(f"/api/parts/{part_id}", headers=admin)
    assert hidden.status_code == 204
    again = await client.delete(f"/api/parts/{part_id}", headers=admin)
    assert again.status_code == 422
    assert again.json()["detail"] == "Деталь уже вимкнено."

    active = await client.get("/api/parts", headers=admin)
    assert all(row["id"] != part_id for row in active.json())
    inactive = await client.get("/api/parts?active=false", headers=admin)
    assert [row["id"] for row in inactive.json()] == [part_id]


@pytest.mark.asyncio
async def test_part_route_replace_and_operation_guard(client, admin) -> None:
    created = await client.post("/api/parts", headers=admin, json=part_body())
    part_id = created.json()["id"]
    catalog = await client.get("/api/operations?active=true&sort=code&order=asc", headers=admin)
    first = catalog.json()[0]
    second = catalog.json()[1]

    empty = await client.get(f"/api/parts/{part_id}/route", headers=admin)
    assert empty.status_code == 200
    assert empty.json() == []

    saved = await client.put(
        f"/api/parts/{part_id}/route",
        headers=admin,
        json=[
            {"step_no": 10, "operation_id": first["id"], "norm_minutes": "2.52"},
            {"step_no": 20, "operation_id": second["id"], "norm_minutes": "15.01"},
            {"step_no": 30, "operation_id": first["id"], "norm_minutes": "1.5"},
        ],
    )
    assert saved.status_code == 200
    steps = saved.json()
    assert [row["step_no"] for row in steps] == [10, 20, 30]
    assert steps[0]["operation_code"] == first["code"]
    assert steps[2]["operation_id"] == first["id"]
    assert float(steps[0]["norm_minutes"]) == 2.52

    dup_step = await client.put(
        f"/api/parts/{part_id}/route",
        headers=admin,
        json=[
            {"step_no": 10, "operation_id": first["id"], "norm_minutes": "1"},
            {"step_no": 10, "operation_id": second["id"], "norm_minutes": "2"},
        ],
    )
    assert dup_step.status_code == 422
    assert dup_step.json()["detail"] == "Номер кроку вже є в маршруті."

    blocked = await client.delete(f"/api/operations/{first['id']}", headers=admin)
    assert blocked.status_code == 409
    assert blocked.json()["detail"] == "Операцію не можна вимкнути: вона є в маршруті деталі."


@pytest.mark.asyncio
async def test_part_audit_history_and_idempotent_route(client, admin) -> None:
    created = await client.post("/api/parts", headers=admin, json=part_body())
    part_id = created.json()["id"]
    catalog = await client.get("/api/operations?q=Балансування", headers=admin)
    op_id = catalog.json()[0]["id"]
    op_code = catalog.json()[0]["code"]

    renamed = await client.put(
        f"/api/parts/{part_id}",
        headers=admin,
        json={
            "code": "164-00-00-04",
            "name": "Труба",
            "description": "",
            "is_active": True,
        },
    )
    assert renamed.status_code == 200

    payload = [{"step_no": 10, "operation_id": op_id, "norm_minutes": "3.5"}]
    first = await client.put(f"/api/parts/{part_id}/route", headers=admin, json=payload)
    assert first.status_code == 200
    second = await client.put(f"/api/parts/{part_id}/route", headers=admin, json=payload)
    assert second.status_code == 200

    disabled = await client.delete(f"/api/parts/{part_id}", headers=admin)
    assert disabled.status_code == 204

    history = await client.get(f"/api/parts/{part_id}/history", headers=admin)
    assert history.status_code == 200
    rows = history.json()
    fields = [row["field"] for row in rows if row["action"] == "updated"]
    assert fields.count("route") == 1
    assert "name" in fields
    assert "status" in fields
    assert rows[-1]["action"] == "created"
    assert rows[-1]["actor_name"] == "Тест Адмін"
    route_event = next(row for row in rows if row["field"] == "route")
    assert op_code in (route_event["new_value"] or "")


@pytest.mark.asyncio
async def test_parts_require_auth(client) -> None:
    assert (await client.get("/api/parts")).status_code == 401
    assert (await client.post("/api/parts", json=part_body())).status_code == 401
    assert (
        await client.put(
            "/api/parts/1",
            json={
                "code": "164-00-00-04",
                "name": "Болт",
                "description": "",
                "is_active": True,
            },
        )
    ).status_code == 401
    assert (await client.delete("/api/parts/1")).status_code == 401
    assert (await client.get("/api/parts/1/route")).status_code == 401
    assert (await client.put("/api/parts/1/route", json=[])).status_code == 401
    assert (await client.get("/api/parts/1/history")).status_code == 401


@pytest.mark.asyncio
async def test_executor_cannot_access_parts(client, admin) -> None:
    insert_user(
        surname="Вик",
        name="Онавець",
        phone="+380501112233",
        role_id=4,
        employee_code="EXEC88",
    )
    headers = await login(client, "EXEC88")
    listed = await client.get("/api/parts", headers=headers)
    assert listed.status_code == 403
    assert listed.json()["detail"] == "Немає доступу."
    history = await client.get("/api/parts/1/history", headers=headers)
    assert history.status_code == 403
    ops = await client.get("/api/operations", headers=headers)
    assert ops.status_code == 403


@pytest.mark.asyncio
async def test_technologist_can_manage_parts_and_list_operations(client, admin) -> None:
    insert_user(
        surname="Тех",
        name="Нолог",
        phone="+380501114455",
        role_id=3,
        employee_code="TECH88",
    )
    headers = await login(client, "TECH88")

    ops = await client.get("/api/operations?active=true&sort=code&order=asc", headers=headers)
    assert ops.status_code == 200
    assert len(ops.json()) > 0
    op_id = ops.json()[0]["id"]

    created = await client.post(
        "/api/parts",
        headers=headers,
        json=part_body(code="ПНК-00-22-01", name="Корпус"),
    )
    assert created.status_code == 201
    part_id = created.json()["id"]

    route = await client.put(
        f"/api/parts/{part_id}/route",
        headers=headers,
        json=[{"step_no": 10, "operation_id": op_id, "norm_minutes": "4"}],
    )
    assert route.status_code == 200
    assert route.json()[0]["step_no"] == 10

    history = await client.get(f"/api/parts/{part_id}/history", headers=headers)
    assert history.status_code == 200
    assert history.json()[-1]["action"] == "created"


@pytest.mark.asyncio
async def test_manager_can_list_parts(client, admin) -> None:
    insert_user(
        surname="Мен",
        name="Еджер",
        phone="+380501116677",
        role_id=2,
        employee_code="MGR088",
    )
    await client.post("/api/parts", headers=admin, json=part_body())
    headers = await login(client, "MGR088")
    listed = await client.get("/api/parts", headers=headers)
    assert listed.status_code == 200
    assert listed.json()[0]["code"] == "164-00-00-04"


@pytest.mark.asyncio
async def test_disabled_part_rejects_writes(client, admin) -> None:
    created = await client.post("/api/parts", headers=admin, json=part_body())
    part_id = created.json()["id"]
    catalog = await client.get("/api/operations?active=true&sort=code&order=asc", headers=admin)
    op_id = catalog.json()[0]["id"]

    assert (await client.delete(f"/api/parts/{part_id}", headers=admin)).status_code == 204

    blocked_update = await client.put(
        f"/api/parts/{part_id}",
        headers=admin,
        json={
            "code": "164-00-00-04",
            "name": "Інша",
            "description": "",
            "is_active": False,
        },
    )
    assert blocked_update.status_code == 422
    assert blocked_update.json()["detail"] == "Деталь вимкнено."

    blocked_route = await client.put(
        f"/api/parts/{part_id}/route",
        headers=admin,
        json=[{"step_no": 10, "operation_id": op_id, "norm_minutes": "1"}],
    )
    assert blocked_route.status_code == 422
    assert blocked_route.json()["detail"] == "Деталь вимкнено."

    restored = await client.put(
        f"/api/parts/{part_id}",
        headers=admin,
        json={
            "code": "164-00-00-04",
            "name": "Болт",
            "description": "",
            "is_active": True,
        },
    )
    assert restored.status_code == 200
    assert restored.json()["is_active"] is True
