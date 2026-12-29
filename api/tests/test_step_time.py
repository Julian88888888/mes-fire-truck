"""Час операції лише в робочі години, зупинки та розклад кожної хвилини за видами."""

from datetime import datetime

import pytest
from app.clock import SHOP_TZ
from app.db import Session
from app.presence import sync_presence
from app.stepclock import settle_clocks
from tests.helpers import insert_user, role_id_of
from tests.test_orders import login, make_part, take_step
from tests.test_timesheet import absent, step_of, worker

pytestmark = pytest.mark.shop_hours
MONDAY = "2026-12-28"


@pytest.fixture
def at(monkeypatch):
    """Єдиний годинник: `await at(29, 8)` — вівторок, 8:00, і фонове оновлення."""
    now = {"value": datetime(2026, 12, 28, 9, 0, tzinfo=SHOP_TZ)}
    monkeypatch.setattr("app.clock.now", lambda: now["value"])

    async def move(day: int, hour: int, minute: int = 0) -> None:
        now["value"] = datetime(2026, 12, day, hour, minute, tzinfo=SHOP_TZ)
        async with Session() as session:
            await sync_presence(session)
            await settle_clocks(session)
            await session.commit()

    return move


async def launch(client, admin, steps=(("Балансування", "60"),), code="ST-01", **more) -> dict:
    part = await make_part(client, admin, code, "Вал", list(steps))
    created = await client.post(
        "/api/orders",
        headers=admin,
        json={"items": [{"part_id": part["id"], "quantity": 1, **more}]},
    )
    assert created.status_code == 201, created.text
    return created.json()[0]


async def spent(client, admin, order) -> int:
    return (await step_of(client, admin, order))["spent_minutes"]


async def post(client, headers, step_id: int, action: str, **body):
    return await client.post(
        f"/api/order-steps/{step_id}/{action}", headers=headers, json=body or None
    )


async def finish(client, headers, step: dict):
    return await post(client, headers, step["id"], "finish", qty_good=1, qty_scrap=0)


async def order_time(client, admin, order) -> dict:
    response = await client.get(f"/api/orders/{order['id']}/time", headers=admin)
    assert response.status_code == 200, response.text
    return response.json()


async def live(client, admin, order) -> dict:
    response = await client.get("/api/orders/live", headers=admin)
    assert response.status_code == 200, response.text
    return next(row for row in response.json() if row["order_id"] == order["id"])


def kinds(total: dict) -> dict[str, int]:
    names = ("work", "queue", "idle", "break", "off")
    return {name: total[f"{name}_minutes"] for name in names if total[f"{name}_minutes"]}


async def test_night_does_not_count(client, admin, at) -> None:
    await worker(client, admin, "Бойко", 21)
    order = await launch(client, admin)
    await at(28, 16)
    await take_step(client, admin, order["steps"][0]["id"])
    await at(29, 9)
    closed = await finish(client, admin, order["steps"][0])
    assert closed.status_code == 200, closed.text
    assert closed.json()["steps"][0]["spent_minutes"] == 120


async def test_lunch_stops_the_clock_and_it_goes_on_by_itself(client, admin, at) -> None:
    await worker(client, admin, "Бойко", 22)
    order = await launch(client, admin)
    await at(28, 11, 30)
    await take_step(client, admin, order["steps"][0]["id"])
    await at(28, 12, 20)
    step = await step_of(client, admin, order)
    assert step["spent_minutes"] == 30
    # Лічильник сам піде о 13:00 за Києвом, навіть якщо сервер тоді мовчатиме.
    assert datetime.fromisoformat(step["clock_started_at"]) == datetime(
        2026, 12, 28, 13, tzinfo=SHOP_TZ
    )
    await at(28, 14)
    closed = await finish(client, admin, order["steps"][0])
    assert closed.json()["steps"][0]["spent_minutes"] == 90


async def test_evening_counts_only_when_approved(client, admin, at) -> None:
    person = await worker(client, admin, "Бойко", 23)
    order = await launch(client, admin)
    await at(28, 16)
    await take_step(client, admin, order["steps"][0]["id"])
    await client.post(
        "/api/timesheet/extra",
        headers=admin,
        json={
            "user_ids": [person["id"]],
            "work_date": MONDAY,
            "start_time": "17:00",
            "end_time": "20:00",
        },
    )
    await at(28, 18, 30)
    assert await spent(client, admin, order) == 60
    state = (await live(client, admin, order))["now"]
    assert (state["kind"], state["reason"]) == ("idle", "extra_draft")

    [extra] = (await client.get("/api/timesheet/extra", headers=admin)).json()
    url = "/api/timesheet/extra/status"
    body = {"ids": [extra["id"]], "status": "approved"}
    assert (await client.put(url, headers=admin, json=body)).status_code == 200
    # Уже відпрацьовані 1,5 години зарахувалися, далі час іде.
    assert await spent(client, admin, order) == 150
    assert (await live(client, admin, order))["now"]["kind"] == "work"
    await at(28, 19)
    await client.put(url, headers=admin, json={**body, "status": "draft"})
    assert await spent(client, admin, order) == 60
    await client.put(url, headers=admin, json=body)
    await client.patch(
        f"/api/timesheet/extra/{extra['id']}", headers=admin, json={"end_time": "18:00"}
    )
    assert await spent(client, admin, order) == 120
    await client.delete(f"/api/timesheet/extra/{extra['id']}", headers=admin)
    assert await spent(client, admin, order) == 60


async def test_every_minute_has_one_kind(client, admin, at) -> None:
    """Приклад із документа: 24 год 30 хв, з них 7 роботи й одна черги."""
    await worker(client, admin, "Авраменко", 24, ("Балансування",))
    await worker(client, admin, "Бойко", 25, ("Токарна",))
    order = await launch(client, admin, (("Балансування", "240"), ("Токарна", "180")))
    first, second = order["steps"]
    await take_step(client, admin, first["id"])
    await at(28, 14, 15)
    await finish(client, admin, first)
    await at(28, 15, 30)
    await take_step(client, admin, second["id"])
    await at(29, 9, 30)
    assert (await finish(client, admin, second)).status_code == 200
    result = await order_time(client, admin, order)
    assert kinds(result["total"]) == {
        "work": 420,
        "queue": 60,
        "break": 90,
        "off": 900,
    }
    assert result["total"]["total_minutes"] == 24 * 60 + 30
    assert [kinds(row["total"]).get("work") for row in result["steps"]] == [240, 180]


async def test_breakdown_overnight_is_two_hours_of_idle(client, admin, at) -> None:
    await worker(client, admin, "Бойко", 26)
    order = await launch(client, admin)
    step_id = order["steps"][0]["id"]
    await take_step(client, admin, step_id)
    await at(28, 16)
    assert (await post(client, admin, step_id, "stop", reason="breakdown")).status_code == 200
    state = (await live(client, admin, order))["now"]
    assert (state["kind"], state["reason"]) == ("idle", "breakdown")
    await at(29, 9)
    assert (await post(client, admin, step_id, "resume")).status_code == 200
    await at(29, 9, 30)
    await finish(client, admin, order["steps"][0])
    total = (await order_time(client, admin, order))["total"]
    assert (total["idle_minutes"], total["idle_reasons"]) == (120, {"breakdown": 120})
    assert total["work_minutes"] == 330 + 30


async def test_stop_needs_a_known_reason_and_own_work(client, admin, at) -> None:
    first = await worker(client, admin, "Авраменко", 27)
    second = await worker(client, admin, "Бойко", 28)
    order = await launch(client, admin)
    step_id = order["steps"][0]["id"]
    owner = (await step_of(client, admin, order))["assignee_id"]
    mine, other = [
        await login(client, row["employee_code"])
        for row in sorted((first, second), key=lambda row: row["id"] != owner)
    ]
    assert (await post(client, mine, step_id, "stop", reason="no_tool")).status_code == 422
    await take_step(client, mine, step_id)
    assert (await post(client, mine, step_id, "stop", reason="urgent")).status_code == 422
    assert (await post(client, other, step_id, "stop", reason="no_tool")).status_code == 403
    stopped = await post(client, mine, step_id, "stop", reason="no_tool")
    assert stopped.status_code == 200, stopped.text
    assert (await post(client, mine, step_id, "stop", reason="no_tool")).status_code == 422
    assert (await post(client, other, step_id, "resume")).status_code == 403
    assert (await post(client, mine, step_id, "resume")).status_code == 200


async def test_pause_is_idle_with_a_reason(client, admin, at) -> None:
    await worker(client, admin, "Бойко", 29)
    order = await launch(client, admin)
    url = f"/api/orders/{order['id']}"
    await client.patch(url, headers=admin, json={"status": "paused"})
    await at(28, 11)
    await client.patch(url, headers=admin, json={"status": "in_progress"})
    await at(28, 11, 30)
    total = (await order_time(client, admin, order))["total"]
    assert total["idle_reasons"] == {"pause": 105}
    assert (total["queue_minutes"], total["break_minutes"]) == (30, 15)


async def test_released_work_is_kept_and_waits_in_the_queue(client, admin, at) -> None:
    await worker(client, admin, "Бойко", 30)
    order = await launch(client, admin)
    step_id = order["steps"][0]["id"]
    await take_step(client, admin, step_id)
    await at(28, 10)
    assert (await post(client, admin, step_id, "release")).status_code == 200
    await at(28, 11, 15)
    await take_step(client, admin, step_id)
    await at(28, 11, 45)
    await finish(client, admin, order["steps"][0])
    total = (await order_time(client, admin, order))["total"]
    assert kinds(total) == {"work": 90, "queue": 60, "break": 15}


async def test_absent_performer_is_idle_not_queue(client, admin, at) -> None:
    person = await worker(client, admin, "Бойко", 31)
    order = await launch(client, admin)
    await take_step(client, admin, order["steps"][0]["id"])
    await at(28, 14)
    left = await absent(client, admin, person["id"], "unpaid", MONDAY, MONDAY, work_from="08:00", work_to="14:00")
    assert left.status_code == 200, left.text
    await at(29, 9)
    total = (await order_time(client, admin, order))["total"]
    assert total["idle_reasons"] == {"away": 165}
    assert total["work_minutes"] == 225 + 60


async def test_live_state_names_the_break_and_its_end(client, admin, at) -> None:
    await worker(client, admin, "Бойко", 32)
    order = await launch(client, admin)
    await at(28, 11)
    state = (await live(client, admin, order))["now"]
    assert (state["kind"], state["minutes"]) == ("queue", 105)
    await take_step(client, admin, order["steps"][0]["id"])
    await at(28, 12, 30)
    state = (await live(client, admin, order))["now"]
    assert state["kind"] == "break"
    assert datetime.fromisoformat(state["until"]) == datetime(2026, 12, 28, 13, tzinfo=SHOP_TZ)
    await at(28, 21)
    state = (await live(client, admin, order))["now"]
    assert state["kind"] == "off"
    assert datetime.fromisoformat(state["until"]) == datetime(2026, 12, 29, 8, tzinfo=SHOP_TZ)


async def test_undo_brings_the_stop_back(client, admin, at) -> None:
    await worker(client, admin, "Бойко", 33)
    order = await launch(client, admin)
    step_id = order["steps"][0]["id"]
    await take_step(client, admin, step_id)
    await at(28, 11)
    await post(client, admin, step_id, "stop", reason="drawing")
    # Обід змінює лічильник, але не заважає скасувати дію.
    await at(28, 12, 30)
    assert (await client.post("/api/operator/undo", headers=admin)).status_code == 200
    step = await step_of(client, admin, order)
    assert step["broken"] is False
    await at(28, 14)
    total = (await order_time(client, admin, order))["total"]
    assert (total["idle_minutes"], total["work_minutes"]) == (0, 225)


async def test_report_sorts_by_queue_and_idle(client, admin, at) -> None:
    await worker(client, admin, "Авраменко", 34, ("Балансування",))
    await worker(client, admin, "Бойко", 35, ("Токарна",))
    order = await launch(client, admin, (("Балансування", "60"), ("Токарна", "30")))
    first, second = order["steps"]
    await take_step(client, admin, first["id"])
    await at(28, 10)
    await finish(client, admin, first)
    await at(28, 11, 15)
    await take_step(client, admin, second["id"])
    await at(28, 12)
    await finish(client, admin, second)
    url = "/api/accounting/time?date_from=2026-12-28&date_to=2026-12-28"
    report = (await client.get(url, headers=admin)).json()
    assert [
        (row["name"], row["work_minutes"], row["queue_minutes"], float(row["norm_minutes"]))
        for row in report["operations"]
    ] == [("Токарна", 45, 60, 30.0), ("Балансування", 60, 0, 60.0)]
    assert [row["name"] for row in report["people"]] == ["Бойко", "Авраменко"]
    empty = (
        await client.get(
            "/api/accounting/time?date_from=2026-12-27&date_to=2026-12-27", headers=admin
        )
    ).json()
    assert empty == {"operations": [], "people": []}
    too_long = "/api/accounting/time?date_from=2026-01-01&date_to=2026-12-31"
    assert (await client.get(too_long, headers=admin)).status_code == 422


async def test_performer_asks_for_an_evening(client, admin, at) -> None:
    person = await worker(client, admin, "Бойко", 36)
    headers = await login(client, person["employee_code"])
    await at(28, 16, 40)
    asked = await client.post("/api/me/extra", headers=headers, json={"until": "19:00"})
    assert asked.status_code == 204, asked.text
    [row] = (await client.get("/api/timesheet/extra", headers=admin)).json()
    assert (row["start_time"], row["end_time"], row["status"]) == ("17:00:00", "19:00:00", "draft")
    again = await client.post("/api/me/extra", headers=headers, json={"until": "20:00"})
    assert again.status_code == 409
    insert_user(
        surname="Диспетчер",
        name="",
        phone="+380501119004",
        role_id=role_id_of("dispatcher"),
        employee_code="DISPA2",
    )
    stranger = await login(client, "DISPA2")
    refused = await client.post("/api/me/extra", headers=stranger, json={"until": "19:00"})
    assert refused.status_code == 403


async def test_clock_goes_on_after_a_cancelled_long_vacation(client, admin, at) -> None:
    person = await worker(client, admin, "Бойко", 60)
    order = await launch(client, admin)
    await take_step(client, admin, order["steps"][0]["id"])
    await at(28, 17, 30)
    made = await absent(client, admin, person["id"], "vacation", "2026-12-29", "2027-01-25")
    absence_id = made.json()["items"][0]["id"]
    url = f"/api/timesheet/absences/{absence_id}"
    assert (await client.delete(url, headers=admin)).status_code in {200, 204}
    await at(29, 10)
    # Понеділок з 9:00: 390 хв, вівторок 8:00–10:00: 120 хв.
    step = await step_of(client, admin, order)
    assert step["clock_started_at"] is not None
    assert await spent(client, admin, order) == 510


async def test_leaving_early_does_not_block_approved_weekend_work(client, admin, at) -> None:
    person = await worker(client, admin, "Бойко", 61)
    order = await launch(client, admin)
    friday, saturday = "2026-12-25", "2026-12-26"
    left = await absent(
        client, admin, person["id"], "unpaid", friday, friday, work_from="08:00", work_to="14:00"
    )
    assert left.status_code == 200, left.text
    body = {"user_ids": [person["id"]], "work_date": saturday}
    body |= {"start_time": "08:00", "end_time": "15:00"}
    await client.post("/api/timesheet/extra", headers=admin, json=body)
    row = (await client.get("/api/timesheet/extra", headers=admin)).json()[0]
    status = {"ids": [row["id"]], "status": "approved"}
    await client.put("/api/timesheet/extra/status", headers=admin, json=status)
    step_id = order["steps"][0]["id"]
    await at(25, 15)
    assert (await post(client, admin, step_id, "start")).status_code == 422
    await at(26, 9)
    assert (await post(client, admin, step_id, "start")).status_code == 200
    await at(26, 10)
    assert await spent(client, admin, order) == 60


async def test_pause_stays_a_pause_when_the_person_falls_ill(client, admin, at) -> None:
    person = await worker(client, admin, "Бойко", 62)
    await worker(client, admin, "Рой", 63)
    order = await launch(client, admin)
    await take_step(client, admin, order["steps"][0]["id"])
    await at(28, 10)
    url = f"/api/orders/{order['id']}"
    await client.patch(url, headers=admin, json={"status": "paused"})
    await absent(client, admin, person["id"], "sick", MONDAY)
    await at(28, 11, 15)
    total = (await order_time(client, admin, order))["total"]
    assert total["idle_reasons"] == {"pause": 60}
    assert (total["queue_minutes"], total["work_minutes"]) == (0, 60)
    await client.patch(url, headers=admin, json={"status": "in_progress"})
    step = await step_of(client, admin, order)
    assert (step["status"], step["broken"]) == ("assigned", False)


@pytest.mark.parametrize("move", ["sick", "assign"])
async def test_blocker_stays_when_the_person_changes(client, admin, at, move) -> None:
    first = await worker(client, admin, "Бойко", 64)
    second = await worker(client, admin, "Рой", 65)
    order = await launch(client, admin)
    step_id = order["steps"][0]["id"]
    owner = (await step_of(client, admin, order))["assignee_id"]
    other = second["id"] if owner == first["id"] else first["id"]
    await take_step(client, admin, step_id)
    await post(client, admin, step_id, "stop", reason="no_material")
    if move == "sick":
        await absent(client, admin, owner, "sick", MONDAY)
    else:
        assert (await post(client, admin, step_id, "assign", user_id=other)).status_code == 200
    step = await step_of(client, admin, order)
    assert (step["assignee_id"], step["broken"]) == (other, True)
    assert step["stop_reason"] == "no_material"
    assert (await post(client, admin, step_id, "start")).status_code == 422
    # Перешкоду усунули, але нова людина ще має взяти операцію сама.
    assert (await post(client, admin, step_id, "resume")).status_code == 200
    assert (await step_of(client, admin, order))["status"] == "assigned"
    await take_step(client, admin, step_id)


@pytest.mark.parametrize("action", ["stop", "pause"])
async def test_undo_cannot_give_two_works_at_once(client, admin, at, action) -> None:
    await worker(client, admin, "Бойко", 66)
    first = await launch(client, admin)
    second = await launch(client, admin, code="ST-02")
    first_id, second_id = (row["steps"][0]["id"] for row in (first, second))
    await take_step(client, admin, first_id)
    if action == "stop":
        await post(client, admin, first_id, "stop", reason="no_tool")
    else:
        body = {"status": "paused"}
        await client.patch(f"/api/orders/{first['id']}", headers=admin, json=body)
    insert_user(
        surname="Майстер",
        name="Перший",
        phone="+380501110066",
        role_id=role_id_of("master_1"),
        employee_code="MASTER66",
    )
    other = await login(client, "MASTER66")
    await take_step(client, other, second_id)
    refused = await client.post("/api/operator/undo", headers=admin)
    assert refused.status_code == 422
    assert "іншу роботу" in refused.json()["detail"]
    if action == "stop":
        assert (await step_of(client, admin, first))["broken"] is True
    # Коли людина звільнилася, ту саму дію вже можна скасувати.
    await post(client, other, second_id, "stop", reason="no_tool")
    assert (await client.post("/api/operator/undo", headers=admin)).status_code == 200
    assert (await step_of(client, admin, first))["broken"] is False
