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
    assert body["route_step_count"] == 0
    part_id = body["id"]

    duplicate = await client.post("/api/parts", headers=admin, json=part_body(name="Інший"))
    assert duplicate.status_code == 409
    assert duplicate.json()["detail"] == "Такий код уже є."

    listed = await client.get("/api/parts?q=164", headers=admin)
    assert listed.status_code == 200
    listed_body = listed.json()
    assert listed_body["total"] == 1
    assert listed_body["limit"] == 50
    assert listed_body["offset"] == 0
    assert [row["code"] for row in listed_body["items"]] == ["164-00-00-04"]
    assert listed_body["items"][0]["max_complexity"] is None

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
    assert all(row["id"] != part_id for row in active.json()["items"])
    inactive = await client.get("/api/parts?active=false", headers=admin)
    assert [row["id"] for row in inactive.json()["items"]] == [part_id]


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
            {
                "step_no": 10,
                "operation_id": first["id"],
                "norm_minutes": "2.52",
                "complexity": 2,
            },
            {
                "step_no": 20,
                "operation_id": second["id"],
                "norm_minutes": "15.01",
                "complexity": None,
            },
            {"step_no": 30, "operation_id": first["id"], "norm_minutes": "1.5"},
        ],
    )
    assert saved.status_code == 200
    steps = saved.json()
    assert [row["step_no"] for row in steps] == [10, 20, 30]
    assert steps[0]["operation_code"] == first["code"]
    assert steps[2]["operation_id"] == first["id"]
    assert float(steps[0]["norm_minutes"]) == 2.52
    assert steps[0]["complexity"] == 2
    assert steps[1]["complexity"] is None
    assert steps[2]["complexity"] is None

    for bad in (0, 6, "СФЦ"):
        rejected = await client.put(
            f"/api/parts/{part_id}/route",
            headers=admin,
            json=[
                {
                    "step_no": 10,
                    "operation_id": first["id"],
                    "norm_minutes": "1",
                    "complexity": bad,
                }
            ],
        )
        assert rejected.status_code == 422

    dup_step = await client.put(
        f"/api/parts/{part_id}/route",
        headers=admin,
        json=[
            {"step_no": 10, "operation_id": first["id"], "norm_minutes": "1"},
            {"step_no": 10, "operation_id": second["id"], "norm_minutes": "2"},
        ],
    )
    assert dup_step.status_code == 422
    assert dup_step.json()["detail"] == "Номер операції вже є в маршруті."

    blocked = await client.delete(f"/api/operations/{first['id']}", headers=admin)
    assert blocked.status_code == 409
    assert blocked.json()["detail"] == "Операцію не можна вимкнути: вона є в маршруті деталі."

    with_route = await client.get("/api/parts?has_route=true", headers=admin)
    assert with_route.status_code == 200
    assert [row["id"] for row in with_route.json()["items"]] == [part_id]
    assert with_route.json()["items"][0]["route_step_count"] == 3
    assert with_route.json()["items"][0]["max_complexity"] == 2
    empty_route = await client.get("/api/parts?has_route=false", headers=admin)
    assert all(row["id"] != part_id for row in empty_route.json()["items"])
    by_op = await client.get(
        f"/api/parts?operation_id={second['id']}",
        headers=admin,
    )
    assert [row["id"] for row in by_op.json()["items"]] == [part_id]
    other_op = await client.get(
        f"/api/parts?operation_id={first['id'] + second['id'] + 99999}",
        headers=admin,
    )
    assert other_op.status_code == 200
    assert other_op.json()["items"] == []
    assert other_op.json()["total"] == 0


@pytest.mark.asyncio
async def test_parts_list_pagination_and_invalid_query(client, admin) -> None:
    first = await client.post(
        "/api/parts",
        headers=admin,
        json=part_body(code="AAA-00-00-01", name="Перша"),
    )
    second = await client.post(
        "/api/parts",
        headers=admin,
        json=part_body(code="BBB-00-00-02", name="Друга"),
    )
    assert first.status_code == 201
    assert second.status_code == 201

    page1 = await client.get("/api/parts?limit=1&offset=0&sort=code&order=asc", headers=admin)
    page2 = await client.get("/api/parts?limit=1&offset=1&sort=code&order=asc", headers=admin)
    assert page1.status_code == 200
    assert page2.status_code == 200
    assert page1.json()["total"] == 2
    assert page1.json()["limit"] == 1
    assert page1.json()["offset"] == 0
    assert [row["code"] for row in page1.json()["items"]] == ["AAA-00-00-01"]
    assert page2.json()["offset"] == 1
    assert [row["code"] for row in page2.json()["items"]] == ["BBB-00-00-02"]

    for query, detail in (
        ("limit=0", "Ліміт має бути від 1 до 200."),
        ("limit=201", "Ліміт має бути від 1 до 200."),
        ("offset=-1", "Зсув не може бути від’ємним."),
        ("has_route=maybe", "Оберіть фільтр маршруту."),
        ("dupes=maybe", "Оберіть фільтр дублікатів."),
    ):
        rejected = await client.get(f"/api/parts?{query}", headers=admin)
        assert rejected.status_code == 422
        assert rejected.json()["detail"] == detail


@pytest.mark.asyncio
async def test_parts_list_route_preview_and_drawing_variants(client, admin) -> None:
    primary = await client.post(
        "/api/parts",
        headers=admin,
        json=part_body(code="131-11-00-02", name="Ізолятор"),
    )
    variant = await client.post(
        "/api/parts",
        headers=admin,
        json=part_body(code="131-11-00-02·Ізолятор", name="Ізолятор"),
    )
    other = await client.post(
        "/api/parts",
        headers=admin,
        json=part_body(code="164-00-00-04", name="Болт"),
    )
    assert primary.status_code == 201
    assert variant.status_code == 201
    assert other.status_code == 201
    catalog = await client.get("/api/operations?active=true&sort=code&order=asc", headers=admin)
    first = catalog.json()[0]
    saved = await client.put(
        f"/api/parts/{primary.json()['id']}/route",
        headers=admin,
        json=[{"step_no": 10, "operation_id": first["id"], "norm_minutes": "7.5"}],
    )
    assert saved.status_code == 200

    listed = await client.get("/api/parts?q=131-11-00-02", headers=admin)
    assert listed.status_code == 200
    by_code = {row["code"]: row for row in listed.json()["items"]}
    assert by_code["131-11-00-02"]["route_preview"][0]["operation_name"] == first["name"]
    assert by_code["131-11-00-02"]["route_preview"][0]["step_no"] == 10
    assert by_code["131-11-00-02·Ізолятор"]["route_preview"] == []

    dupes = await client.get("/api/parts?dupes=true&sort=code&order=asc", headers=admin)
    assert dupes.status_code == 200
    assert [row["code"] for row in dupes.json()["items"]] == [
        "131-11-00-02",
        "131-11-00-02·Ізолятор",
    ]


@pytest.mark.asyncio
async def test_parts_dupes_escape_underscore_and_respect_active_variant(client, admin) -> None:
    underscore = await client.post(
        "/api/parts",
        headers=admin,
        json=part_body(code="A_B", name="Підкреслення"),
    )
    lookalike = await client.post(
        "/api/parts",
        headers=admin,
        json=part_body(code="AXB·Інша", name="Інша"),
    )
    primary = await client.post(
        "/api/parts",
        headers=admin,
        json=part_body(code="VAR-01", name="Основна"),
    )
    variant = await client.post(
        "/api/parts",
        headers=admin,
        json=part_body(code="VAR-01·Варіант", name="Варіант"),
    )
    assert underscore.status_code == 201
    assert lookalike.status_code == 201
    assert primary.status_code == 201
    assert variant.status_code == 201

    dupes = await client.get("/api/parts?dupes=true&sort=code&order=asc", headers=admin)
    assert dupes.status_code == 200
    codes = [row["code"] for row in dupes.json()["items"]]
    assert "A_B" not in codes
    assert "AXB·Інша" in codes
    assert "VAR-01" in codes
    assert "VAR-01·Варіант" in codes

    hidden = await client.delete(f"/api/parts/{variant.json()['id']}", headers=admin)
    assert hidden.status_code == 204
    active_dupes = await client.get(
        "/api/parts?dupes=true&active=true&sort=code&order=asc",
        headers=admin,
    )
    assert active_dupes.status_code == 200
    active_codes = [row["code"] for row in active_dupes.json()["items"]]
    assert "VAR-01" not in active_codes
    assert "VAR-01·Варіант" not in active_codes

    inactive_dupes = await client.get(
        "/api/parts?dupes=true&active=false&sort=code&order=asc",
        headers=admin,
    )
    assert inactive_dupes.status_code == 200
    assert [row["code"] for row in inactive_dupes.json()["items"]] == ["VAR-01·Варіант"]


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
async def test_long_route_audit_is_clipped_and_save_succeeds(client, admin) -> None:
    created = await client.post("/api/parts", headers=admin, json=part_body())
    part_id = created.json()["id"]
    catalog = await client.get("/api/operations?q=Балансування", headers=admin)
    op_id = catalog.json()[0]["id"]
    payload = [
        {
            "step_no": index,
            "operation_id": op_id,
            "norm_minutes": "12.3456",
            "complexity": 5,
        }
        for index in range(1, 41)
    ]
    saved = await client.put(f"/api/parts/{part_id}/route", headers=admin, json=payload)
    assert saved.status_code == 200
    assert len(saved.json()) == 40

    history = await client.get(f"/api/parts/{part_id}/history", headers=admin)
    route_event = next(row for row in history.json() if row["field"] == "route")
    new_value = route_event["new_value"] or ""
    old_value = route_event["old_value"] or ""
    assert len(new_value) <= 2000
    assert len(old_value) <= 2000
    assert new_value.endswith("…")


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
    assert listed.json()["items"][0]["code"] == "164-00-00-04"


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
