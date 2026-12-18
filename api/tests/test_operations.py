import pytest
from app.operation_names import OPERATION_NAMES
from tests.helpers import insert_user


async def login(client, code: str) -> dict[str, str]:
    response = await client.post("/api/auth/login", json={"employee_code": code})
    assert response.status_code == 200
    return {"Authorization": f"Bearer {response.json()['token']}"}


def operation_body(**overrides: object) -> dict[str, object]:
    body: dict[str, object] = {
        "name": "Нова операція",
        "description": "Опис",
    }
    body.update(overrides)
    return body


@pytest.mark.asyncio
async def test_seed_keeps_every_source_name(client, admin) -> None:
    response = await client.get("/api/operations?active=all&sort=code&order=asc", headers=admin)
    assert response.status_code == 200
    rows = response.json()
    assert len(rows) == 114
    assert [row["name"] for row in rows] == list(OPERATION_NAMES)
    assert rows[0]["code"] == "001"
    assert rows[0]["name"] == "ІС500"
    assert rows[-1]["code"] == "114"
    assert rows[-1]["name"] == "випробування на герметичность"
    names = [row["name"] for row in rows]
    assert "Розміткая" in names
    assert "Крышка" in names
    assert "Сателлит" in names
    assert "Отрезная" in names
    assert "Випробування" in names
    assert "випробування" in names
    assert "" not in names
    assert "complexity" not in rows[0]
    assert rows[0]["is_active"] is True
    assert rows[0]["description"] == ""


@pytest.mark.asyncio
async def test_search_filters_by_name_and_code(client, admin) -> None:
    by_name = await client.get("/api/operations?q=Крыш", headers=admin)
    assert by_name.status_code == 200
    assert [row["name"] for row in by_name.json()] == ["Крышка"]

    by_code = await client.get("/api/operations?q=001", headers=admin)
    assert [row["code"] for row in by_code.json()] == ["001"]


@pytest.mark.asyncio
async def test_inactive_filter_and_name_sort(client, admin) -> None:
    created = await client.post(
        "/api/operations",
        headers=admin,
        json=operation_body(name="Довга"),
    )
    assert created.status_code == 201
    assert created.json()["code"] == "115"
    short = await client.post(
        "/api/operations",
        headers=admin,
        json=operation_body(name="Коротка", code="ЦЕХ-2"),
    )
    assert short.status_code == 201
    assert short.json()["code"] == "116"

    hidden = await client.delete("/api/operations/1", headers=admin)
    assert hidden.status_code == 204
    again = await client.delete("/api/operations/1", headers=admin)
    assert again.status_code == 422
    assert again.json()["detail"] == "Операцію вже вимкнено."

    active = await client.get("/api/operations", headers=admin)
    codes = [row["code"] for row in active.json()]
    assert "001" not in codes
    assert "115" in codes

    inactive = await client.get("/api/operations?active=false", headers=admin)
    assert [row["code"] for row in inactive.json()] == ["001"]

    both = await client.get("/api/operations?active=all&sort=name&order=asc", headers=admin)
    names = [row["name"] for row in both.json()]
    assert names.index("Довга") < names.index("Коротка")

    restored = await client.put(
        "/api/operations/1",
        headers=admin,
        json={
            "name": "ІС500",
            "description": "",
            "is_active": True,
        },
    )
    assert restored.status_code == 200
    assert restored.json()["code"] == "001"
    assert restored.json()["is_active"] is True


@pytest.mark.asyncio
async def test_server_assigns_the_code_and_keeps_it(client, admin) -> None:
    created = await client.post(
        "/api/operations",
        headers=admin,
        json=operation_body(code="ЦЕХ-2"),
    )
    assert created.status_code == 201
    assert created.json()["code"] == "115"

    renamed = await client.put(
        f"/api/operations/{created.json()['id']}",
        headers=admin,
        json={"code": "ЦЕХ-9", "name": "Інша", "description": "", "is_active": True},
    )
    assert renamed.status_code == 200
    assert renamed.json()["code"] == "115"
    assert renamed.json()["name"] == "Інша"

    blank = await client.post(
        "/api/operations",
        headers=admin,
        json=operation_body(name="   "),
    )
    assert blank.status_code == 422
    assert blank.json()["detail"] == "Вкажіть назву."


@pytest.mark.asyncio
async def test_manager_writes_operations_others_do_not(client) -> None:
    insert_user(
        surname="Менеджер",
        name="Цех",
        phone="+380502220001",
        role_id=2,
        employee_code="MGR001",
    )
    insert_user(
        surname="Технолог",
        name="Цех",
        phone="+380502220002",
        role_id=3,
        employee_code="TECH01",
    )
    insert_user(
        surname="Виконавець",
        name="Цех",
        phone="+380502220003",
        role_id=4,
        employee_code="EXEC01",
    )
    manager = await login(client, "MGR001")
    created = await client.post("/api/operations", headers=manager, json=operation_body())
    assert created.status_code == 201
    operation_id = created.json()["id"]

    technologist = await login(client, "TECH01")
    listed = await client.get("/api/operations", headers=technologist)
    assert listed.status_code == 200
    assert any(row["id"] == operation_id for row in listed.json())
    denied_write = await client.post(
        "/api/operations", headers=technologist, json=operation_body()
    )
    assert denied_write.status_code == 403
    assert denied_write.json()["detail"] == "Немає доступу."

    executor = await login(client, "EXEC01")
    assert (await client.get("/api/operations", headers=executor)).status_code == 403
    assert (await client.delete(f"/api/operations/{operation_id}", headers=executor)).status_code == 403


@pytest.mark.asyncio
async def test_assignments_belong_only_to_an_executor(client, admin) -> None:
    insert_user(
        surname="Коваленко",
        name="Іван",
        phone="+380501112233",
        role_id=4,
        employee_code="EXEC01",
        qualification_level=3,
    )
    insert_user(
        surname="Менеджер",
        name="Цех",
        phone="+380502220001",
        role_id=2,
        employee_code="MGR001",
    )
    people = await client.get("/api/users", headers=admin)
    by_code = {row["employee_code"]: row["id"] for row in people.json()}
    executor_id = by_code["EXEC01"]
    manager_id = by_code["MGR001"]
    executors = await client.get("/api/executors", headers=admin)
    assert executors.status_code == 200
    executor_row = next(item for item in executors.json() if item["employee_code"] == "EXEC01")
    assert executor_row["qualification_level"] == 3
    catalog = await client.get("/api/operations?q=Балансування", headers=admin)
    balancing = catalog.json()[0]["id"]
    inactive = await client.get("/api/operations?q=Крышка", headers=admin)
    cover_id = inactive.json()[0]["id"]
    assert (await client.delete(f"/api/operations/{cover_id}", headers=admin)).status_code == 204

    denied = await client.put(
        f"/api/users/{manager_id}/operations",
        headers=admin,
        json=[{"operation_id": balancing}],
    )
    assert denied.status_code == 422
    assert denied.json()["detail"] == "Призначати можна лише виконавцю."

    switched_off = await client.put(
        f"/api/users/{executor_id}/operations",
        headers=admin,
        json=[{"operation_id": cover_id}],
    )
    assert switched_off.status_code == 422
    assert switched_off.json()["detail"] == "Операція вимкнена."

    saved = await client.put(
        f"/api/users/{executor_id}/operations",
        headers=admin,
        json=[{"operation_id": balancing}],
    )
    assert saved.status_code == 200
    assert saved.json() == [
        {
            "operation_id": balancing,
            "code": "002",
            "name": "Балансування",
        }
    ]

    listed = await client.get(f"/api/users/{executor_id}/operations", headers=admin)
    assert listed.json() == saved.json()

    cleared = await client.put(
        f"/api/users/{executor_id}/operations",
        headers=admin,
        json=[],
    )
    assert cleared.status_code == 200
    assert cleared.json() == []

    saved = await client.put(
        f"/api/users/{executor_id}/operations",
        headers=admin,
        json=[{"operation_id": balancing}],
    )
    assert saved.status_code == 200

    executor = await login(client, "EXEC01")
    mine = await client.get("/api/me/operations", headers=executor)
    assert mine.status_code == 200
    assert mine.json()[0]["name"] == "Балансування"
    assert "skill_level" not in mine.json()[0]
    foreign = await client.get(f"/api/users/{executor_id}/operations", headers=executor)
    assert foreign.status_code == 403
    assert (
        await client.put(
            f"/api/users/{executor_id}/operations",
            headers=executor,
            json=[],
        )
    ).status_code == 403

    manager = await login(client, "MGR001")
    assert (await client.get("/api/executors", headers=manager)).status_code == 200
    assert (await client.get("/api/me/operations", headers=manager)).status_code == 403
