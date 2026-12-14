import pytest

from tests.helpers import insert_user


async def manager_headers(client) -> dict[str, str]:
    insert_user(surname="Менеджер", name="Цеху", phone="+380503330001", role_id=2)
    login = await client.post("/api/auth/login", json={"phone": "+380503330001"})
    assert login.status_code == 200
    return {"Authorization": f"Bearer {login.json()['token']}"}


@pytest.mark.asyncio
async def test_manager_adds_operation_and_sees_it(client) -> None:
    headers = await manager_headers(client)
    created = await client.post(
        "/api/operations",
        headers=headers,
        json={"name": "відрізка", "complexity": 2, "norm_seconds": 90},
    )
    assert created.status_code == 201
    body = created.json()
    assert body["name"] == "Відрізка"
    assert body["complexity"] == 2
    assert body["norm_seconds"] == 90

    listed = await client.get("/api/operations", headers=headers)
    assert listed.status_code == 200
    assert listed.json() == [body]


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("payload", "detail"),
    [
        ({"name": "   ", "complexity": 2, "norm_seconds": 90}, "Вкажіть назву."),
        ({"name": "Відрізка", "complexity": 0, "norm_seconds": 90}, "Складність від 1 до 5."),
        ({"name": "Відрізка", "complexity": 6, "norm_seconds": 90}, "Складність від 1 до 5."),
        ({"name": "Відрізка", "complexity": 2, "norm_seconds": 0}, "Норма має бути більше нуля."),
    ],
)
async def test_operation_rejects_invalid_values(client, payload, detail) -> None:
    headers = await manager_headers(client)
    response = await client.post("/api/operations", headers=headers, json=payload)
    assert response.status_code == 422
    assert response.json()["detail"] == detail


@pytest.mark.asyncio
async def test_admin_lists_operations_and_cannot_create_them(client, admin) -> None:
    listed = await client.get("/api/operations", headers=admin)
    assert listed.status_code == 200
    assert listed.json() == []
    created = await client.post(
        "/api/operations",
        headers=admin,
        json={"name": "Відрізка", "complexity": 2, "norm_seconds": 90},
    )
    assert created.status_code == 403
    assert created.json()["detail"] == "Немає доступу."


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("role_id", "phone"),
    [
        (3, "+380503330003"),
        (4, "+380503330004"),
    ],
)
async def test_other_roles_cannot_use_operations(client, admin, role_id, phone) -> None:
    if role_id == 1:
        headers = admin
    else:
        insert_user(surname="Чужа", name="Роль", phone=phone, role_id=role_id)
        login = await client.post("/api/auth/login", json={"phone": phone})
        assert login.status_code == 200
        headers = {"Authorization": f"Bearer {login.json()['token']}"}

    listed = await client.get("/api/operations", headers=headers)
    assert listed.status_code == 403
    assert listed.json()["detail"] == "Немає доступу."
    created = await client.post(
        "/api/operations",
        headers=headers,
        json={"name": "Відрізка", "complexity": 2, "norm_seconds": 90},
    )
    assert created.status_code == 403
    assert created.json()["detail"] == "Немає доступу."
