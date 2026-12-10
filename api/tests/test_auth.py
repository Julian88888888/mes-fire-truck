import pytest

from tests.helpers import insert_user


@pytest.mark.asyncio
async def test_existing_phone_can_enter(client) -> None:
    insert_user(surname="Тест", name="Адмін", phone="+380501119999", role_id=1)
    response = await client.post("/api/auth/login", json={"phone": "+380 50 111 99 99"})
    assert response.status_code == 200
    body = response.json()
    assert body["user"]["surname"] == "Тест"
    assert body["user"]["name"] == "Адмін"
    assert body["user"]["role_name"] == "Адмін"
    assert body["token"]

    me = await client.get("/api/me", headers={"Authorization": f"Bearer {body['token']}"})
    assert me.status_code == 200
    assert me.json()["phones"] == ["+380501119999"]


@pytest.mark.asyncio
async def test_unknown_phone_cannot_enter(client) -> None:
    response = await client.post("/api/auth/login", json={"phone": "+380671112233"})
    assert response.status_code == 401
    assert response.json()["detail"] == "Цього номера немає в списку."


@pytest.mark.asyncio
async def test_disabled_phone_cannot_enter(client) -> None:
    insert_user(
        surname="Вимкнений",
        name="Користувач",
        phone="+380671110000",
        role_id=2,
        status="disabled",
    )
    response = await client.post("/api/auth/login", json={"phone": "+380671110000"})
    assert response.status_code == 401
    assert response.json()["detail"] == "Цей номер вимкнений."


@pytest.mark.asyncio
async def test_short_phone_is_rejected(client) -> None:
    response = await client.post("/api/auth/login", json={"phone": "+380"})
    assert response.status_code == 422
    assert response.json()["detail"] == "Вкажіть телефон у форматі +380."


@pytest.mark.asyncio
async def test_either_phone_opens_the_same_person(client) -> None:
    insert_user(
        surname="Два",
        name="",
        role_id=4,
        phones=["+380501110001", "+380501110002"],
    )
    first = await client.post("/api/auth/login", json={"phone": "+380501110001"})
    second = await client.post("/api/auth/login", json={"phone": "0501110002"})
    assert first.status_code == 200
    assert second.status_code == 200
    assert first.json()["user"]["id"] == second.json()["user"]["id"]
    assert first.json()["user"]["phones"] == ["+380501110001", "+380501110002"]


@pytest.mark.asyncio
async def test_people_list_requires_login(client) -> None:
    response = await client.get("/api/users")
    assert response.status_code == 401
    assert response.json()["detail"] == "Увійдіть за номером телефону."
