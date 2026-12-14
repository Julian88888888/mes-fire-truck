import pytest

from tests.helpers import insert_user


async def manager_headers(client) -> dict[str, str]:
    insert_user(surname="Менеджер", name="Цеху", phone="+380506660001", role_id=2)
    login = await client.post("/api/auth/login", json={"phone": "+380506660001"})
    assert login.status_code == 200
    return {"Authorization": f"Bearer {login.json()['token']}"}


@pytest.mark.asyncio
async def test_executor_finishes_own_row_and_load_drops(client, admin) -> None:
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
    owner = await client.post(
        "/api/users",
        headers=admin,
        json={
            "surname": "Петро",
            "name": "Робота",
            "phone": "+380506661001",
            "role_id": 4,
            "grade": 2,
            "operation_ids": [operation_id],
            "status": "active",
        },
    )
    other = await client.post(
        "/api/users",
        headers=admin,
        json={
            "surname": "Інший",
            "name": "Робота",
            "phone": "+380506661002",
            "role_id": 4,
            "grade": 2,
            "operation_ids": [],
            "status": "active",
        },
    )
    launched = await client.post(
        "/api/batches",
        headers=headers,
        json={"part_id": part.json()["id"], "quantity": 5},
    )
    step_id = launched.json()["steps"][0]["id"]
    owner_login = await client.post("/api/auth/login", json={"phone": "+380506661001"})
    owner_headers = {"Authorization": f"Bearer {owner_login.json()['token']}"}
    other_login = await client.post("/api/auth/login", json={"phone": "+380506661002"})
    other_headers = {"Authorization": f"Bearer {other_login.json()['token']}"}

    own = await client.get("/api/work", headers=owner_headers)
    assert own.status_code == 200
    assert [row["id"] for row in own.json()] == [step_id]
    foreign = await client.get("/api/work", headers=other_headers)
    assert foreign.status_code == 200
    assert foreign.json() == []

    denied = await client.post(f"/api/work/{step_id}/finish", headers=other_headers)
    assert denied.status_code == 403
    assert denied.json()["detail"] == "Немає доступу."
    manager_denied = await client.post(f"/api/work/{step_id}/finish", headers=headers)
    assert manager_denied.status_code == 403
    assert manager_denied.json()["detail"] == "Немає доступу."

    finished = await client.post(f"/api/work/{step_id}/finish", headers=owner_headers)
    assert finished.status_code == 200
    finished_at = finished.json()["finished_at"]
    assert finished_at is not None

    again = await client.post(f"/api/work/{step_id}/finish", headers=owner_headers)
    assert again.status_code == 422
    assert again.json()["detail"] == "Цей рядок уже закінчено."

    listed = await client.get("/api/batches", headers=headers)
    chain = next(item for item in listed.json() if item["part_name"] == "Вал")
    assert chain["steps"][0]["finished_at"] == finished_at
    people = await client.get("/api/executors", headers=headers)
    person = next(item for item in people.json() if item["id"] == owner.json()["id"])
    assert person["load_minutes"] == 0
    rows = await client.get(f"/api/executors/{owner.json()['id']}/steps", headers=headers)
    assert rows.json()[0]["finished_at"] == finished_at
    assert other.json()["id"] != owner.json()["id"]


@pytest.mark.asyncio
async def test_missing_row_cannot_be_finished(client) -> None:
    insert_user(surname="Виконавець", name="Цеху", phone="+380506661003", role_id=4)
    login = await client.post("/api/auth/login", json={"phone": "+380506661003"})
    headers = {"Authorization": f"Bearer {login.json()['token']}"}
    response = await client.post("/api/work/999/finish", headers=headers)
    assert response.status_code == 404
    assert response.json()["detail"] == "Такого рядка немає."
