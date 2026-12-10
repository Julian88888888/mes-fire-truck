import pytest

from tests.helpers import insert_user


@pytest.mark.asyncio
async def test_four_roles_exist(client, admin) -> None:
    response = await client.get("/api/roles", headers=admin)
    assert response.status_code == 200
    names = [role["name"] for role in response.json()]
    assert names == ["Адмін", "Менеджер", "Технолог", "Виконавець"]


@pytest.mark.asyncio
async def test_created_user_appears_in_list(client, admin) -> None:
    created = await client.post(
        "/api/users",
        headers=admin,
        json={
            "surname": "коваленко",
            "name": "іван",
            "phones": ["380 50 111 22 33"],
            "role_id": 4,
            "status": "active",
        },
    )
    assert created.status_code == 201
    body = created.json()
    assert body["surname"] == "Коваленко"
    assert body["name"] == "Іван"
    assert body["phones"] == ["+380501112233"]
    assert body["role_name"] == "Виконавець"
    assert body["status"] == "active"

    listed = await client.get("/api/users", headers=admin)
    assert listed.status_code == 200
    phones = [number for person in listed.json() for number in person["phones"]]
    assert "+380501112233" in phones


@pytest.mark.asyncio
async def test_duplicate_phone_is_rejected(client, admin) -> None:
    payload = {
        "surname": "Перша",
        "name": "Людина",
        "phones": ["+380507778899"],
        "role_id": 2,
        "status": "active",
    }
    assert (await client.post("/api/users", headers=admin, json=payload)).status_code == 201
    rejected = await client.post(
        "/api/users",
        headers=admin,
        json={**payload, "surname": "Друга", "phones": ["0507778899"]},
    )
    assert rejected.status_code == 409
    assert rejected.json()["detail"] == "Такий телефон уже є."


@pytest.mark.asyncio
async def test_unknown_role_is_rejected(client, admin) -> None:
    response = await client.post(
        "/api/users",
        headers=admin,
        json={
            "surname": "Безрольний",
            "name": "Без ролі",
            "phones": ["+380501010101"],
            "role_id": 999,
            "status": "active",
        },
    )
    assert response.status_code == 422
    assert response.json()["detail"] == "Оберіть роль зі списку."


@pytest.mark.asyncio
async def test_empty_name_is_saved(client, admin) -> None:
    response = await client.post(
        "/api/users",
        headers=admin,
        json={
            "surname": "порожнє",
            "name": "   ",
            "phones": ["+380502020202"],
            "role_id": 1,
            "status": "active",
        },
    )
    assert response.status_code == 201
    assert response.json()["surname"] == "Порожнє"
    assert response.json()["name"] == ""


@pytest.mark.asyncio
async def test_empty_surname_is_rejected(client, admin) -> None:
    response = await client.post(
        "/api/users",
        headers=admin,
        json={
            "surname": "   ",
            "name": "Іван",
            "phones": ["+380503030303"],
            "role_id": 1,
            "status": "active",
        },
    )
    assert response.status_code == 422
    assert response.json()["detail"] == "Вкажіть фамілію."


@pytest.mark.asyncio
async def test_worker_cannot_register_people(client) -> None:
    insert_user(surname="Коваленко", name="Іван", phone="+380504040404", role_id=4)
    login = await client.post("/api/auth/login", json={"phone": "+380504040404"})
    headers = {"Authorization": f"Bearer {login.json()['token']}"}
    response = await client.post(
        "/api/users",
        headers=headers,
        json={
            "surname": "Новий",
            "name": "Працівник",
            "phones": ["+380505050505"],
            "role_id": 4,
            "status": "active",
        },
    )
    assert response.status_code == 403
    assert response.json()["detail"] == "Це може лише адмін."


@pytest.mark.asyncio
async def test_admin_deletes_person(client, admin) -> None:
    created = await client.post(
        "/api/users",
        headers=admin,
        json={
            "surname": "Коваленко",
            "name": "Іван",
            "phones": ["+380506060606"],
            "role_id": 4,
            "status": "active",
        },
    )
    user_id = created.json()["id"]
    deleted = await client.delete(f"/api/users/{user_id}", headers=admin)
    assert deleted.status_code == 204

    listed = await client.get("/api/users", headers=admin)
    phones = [number for person in listed.json() for number in person["phones"]]
    assert "+380506060606" not in phones

    again = await client.post(
        "/api/users",
        headers=admin,
        json={
            "surname": "Коваленко",
            "name": "Іван",
            "phones": ["+380506060606"],
            "role_id": 4,
            "status": "active",
        },
    )
    assert again.status_code == 201


@pytest.mark.asyncio
async def test_admin_cannot_delete_self(client, admin) -> None:
    listed = await client.get("/api/users", headers=admin)
    own_id = listed.json()[0]["id"]
    response = await client.delete(f"/api/users/{own_id}", headers=admin)
    assert response.status_code == 422
    assert response.json()["detail"] == "Себе видалити не можна."


@pytest.mark.asyncio
async def test_missing_person_cannot_be_deleted(client, admin) -> None:
    response = await client.delete("/api/users/999", headers=admin)
    assert response.status_code == 404
    assert response.json()["detail"] == "Такої людини немає."
