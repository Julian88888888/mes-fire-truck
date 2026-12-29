"""Дати готовності: прогноз за нормами, табелем і чергою."""

from datetime import datetime

import pytest
from app.clock import SHOP_TZ
from tests.test_orders import take_step
from tests.test_performer import hot
from tests.test_step_time import at, finish, launch, live, order_time, post
from tests.test_timesheet import MONDAY, TUESDAY, absent, worker

__all__ = ["at"]
pytestmark = pytest.mark.shop_hours


def when(day: int, hour: int, minute: int = 0, month: int = 12) -> datetime:
    year = 2026 if month == 12 else 2027
    return datetime(year, month, day, hour, minute, tzinfo=SHOP_TZ)


async def ready(client, admin, order) -> datetime | None:
    value = (await live(client, admin, order))["ready_at"]
    return None if value is None else datetime.fromisoformat(value)


async def test_ten_hours_from_monday_afternoon(client, admin, at) -> None:
    await worker(client, admin, "Бойко", 61)
    await at(28, 14)
    order = await launch(client, admin, (("Балансування", "600"),))
    # 2,75 год у понеділок і 7,25 у вівторок.
    assert await ready(client, admin, order) == when(29, 16, 45)


async def test_queue_and_route_are_played_forward(client, admin, at) -> None:
    await worker(client, admin, "Авраменко", 62)
    await worker(client, admin, "Бойко", 63, ("Токарна",))
    first = await launch(client, admin, (("Балансування", "60"),), code="FA-01")
    second = await launch(
        client, admin, (("Балансування", "105"), ("Токарна", "60")), code="FA-02"
    )
    assert await ready(client, admin, first) == when(28, 10)
    # Після перерви 10:15–12:00, обід, токарна 13:00–14:00.
    assert await ready(client, admin, second) == when(28, 14)
    plan = (await order_time(client, admin, second))["steps"]
    assert [datetime.fromisoformat(row["plan_start"]) for row in plan] == [
        when(28, 10, 15),
        when(28, 13),
    ]
    await hot(client, admin, second)
    assert await ready(client, admin, first) > when(28, 10)


async def test_done_work_shortens_the_forecast(client, admin, at) -> None:
    await worker(client, admin, "Бойко", 64)
    order = await launch(client, admin, (("Балансування", "120"),))
    await take_step(client, admin, order["steps"][0]["id"])
    await at(28, 9, 30)
    assert await ready(client, admin, order) == when(28, 11, 15)
    # Понад норму: операція має закінчитися вже зараз.
    await at(28, 14)
    assert await ready(client, admin, order) == when(28, 14)
    await finish(client, admin, order["steps"][0])
    response = await client.get("/api/orders/live", headers=admin)
    assert response.json() == []


@pytest.mark.parametrize(
    ("status", "problem"), [("paused", "paused"), ("stopped", "stopped"), ("away", "away")]
)
async def test_no_date_comes_with_a_reason(client, admin, at, status, problem) -> None:
    person = await worker(client, admin, "Бойко", 65)
    order = await launch(client, admin)
    step_id = order["steps"][0]["id"]
    if status == "paused":
        await client.patch(
            f"/api/orders/{order['id']}", headers=admin, json={"status": "paused"}
        )
    elif status == "stopped":
        await take_step(client, admin, step_id)
        await post(client, admin, step_id, "stop", reason="no_tool")
    else:
        # Лікарняний без кінцевої дати, а замінити нікому.
        await absent(client, admin, person["id"], "sick", MONDAY)
        problem = "unassigned"
    row = await live(client, admin, order)
    assert (row["ready_at"], row["problem"]) == (None, problem)


async def test_zero_norm_makes_the_date_approximate(client, admin, at) -> None:
    await worker(client, admin, "Бойко", 66)
    order = await launch(client, admin, (("Балансування", "0"),))
    row = await live(client, admin, order)
    assert row["approximate"] is True


async def test_timesheet_shifts_the_date_and_says_why(client, admin, at) -> None:
    person = await worker(client, admin, "Бойко", 67)
    await at(28, 16)
    order = await launch(client, admin, (("Балансування", "120"),))
    assert await ready(client, admin, order) == when(29, 9)
    preview = await absent(
        client, admin, person["id"], "vacation", TUESDAY, TUESDAY, preview=True
    )
    [shift] = preview.json()["shifted"]
    assert (shift["order_number"], shift["before"], shift["after"]) == (
        order["number"],
        "2026-12-29",
        "2026-12-30",
    )
    assert (await live(client, admin, order))["shift"] is None
    await absent(client, admin, person["id"], "vacation", TUESDAY, TUESDAY)
    row = await live(client, admin, order)
    assert datetime.fromisoformat(row["ready_at"]) == when(30, 9)
    assert (row["shift"]["before"], row["shift"]["after"]) == ("29.12.2026", "30.12.2026")
    assert "Відпустка" in row["shift"]["reason"]


async def test_approved_evening_brings_the_date_closer(client, admin, at) -> None:
    person = await worker(client, admin, "Бойко", 68)
    await at(28, 16)
    order = await launch(client, admin, (("Балансування", "120"),))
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
    assert await ready(client, admin, order) == when(29, 9)
    [extra] = (await client.get("/api/timesheet/extra", headers=admin)).json()
    approved = await client.put(
        "/api/timesheet/extra/status",
        headers=admin,
        json={"ids": [extra["id"]], "status": "approved"},
    )
    assert [row["after"] for row in approved.json()["shifted"]] == [MONDAY]
    assert await ready(client, admin, order) == when(28, 18)


async def test_hot_preview_shows_what_moves_and_changes_nothing(client, admin, at) -> None:
    await worker(client, admin, "Бойко", 69)
    usual = await launch(client, admin, (("Балансування", "300"),), code="FP-01")
    urgent = await launch(client, admin, (("Балансування", "240"),), code="FP-02")
    url = f"/api/orders/{urgent['id']}/hot-preview"
    preview = await client.get(url, headers=admin)
    assert preview.status_code == 200, preview.text
    moved = {row["order_number"]: (row["before"], row["after"]) for row in preview.json()["shifted"]}
    assert moved == {
        usual["number"]: (MONDAY, TUESDAY),
        urgent["number"]: (TUESDAY, MONDAY),
    }
    order = (await client.get(f"/api/orders/{urgent['id']}", headers=admin)).json()
    assert order["hot"] is False
