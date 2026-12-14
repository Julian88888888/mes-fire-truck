import pytest

from tests.helpers import insert_open_step, insert_user


async def manager_headers(client) -> dict[str, str]:
    insert_user(surname="Менеджер", name="Цеху", phone="+380505550001", role_id=2)
    login = await client.post("/api/auth/login", json={"phone": "+380505550001"})
    assert login.status_code == 200
    return {"Authorization": f"Bearer {login.json()['token']}"}


@pytest.mark.asyncio
async def test_manager_sees_chain_load_and_executor_rows(client, admin) -> None:
    headers = await manager_headers(client)
    operation = await client.post(
        "/api/operations",
        headers=headers,
        json={"name": "Відрізка", "complexity": 2, "norm_seconds": 120},
    )
    operation_id = operation.json()["id"]
    part = await client.post(
        "/api/parts",
        headers=headers,
        json={"name": "Вал", "operation_ids": [operation_id]},
    )
    created = await client.post(
        "/api/users",
        headers=admin,
        json={
            "surname": "Петро",
            "name": "Робота",
            "phone": "+380505551001",
            "role_id": 4,
            "grade": 2,
            "operation_ids": [operation_id],
            "status": "active",
        },
    )
    user_id = created.json()["id"]
    insert_open_step(user_id, 30, finished=True)

    launched = await client.post(
        "/api/batches",
        headers=headers,
        json={"part_id": part.json()["id"], "quantity": 5},
    )
    assert launched.status_code == 201

    listed = await client.get("/api/batches", headers=headers)
    assert listed.status_code == 200
    chain = next(item for item in listed.json() if item["part_name"] == "Вал")
    assert chain["part_name"] == "Вал"
    assert chain["quantity"] == 5
    assert chain["steps"][0]["operation_name"] == "Відрізка"
    assert chain["steps"][0]["complexity"] == 2
    assert chain["steps"][0]["norm_seconds"] == 120
    assert chain["steps"][0]["assignee"]["surname"] == "Петро"
    assert chain["steps"][0]["assignee"]["grade"] == 2
    assert chain["steps"][0]["finished_at"] is None

    people = await client.get("/api/executors", headers=headers)
    assert people.status_code == 200
    person = next(item for item in people.json() if item["id"] == user_id)
    assert person["load_minutes"] == 10

    rows = await client.get(f"/api/executors/{user_id}/steps", headers=headers)
    assert rows.status_code == 200
    assert [row["operation_name"] for row in rows.json()] == ["Навантаження", "Відрізка"]
    assert rows.json()[0]["finished_at"] is not None
    assert rows.json()[1]["finished_at"] is None
    assert rows.json()[1]["quantity"] == 5
    assert rows.json()[1]["part_name"] == "Вал"


@pytest.mark.asyncio
async def test_executor_cannot_read_distribution(client, admin) -> None:
    headers = await manager_headers(client)
    operation = await client.post(
        "/api/operations",
        headers=headers,
        json={"name": "Відрізка", "complexity": 2, "norm_seconds": 60},
    )
    created = await client.post(
        "/api/users",
        headers=admin,
        json={
            "surname": "Петро",
            "name": "Робота",
            "phone": "+380505551002",
            "role_id": 4,
            "grade": 2,
            "operation_ids": [operation.json()["id"]],
            "status": "active",
        },
    )
    login = await client.post("/api/auth/login", json={"phone": "+380505551002"})
    executor = {"Authorization": f"Bearer {login.json()['token']}"}
    user_id = created.json()["id"]
    for path in ("/api/batches", "/api/executors", f"/api/executors/{user_id}/steps"):
        response = await client.get(path, headers=executor)
        assert response.status_code == 403
        assert response.json()["detail"] == "Немає доступу."


@pytest.mark.asyncio
async def test_unknown_executor_has_no_rows(client) -> None:
    headers = await manager_headers(client)
    response = await client.get("/api/executors/999/steps", headers=headers)
    assert response.status_code == 404
    assert response.json()["detail"] == "Такого виконавця немає."


@pytest.mark.asyncio
async def test_disabled_executor_is_absent_from_the_list(client, admin) -> None:
    headers = await manager_headers(client)
    created = await client.post(
        "/api/users",
        headers=admin,
        json={
            "surname": "Вимкнений",
            "name": "Робота",
            "phone": "+380505551003",
            "role_id": 4,
            "grade": 2,
            "operation_ids": [],
            "status": "disabled",
        },
    )
    assert created.status_code == 201
    people = await client.get("/api/executors", headers=headers)
    assert people.status_code == 200
    assert people.json() == []
