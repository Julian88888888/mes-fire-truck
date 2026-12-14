import pytest

from tests.helpers import delete_role, insert_role, insert_user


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
            "phone": "380 50 111 22 33",
            "role_id": 4,
            "grade": 4,
            "status": "active",
        },
    )
    assert created.status_code == 201
    body = created.json()
    assert body["surname"] == "Коваленко"
    assert body["name"] == "Іван"
    assert body["phone"] == "+380501112233"
    assert body["role_name"] == "Виконавець"
    assert body["grade"] == 4
    assert body["operations"] == []
    assert body["status"] == "active"

    listed = await client.get("/api/users", headers=admin)
    assert listed.status_code == 200
    phones = [person["phone"] for person in listed.json()]
    assert "+380501112233" in phones
    saved = next(person for person in listed.json() if person["phone"] == "+380501112233")
    assert saved["grade"] == 4
    assert saved["operations"] == []


@pytest.mark.asyncio
async def test_duplicate_phone_is_rejected(client, admin) -> None:
    payload = {
        "surname": "Перша",
        "name": "Людина",
        "phone": "+380507778899",
        "role_id": 2,
        "status": "active",
    }
    assert (await client.post("/api/users", headers=admin, json=payload)).status_code == 201
    rejected = await client.post(
        "/api/users",
        headers=admin,
        json={**payload, "surname": "Друга", "phone": "0507778899"},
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
            "phone": "+380501010101",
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
            "phone": "+380502020202",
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
            "phone": "+380503030303",
            "role_id": 1,
            "status": "active",
        },
    )
    assert response.status_code == 422
    assert response.json()["detail"] == "Вкажіть фамілію."


@pytest.mark.asyncio
async def test_executor_stores_grade_and_skills(client, admin) -> None:
    insert_user(surname="Менеджер", name="Цеху", phone="+380503331001", role_id=2)
    login = await client.post("/api/auth/login", json={"phone": "+380503331001"})
    headers = {"Authorization": f"Bearer {login.json()['token']}"}
    operation = await client.post(
        "/api/operations",
        headers=headers,
        json={"name": "Відрізка", "complexity": 2, "norm_seconds": 90},
    )
    assert operation.status_code == 201
    operation_id = operation.json()["id"]

    created = await client.post(
        "/api/users",
        headers=admin,
        json={
            "surname": "Коваленко",
            "name": "Іван",
            "phone": "+380503331002",
            "role_id": 4,
            "grade": 3,
            "operation_ids": [operation_id],
            "status": "active",
        },
    )
    assert created.status_code == 201
    assert created.json()["grade"] == 3
    assert created.json()["operations"] == [{"id": operation_id, "name": "Відрізка"}]


@pytest.mark.asyncio
async def test_executor_requires_a_grade(client, admin) -> None:
    response = await client.post(
        "/api/users",
        headers=admin,
        json={
            "surname": "Без",
            "name": "Розряду",
            "phone": "+380503331003",
            "role_id": 4,
            "status": "active",
        },
    )
    assert response.status_code == 422
    assert response.json()["detail"] == "Вкажіть розряд."


@pytest.mark.asyncio
async def test_other_roles_do_not_keep_a_grade(client, admin) -> None:
    response = await client.post(
        "/api/users",
        headers=admin,
        json={
            "surname": "Менеджер",
            "name": "Без",
            "phone": "+380503331004",
            "role_id": 2,
            "grade": 5,
            "operation_ids": [1],
            "status": "active",
        },
    )
    assert response.status_code == 201
    assert response.json()["grade"] is None
    assert response.json()["operations"] == []


@pytest.mark.asyncio
async def test_unknown_skill_is_rejected(client, admin) -> None:
    response = await client.post(
        "/api/users",
        headers=admin,
        json={
            "surname": "Чужа",
            "name": "Операція",
            "phone": "+380503331006",
            "role_id": 4,
            "grade": 2,
            "operation_ids": [999],
            "status": "active",
        },
    )
    assert response.status_code == 422
    assert response.json()["detail"] == "Оберіть операцію зі списку."


@pytest.mark.asyncio
@pytest.mark.parametrize("grade", [0, 6])
async def test_executor_grade_must_be_from_1_to_5(client, admin, grade: int) -> None:
    response = await client.post(
        "/api/users",
        headers=admin,
        json={
            "surname": "Поганий",
            "name": "Розряд",
            "phone": "+380503331005",
            "role_id": 4,
            "grade": grade,
            "status": "active",
        },
    )
    assert response.status_code == 422
    assert response.json()["detail"] == "Розряд від 1 до 5."


@pytest.mark.asyncio
async def test_manager_opens_both_pages_and_cannot_manage_people(client) -> None:
    insert_user(surname="Роль", name="Сторінка", phone="+380502220001", role_id=2)
    login = await client.post("/api/auth/login", json={"phone": "+380502220001"})
    assert login.status_code == 200
    body = login.json()
    assert body["pages"] == [
        {"id": "operations", "path": "/operations", "title": "Операції"},
        {"id": "distribution", "path": "/distribution", "title": "Розподіл"},
    ]
    headers = {"Authorization": f"Bearer {body['token']}"}

    me = await client.get("/api/me", headers=headers)
    assert me.status_code == 200
    assert me.json()["phone"] == "+380502220001"
    assert me.json()["pages"] == body["pages"]

    listed = await client.get("/api/users", headers=headers)
    assert listed.status_code == 403
    assert listed.json()["detail"] == "Немає доступу."
    created = await client.post(
        "/api/users",
        headers=headers,
        json={
            "surname": "Новий",
            "name": "Працівник",
            "phone": "+380505050505",
            "role_id": 2,
            "status": "active",
        },
    )
    assert created.status_code == 403
    assert created.json()["detail"] == "Немає доступу."
    roles = await client.get("/api/roles", headers=headers)
    assert roles.status_code == 403
    assert roles.json()["detail"] == "Немає доступу."


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("role_id", "phone", "page"),
    [
        (3, "+380502220002", {"id": "technologist", "path": "/technologist", "title": "Технолог"}),
        (4, "+380502220003", {"id": "executor", "path": "/executor", "title": "Виконавець"}),
    ],
)
async def test_role_opens_its_page_and_cannot_manage_people(client, role_id, phone, page) -> None:
    insert_user(surname="Роль", name="Сторінка", phone=phone, role_id=role_id)
    login = await client.post("/api/auth/login", json={"phone": phone})
    assert login.status_code == 200
    body = login.json()
    assert body["pages"] == [page]
    headers = {"Authorization": f"Bearer {body['token']}"}

    me = await client.get("/api/me", headers=headers)
    assert me.status_code == 200
    assert me.json()["phone"] == phone
    assert me.json()["pages"] == [page]

    listed = await client.get("/api/users", headers=headers)
    assert listed.status_code == 403
    assert listed.json()["detail"] == "Немає доступу."
    created = await client.post(
        "/api/users",
        headers=headers,
        json={
            "surname": "Новий",
            "name": "Працівник",
            "phone": "+380505050505",
            "role_id": role_id,
            "status": "active",
        },
    )
    assert created.status_code == 403
    assert created.json()["detail"] == "Немає доступу."
    roles = await client.get("/api/roles", headers=headers)
    assert roles.status_code == 403
    assert roles.json()["detail"] == "Немає доступу."


@pytest.mark.asyncio
async def test_role_without_page_has_no_access(client) -> None:
    role_id = insert_role("Спостерігач")
    try:
        insert_user(surname="Нова", name="Роль", phone="+380509990001", role_id=role_id)
        login = await client.post("/api/auth/login", json={"phone": "+380509990001"})
        assert login.status_code == 200
        assert login.json()["pages"] == []
        headers = {"Authorization": f"Bearer {login.json()['token']}"}
        me = await client.get("/api/me", headers=headers)
        assert me.status_code == 200
        assert me.json()["pages"] == []
        denied = await client.get("/api/users", headers=headers)
        assert denied.status_code == 403
        assert denied.json()["detail"] == "Немає доступу."
        assert (await client.get("/api/roles", headers=headers)).status_code == 403
    finally:
        delete_role(role_id)


@pytest.mark.asyncio
async def test_admin_deletes_person(client, admin) -> None:
    created = await client.post(
        "/api/users",
        headers=admin,
        json={
            "surname": "Коваленко",
            "name": "Іван",
            "phone": "+380506060606",
            "role_id": 4,
            "grade": 1,
            "status": "active",
        },
    )
    user_id = created.json()["id"]
    deleted = await client.delete(f"/api/users/{user_id}", headers=admin)
    assert deleted.status_code == 204

    listed = await client.get("/api/users", headers=admin)
    phones = [person["phone"] for person in listed.json()]
    assert "+380506060606" not in phones

    again = await client.post(
        "/api/users",
        headers=admin,
        json={
            "surname": "Коваленко",
            "name": "Іван",
            "phone": "+380506060606",
            "role_id": 4,
            "grade": 1,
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
