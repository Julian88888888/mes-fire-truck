import pytest
from tests.expected_pages import (
    DEPUTY_PAGES,
    EXECUTOR_PAGE,
    MANAGER_PAGES,
    MASTER_PAGES,
    SHIFT_PAGES,
    TECHNOLOGIST_PAGES,
)
from tests.helpers import delete_role, insert_role, insert_user, role_id_of


def home_page(page_id: str, title: str) -> dict[str, object]:
    return {"id": page_id, "path": f"/{page_id}", "title": title, "routes": []}


def person(**overrides: object) -> dict[str, object]:
    body: dict[str, object] = {
        "surname": "Коваленко",
        "name": "Іван",
        "phone": "+380501112233",
        "role_id": 4,
        "status": "active",
    }
    body.update(overrides)
    if body.get("role_id") == 4 and "qualification_level" not in overrides:
        body["qualification_level"] = 1
    return body


@pytest.mark.asyncio
async def test_roles_keep_stable_codes(client, admin) -> None:
    response = await client.get("/api/roles", headers=admin)
    assert response.status_code == 200
    assert [(role["code"], role["name"]) for role in response.json()] == [
        ("admin", "Адмін"),
        ("manager", "Начальник цеху"),
        ("technologist", "Технолог"),
        ("executor", "Виконавець"),
        ("deputy_manager", "Заступник начальника цеху"),
        ("master_1", "Майстер 1"),
        ("master_2", "Майстер 2"),
        ("master_3", "Майстер 3"),
        ("work_distributor", "Розподілювач робіт"),
        ("dispatcher", "Диспетчер"),
        ("mechanic", "Механік"),
        ("storekeeper_1", "Комірник 1"),
        ("storekeeper_2", "Комірник 2"),
        ("demo", "Демо"),
    ]
    assert [role["id"] for role in response.json()][:4] == [1, 2, 3, 4]


@pytest.mark.asyncio
async def test_created_user_appears_in_list(client, admin) -> None:
    created = await client.post(
        "/api/users",
        headers=admin,
        json=person(surname="коваленко", name="іван", phone="380 50 111 22 33"),
    )
    assert created.status_code == 201
    body = created.json()
    assert body["surname"] == "Коваленко"
    assert body["name"] == "Іван"
    assert body["phone"] == "+380501112233"
    assert body["role_name"] == "Виконавець"
    assert body["role_id"] == 4
    assert body["status"] == "active"
    assert body["employee_code"] == "000001"
    assert body["absence"] == "none"
    assert body["qualification_level"] == 1

    listed = await client.get("/api/users", headers=admin)
    assert listed.status_code == 200
    codes = [item["employee_code"] for item in listed.json()]
    assert "000001" in codes


@pytest.mark.asyncio
async def test_same_phone_and_surname_are_both_kept(client, admin) -> None:
    first = await client.post(
        "/api/users",
        headers=admin,
        json=person(),
    )
    second = await client.post(
        "/api/users",
        headers=admin,
        json=person(),
    )
    assert first.status_code == 201
    assert second.status_code == 201
    assert first.json()["employee_code"] == "000001"
    assert second.json()["employee_code"] == "000002"

    listed = await client.get("/api/users", headers=admin)
    codes = [item["employee_code"] for item in listed.json()]
    assert "000001" in codes
    assert "000002" in codes


@pytest.mark.asyncio
async def test_executor_requires_qualification(client, admin) -> None:
    missing = await client.post(
        "/api/users",
        headers=admin,
        json=person(qualification_level=None),
    )
    assert missing.status_code == 422
    assert missing.json()["detail"] == "Вкажіть рівень кваліфікації."
    low = await client.post(
        "/api/users",
        headers=admin,
        json=person(phone="+380501119999", qualification_level=0),
    )
    assert low.status_code == 422
    assert low.json()["detail"] == "Вкажіть рівень кваліфікації."


@pytest.mark.asyncio
@pytest.mark.parametrize("role_id", [1, 2, 3])
async def test_other_roles_keep_qualification_empty(client, admin, role_id) -> None:
    body = person(
        role_id=role_id,
        surname=f"Роль{role_id}",
        phone=f"+38050333000{role_id}",
    )
    if role_id == 2:
        body["qualification_level"] = 5
    created = await client.post("/api/users", headers=admin, json=body)
    assert created.status_code == 201
    assert created.json()["role_id"] == role_id
    assert created.json()["qualification_level"] is None


@pytest.mark.asyncio
async def test_unknown_role_is_rejected(client, admin) -> None:
    response = await client.post(
        "/api/users",
        headers=admin,
        json=person(surname="Безрольний", name="Без ролі", phone="+380501010101", role_id=999),
    )
    assert response.status_code == 422
    assert response.json()["detail"] == "Оберіть роль зі списку."


@pytest.mark.asyncio
async def test_empty_name_is_saved(client, admin) -> None:
    response = await client.post(
        "/api/users",
        headers=admin,
        json=person(surname="порожнє", name="   ", phone="+380502020202", role_id=1),
    )
    assert response.status_code == 201
    assert response.json()["surname"] == "Порожнє"
    assert response.json()["name"] == ""
    assert response.json()["qualification_level"] is None


@pytest.mark.asyncio
async def test_empty_surname_is_rejected(client, admin) -> None:
    response = await client.post(
        "/api/users",
        headers=admin,
        json=person(surname="   ", phone="+380503030303", role_id=1),
    )
    assert response.status_code == 422
    assert response.json()["detail"] == "Вкажіть прізвище."


@pytest.mark.asyncio
async def test_manager_edits_people_but_cannot_add_or_remove(client, admin) -> None:
    insert_user(
        surname="Менеджер",
        name="Цех",
        phone="+380502220001",
        role_id=2,
        employee_code="MGR001",
    )
    created = await client.post("/api/users", headers=admin, json=person())
    assert created.status_code == 201
    user_id = created.json()["id"]

    login = await client.post("/api/auth/login", json={"employee_code": "MGR001"})
    assert login.status_code == 200
    assert login.json()["pages"] == MANAGER_PAGES
    headers = {"Authorization": f"Bearer {login.json()['token']}"}
    assert (await client.get("/api/me", headers=headers)).json()["pages"] == MANAGER_PAGES

    listed = await client.get("/api/users", headers=headers)
    assert listed.status_code == 200
    assert (await client.get("/api/roles", headers=headers)).status_code == 200
    renamed = await client.patch(
        f"/api/users/{user_id}",
        headers=headers,
        json={"surname": "Новак", "qualification_level": 1},
    )
    assert renamed.status_code == 200
    assert renamed.json()["surname"] == "Новак"
    assert renamed.json()["qualification_level"] == 1

    forbidden = await client.post(
        "/api/users",
        headers=headers,
        json=person(surname="Новий", name="Працівник", phone="+380505050505", role_id=4),
    )
    assert forbidden.status_code == 403
    assert forbidden.json()["detail"] == "Немає доступу."
    deleted = await client.delete(f"/api/users/{user_id}", headers=headers)
    assert deleted.status_code == 403
    assert deleted.json()["detail"] == "Немає доступу."


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("role", "phone", "code", "pages"),
    [
        ("technologist", "+380502220002", "TECH01", TECHNOLOGIST_PAGES),
        ("executor", "+380502220003", "EXEC01", [EXECUTOR_PAGE]),
        ("master_1", "", "MASTR1", MASTER_PAGES),
        ("master_2", "", "MASTR2", MASTER_PAGES),
        ("master_3", "", "MASTR3", MASTER_PAGES),
        ("work_distributor", "", "DISTR1", SHIFT_PAGES),
        ("dispatcher", "", "DISPT1", SHIFT_PAGES),
        (
            "mechanic",
            "",
            "MECHN1",
            [{**home_page("mechanic", "Механік"), "routes": ["scraps.list", "stops.fix", "stops.list"]}],
        ),
        ("storekeeper_1", "", "STORE1", [home_page("storekeeper", "Комірник 1")]),
        ("storekeeper_2", "", "STORE2", [home_page("storekeeper", "Комірник 2")]),
    ],
)
async def test_role_opens_its_page_and_cannot_manage_people(
    client, role, phone, code, pages
) -> None:
    role_id = role_id_of(role)
    insert_user(surname="Роль", name="Сторінка", phone=phone, role_id=role_id, employee_code=code)
    login = await client.post("/api/auth/login", json={"employee_code": code})
    assert login.status_code == 200
    body = login.json()
    assert body["pages"] == pages
    headers = {"Authorization": f"Bearer {body['token']}"}

    me = await client.get("/api/me", headers=headers)
    assert me.status_code == 200
    assert me.json()["phone"] == phone
    assert me.json()["pages"] == pages

    listed = await client.get("/api/users", headers=headers)
    assert listed.status_code == 403
    assert listed.json()["detail"] == "Немає доступу."
    created = await client.post(
        "/api/users",
        headers=headers,
        json=person(surname="Новий", name="Працівник", phone="+380505050505", role_id=role_id),
    )
    assert created.status_code == 403
    assert created.json()["detail"] == "Немає доступу."
    updated = await client.patch("/api/users/1", headers=headers, json={"absence": "vacation"})
    assert updated.status_code == 403
    assert updated.json()["detail"] == "Немає доступу."
    deleted = await client.delete("/api/users/1", headers=headers)
    assert deleted.status_code == 403
    assert deleted.json()["detail"] == "Немає доступу."
    roles = await client.get("/api/roles", headers=headers)
    assert roles.status_code == 403
    assert roles.json()["detail"] == "Немає доступу."


@pytest.mark.asyncio
async def test_role_without_page_has_no_access(client) -> None:
    role_id = insert_role("Спостерігач", "watcher")
    try:
        insert_user(
            surname="Нова",
            name="Роль",
            phone="+380509990001",
            role_id=role_id,
            employee_code="WATCH1",
        )
        login = await client.post("/api/auth/login", json={"employee_code": "WATCH1"})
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
async def test_admin_disables_person(client, admin) -> None:
    created = await client.post("/api/users", headers=admin, json=person())
    user_id = created.json()["id"]
    away = await client.patch(f"/api/users/{user_id}", headers=admin, json={"absence": "vacation"})
    assert away.status_code == 200

    disabled = await client.patch(f"/api/users/{user_id}", headers=admin, json={"status": "disabled"})
    assert disabled.status_code == 200
    body = disabled.json()
    assert body["id"] == user_id
    assert body["employee_code"] == "000001"
    assert body["role_id"] == 4
    assert body["role_name"] == "Виконавець"
    assert body["status"] == "disabled"
    assert body["absence"] == "none"

    listed = await client.get("/api/users", headers=admin)
    row = next(item for item in listed.json() if item["id"] == user_id)
    assert row["employee_code"] == "000001"
    assert row["role_name"] == "Виконавець"
    assert row["status"] == "disabled"
    assert row["absence"] == "none"

    login = await client.post("/api/auth/login", json={"employee_code": "000001"})
    assert login.status_code == 401
    assert login.json()["detail"] == "Цей код вимкнений."


@pytest.mark.asyncio
async def test_admin_cannot_disable_self(client, admin) -> None:
    listed = await client.get("/api/users", headers=admin)
    own_id = next(item["id"] for item in listed.json() if item["employee_code"] == "ADMIN1")
    response = await client.patch(f"/api/users/{own_id}", headers=admin, json={"status": "disabled"})
    assert response.status_code == 422
    assert response.json()["detail"] == "Себе вимкнути не можна."


@pytest.mark.asyncio
async def test_missing_person_cannot_be_disabled(client, admin) -> None:
    response = await client.patch("/api/users/999", headers=admin, json={"status": "disabled"})
    assert response.status_code == 404
    assert response.json()["detail"] == "Такої людини немає."


@pytest.mark.asyncio
async def test_disabled_person_cannot_be_disabled_again(client, admin) -> None:
    created = await client.post("/api/users", headers=admin, json=person())
    user_id = created.json()["id"]
    assert (
        await client.patch(f"/api/users/{user_id}", headers=admin, json={"status": "disabled"})
    ).status_code == 200
    again = await client.patch(f"/api/users/{user_id}", headers=admin, json={"status": "disabled"})
    assert again.status_code == 422
    assert again.json()["detail"] == "Людину вже вимкнено."


@pytest.mark.asyncio
async def test_admin_activates_disabled_person(client, admin) -> None:
    created = await client.post("/api/users", headers=admin, json=person())
    user_id = created.json()["id"]
    code = created.json()["employee_code"]
    assert (
        await client.patch(f"/api/users/{user_id}", headers=admin, json={"status": "disabled"})
    ).status_code == 200
    activated = await client.patch(f"/api/users/{user_id}", headers=admin, json={"status": "active"})
    assert activated.status_code == 200
    assert activated.json()["status"] == "active"
    assert activated.json()["employee_code"] == code
    assert activated.json()["role_id"] == 4
    login = await client.post("/api/auth/login", json={"employee_code": code})
    assert login.status_code == 200
    same = await client.patch(f"/api/users/{user_id}", headers=admin, json={"status": "active"})
    assert same.status_code == 422
    assert same.json()["detail"] == "Людина вже активна."


@pytest.mark.asyncio
async def test_absence_keeps_the_person_and_login(client, admin) -> None:
    created = await client.post("/api/users", headers=admin, json=person())
    user_id = created.json()["id"]
    for absence in ("vacation", "sick", "none"):
        updated = await client.patch(
            f"/api/users/{user_id}",
            headers=admin,
            json={"absence": absence},
        )
        assert updated.status_code == 200
        body = updated.json()
        assert body["id"] == user_id
        assert body["employee_code"] == "000001"
        assert body["role_id"] == 4
        assert body["role_name"] == "Виконавець"
        assert body["status"] == "active"
        assert body["absence"] == absence
        login = await client.post("/api/auth/login", json={"employee_code": "000001"})
        assert login.status_code == 200


@pytest.mark.asyncio
async def test_disabled_person_keeps_absence_and_role(client, admin) -> None:
    created = await client.post("/api/users", headers=admin, json=person())
    user_id = created.json()["id"]
    assert (
        await client.patch(f"/api/users/{user_id}", headers=admin, json={"status": "disabled"})
    ).status_code == 200
    absence = await client.patch(f"/api/users/{user_id}", headers=admin, json={"absence": "vacation"})
    assert absence.status_code == 422
    assert absence.json()["detail"] == "Вимкненій людині відсутність не змінюють."
    role = await client.patch(f"/api/users/{user_id}", headers=admin, json={"role_id": 3})
    assert role.status_code == 422
    assert role.json()["detail"] == "Вимкненій людині роль не змінюють."


@pytest.mark.asyncio
async def test_role_change_opens_the_new_page(client, admin) -> None:
    created = await client.post("/api/users", headers=admin, json=person())
    user_id = created.json()["id"]
    updated = await client.patch(f"/api/users/{user_id}", headers=admin, json={"role_id": 3})
    assert updated.status_code == 200
    assert updated.json()["role_id"] == 3
    assert updated.json()["role_name"] == "Технолог"
    assert updated.json()["employee_code"] == "000001"
    assert created.json()["qualification_level"] == 1
    assert updated.json()["qualification_level"] == 1

    login = await client.post("/api/auth/login", json={"employee_code": "000001"})
    assert login.status_code == 200
    assert login.json()["pages"] == TECHNOLOGIST_PAGES
    headers = {"Authorization": f"Bearer {login.json()['token']}"}
    me = await client.get("/api/me", headers=headers)
    assert me.status_code == 200
    assert me.json()["pages"] == TECHNOLOGIST_PAGES
    assert me.json()["role_name"] == "Технолог"


@pytest.mark.asyncio
async def test_executor_keeps_level_and_operations_after_role_roundtrip(client, admin) -> None:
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

    as_manager = await client.patch(f"/api/users/{user_id}", headers=admin, json={"role_id": 2})
    assert as_manager.status_code == 200
    assert as_manager.json()["role_id"] == 2
    assert as_manager.json()["qualification_level"] == 3
    denied = await client.get(f"/api/users/{user_id}/operations", headers=admin)
    assert denied.status_code == 422
    assert denied.json()["detail"] == "Призначати можна лише виконавцю."

    back = await client.patch(f"/api/users/{user_id}", headers=admin, json={"role_id": 4})
    assert back.status_code == 200
    assert back.json()["role_id"] == 4
    assert back.json()["qualification_level"] == 3
    restored = await client.get(f"/api/users/{user_id}/operations", headers=admin)
    assert restored.status_code == 200
    assert restored.json() == saved.json()


@pytest.mark.asyncio
async def test_unknown_role_cannot_be_assigned(client, admin) -> None:
    created = await client.post("/api/users", headers=admin, json=person())
    user_id = created.json()["id"]
    response = await client.patch(f"/api/users/{user_id}", headers=admin, json={"role_id": 999})
    assert response.status_code == 422
    assert response.json()["detail"] == "Оберіть роль зі списку."


@pytest.mark.asyncio
async def test_admin_cannot_change_own_role(client, admin) -> None:
    listed = await client.get("/api/users", headers=admin)
    own_id = next(item["id"] for item in listed.json() if item["employee_code"] == "ADMIN1")
    response = await client.patch(f"/api/users/{own_id}", headers=admin, json={"role_id": 2})
    assert response.status_code == 422
    assert response.json()["detail"] == "Свою роль змінити не можна."


@pytest.mark.asyncio
async def test_patch_changes_one_field(client, admin) -> None:
    created = await client.post("/api/users", headers=admin, json=person())
    user_id = created.json()["id"]
    empty = await client.patch(f"/api/users/{user_id}", headers=admin, json={})
    assert empty.status_code == 422
    assert empty.json()["detail"] == "Змініть одне поле."
    both = await client.patch(
        f"/api/users/{user_id}",
        headers=admin,
        json={"status": "disabled", "absence": "sick"},
    )
    assert both.status_code == 422
    assert both.json()["detail"] == "Змініть одне поле."
    mixed = await client.patch(
        f"/api/users/{user_id}",
        headers=admin,
        json={"surname": "Петренко", "status": "disabled"},
    )
    assert mixed.status_code == 422
    assert mixed.json()["detail"] == "Змініть одне поле."


@pytest.mark.asyncio
async def test_admin_edits_typed_fields(client, admin) -> None:
    created = await client.post("/api/users", headers=admin, json=person())
    user_id = created.json()["id"]
    code = created.json()["employee_code"]
    updated = await client.patch(
        f"/api/users/{user_id}",
        headers=admin,
        json={
            "surname": "петренко",
            "name": "олена",
            "phone": "0509998877",
            "qualification_level": 4,
        },
    )
    assert updated.status_code == 200
    body = updated.json()
    assert body["id"] == user_id
    assert body["surname"] == "Петренко"
    assert body["name"] == "Олена"
    assert body["phone"] == "+380509998877"
    assert body["qualification_level"] == 4
    assert body["employee_code"] == code
    assert body["role_id"] == 4
    assert body["status"] == "active"

    listed = await client.get("/api/users", headers=admin)
    row = next(item for item in listed.json() if item["id"] == user_id)
    assert row["surname"] == "Петренко"
    assert row["phone"] == "+380509998877"


@pytest.mark.asyncio
async def test_edit_rejects_empty_surname(client, admin) -> None:
    created = await client.post("/api/users", headers=admin, json=person())
    user_id = created.json()["id"]
    response = await client.patch(
        f"/api/users/{user_id}",
        headers=admin,
        json={"surname": "   ", "name": "Іван", "phone": "+380501112233", "qualification_level": 1},
    )
    assert response.status_code == 422
    assert response.json()["detail"] == "Вкажіть прізвище."


@pytest.mark.asyncio
async def test_executor_edit_keeps_the_level_that_was_not_sent(client, admin) -> None:
    created = await client.post("/api/users", headers=admin, json=person(qualification_level=2))
    url = f"/api/users/{created.json()['id']}"
    # Поки в одного керівника відкрита картка, інший підвищує рівень.
    raised = await client.patch(url, headers=admin, json={"qualification_level": 4})
    assert raised.json()["qualification_level"] == 4
    saved = await client.patch(url, headers=admin, json={"phone": "0509998877"})
    assert saved.status_code == 200
    assert saved.json()["phone"] == "+380509998877"
    assert saved.json()["qualification_level"] == 4
    history = (await client.get(f"{url}/history", headers=admin)).json()
    assert [row["field"] for row in history] == ["phone", "qualification_level", ""]


@pytest.mark.asyncio
@pytest.mark.parametrize("level", [None, 0, 6])
async def test_executor_edit_rejects_a_wrong_level(client, admin, level) -> None:
    created = await client.post("/api/users", headers=admin, json=person(qualification_level=2))
    response = await client.patch(
        f"/api/users/{created.json()['id']}",
        headers=admin,
        json={"surname": "Новак", "qualification_level": level},
    )
    assert response.status_code == 422
    assert response.json()["detail"] == "Вкажіть рівень кваліфікації."
    row = (await client.get("/api/users", headers=admin)).json()[0]
    assert (row["surname"], row["qualification_level"]) == ("Коваленко", 2)


@pytest.mark.asyncio
async def test_executor_without_a_level_must_get_one(client, admin) -> None:
    created = await client.post(
        "/api/users", headers=admin, json=person(role_id=role_id_of("master_1"))
    )
    url = f"/api/users/{created.json()['id']}"
    executor = await client.patch(url, headers=admin, json={"role_id": 4})
    assert executor.json()["qualification_level"] is None
    denied = await client.patch(url, headers=admin, json={"surname": "Новак"})
    assert denied.status_code == 422
    assert denied.json()["detail"] == "Вкажіть рівень кваліфікації."
    saved = await client.patch(
        url, headers=admin, json={"surname": "Новак", "qualification_level": 3}
    )
    assert (saved.json()["surname"], saved.json()["qualification_level"]) == ("Новак", 3)


@pytest.mark.asyncio
async def test_admin_deletes_accidental_person(client, admin) -> None:
    created = await client.post("/api/users", headers=admin, json=person())
    user_id = created.json()["id"]
    code = created.json()["employee_code"]
    deleted = await client.delete(f"/api/users/{user_id}", headers=admin)
    assert deleted.status_code == 204

    listed = await client.get("/api/users", headers=admin)
    assert all(item["id"] != user_id for item in listed.json())
    login = await client.post("/api/auth/login", json={"employee_code": code})
    assert login.status_code == 401
    assert login.json()["detail"] == "Такого коду немає."


@pytest.mark.asyncio
async def test_admin_cannot_delete_self(client, admin) -> None:
    listed = await client.get("/api/users", headers=admin)
    own_id = next(item["id"] for item in listed.json() if item["employee_code"] == "ADMIN1")
    response = await client.delete(f"/api/users/{own_id}", headers=admin)
    assert response.status_code == 422
    assert response.json()["detail"] == "Себе видалити не можна."


@pytest.mark.asyncio
async def test_missing_person_cannot_be_deleted(client, admin) -> None:
    response = await client.delete("/api/users/999", headers=admin)
    assert response.status_code == 404
    assert response.json()["detail"] == "Такої людини немає."


@pytest.mark.asyncio
async def test_deputy_has_the_same_access_as_the_shop_manager(client) -> None:
    insert_user(surname="Заступник", name="", phone="", role_id=role_id_of("deputy_manager"), employee_code="DEPUT1")
    login = await client.post("/api/auth/login", json={"employee_code": "DEPUT1"})
    assert login.json()["pages"] == DEPUTY_PAGES
    headers = {"Authorization": f"Bearer {login.json()['token']}"}
    assert (await client.get("/api/users", headers=headers)).status_code == 200
    denied = await client.post("/api/users", headers=headers, json=person())
    assert denied.status_code == 403


@pytest.mark.asyncio
async def test_phone_is_optional_but_a_partial_one_is_rejected(client, admin) -> None:
    body = person(role_id=role_id_of("master_1"))
    del body["phone"]
    created = await client.post("/api/users", headers=admin, json=body)
    assert created.status_code == 201
    assert created.json()["phone"] == ""
    url = f"/api/users/{created.json()['id']}"
    partial = await client.patch(url, headers=admin, json={"phone": "+38050"})
    assert partial.status_code == 422
    assert partial.json()["detail"] == "Вкажіть телефон у форматі +380."
    added = await client.patch(url, headers=admin, json={"phone": "0501112233"})
    assert added.json()["phone"] == "+380501112233"
    cleared = await client.patch(url, headers=admin, json={"phone": ""})
    assert cleared.status_code == 200
    assert cleared.json()["phone"] == ""


@pytest.mark.asyncio
async def test_patronymic_is_saved_edited_and_logged(client, admin) -> None:
    created = await client.post(
        "/api/users", headers=admin, json=person(role_id=role_id_of("master_1"), patronymic="олександрівна")
    )
    assert created.json()["patronymic"] == "Олександрівна"
    url = f"/api/users/{created.json()['id']}"
    updated = await client.patch(url, headers=admin, json={"patronymic": "Іванівна"})
    assert updated.json()["patronymic"] == "Іванівна"
    history = (await client.get(f"{url}/history", headers=admin)).json()
    assert (history[0]["field"], history[0]["old_value"], history[0]["new_value"]) == (
        "patronymic",
        "Олександрівна",
        "Іванівна",
    )
