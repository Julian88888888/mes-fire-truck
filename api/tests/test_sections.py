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
    for body in (
        {},
        {"name": None},
        {"name": "  "},
        {"name": "Інша", "is_active": None},
        {"master_ids": []},
    ):
        assert (await client.put(url, headers=admin, json=body)).status_code == 422
    assert (await client.delete(url, headers=admin)).status_code == 204
    assert (await client.get("/api/sections", headers=admin)).json() == []


@pytest.mark.asyncio
async def test_person_moves_between_sections_with_history(client, admin) -> None:
    first = await create(client, admin, "Механічна")
    second = await create(client, admin, "Складальна")
    person = await add_person(client, admin, "Бондар", section_id=first["id"])
    assert (person["section_name"], person["is_master"]) == ("Механічна", False)
    assert await history(client, admin, person["id"]) == [
        ("section", None, "Механічна"),
        ("", None, None),
    ]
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
        (master, {"add_led_section_ids": [section["id"]]}),
        (master, {"add_led_section_ids": [999]}),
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
        url, headers=admin, json={"add_master_ids": [helper["id"]]}
    )
    assert [row["name"] for row in both.json()["masters"]] == ["Коваль", "Чумак"]
    one = await client.put(url, headers=admin, json={"remove_master_ids": [master["id"]]})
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
        f"/api/users/{helper['id']}",
        headers=admin,
        json={"remove_led_section_ids": [first["id"]]},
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
            f"/api/users/{worker['id']}",
            headers=admin,
            json={"add_led_section_ids": [section["id"]]},
        ),
        client.put(
            f"/api/sections/{section['id']}",
            headers=admin,
            json={"add_master_ids": [worker["id"]]},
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
    await client.patch(url, headers=admin, json={"add_led_section_ids": [section["id"]]})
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
async def test_only_shop_managers_keep_sections(client, admin, role, allowed) -> None:
    person = await add_person(client, admin, "Бондар")
    kept = await create(client, admin, "Складальна")
    insert_user(surname="Роль", name="", phone="", role_id=role_id_of(role), employee_code="ROLE01")
    token = (await client.post("/api/auth/login", json={"employee_code": "ROLE01"})).json()["token"]
    headers = {"Authorization": f"Bearer {token}"}
    created = await client.post("/api/sections", headers=headers, json={"name": "Механічна"})
    listed = await client.get("/api/sections", headers=headers)
    bulk = await client.put(
        "/api/users/section", headers=headers, json={"user_ids": [person["id"]], "section_id": None}
    )
    url = f"/api/sections/{kept['id']}"
    updated = await client.put(url, headers=headers, json={"is_active": False})
    deleted = await client.delete(url, headers=headers)
    codes = [row.status_code for row in (created, listed, bulk, updated, deleted)]
    assert codes == ([201, 200, 200, 200, 204] if allowed else [403] * 5)
    left = (await client.get("/api/sections", headers=admin)).json()
    assert [(row["name"], row["is_active"]) for row in left] == [
        ("Механічна" if allowed else "Складальна", True)
    ]


@pytest.mark.asyncio
@pytest.mark.parametrize("way", ["worker", "master"])
async def test_section_disabled_during_assignment_is_rejected(client, admin, way) -> None:
    section = await create(client, admin, "Механічна")
    if way == "worker":
        person = await add_person(client, admin, "Бондар")
        body = {"section_id": section["id"]}
    else:
        person = await add_person(client, admin, "Коваль", "master_1")
        body = {"add_led_section_ids": [section["id"]]}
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


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("method", "url", "body"),
    [
        ("GET", "/api/sections", None),
        ("POST", "/api/sections", {"name": "Складальна"}),
        ("PUT", "/api/sections/1", {"name": "Складальна"}),
        ("DELETE", "/api/sections/1", None),
        ("PUT", "/api/users/section", {"user_ids": [1], "section_id": 1}),
    ],
)
async def test_sections_need_a_token(client, admin, method, url, body) -> None:
    await create(client, admin, "Механічна")
    denied = await client.request(method, url, json=body)
    assert denied.status_code == 401
    listed = (await client.get("/api/sections", headers=admin)).json()
    assert [(row["name"], row["people_count"]) for row in listed] == [("Механічна", 0)]


@pytest.mark.asyncio
async def test_stale_card_keeps_a_section_given_by_a_colleague(client, admin) -> None:
    first, second, third = [
        await create(client, admin, name) for name in ("Механічна", "Складальна", "Токарна")
    ]
    master = await add_person(client, admin, "Коваль", "master_1", led_section_ids=[first["id"]])
    # Картку відкрито з однією дільницею; колега тим часом ставить майстра на другу.
    await client.put(
        f"/api/sections/{second['id']}", headers=admin, json={"add_master_ids": [master["id"]]}
    )
    saved = await client.patch(
        f"/api/users/{master['id']}",
        headers=admin,
        json={"add_led_section_ids": [third["id"]], "remove_led_section_ids": [first["id"]]},
    )
    assert saved.status_code == 200
    assert [row["name"] for row in saved.json()["led_sections"]] == ["Складальна", "Токарна"]
    assert (await history(client, admin, master["id"]))[0] == (
        "led_sections",
        "Механічна, Складальна",
        "Складальна, Токарна",
    )


@pytest.mark.asyncio
async def test_stale_section_form_keeps_a_master_added_by_a_colleague(client, admin) -> None:
    first, second, third = [
        await add_person(client, admin, surname, "master_1")
        for surname in ("Коваль", "Чумак", "Яремчук")
    ]
    section = await create(client, admin, "Механічна", master_ids=[first["id"]])
    # Форму відкрито з одним майстром; колега тим часом додає другого з його картки.
    await client.patch(
        f"/api/users/{second['id']}", headers=admin, json={"add_led_section_ids": [section["id"]]}
    )
    before = await history(client, admin, second["id"])
    saved = await client.put(
        f"/api/sections/{section['id']}",
        headers=admin,
        json={"add_master_ids": [third["id"]], "remove_master_ids": [first["id"]]},
    )
    assert saved.status_code == 200
    assert [row["name"] for row in saved.json()["masters"]] == ["Чумак", "Яремчук"]
    assert await history(client, admin, second["id"]) == before


@pytest.mark.asyncio
async def test_repeated_change_does_nothing_and_leaves_no_history(client, admin) -> None:
    led = await create(client, admin, "Механічна")
    other = await create(client, admin, "Складальна")
    master = await add_person(client, admin, "Коваль", "master_1", led_section_ids=[led["id"]])
    worker = await add_person(client, admin, "Бондар")
    gone = await add_person(client, admin, "Чумак", "master_1")
    assert (await client.delete(f"/api/users/{gone['id']}", headers=admin)).status_code == 204
    # Уже наявний зв’язок лишається чинним, хоч дільницю і майстра вимкнено.
    led_url, master_url = f"/api/sections/{led['id']}", f"/api/users/{master['id']}"
    await client.put(led_url, headers=admin, json={"is_active": False})
    await client.patch(master_url, headers=admin, json={"status": "disabled"})
    before = [await history(client, admin, row["id"]) for row in (master, worker)]
    for url, body in (
        (master_url, {"add_led_section_ids": [led["id"]]}),
        (master_url, {"remove_led_section_ids": [other["id"], 999]}),
        (f"/api/users/{worker['id']}", {"remove_led_section_ids": [led["id"]]}),
    ):
        assert (await client.patch(url, headers=admin, json=body)).status_code == 200
    for url, body in (
        (led_url, {"add_master_ids": [master["id"]]}),
        (f"/api/sections/{other['id']}", {"remove_master_ids": [master["id"], gone["id"]]}),
        (led_url, {"remove_master_ids": [worker["id"]]}),
    ):
        assert (await client.put(url, headers=admin, json=body)).status_code == 200
    assert [await history(client, admin, row["id"]) for row in (master, worker)] == before
    people = await people_by_id(client, admin)
    assert [row["id"] for row in people[master["id"]]["led_sections"]] == [led["id"]]


@pytest.mark.asyncio
async def test_bad_section_lists_are_rejected_and_change_nothing(client, admin) -> None:
    section = await create(client, admin, "Механічна")
    master = await add_person(client, admin, "Коваль", "master_1", led_section_ids=[section["id"]])
    user_url, section_url = f"/api/users/{master['id']}", f"/api/sections/{section['id']}"
    big = 2**31
    new_person = {"surname": "Рибак", "role_id": role_id_of("master_1")}
    for method, url, body in (
        ("PATCH", user_url, {"add_led_section_ids": None}),
        ("PATCH", user_url, {"remove_led_section_ids": None}),
        ("PATCH", user_url, {"name": "Олег", "add_led_section_ids": None}),
        ("PUT", section_url, {"add_master_ids": None}),
        ("PUT", section_url, {"remove_master_ids": None}),
        ("POST", "/api/sections", {"name": "Інша", "master_ids": None}),
        ("POST", "/api/users", {**new_person, "led_section_ids": None}),
        # Те саме водночас додати і прибрати не можна.
        (
            "PATCH",
            user_url,
            {"add_led_section_ids": [section["id"]], "remove_led_section_ids": [section["id"]]},
        ),
        (
            "PUT",
            section_url,
            {"add_master_ids": [master["id"]], "remove_master_ids": [master["id"]]},
        ),
        # Більше за integer у PostgreSQL.
        ("PATCH", user_url, {"add_led_section_ids": [big]}),
        ("PATCH", user_url, {"remove_led_section_ids": [big]}),
        ("PATCH", user_url, {"section_id": big}),
        ("PATCH", user_url, {"profession_id": big}),
        ("PUT", section_url, {"add_master_ids": [big]}),
        ("PUT", section_url, {"remove_master_ids": [big]}),
        ("POST", "/api/sections", {"name": "Інша", "master_ids": [big]}),
        ("POST", "/api/users", {**new_person, "led_section_ids": [big]}),
        ("POST", "/api/users", {**new_person, "section_id": big}),
        ("POST", "/api/users", {**new_person, "profession_id": big}),
        ("PUT", "/api/users/section", {"user_ids": [big], "section_id": None}),
        ("PUT", "/api/users/section", {"user_ids": [master["id"]], "section_id": big}),
        ("PUT", "/api/users/profession", {"user_ids": [master["id"]], "profession_id": big}),
        ("PUT", f"/api/sections/{big}", {"name": "Інша"}),
        ("DELETE", f"/api/sections/{big}", None),
    ):
        denied = await client.request(method, url, headers=admin, json=body)
        assert denied.status_code == 422, (method, url, body)
    people = await people_by_id(client, admin)
    assert len(people) == 2
    assert people[master["id"]] == master
    listed = (await client.get("/api/sections", headers=admin)).json()
    assert [(row["name"], len(row["masters"])) for row in listed] == [("Механічна", 1)]


@pytest.mark.asyncio
async def test_refusal_names_who_cannot_lead(client, admin) -> None:
    section = await create(client, admin, "Механічна")
    worker = await add_person(client, admin, "Бондар", name="Олег")
    retired = await add_person(client, admin, "Чумак", "master_1")
    good = await add_person(client, admin, "Коваль", "master_1")
    await client.patch(
        f"/api/users/{retired['id']}", headers=admin, json={"status": "disabled"}
    )
    denied = await client.put(
        f"/api/sections/{section['id']}",
        headers=admin,
        json={"add_master_ids": [worker["id"], retired["id"], good["id"]]},
    )
    assert denied.status_code == 422
    assert denied.json()["detail"] == (
        "Керувати дільницею може лише активний майстер. Перевірте: Бондар Олег, Чумак."
    )
    assert (await client.get("/api/sections", headers=admin)).json()[0]["masters"] == []


async def run_while_person_is_locked(person_id: int, *calls) -> list:
    """Усі запити доходять до рядка людини і чекають на нього, тож справді йдуть паралельно."""
    url = get_settings().alembic_database_url.replace("+psycopg", "", 1)
    with psycopg.connect(url) as other:
        other.execute("SELECT 1 FROM users WHERE id = %s FOR UPDATE", (person_id,))
        requests = [asyncio.create_task(call) for call in calls]
        await asyncio.sleep(0.5)
        waiting = [not request.done() for request in requests]
        other.commit()
        answers = await asyncio.gather(*requests)
    assert waiting == [True] * len(calls)
    return answers


@pytest.mark.asyncio
async def test_parallel_removal_from_two_sections_keeps_history_consistent(client, admin) -> None:
    first = await create(client, admin, "Механічна")
    second = await create(client, admin, "Складальна")
    ids = [first["id"], second["id"]]
    master = await add_person(client, admin, "Коваль", "master_1", led_section_ids=ids)
    answers = await run_while_person_is_locked(
        master["id"],
        *(
            client.put(
                f"/api/sections/{section_id}",
                headers=admin,
                json={"remove_master_ids": [master["id"]]},
            )
            for section_id in ids
        ),
    )
    assert [answer.status_code for answer in answers] == [200, 200]
    assert (await people_by_id(client, admin))[master["id"]]["led_sections"] == []
    events = [row for row in await history(client, admin, master["id"]) if row[0] == "led_sections"]
    both = "Механічна, Складальна"
    # Хто перший, не важливо, але друга подія починається там, де закінчилась перша.
    assert events in [
        [("led_sections", left, None), ("led_sections", both, left), ("led_sections", None, both)]
        for left in ("Механічна", "Складальна")
    ]


@pytest.mark.asyncio
async def test_removal_during_a_role_change_is_recorded_once(client, admin) -> None:
    section = await create(client, admin, "Механічна")
    master = await add_person(client, admin, "Коваль", "master_1", led_section_ids=[section["id"]])
    answers = await run_while_person_is_locked(
        master["id"],
        client.put(
            f"/api/sections/{section['id']}",
            headers=admin,
            json={"remove_master_ids": [master["id"]]},
        ),
        client.patch(
            f"/api/users/{master['id']}",
            headers=admin,
            json={"role_id": role_id_of("dispatcher")},
        ),
    )
    assert [answer.status_code for answer in answers] == [200, 200]
    person = (await people_by_id(client, admin))[master["id"]]
    assert (person["is_master"], person["led_sections"]) == (False, [])
    events = [row for row in await history(client, admin, master["id"]) if row[0] == "led_sections"]
    assert events == [("led_sections", "Механічна", None), ("led_sections", None, "Механічна")]
