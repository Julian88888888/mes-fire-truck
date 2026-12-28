import asyncio

import psycopg
import pytest
from app.settings import get_settings
from tests.helpers import insert_user, role_id_of


async def create(client, headers, name: str, **fields: object) -> dict:
    response = await client.post("/api/sections", headers=headers, json={"name": name, **fields})
    assert response.status_code == 201
    return response.json()


async def add_person(client, headers, surname: str, role: str = "dispatcher", **fields) -> dict:
    response = await client.post(
        "/api/users",
        headers=headers,
        json={"surname": surname, "role_id": role_id_of(role), **fields},
    )
    assert response.status_code == 201
    return response.json()


async def people_by_id(client, headers) -> dict[int, dict]:
    return {row["id"]: row for row in (await client.get("/api/users", headers=headers)).json()}


async def history(client, headers, person_id: int) -> list[tuple]:
    rows = (await client.get(f"/api/users/{person_id}/history", headers=headers)).json()
    return [(row["field"], row["old_value"], row["new_value"]) for row in rows]


@pytest.mark.asyncio
async def test_section_is_added_renamed_disabled_and_deleted(client, admin) -> None:
    section = await create(client, admin, "  механічна   дільниця ")
    assert section == {
        "id": section["id"],
        "name": "Механічна дільниця",
        "is_active": True,
        "people_count": 0,
        "masters": [],
    }
    same = await client.post("/api/sections", headers=admin, json={"name": "МЕХАНІЧНА ДІЛЬНИЦЯ"})
    assert (same.status_code, same.json()["detail"]) == (409, "Така дільниця вже є.")
    url = f"/api/sections/{section['id']}"
    assert (await client.put(url, headers=admin, json={"is_active": False})).status_code == 200
    renamed = await client.put(url, headers=admin, json={"name": "Складальна"})
    assert (renamed.json()["name"], renamed.json()["is_active"]) == ("Складальна", False)
    for body in ({}, {"name": None}, {"master_ids": None}, {"name": "  "}):
        assert (await client.put(url, headers=admin, json=body)).status_code == 422
    assert (await client.delete(url, headers=admin)).status_code == 204
    assert (await client.get("/api/sections", headers=admin)).json() == []


@pytest.mark.asyncio
async def test_person_moves_between_sections_with_history(client, admin) -> None:
    first = await create(client, admin, "Механічна")
    second = await create(client, admin, "Складальна")
    person = await add_person(client, admin, "Бондар", section_id=first["id"])
    assert (person["section_name"], person["is_master"]) == ("Механічна", False)
    url = f"/api/users/{person['id']}"
    moved = await client.patch(url, headers=admin, json={"section_id": second["id"]})
    assert moved.json()["section_name"] == "Складальна"
    assert (await history(client, admin, person["id"]))[0] == ("section", "Механічна", "Складальна")
    # Інша правка картки дільницю не чіпає.
    renamed = await client.patch(url, headers=admin, json={"name": "Олег"})
    assert renamed.json()["section_id"] == second["id"]
    denied = await client.delete(f"/api/sections/{second['id']}", headers=admin)
    assert denied.status_code == 409
    cleared = await client.patch(url, headers=admin, json={"section_id": None})
    assert (cleared.json()["section_id"], cleared.json()["section_name"]) == (None, None)


@pytest.mark.asyncio
async def test_disabled_section_is_kept_but_not_assigned(client, admin) -> None:
    section = await create(client, admin, "Механічна")
    owner = await add_person(client, admin, "Бондар", section_id=section["id"])
    other = await add_person(client, admin, "Рибак")
    master = await add_person(client, admin, "Коваль", "master_1")
    await client.put(
        f"/api/sections/{section['id']}", headers=admin, json={"is_active": False}
    )
    kept = await client.patch(
        f"/api/users/{owner['id']}",
        headers=admin,
        json={"name": "Олег", "section_id": section["id"]},
    )
    assert kept.json()["section_name"] == "Механічна"
    for person, body in (
        (other, {"section_id": section["id"]}),
        (other, {"section_id": 999}),
        (master, {"led_section_ids": [section["id"]]}),
        (master, {"led_section_ids": [999]}),
    ):
        denied = await client.patch(f"/api/users/{person['id']}", headers=admin, json=body)
        assert denied.status_code == 422
        assert denied.json()["detail"] == "Оберіть дільницю зі списку."


@pytest.mark.asyncio
async def test_several_people_are_moved_at_once(client, admin) -> None:
    section = await create(client, admin, "Механічна")
    first = await add_person(client, admin, "Бондар")
    second = await add_person(client, admin, "Рибак", section_id=section["id"])
    master = await add_person(client, admin, "Коваль", "master_1")
    url = "/api/users/section"
    ids = [first["id"], second["id"]]
    for bad, code in (([first["id"], master["id"]], 422), ([first["id"], 999], 404)):
        denied = await client.put(
            url, headers=admin, json={"user_ids": bad, "section_id": section["id"]}
        )
        assert denied.status_code == code
    assert (await people_by_id(client, admin))[first["id"]]["section_id"] is None
    saved = await client.put(
        url, headers=admin, json={"user_ids": ids, "section_id": section["id"]}
    )
    assert saved.json() == {"changed": 1}
    listed = (await client.get("/api/sections", headers=admin)).json()
    assert listed[0]["people_count"] == 2


@pytest.mark.asyncio
async def test_master_leads_several_sections_from_both_pages(client, admin) -> None:
    first = await create(client, admin, "Механічна")
    second = await create(client, admin, "Складальна")
    ids = [first["id"], second["id"]]
    master = await add_person(client, admin, "Коваль", "master_1", led_section_ids=ids)
    assert master["is_master"] is True
    assert [row["name"] for row in master["led_sections"]] == ["Механічна", "Складальна"]
    helper = await add_person(client, admin, "Чумак", "master_2")
    # Друга сторінка: на дільниці стає двоє майстрів, потім лишається один.
    url = f"/api/sections/{first['id']}"
    both = await client.put(
        url, headers=admin, json={"master_ids": [master["id"], helper["id"]]}
    )
    assert [row["name"] for row in both.json()["masters"]] == ["Коваль", "Чумак"]
    one = await client.put(url, headers=admin, json={"master_ids": [helper["id"]]})
    assert [row["name"] for row in one.json()["masters"]] == ["Чумак"]
    people = await people_by_id(client, admin)
    assert [row["id"] for row in people[master["id"]]["led_sections"]] == [second["id"]]
    assert (await history(client, admin, master["id"]))[0] == (
        "led_sections",
        "Механічна, Складальна",
        "Складальна",
    )
    denied = await client.delete(url, headers=admin)
    assert denied.status_code == 409
    freed = await client.patch(
        f"/api/users/{helper['id']}", headers=admin, json={"led_section_ids": []}
    )
    assert freed.json()["led_sections"] == []
    assert (await client.delete(url, headers=admin)).status_code == 204
    assert (await client.delete(f"/api/users/{master['id']}", headers=admin)).status_code == 204
    listed = (await client.get("/api/sections", headers=admin)).json()
    assert [(row["name"], row["masters"]) for row in listed] == [("Складальна", [])]


@pytest.mark.asyncio
async def test_worker_and_master_fields_do_not_mix(client, admin) -> None:
    section = await create(client, admin, "Механічна")
    worker = await add_person(client, admin, "Бондар", section_id=section["id"])
    master = await add_person(client, admin, "Коваль", "master_1")
    checks = [
        client.patch(
            f"/api/users/{master['id']}", headers=admin, json={"section_id": section["id"]}
        ),
        client.patch(
            f"/api/users/{worker['id']}", headers=admin, json={"led_section_ids": [section["id"]]}
        ),
        client.put(
            f"/api/sections/{section['id']}", headers=admin, json={"master_ids": [worker["id"]]}
        ),
    ]
    assert [(await check).status_code for check in checks] == [422, 422, 422]


@pytest.mark.asyncio
async def test_role_change_drops_what_the_new_role_cannot_have(client, admin) -> None:
    section = await create(client, admin, "Механічна")
    person = await add_person(client, admin, "Бондар", section_id=section["id"])
    url = f"/api/users/{person['id']}"
    raised = await client.patch(url, headers=admin, json={"role_id": role_id_of("master_1")})
    assert (raised.json()["is_master"], raised.json()["section_id"]) == (True, None)
    await client.patch(url, headers=admin, json={"led_section_ids": [section["id"]]})
    # З майстра на іншого майстра дільниці лишаються.
    swapped = await client.patch(url, headers=admin, json={"role_id": role_id_of("master_2")})
    assert [row["id"] for row in swapped.json()["led_sections"]] == [section["id"]]
    lowered = await client.patch(url, headers=admin, json={"role_id": role_id_of("dispatcher")})
    assert (lowered.json()["is_master"], lowered.json()["led_sections"]) == (False, [])
    assert ("led_sections", "Механічна", None) in await history(client, admin, person["id"])


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("role", "allowed"),
    [("manager", True), ("deputy_manager", True), ("technologist", False), ("master_1", False)],
)
async def test_only_shop_managers_keep_sections(client, role, allowed) -> None:
    insert_user(surname="Роль", name="", phone="", role_id=role_id_of(role), employee_code="ROLE01")
    token = (await client.post("/api/auth/login", json={"employee_code": "ROLE01"})).json()["token"]
    headers = {"Authorization": f"Bearer {token}"}
    created = await client.post("/api/sections", headers=headers, json={"name": "Механічна"})
    listed = await client.get("/api/sections", headers=headers)
    bulk = await client.put(
        "/api/users/section", headers=headers, json={"user_ids": [1], "section_id": None}
    )
    codes = (created.status_code, listed.status_code, bulk.status_code)
    assert codes == ((201, 200, 200) if allowed else (403, 403, 403))


@pytest.mark.asyncio
@pytest.mark.parametrize("way", ["worker", "master"])
async def test_section_disabled_during_assignment_is_rejected(client, admin, way) -> None:
    section = await create(client, admin, "Механічна")
    if way == "worker":
        person = await add_person(client, admin, "Бондар")
        body = {"section_id": section["id"]}
    else:
        person = await add_person(client, admin, "Коваль", "master_1")
        body = {"led_section_ids": [section["id"]]}
    url = get_settings().alembic_database_url.replace("+psycopg", "", 1)
    with psycopg.connect(url) as other:
        other.execute("SELECT 1 FROM sections WHERE id = %s FOR UPDATE", (section["id"],))
        other.execute("UPDATE sections SET is_active = false WHERE id = %s", (section["id"],))
        request = asyncio.create_task(
            client.patch(f"/api/users/{person['id']}", headers=admin, json=body)
        )
        await asyncio.sleep(0.5)
        assert not request.done()
        other.commit()
        denied = await request
    assert denied.status_code == 422


@pytest.mark.asyncio
async def test_own_card_shows_profession_and_sections(client, admin) -> None:
    section = await create(client, admin, "Механічна")
    turner = await client.post("/api/professions", headers=admin, json={"name": "Токар"})
    worker = await add_person(
        client, admin, "Рибак", section_id=section["id"], profession_id=turner.json()["id"]
    )
    master = await add_person(
        client, admin, "Коваль", "master_1", led_section_ids=[section["id"]]
    )
    cards = []
    for person in (worker, master):
        login = await client.post(
            "/api/auth/login", json={"employee_code": person["employee_code"]}
        )
        headers = {"Authorization": f"Bearer {login.json()['token']}"}
        me = await client.get("/api/me", headers=headers)
        assert me.status_code == 200
        cards.append(me.json())
    assert (cards[0]["profession_name"], cards[0]["section_name"]) == ("Токар", "Механічна")
    assert [row["name"] for row in cards[1]["led_sections"]] == ["Механічна"]
