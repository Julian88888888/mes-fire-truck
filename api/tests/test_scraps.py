"""Брак не зупиняє роботу: придатні йдуть далі, а брак ділить на партії лише майстер."""

import pytest
from tests.helpers import insert_user, role_id_of
from tests.test_orders import login, take_step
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
    page = (await client.get("/api/orders?status=all&limit=200", headers=admin)).json()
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
