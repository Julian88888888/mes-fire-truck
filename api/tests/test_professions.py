import pytest
from tests.helpers import insert_user, role_id_of


async def create(client, headers, name: str) -> dict:
    response = await client.post("/api/professions", headers=headers, json={"name": name})
    assert response.status_code == 201
    return response.json()


async def add_person(client, headers, surname: str, **fields: object) -> dict:
    response = await client.post(
        "/api/users",
        headers=headers,
        json={"surname": surname, "role_id": role_id_of("master_1"), **fields},
    )
    assert response.status_code == 201
    return response.json()


async def login(client, code: str) -> dict[str, str]:
    response = await client.post("/api/auth/login", json={"employee_code": code})
    return {"Authorization": f"Bearer {response.json()['token']}"}


@pytest.mark.asyncio
async def test_profession_is_added_renamed_and_disabled(client, admin) -> None:
    turner = await create(client, admin, "  токар ")
    assert turner == {"id": turner["id"], "name": "Токар", "is_active": True, "people_count": 0}
    await create(client, admin, "Оператор ЧПК")
    renamed = await client.put(
        f"/api/professions/{turner['id']}",
        headers=admin,
        json={"name": "Токар-універсал", "is_active": False},
    )
    assert renamed.status_code == 200
    listed = (await client.get("/api/professions", headers=admin)).json()
    assert [(row["name"], row["is_active"]) for row in listed] == [
        ("Оператор ЧПК", True),
        ("Токар-універсал", False),
    ]


@pytest.mark.asyncio
async def test_same_name_in_another_case_is_rejected(client, admin) -> None:
    await create(client, admin, "Токар")
    again = await client.post("/api/professions", headers=admin, json={"name": "ТОКАР"})
    assert again.status_code == 409
    assert again.json()["detail"] == "Така професія вже є."
    other = await create(client, admin, "Фрезерувальник")
    renamed = await client.put(
        f"/api/professions/{other['id']}", headers=admin, json={"name": "токар", "is_active": True}
    )
    assert renamed.status_code == 409
    empty = await client.post("/api/professions", headers=admin, json={"name": "  "})
    assert empty.status_code == 422
    assert empty.json()["detail"] == "Вкажіть назву."


@pytest.mark.asyncio
async def test_used_profession_cannot_be_deleted(client, admin) -> None:
    turner = await create(client, admin, "Токар")
    person = await add_person(client, admin, "Горбань", profession_id=turner["id"])
    assert person["profession_name"] == "Токар"
    denied = await client.delete(f"/api/professions/{turner['id']}", headers=admin)
    assert denied.status_code == 409
    assert denied.json()["detail"] == "Професію призначено людям. Її можна лише вимкнути."
    cleared = await client.patch(
        f"/api/users/{person['id']}", headers=admin, json={"profession_id": None}
    )
    assert cleared.json()["profession_id"] is None
    assert (
        await client.delete(f"/api/professions/{turner['id']}", headers=admin)
    ).status_code == 204
    assert (await client.get("/api/professions", headers=admin)).json() == []


@pytest.mark.asyncio
async def test_rename_reaches_people_and_disabled_one_is_kept_but_not_assigned(
    client, admin
) -> None:
    turner = await create(client, admin, "Токар")
    owner = await add_person(client, admin, "Горбань", profession_id=turner["id"])
    other = await add_person(client, admin, "Рой")
    await client.put(
        f"/api/professions/{turner['id']}",
        headers=admin,
        json={"name": "Токар-універсал", "is_active": False},
    )
    kept = await client.patch(
        f"/api/users/{owner['id']}",
        headers=admin,
        json={"name": "Олександр", "profession_id": turner["id"]},
    )
    assert kept.status_code == 200
    assert kept.json()["profession_name"] == "Токар-універсал"
    for profession_id in (turner["id"], 999):
        denied = await client.patch(
            f"/api/users/{other['id']}", headers=admin, json={"profession_id": profession_id}
        )
        assert denied.status_code == 422
        assert denied.json()["detail"] == "Оберіть професію зі списку."


@pytest.mark.asyncio
async def test_profession_is_assigned_to_several_people(client, admin) -> None:
    turner = await create(client, admin, "Токар")
    first = await add_person(client, admin, "Горбань")
    second = await add_person(client, admin, "Кравченко")
    third = await add_person(client, admin, "Рой")
    ids = [first["id"], second["id"]]
    body = {"user_ids": ids, "profession_id": turner["id"]}
    saved = await client.put("/api/users/profession", headers=admin, json=body)
    assert saved.status_code == 200
    assert saved.json() == {"changed": 2}
    people = {row["id"]: row for row in (await client.get("/api/users", headers=admin)).json()}
    assert [people[person_id]["profession_name"] for person_id in ids] == ["Токар", "Токар"]
    assert people[third["id"]]["profession_name"] is None
    listed = (await client.get("/api/professions", headers=admin)).json()
    assert listed[0]["people_count"] == 2
    history = (await client.get(f"/api/users/{ids[0]}/history", headers=admin)).json()
    assert (history[0]["field"], history[0]["old_value"], history[0]["new_value"]) == (
        "profession",
        None,
        "Токар",
    )

    missing = await client.put(
        "/api/users/profession",
        headers=admin,
        json={"user_ids": [third["id"], 999], "profession_id": turner["id"]},
    )
    assert missing.status_code == 404
    people = {row["id"]: row for row in (await client.get("/api/users", headers=admin)).json()}
    assert people[third["id"]]["profession_id"] is None


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("role", "allowed"),
    [("manager", True), ("deputy_manager", True), ("technologist", False), ("master_1", False)],
)
async def test_only_shop_managers_keep_the_directory(client, role, allowed) -> None:
    insert_user(surname="Роль", name="", phone="", role_id=role_id_of(role), employee_code="ROLE01")
    headers = await login(client, "ROLE01")
    listed = await client.get("/api/professions", headers=headers)
    created = await client.post("/api/professions", headers=headers, json={"name": "Токар"})
    bulk = await client.put(
        "/api/users/profession", headers=headers, json={"user_ids": [1], "profession_id": None}
    )
    codes = (listed.status_code, created.status_code, bulk.status_code)
    assert codes == ((200, 201, 200) if allowed else (403, 403, 403))
