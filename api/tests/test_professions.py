import asyncio

import psycopg
import pytest
from app.settings import get_settings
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
    assert turner == {"id": turner["id"], "name": "Токар", "is_active": True, "people_count": 0, "people": []}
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
    assert [row["id"] for row in listed[0]["people"]] == ids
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


@pytest.mark.asyncio
async def test_update_changes_only_the_sent_field(client, admin) -> None:
    turner = await create(client, admin, "Токар")
    url = f"/api/professions/{turner['id']}"
    disabled = await client.put(url, headers=admin, json={"is_active": False})
    assert disabled.status_code == 200
    # Хто тримає старий список, надсилає лише назву: вимкнення лишається.
    renamed = await client.put(url, headers=admin, json={"name": "Токар-універсал"})
    assert (renamed.json()["name"], renamed.json()["is_active"]) == ("Токар-універсал", False)
    enabled = await client.put(url, headers=admin, json={"is_active": True})
    assert (enabled.json()["name"], enabled.json()["is_active"]) == ("Токар-універсал", True)
    for body in ({}, {"name": None}, {"is_active": None}, {"name": "Інша", "is_active": None}):
        assert (await client.put(url, headers=admin, json=body)).status_code == 422
    listed = (await client.get("/api/professions", headers=admin)).json()
    assert [(row["name"], row["is_active"]) for row in listed] == [("Токар-універсал", True)]


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "change",
    [
        "DELETE FROM professions WHERE id = %s",
        "UPDATE professions SET is_active = false WHERE id = %s",
    ],
)
@pytest.mark.parametrize("way", ["create", "patch", "bulk"])
async def test_profession_removed_during_assignment_is_rejected(client, admin, change, way) -> None:
    turner = await create(client, admin, "Токар")
    person = await add_person(client, admin, "Горбань")
    fields = {"profession_id": turner["id"]}
    url = get_settings().alembic_database_url.replace("+psycopg", "", 1)
    with psycopg.connect(url) as other:
        # Так само, як _profession_or_404 в API.
        other.execute("SELECT 1 FROM professions WHERE id = %s FOR UPDATE", (turner["id"],))
        other.execute(change, (turner["id"],))
        if way == "create":
            call = client.post(
                "/api/users",
                headers=admin,
                json={"surname": "Рой", "role_id": role_id_of("master_1"), **fields},
            )
        elif way == "patch":
            call = client.patch(f"/api/users/{person['id']}", headers=admin, json=fields)
        else:
            call = client.put(
                "/api/users/profession", headers=admin, json={"user_ids": [person["id"]], **fields}
            )
        request = asyncio.create_task(call)
        await asyncio.sleep(0.5)
        assert not request.done()
        other.commit()
        denied = await request
    assert denied.status_code == 422
    assert denied.json()["detail"] == "Оберіть професію зі списку."
    people = (await client.get("/api/users", headers=admin)).json()
    assert [row["profession_id"] for row in people] == [None, None]


@pytest.mark.asyncio
async def test_delete_waits_for_a_running_assignment(client, admin) -> None:
    turner = await create(client, admin, "Токар")
    person = await add_person(client, admin, "Горбань")
    url = get_settings().alembic_database_url.replace("+psycopg", "", 1)
    with psycopg.connect(url) as other:
        other.execute(
            "SELECT 1 FROM professions WHERE id = %s FOR KEY SHARE", (turner["id"],)
        )
        other.execute(
            "UPDATE users SET profession_id = %s WHERE id = %s", (turner["id"], person["id"])
        )
        request = asyncio.create_task(
            client.delete(f"/api/professions/{turner['id']}", headers=admin)
        )
        await asyncio.sleep(0.5)
        assert not request.done()
        other.commit()
        denied = await request
    assert denied.status_code == 409


@pytest.mark.asyncio
async def test_taken_code_is_retried_with_the_same_profession(client, admin, monkeypatch) -> None:
    turner = await create(client, admin, "Токар")
    codes = iter(["ADMIN1", "000777"])
    monkeypatch.setattr("app.main.next_employee_code", lambda _codes: next(codes))
    person = await add_person(client, admin, "Горбань", profession_id=turner["id"])
    assert (person["employee_code"], person["profession_name"]) == ("000777", "Токар")
