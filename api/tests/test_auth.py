import pytest

from tests.helpers import insert_user


@pytest.mark.asyncio
async def test_existing_code_can_enter(client) -> None:
    insert_user(
        surname="Тест",
        name="Адмін",
        phone="+380501119999",
        role_id=1,
        employee_code="AB12CD",
    )
    response = await client.post("/api/auth/login", json={"employee_code": " ab12cd "})
    assert response.status_code == 200
    body = response.json()
    assert body["user"]["surname"] == "Тест"
    assert body["user"]["name"] == "Адмін"
    assert body["user"]["role_name"] == "Адмін"
    assert body["user"]["employee_code"] == "AB12CD"
    assert body["pages"] == [{"id": "people", "path": "/people", "title": "Люди"}]
    assert body["token"]

    me = await client.get("/api/me", headers={"Authorization": f"Bearer {body['token']}"})
    assert me.status_code == 200
    assert me.json()["phone"] == "+380501119999"
    assert me.json()["employee_code"] == "AB12CD"
    assert me.json()["pages"] == [{"id": "people", "path": "/people", "title": "Люди"}]


@pytest.mark.asyncio
async def test_unknown_code_cannot_enter(client) -> None:
    response = await client.post("/api/auth/login", json={"employee_code": "ZZZZZZ"})
    assert response.status_code == 401
    assert response.json()["detail"] == "Такого коду немає."


@pytest.mark.asyncio
async def test_disabled_code_cannot_enter(client) -> None:
    insert_user(
        surname="Вимкнений",
        name="Користувач",
        phone="+380671110000",
        role_id=2,
        employee_code="OFF001",
        status="disabled",
    )
    response = await client.post("/api/auth/login", json={"employee_code": "OFF001"})
    assert response.status_code == 401
    assert response.json()["detail"] == "Цей код вимкнений."


@pytest.mark.asyncio
async def test_short_code_is_rejected(client) -> None:
    response = await client.post("/api/auth/login", json={"employee_code": "AB12"})
    assert response.status_code == 422
    assert response.json()["detail"] == "Вкажіть код із 6–9 латинських літер і цифр."


@pytest.mark.asyncio
async def test_people_list_requires_login(client) -> None:
    response = await client.get("/api/users")
    assert response.status_code == 401
    assert response.json()["detail"] == "Увійдіть за номером телефону."
