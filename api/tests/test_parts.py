import pytest

from tests.helpers import insert_user


async def manager_headers(client) -> dict[str, str]:
    insert_user(surname="Менеджер", name="Цеху", phone="+380503330011", role_id=2)
    login = await client.post("/api/auth/login", json={"phone": "+380503330011"})
    assert login.status_code == 200
    return {"Authorization": f"Bearer {login.json()['token']}"}


async def operation_id(client, headers, name: str, complexity: int) -> int:
    response = await client.post(
        "/api/operations",
        headers=headers,
        json={"name": name, "complexity": complexity, "norm_seconds": 60},
    )
    assert response.status_code == 201
    return int(response.json()["id"])


@pytest.mark.asyncio
async def test_part_keeps_operation_order(client) -> None:
    headers = await manager_headers(client)
    cutting = await operation_id(client, headers, "Відрізка", 1)
    turning = await operation_id(client, headers, "Точіння", 3)
    grinding = await operation_id(client, headers, "Шліфування", 5)

    created = await client.post(
        "/api/parts",
        headers=headers,
        json={"name": "вал", "operation_ids": [grinding, cutting, turning]},
    )
    assert created.status_code == 201
    body = created.json()
    assert body["name"] == "Вал"
    assert [item["name"] for item in body["operations"]] == ["Шліфування", "Відрізка", "Точіння"]

    listed = await client.get("/api/parts", headers=headers)
    assert listed.status_code == 200
    assert listed.json() == [body]


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("payload", "detail"),
    [
        ({"name": "   ", "operation_ids": [1]}, "Вкажіть назву."),
        ({"name": "Вал", "operation_ids": []}, "Додайте операцію."),
        ({"name": "Вал", "operation_ids": [999]}, "Оберіть операцію зі списку."),
    ],
)
async def test_part_rejects_invalid_values(client, payload, detail) -> None:
    headers = await manager_headers(client)
    if payload["operation_ids"] == [1]:
        payload = {**payload, "operation_ids": [await operation_id(client, headers, "Відрізка", 1)]}
    response = await client.post("/api/parts", headers=headers, json=payload)
    assert response.status_code == 422
    assert response.json()["detail"] == detail


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("role_id", "phone"),
    [
        (1, "+380501110000"),
        (3, "+380503330013"),
        (4, "+380503330014"),
    ],
)
async def test_other_roles_cannot_use_parts(client, admin, role_id, phone) -> None:
    if role_id == 1:
        headers = admin
    else:
        insert_user(surname="Чужа", name="Роль", phone=phone, role_id=role_id)
        login = await client.post("/api/auth/login", json={"phone": phone})
        assert login.status_code == 200
        headers = {"Authorization": f"Bearer {login.json()['token']}"}

    listed = await client.get("/api/parts", headers=headers)
    assert listed.status_code == 403
    assert listed.json()["detail"] == "Немає доступу."
    created = await client.post(
        "/api/parts",
        headers=headers,
        json={"name": "Вал", "operation_ids": [1]},
    )
    assert created.status_code == 403
    assert created.json()["detail"] == "Немає доступу."
