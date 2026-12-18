import pytest
from tests.expected_pages import EXECUTOR_PAGE
from tests.helpers import insert_user
from tests.test_users import person


@pytest.mark.asyncio
async def test_user_history_records_create_role_and_status(client, admin) -> None:
    created = await client.post(
        "/api/users",
        headers=admin,
        json=person(surname="Коваленко", name="Іван", qualification_level=2),
    )
    assert created.status_code == 201
    user_id = created.json()["id"]

    role = await client.patch(f"/api/users/{user_id}", headers=admin, json={"role_id": 2})
    assert role.status_code == 200
    status = await client.patch(
        f"/api/users/{user_id}",
        headers=admin,
        json={"status": "disabled"},
    )
    assert status.status_code == 200

    history = await client.get(f"/api/users/{user_id}/history", headers=admin)
    assert history.status_code == 200
    rows = history.json()
    assert [row["action"] for row in rows] == ["updated", "updated", "created"]
    assert rows[0]["field"] == "status"
    assert rows[0]["old_value"] == "active"
    assert rows[0]["new_value"] == "disabled"
    assert rows[0]["actor_name"] == "Тест Адмін"
    assert rows[1]["field"] == "role_id"
    assert rows[1]["old_value"] == "executor"
    assert rows[1]["new_value"] == "manager"
    assert rows[2]["action"] == "created"
    assert rows[2]["field"] == ""


@pytest.mark.asyncio
async def test_user_history_requires_auth(client) -> None:
    response = await client.get("/api/users/1/history")
    assert response.status_code == 401


@pytest.mark.asyncio
async def test_user_history_records_operations(client, admin) -> None:
    created = await client.post(
        "/api/users",
        headers=admin,
        json=person(qualification_level=3),
    )
    user_id = created.json()["id"]
    catalog = await client.get("/api/operations?q=Балансування", headers=admin)
    balancing = catalog.json()[0]["id"]
    saved = await client.put(
        f"/api/users/{user_id}/operations",
        headers=admin,
        json=[{"operation_id": balancing}],
    )
    assert saved.status_code == 200

    history = await client.get(f"/api/users/{user_id}/history", headers=admin)
    assert history.status_code == 200
    ops = next(row for row in history.json() if row["field"] == "operations")
    assert ops["old_value"] == "[]"
    assert ops["new_value"] == '["002"]'


@pytest.mark.asyncio
async def test_same_operations_in_other_order_do_not_audit(client, admin) -> None:
    created = await client.post(
        "/api/users",
        headers=admin,
        json=person(qualification_level=3),
    )
    user_id = created.json()["id"]
    catalog = await client.get("/api/operations?active=true&sort=code&order=asc", headers=admin)
    first, second = catalog.json()[0], catalog.json()[1]
    first_put = await client.put(
        f"/api/users/{user_id}/operations",
        headers=admin,
        json=[{"operation_id": first["id"]}, {"operation_id": second["id"]}],
    )
    assert first_put.status_code == 200
    before = await client.get(f"/api/users/{user_id}/history", headers=admin)
    assert before.status_code == 200
    count = len(before.json())

    again = await client.put(
        f"/api/users/{user_id}/operations",
        headers=admin,
        json=[{"operation_id": second["id"]}, {"operation_id": first["id"]}],
    )
    assert again.status_code == 200
    after = await client.get(f"/api/users/{user_id}/history", headers=admin)
    assert after.status_code == 200
    assert len(after.json()) == count


@pytest.mark.asyncio
async def test_executor_cannot_read_user_history(client, admin) -> None:
    created = await client.post("/api/users", headers=admin, json=person())
    user_id = created.json()["id"]
    insert_user(
        surname="Роль",
        name="Виконавець",
        phone="+380501110099",
        role_id=4,
        employee_code="EXEC99",
        qualification_level=1,
    )
    login = await client.post("/api/auth/login", json={"employee_code": "EXEC99"})
    assert login.status_code == 200
    assert login.json()["pages"] == [EXECUTOR_PAGE]
    headers = {"Authorization": f"Bearer {login.json()['token']}"}
    denied = await client.get(f"/api/users/{user_id}/history", headers=headers)
    assert denied.status_code == 403
    assert denied.json()["detail"] == "Немає доступу."
