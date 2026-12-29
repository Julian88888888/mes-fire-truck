"""Брак не зупиняє роботу: придатні йдуть далі, а брак ділить на партії лише майстер."""

import psycopg
import pytest
from tests.helpers import insert_user, role_id_of
from tests.test_orders import _db_url, login, take_step
from tests.test_performer import queue
from tests.test_step_time import at, launch, post
from tests.test_stops import mechanic
from tests.test_timesheet import worker

__all__ = ["at"]
pytestmark = pytest.mark.shop_hours
ROUTE = (("Токарна", "10"), ("Балансування", "10"))


async def person_of(client, role: str, code: str, phone: str) -> dict:
    insert_user(
        surname="Майстер", name="", phone=phone, role_id=role_id_of(role), employee_code=code
    )
    return await login(client, code)


async def master(client) -> dict:
    return await person_of(client, "master_1", "MAST91", "+380501110091")


async def scraps(client, headers) -> list[dict]:
    response = await client.get("/api/scraps", headers=headers)
    assert response.status_code == 200, response.text
    return response.json()


async def decide(client, headers, scrap: dict, **body):
    return await client.post(f"/api/scraps/{scrap['id']}/decide", headers=headers, json=body)


async def reopen(client, headers, scrap: dict):
    return await client.post(f"/api/scraps/{scrap['id']}/reopen", headers=headers)


async def order_of(client, admin, order: dict) -> dict:
    response = await client.get(f"/api/orders/{order['id']}", headers=admin)
    assert response.status_code == 200, response.text
    return response.json()


async def find(client, admin, number: str) -> dict:
    page = (await client.get("/api/orders?status=all&drafts=true&limit=200", headers=admin)).json()
    return next(row for row in page["items"] if row["number"] == number)


async def done(client, headers, step: dict, good: int, scrap: int = 0, note: str = "") -> dict:
    response = await post(
        client, headers, step["id"], "finish", qty_good=good, qty_scrap=scrap, scrap_note=note
    )
    assert response.status_code == 200, response.text
    return response.json()


async def start_order(client, admin, number: int, **more) -> tuple[dict, dict]:
    """Наряд на 10 шт, перша операція в роботі у людини, яка вміє обидві."""
    person = await worker(client, admin, "Бойко", number, ("Токарна", "Балансування"))
    mine = await login(client, person["employee_code"])
    order = await launch(client, admin, ROUTE, quantity=10, **more)
    await take_step(client, mine, order["steps"][0]["id"])
    return mine, order


async def test_worker_reports_scrap_and_goes_on(client, admin, at) -> None:
    mine, order = await start_order(client, admin, 61)
    step = order["steps"][0]
    assert (await post(client, mine, step["id"], "scrap", qty=11, reason="Розмір")).status_code == 422
    assert (await post(client, mine, step["id"], "scrap", qty=0, reason="Розмір")).status_code == 422
    assert (await post(client, mine, step["id"], "scrap", qty=1, reason="  ")).status_code == 422
    assert (await post(client, mine, step["id"], "scrap", qty=2, reason="Розмір")).status_code == 204
    assert (await post(client, mine, step["id"], "scrap", qty=1, reason="Матеріал")).status_code == 204
    assert (await queue(client, mine))["now"]["scrap_recorded"] == 3
    # Не більше, ніж лишилося.
    assert (await post(client, mine, step["id"], "scrap", qty=8, reason="Розмір")).status_code == 422

    refused = await post(client, mine, step["id"], "finish", qty_good=10, qty_scrap=0)
    assert (refused.status_code, refused.json()["detail"]) == (
        422,
        "На операцію вже записано 3 шт браку.",
    )
    closed = await done(client, mine, step, 7, 3)
    assert closed["steps"][0]["scrap_note"] == "Розмір, Матеріал"
    assert (closed["steps"][0]["qty_scrap"], closed["steps"][1]["qty_in"]) == (3, 7)
    assert closed["qty_scrap"] == 3


async def test_only_the_worker_of_the_step_reports_scrap(client, admin, at) -> None:
    _mine, order = await start_order(client, admin, 62)
    other = await worker(client, admin, "Рой", 63, ("Токарна",))
    step_id = order["steps"][0]["id"]
    theirs = await login(client, other["employee_code"])
    assert (await post(client, theirs, step_id, "scrap", qty=1, reason="Розмір")).status_code == 403
    assert (await post(client, admin, step_id, "scrap", qty=1, reason="Розмір")).status_code == 403


async def test_all_scrap_closes_the_step(client, admin, at) -> None:
    mine, order = await start_order(client, admin, 64)
    step_id = order["steps"][0]["id"]
    assert (await post(client, mine, step_id, "scrap", qty=10, reason="Матеріал")).status_code == 204
    after = await order_of(client, admin, order)
    assert after["status"] == "done"
    assert [row["status"] for row in after["steps"]] == ["done", "skipped"]
    assert (after["steps"][0]["qty_good"], after["steps"][0]["qty_scrap"]) == (0, 10)
    # Наряд закрито, але деталей ще не вистачає.
    assert (after["family"]["waiting"], after["family"]["complete"]) == (10, False)


async def test_mechanic_and_managers_only_look(client, admin, at) -> None:
    mine, order = await start_order(client, admin, 65)
    await post(client, mine, order["steps"][0]["id"], "scrap", qty=2, reason="Розмір")
    for headers in (
        await mechanic(client),
        admin,
        await person_of(client, "manager", "MNGR92", "+380501110092"),
        await person_of(client, "dispatcher", "DISP93", "+380501110093"),
    ):
        [row] = await scraps(client, headers)
        assert (row["order_number"], row["operation_name"], row["qty"], row["reason"]) == (
            order["number"],
            "Токарна",
            2,
            "Розмір",
        )
        assert row["who"].startswith("Бойко")
        assert (await decide(client, headers, row, writeoff=2)).status_code == 403
        assert (await reopen(client, headers, row)).status_code == 403
    assert (await client.get("/api/scraps", headers=mine)).status_code == 403


async def test_master_splits_scrap_into_batches(client, admin, at) -> None:
    mine, order = await start_order(client, admin, 66, hot=True, project="Б-7", material="Ст45")
    first, second = order["steps"]
    await done(client, mine, first, 10)
    await take_step(client, mine, second["id"])
    await post(client, mine, second["id"], "scrap", qty=5, reason="Розмір")
    chief = await master(client)
    [row] = await scraps(client, chief)
    assert [step["step_no"] for step in row["steps"]] == [1, 2]

    wrong = await decide(client, chief, row, rework=2, replace=1, writeoff=1, rework_step_no=2)
    assert (wrong.status_code, wrong.json()["detail"]) == (
        422,
        "Разом має бути 5 шт, як записано в браку.",
    )
    for step_no in (None, 3):
        bad = await decide(client, chief, row, rework=5, rework_step_no=step_no)
        assert bad.status_code == 422
    good = await decide(client, chief, row, rework=2, replace=2, writeoff=1, rework_step_no=2)
    assert good.status_code == 204, good.text
    again = await decide(client, chief, row, writeoff=5)
    assert (again.status_code, again.json()["detail"]) == (422, "Рішення щодо цього браку вже є.")

    rework = await find(client, admin, f"{order['number']}/П1")
    replace = await find(client, admin, f"{order['number']}/З1")
    assert [step["step_no"] for step in rework["steps"]] == [2]
    assert [step["step_no"] for step in replace["steps"]] == [1, 2]
    for batch, kind in ((rework, "rework"), (replace, "replace")):
        assert (batch["quantity"], batch["status"], batch["hot"]) == (2, "in_progress", True)
        assert (batch["project"], batch["material"]) == ("Б-7", "Ст45")
        assert (batch["parent_id"], batch["batch_kind"]) == (order["id"], kind)
        assert batch["family"] is None

    main = await find(client, admin, order["number"])
    assert main["family"] == {
        "ordered": 10,
        "ready": 0,
        "in_work": 9,
        "written_off": 1,
        "waiting": 0,
        "cancelled": 0,
        "batches": [rework["number"], replace["number"]],
        "complete": False,
    }
    # Кожна партія закривається сама, родина — коли закрито всі.
    await done(client, mine, second, 5, 5)
    main = await order_of(client, admin, order)
    assert (main["status"], main["qty_finished"], main["family"]["complete"]) == ("done", 5, False)
    for step in (*rework["steps"], *replace["steps"]):
        await take_step(client, admin, step["id"])
        await done(client, admin, step, 2)
    family = (await order_of(client, admin, order))["family"]
    assert (family["ready"], family["in_work"], family["complete"]) == (9, 0, True)


async def test_scrap_of_a_batch_keeps_the_same_family(client, admin, at) -> None:
    mine, order = await start_order(client, admin, 67)
    await done(client, admin, order["steps"][0], 7, 3, "Розмір")
    chief = await master(client)
    [row] = await scraps(client, chief)
    assert (await decide(client, chief, row, rework=3, rework_step_no=1)).status_code == 204
    batch = await find(client, admin, f"{order['number']}/П1")
    await take_step(client, admin, batch["steps"][0]["id"])
    await done(client, mine, batch["steps"][0], 2, 1, "Поверхня")
    row = next(item for item in await scraps(client, chief) if item["decided_at"] is None)
    assert row["order_number"] == batch["number"]
    assert (await decide(client, chief, row, rework=1, rework_step_no=1)).status_code == 204
    second = await find(client, admin, f"{order['number']}/П2")
    assert second["parent_id"] == order["id"]


async def test_replacement_is_really_cut(client, admin, at) -> None:
    """У головному наряді різання закривається само, а для заміни потрібна нова заготовка."""
    await worker(client, admin, "Різак", 68, ("Пило-відрізна",))
    person = await worker(client, admin, "Бойко", 69, ("Балансування",))
    mine = await login(client, person["employee_code"])
    order = await launch(
        client, admin, (("Пило-відрізна", "5"), ("Балансування", "10")), quantity=4
    )
    assert order["steps"][0]["status"] == "done"
    await take_step(client, mine, order["steps"][1]["id"])
    await done(client, mine, order["steps"][1], 3, 1, "Розмір")
    chief = await master(client)
    [row] = await scraps(client, chief)
    assert (await decide(client, chief, row, replace=1)).status_code == 204
    batch = await find(client, admin, f"{order['number']}/З1")
    assert [step["status"] for step in batch["steps"]] == ["assigned", "waiting"]


async def test_decision_can_be_taken_back_until_a_batch_starts(client, admin, at) -> None:
    mine, order = await start_order(client, admin, 70)
    await done(client, mine, order["steps"][0], 8, 2, "Розмір")
    chief = await master(client)
    [row] = await scraps(client, chief)
    assert (await reopen(client, chief, row)).status_code == 422
    assert (await decide(client, chief, row, rework=2, rework_step_no=1)).status_code == 204
    [row] = await scraps(client, chief)
    assert (row["can_reopen"], row["batches"]) == (True, [f"{order['number']}/П1"])
    assert await scraps(client, await mechanic(client)) == []
    assert (await reopen(client, chief, row)).status_code == 204
    [row] = await scraps(client, chief)
    assert (row["decided_at"], row["rework"], row["batches"]) == (None, 0, [])
    assert (await order_of(client, admin, order))["family"]["batches"] == []

    assert (await decide(client, chief, row, rework=2, rework_step_no=1)).status_code == 204
    batch = await find(client, admin, f"{order['number']}/П1")
    await take_step(client, admin, batch["steps"][0]["id"])
    [row] = await scraps(client, chief)
    assert row["can_reopen"] is False
    assert (await reopen(client, chief, row)).status_code == 422


async def test_decided_scrap_is_not_corrected(client, admin, at) -> None:
    mine, order = await start_order(client, admin, 71)
    step = order["steps"][0]
    await done(client, mine, step, 6, 4, "Розмір")

    async def correct(good: int, scrap: int, note: str = ""):
        return await client.patch(
            f"/api/order-steps/{step['id']}/quantities",
            headers=admin,
            json={"qty_good": good, "qty_scrap": scrap, "scrap_note": note},
        )

    chief = await master(client)
    assert (await correct(7, 3, "Розмір")).status_code == 200
    [row] = await scraps(client, chief)
    assert row["qty"] == 3
    assert (await decide(client, chief, row, writeoff=3)).status_code == 204
    refused = await correct(10, 0)
    assert refused.status_code == 422
    assert "рішення майстра" in refused.json()["detail"]
    # Додатковий брак чекає на своє рішення.
    assert (await correct(5, 5, "Матеріал")).status_code == 200
    waiting = [item for item in await scraps(client, chief) if item["decided_at"] is None]
    assert [(item["qty"], item["reason"]) for item in waiting] == [(2, "Матеріал")]


async def test_undo_takes_the_scrap_back(client, admin) -> None:
    mine, order = await start_order(client, admin, 72)
    step = order["steps"][0]
    await post(client, mine, step["id"], "scrap", qty=1, reason="Розмір")
    await done(client, admin, step, 7, 3, "Матеріал")
    chief = await master(client)
    assert sorted(row["qty"] for row in await scraps(client, chief)) == [1, 2]
    undone = await client.post("/api/operator/undo", headers=admin)
    assert undone.status_code in {200, 204}, undone.text
    assert [row["qty"] for row in await scraps(client, chief)] == [1]
    assert (await queue(client, mine))["now"]["scrap_recorded"] == 1


async def test_split_order_is_not_deleted(client, admin, at) -> None:
    mine, order = await start_order(client, admin, 73)
    await done(client, mine, order["steps"][0], 9, 1, "Розмір")
    chief = await master(client)
    [row] = await scraps(client, chief)
    assert (await decide(client, chief, row, rework=1, rework_step_no=1)).status_code == 204
    batch = await find(client, admin, f"{order['number']}/П1")
    for target in (order, batch):
        response = await client.delete(f"/api/orders/{target['id']}", headers=admin)
        assert response.status_code == 422


async def test_history_tells_about_scrap_and_the_decision(client, admin, at) -> None:
    mine, order = await start_order(client, admin, 74)
    await post(client, mine, order["steps"][0]["id"], "scrap", qty=2, reason="Розмір")
    chief = await master(client)
    [row] = await scraps(client, chief)
    await decide(client, chief, row, writeoff=2)
    history = (await client.get("/api/accounting/history", headers=admin)).json()
    details = {item["title"]: item["detail"] for item in history}
    assert "операція 1 · 2 шт · Розмір" in details["Брак записано"]
    assert "операція 1 · списати 2 шт" in details["Рішення щодо браку"]


async def set_status(client, admin, order: dict, status: str):
    return await client.patch(f"/api/orders/{order['id']}", headers=admin, json={"status": status})


def parts(family: dict) -> dict[str, int]:
    """Кожна замовлена деталь має бути десь одна."""
    places = ("ready", "in_work", "written_off", "waiting", "cancelled")
    assert sum(family[name] for name in places) == family["ordered"]
    return {name: family[name] for name in places if family[name]}


@pytest.mark.parametrize(
    ("route", "cut"),
    [
        (("Пило-відрізна", "Зачищення", "Балансування"), True),
        (("Токарна з ЧПК", "Слюсарна"), False),
        (("Зварювання", "Токарна"), False),
        (("Зварювання", "Слюсарна"), False),
    ],
)
async def test_rework_from_the_middle_goes_to_the_same_person(client, admin, at, route, cut) -> None:
    person = await worker(client, admin, "Бойко", 75, route)
    mine = await login(client, person["employee_code"])
    order = await launch(client, admin, [(name, "10") for name in route], quantity=4)
    step = order["steps"][1]
    if not cut:
        await take_step(client, mine, order["steps"][0]["id"])
        order = await done(client, mine, order["steps"][0], 4)
        step = order["steps"][1]
    if step["status"] == "done":
        # Зачищення після різання закрилося само, тож брак знайшли на наступній.
        await take_step(client, mine, order["steps"][2]["id"])
        await done(client, mine, order["steps"][2], 3, 1, "Розмір")
    else:
        await take_step(client, mine, step["id"])
        await done(client, mine, step, 3, 1, "Розмір")
    chief = await master(client)
    [row] = await scraps(client, chief)
    assert (await decide(client, chief, row, rework=1, rework_step_no=2)).status_code == 204
    batch = await find(client, admin, f"{order['number']}/П1")
    assert (batch["status"], batch["dispatch_note"]) == ("in_progress", "")
    assert {item["assignee_id"] for item in batch["steps"]} == {person["id"]}
    # Скасування дії теж має знати попередні операції, інакше людину знімуть.
    assert (await set_status(client, admin, batch, "paused")).status_code == 200
    await client.post("/api/operator/undo", headers=admin)
    batch = await find(client, admin, batch["number"])
    assert {item["assignee_id"] for item in batch["steps"]} == {person["id"]}
    # Операції головного наряду лише для розподілу, у партії їх немає.
    assert [item["step_no"] for item in batch["steps"]] == [
        item["step_no"] for item in order["steps"][1:]
    ]


async def test_batch_without_a_person_can_be_cancelled(client, admin, at) -> None:
    mine, order = await start_order(client, admin, 76)
    await done(client, mine, order["steps"][0], 8, 2, "Розмір")
    people = (await client.get("/api/users", headers=admin)).json()
    person = next(row for row in people if row["employee_code"] == "EXEC76")
    catalog = (await client.get("/api/operations?active=all", headers=admin)).json()
    balance = next(row["id"] for row in catalog if row["name"] == "Балансування")
    saved = await client.put(
        f"/api/users/{person['id']}/operations", headers=admin, json=[{"operation_id": balance}]
    )
    assert saved.status_code == 200, saved.text
    chief = await master(client)
    [row] = await scraps(client, chief)
    assert (await decide(client, chief, row, rework=2, rework_step_no=1)).status_code == 204
    batch = await find(client, admin, f"{order['number']}/П1")
    assert batch["status"] == "draft"
    assert "Нерозподілено" in batch["dispatch_note"]
    queued = await client.get(f"/api/operator/queue?executor_id={person['id']}", headers=admin)
    assert batch["number"] in {item["order_number"] for item in queued.json()["rows"]}
    cancelled = await set_status(client, admin, batch, "cancelled")
    assert cancelled.status_code == 200, cancelled.text
    [row] = await scraps(client, chief)
    assert (row["qty"], row["decided_at"], row["returned_from"]) == (2, None, batch["number"])
    assert parts((await order_of(client, admin, order))["family"]) == {"in_work": 8, "waiting": 2}


async def test_released_batch_counts_as_started(client, admin, at) -> None:
    mine, order = await start_order(client, admin, 77)
    await done(client, mine, order["steps"][0], 8, 2, "Розмір")
    chief = await master(client)
    [row] = await scraps(client, chief)
    assert (await decide(client, chief, row, rework=2, rework_step_no=1)).status_code == 204
    batch = await find(client, admin, f"{order['number']}/П1")
    # Пауза ще не означає, що партію почали.
    assert (await set_status(client, admin, batch, "paused")).status_code == 200
    assert (await set_status(client, admin, batch, "in_progress")).status_code == 200
    assert (await scraps(client, chief))[0]["can_reopen"] is True
    step_id = batch["steps"][0]["id"]
    await take_step(client, admin, step_id)
    await at(28, 11)
    released = await client.post(f"/api/order-steps/{step_id}/release", headers=admin)
    assert released.status_code == 200, released.text
    [row] = await scraps(client, chief)
    assert row["can_reopen"] is False
    assert (await reopen(client, chief, row)).status_code == 422


async def test_released_step_does_not_count_its_scrap_twice(client, admin, at) -> None:
    mine, order = await start_order(client, admin, 78)
    step_id = order["steps"][0]["id"]
    await post(client, mine, step_id, "scrap", qty=3, reason="Розмір")
    expected = {"in_work": 7, "waiting": 3}
    assert parts((await order_of(client, admin, order))["family"]) == expected
    released = await client.post(f"/api/order-steps/{step_id}/release", headers=admin)
    assert released.status_code == 200, released.text
    assert parts((await order_of(client, admin, order))["family"]) == expected


async def test_cancelled_batch_returns_its_parts_to_the_master(client, admin, at) -> None:
    mine, order = await start_order(client, admin, 79)
    await done(client, mine, order["steps"][0], 4, 6, "Розмір")
    chief = await master(client)
    [row] = await scraps(client, chief)
    body = {"rework": 3, "replace": 2, "writeoff": 1, "rework_step_no": 1}
    assert (await decide(client, chief, row, **body)).status_code == 204
    batch = await find(client, admin, f"{order['number']}/П1")
    await take_step(client, admin, batch["steps"][0]["id"])
    # Одна деталь партії теж брак: вона вже чекає сама, повертаються лише дві інші.
    await done(client, admin, batch["steps"][0], 2, 1, "Поверхня")
    assert (await set_status(client, admin, batch, "cancelled")).status_code == 200

    family = (await order_of(client, admin, order))["family"]
    assert parts(family) == {"in_work": 6, "written_off": 1, "waiting": 3}
    assert (family["batches"], family["complete"]) == ([f"{order['number']}/З1"], False)
    waiting = {item["reason"]: item for item in await scraps(client, chief) if not item["decided_at"]}
    assert {name: item["qty"] for name, item in waiting.items()} == {"Розмір": 2, "Поверхня": 1}
    assert waiting["Розмір"]["order_number"] == order["number"]
    assert waiting["Розмір"]["returned_from"] == batch["number"]
    assert waiting["Поверхня"]["returned_from"] is None
    for item in waiting.values():
        assert (await decide(client, chief, item, writeoff=item["qty"])).status_code == 204
    family = (await order_of(client, admin, order))["family"]
    assert parts(family) == {"in_work": 6, "written_off": 4}
    history = (await client.get("/api/accounting/history", headers=admin)).json()
    [event] = [item for item in history if item["action"] == "order_scrap_returned"]
    assert f"{batch['number']} · 2 шт" in event["detail"]


async def test_cancelled_main_order_is_not_complete(client, admin, at) -> None:
    mine, order = await start_order(client, admin, 80)
    await done(client, mine, order["steps"][0], 7, 3, "Розмір")
    chief = await master(client)
    [row] = await scraps(client, chief)
    assert (await decide(client, chief, row, rework=3, rework_step_no=1)).status_code == 204
    assert (await set_status(client, admin, order, "cancelled")).status_code == 200
    family = (await order_of(client, admin, order))["family"]
    assert parts(family) == {"in_work": 3, "cancelled": 7}
    # Рішення видно, та скасовувати його нікуди: головного наряду вже немає.
    [row] = await scraps(client, chief)
    assert row["can_reopen"] is False
    assert (await reopen(client, chief, row)).status_code == 422
    batch = await find(client, admin, f"{order['number']}/П1")
    assert (await set_status(client, admin, batch, "cancelled")).status_code == 200
    family = (await order_of(client, admin, order))["family"]
    assert parts(family) == {"cancelled": 10}
    assert family["complete"] is False
    assert await scraps(client, chief) == []


async def test_scrap_belongs_to_the_one_who_made_it(client, admin, at) -> None:
    mine, order = await start_order(client, admin, 81)
    other = await worker(client, admin, "Новий", 82, ("Токарна",))
    step = order["steps"][0]
    await post(client, mine, step["id"], "scrap", qty=3, reason="Розмір")
    released = await client.post(f"/api/order-steps/{step['id']}/release", headers=admin)
    assert released.status_code == 200, released.text
    moved = await client.post(
        f"/api/order-steps/{step['id']}/handoff",
        headers=admin,
        json={"from_user_id": step["assignee_id"], "to_user_id": other["id"]},
    )
    assert moved.status_code == 200, moved.text
    [row] = await scraps(client, await master(client))
    assert row["worker"].startswith("Бойко")


async def test_old_decision_stays_while_it_can_be_taken_back(client, admin, at) -> None:
    mine, order = await start_order(client, admin, 83)
    step_id = order["steps"][0]["id"]
    await post(client, mine, step_id, "scrap", qty=2, reason="Розмір")
    await post(client, mine, step_id, "scrap", qty=1, reason="Матеріал")
    chief = await master(client)
    rows = {row["qty"]: row for row in await scraps(client, chief)}
    assert (await decide(client, chief, rows[2], rework=2, rework_step_no=1)).status_code == 204
    assert (await decide(client, chief, rows[1], writeoff=1)).status_code == 204
    assert len(await scraps(client, chief)) == 2
    with psycopg.connect(_db_url(), autocommit=True) as connection:
        connection.execute("UPDATE order_scraps SET decided_at = decided_at - interval '5 days'")
    # Просте списання за кілька днів стає остаточним, а партію ще не почали.
    [row] = await scraps(client, chief)
    assert (row["qty"], row["can_reopen"]) == (2, True)
    assert (await reopen(client, chief, rows[1])).status_code == 422
    assert (await reopen(client, chief, row)).status_code == 204


async def test_correction_keeps_every_reason(client, admin, at) -> None:
    mine, order = await start_order(client, admin, 84)
    step = order["steps"][0]
    await post(client, mine, step["id"], "scrap", qty=2, reason="Розмір")
    await post(client, mine, step["id"], "scrap", qty=1, reason="Матеріал")
    await done(client, mine, step, 7, 3)
    fixed = await client.patch(
        f"/api/order-steps/{step['id']}/quantities",
        headers=admin,
        json={"qty_good": 6, "qty_scrap": 4, "scrap_note": "Поверхня"},
    )
    assert fixed.status_code == 200, fixed.text
    assert fixed.json()["steps"][0]["scrap_note"] == "Розмір, Матеріал, Поверхня"


async def test_undo_does_not_reach_past_a_batch_or_a_decision(client, admin) -> None:
    mine, order = await start_order(client, admin, 85)
    await done(client, mine, order["steps"][0], 8, 2, "Розмір")
    other = await launch(client, admin, code="ST-02")
    chief = await master(client)
    [row] = await scraps(client, chief)

    async def paused_and_nothing_to_undo(headers) -> None:
        refused = await client.post("/api/operator/undo", headers=headers)
        assert refused.status_code == 422, refused.text
        assert (await order_of(client, admin, other))["status"] == "paused"

    assert (await set_status(client, chief, other, "paused")).status_code == 200
    assert (await decide(client, chief, row, rework=2, rework_step_no=1)).status_code == 204
    await paused_and_nothing_to_undo(chief)
    assert (await set_status(client, admin, other, "in_progress")).status_code == 200
    assert (await set_status(client, admin, other, "paused")).status_code == 200
    batch = await find(client, admin, f"{order['number']}/П1")
    assert (await set_status(client, admin, batch, "cancelled")).status_code == 200
    await paused_and_nothing_to_undo(admin)


async def test_reason_is_changed_or_refused(client, admin, at) -> None:
    mine, order = await start_order(client, admin, 86)
    step = order["steps"][0]
    await done(client, mine, step, 8, 2, "Розмір")

    async def correct(good: int, scrap: int, note: str):
        return await client.patch(
            f"/api/order-steps/{step['id']}/quantities",
            headers=admin,
            json={"qty_good": good, "qty_scrap": scrap, "scrap_note": note},
        )

    assert (await correct(8, 2, "Матеріал")).json()["steps"][0]["scrap_note"] == "Матеріал"
    assert (await correct(7, 3, "Розмір")).status_code == 200
    # Два записи з різними причинами: котрий міняти, невідомо.
    refused = await correct(7, 3, "Поверхня")
    assert (refused.status_code, "Причину тут не змінити" in refused.json()["detail"]) == (422, True)
    # Меншає — причина не потрібна, більшає — потрібна.
    assert (await correct(8, 2, "")).json()["steps"][0]["scrap_note"] == "Матеріал"
    assert (await correct(7, 3, "")).status_code == 422
    chief = await master(client)
    [row] = await scraps(client, chief)
    assert (await decide(client, chief, row, writeoff=2)).status_code == 204
    assert (await correct(8, 2, "Розмір")).status_code == 422
