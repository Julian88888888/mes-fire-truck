import asyncio

import psycopg
import pytest
from app.settings import get_settings
from tests.helpers import insert_user, role_id_of

ADMINS_ONLY = "Картку адміна змінює лише адмін."
ADMIN_ROLE_ONLY = "Роль адміна надає лише адмін."

both_managers = pytest.mark.parametrize("role", ["manager", "deputy_manager"])


async def enter(client, role: str, code: str) -> tuple[int, dict[str, str]]:
    insert_user(surname="Керівник", name="", phone="", role_id=role_id_of(role), employee_code=code)
    body = (await client.post("/api/auth/login", json={"employee_code": code})).json()
    assert body["user"]["employee_code"] == code
    return body["user"]["id"], {"Authorization": f"Bearer {body['token']}"}


async def add_person(client, headers, role: str = "master_1") -> dict:
    created = await client.post(
        "/api/users", headers=headers, json={"surname": "Рой", "role_id": role_id_of(role)}
    )
    assert created.status_code == 201
    return created.json()


async def people_by_id(client, headers) -> dict[int, dict]:
    return {row["id"]: row for row in (await client.get("/api/users", headers=headers)).json()}


@pytest.mark.asyncio
@both_managers
async def test_manager_cannot_grant_the_admin_role(client, admin, role) -> None:
    own_id, headers = await enter(client, role, "BOSS01")
    person = await add_person(client, admin)
    before = await people_by_id(client, admin)
    for user_id in (person["id"], own_id):
        denied = await client.patch(
            f"/api/users/{user_id}", headers=headers, json={"role_id": role_id_of("admin")}
        )
        assert denied.status_code == 403
        assert denied.json()["detail"] == ADMIN_ROLE_ONLY
    assert await people_by_id(client, admin) == before
    # Решту ролей, зокрема одна одної, керівники призначають як раніше.
    for other in ("manager", "deputy_manager", "technologist"):
        changed = await client.patch(
            f"/api/users/{person['id']}", headers=headers, json={"role_id": role_id_of(other)}
        )
        assert changed.status_code == 200
        assert changed.json()["employee_code"] == person["employee_code"]


@pytest.mark.asyncio
@both_managers
async def test_manager_cannot_change_an_admin(client, admin, role) -> None:
    _, headers = await enter(client, role, "BOSS01")
    second = await add_person(client, admin, "admin")
    before = await people_by_id(client, admin)
    for body in (
        {"surname": "Інше"},
        {"phone": ""},
        {"status": "disabled"},
        {"absence": "sick"},
        {"role_id": role_id_of("technologist")},
        {"profession_id": None},
        {},
    ):
        denied = await client.patch(f"/api/users/{second['id']}", headers=headers, json=body)
        assert denied.status_code == 403
        assert denied.json()["detail"] == ADMINS_ONLY
    assert await people_by_id(client, admin) == before
    history = await client.get(f"/api/users/{second['id']}/history", headers=headers)
    assert [row["action"] for row in history.json()] == ["created"]


@pytest.mark.asyncio
@both_managers
async def test_bulk_profession_with_an_admin_saves_nothing(client, admin, role) -> None:
    _, headers = await enter(client, role, "BOSS01")
    person = await add_person(client, admin)
    second = await add_person(client, admin, "admin")
    turner = (
        await client.post("/api/professions", headers=headers, json={"name": "Токар"})
    ).json()
    body = {"user_ids": [person["id"], second["id"]], "profession_id": turner["id"]}
    denied = await client.put("/api/users/profession", headers=headers, json=body)
    assert denied.status_code == 403
    assert denied.json()["detail"] == ADMINS_ONLY
    people = await people_by_id(client, admin)
    assert [people[user_id]["profession_id"] for user_id in body["user_ids"]] == [None, None]
    saved = await client.put("/api/users/profession", headers=admin, json=body)
    assert saved.json() == {"changed": 2}


@pytest.mark.asyncio
@both_managers
async def test_manager_cannot_move_an_admin_to_a_section(client, admin, role) -> None:
    _, headers = await enter(client, role, "BOSS01")
    person = await add_person(client, admin, "dispatcher")
    second = await add_person(client, admin, "admin")
    section = (
        await client.post("/api/sections", headers=headers, json={"name": "Механічна"})
    ).json()
    body = {"user_ids": [person["id"], second["id"]], "section_id": section["id"]}
    for denied in (
        await client.put("/api/users/section", headers=headers, json=body),
        await client.patch(
            f"/api/users/{second['id']}", headers=headers, json={"section_id": section["id"]}
        ),
    ):
        assert denied.status_code == 403
        assert denied.json()["detail"] == ADMINS_ONLY
    people = await people_by_id(client, admin)
    assert [people[user_id]["section_id"] for user_id in body["user_ids"]] == [None, None]
    saved = await client.put("/api/users/section", headers=admin, json=body)
    assert saved.json() == {"changed": 2}


@pytest.mark.asyncio
@both_managers
async def test_manager_does_not_see_admin_codes(client, admin, role) -> None:
    own_id, headers = await enter(client, role, "BOSS01")
    person = await add_person(client, admin)
    listed = await client.get("/api/users", headers=headers)
    assert "ADMIN1" not in listed.text
    codes = {row["id"]: row["employee_code"] for row in listed.json()}
    assert codes == {1: None, own_id: "BOSS01", person["id"]: person["employee_code"]}
    me = await client.get("/api/me", headers=headers)
    assert me.json()["employee_code"] == "BOSS01"


@pytest.mark.asyncio
async def test_admin_keeps_full_rights_over_admins(client, admin) -> None:
    person = await add_person(client, admin)
    url = f"/api/users/{person['id']}"
    for body in (
        {"role_id": role_id_of("admin")},
        {"surname": "Другий"},
        {"absence": "vacation"},
        {"status": "disabled"},
    ):
        saved = await client.patch(url, headers=admin, json=body)
        assert saved.status_code == 200
        assert saved.json()["employee_code"] == person["employee_code"]
    codes = {row["employee_code"] for row in (await client.get("/api/users", headers=admin)).json()}
    assert codes == {"ADMIN1", person["employee_code"]}
    assert (await client.get("/api/me", headers=admin)).json()["employee_code"] == "ADMIN1"


@pytest.mark.asyncio
@pytest.mark.parametrize("bulk", [False, True])
async def test_person_promoted_during_the_request_is_already_protected(client, admin, bulk) -> None:
    _, headers = await enter(client, "manager", "BOSS01")
    person = await add_person(client, admin)
    url = get_settings().alembic_database_url.replace("+psycopg", "", 1)
    with psycopg.connect(url) as other:
        other.execute(
            "UPDATE users SET role_id = %s WHERE id = %s", (role_id_of("admin"), person["id"])
        )
        request = asyncio.create_task(
            client.put(
                "/api/users/profession",
                headers=headers,
                json={"user_ids": [person["id"]], "profession_id": None},
            )
            if bulk
            else client.patch(
                f"/api/users/{person['id']}", headers=headers, json={"status": "disabled"}
            )
        )
        await asyncio.sleep(0.5)
        assert not request.done()
        other.commit()
        denied = await request
    assert denied.status_code == 403
    assert (await people_by_id(client, admin))[person["id"]]["status"] == "active"
