"""Виконавець лише зупиняє роботу, а причину записує механік або майстер."""

import pytest
from tests.helpers import insert_user, role_id_of
from tests.test_orders import login, take_step
from tests.test_performer import queue
from tests.test_step_time import at, finish, launch, order_time, post
from tests.test_timesheet import step_of, worker

__all__ = ["at"]
pytestmark = pytest.mark.shop_hours


async def mechanic(client) -> dict:
    insert_user(
        surname="Механік",
        name="Петро",
        phone="+380501110090",
        role_id=role_id_of("mechanic"),
        employee_code="MECH90",
    )
    return await login(client, "MECH90")


async def stops(client, headers) -> list[dict]:
    response = await client.get("/api/stops", headers=headers)
    assert response.status_code == 200, response.text
    return response.json()


async def reason(client, headers, stop: dict, value: str, note: str = ""):
    return await client.put(
        f"/api/stops/{stop['id']}/reason", headers=headers, json={"reason": value, "note": note}
    )


async def fix(client, headers, stop: dict):
    return await client.post(f"/api/stops/{stop['id']}/fix", headers=headers)


async def test_mechanic_writes_the_reason_and_the_work_goes_on(client, admin, at) -> None:
    person = await worker(client, admin, "Бойко", 81)
    mine, fixer = await login(client, person["employee_code"]), await mechanic(client)
    order = await launch(client, admin)
    step_id = order["steps"][0]["id"]
    await take_step(client, mine, step_id)
    await at(28, 10)
    assert (await post(client, mine, step_id, "stop", reason="unknown")).status_code == 200
    [stop] = await stops(client, fixer)
    assert (stop["reason"], stop["order_number"]) == ("unknown", order["number"])
    assert stop["who"].startswith("Бойко")

    await at(28, 11)
    refused = await fix(client, fixer, stop)
    assert (refused.status_code, refused.json()["detail"]) == (422, "Спершу вкажіть причину.")
    assert (await reason(client, fixer, stop, "other", "  ")).status_code == 422
    assert (await reason(client, fixer, stop, "other", "Заклинило патрон")).status_code == 204
    assert (await stops(client, fixer))[0]["note"] == "Заклинило патрон"
    assert (await fix(client, fixer, stop)).status_code == 204
    assert await stops(client, fixer) == []
    assert (await fix(client, fixer, stop)).status_code == 404

    step = await step_of(client, admin, order)
    assert (step["status"], step["broken"], step["spent_minutes"]) == ("in_progress", False, 60)
    total = (await order_time(client, admin, order))["total"]
    # З 10 до 11 є 15 хвилин перерви.
    assert total["idle_reasons"] == {"other": 45}


async def test_reason_is_still_needed_when_the_worker_went_on(client, admin, at) -> None:
    person = await worker(client, admin, "Бойко", 82)
    mine, fixer = await login(client, person["employee_code"]), await mechanic(client)
    order = await launch(client, admin)
    step_id = order["steps"][0]["id"]
    await take_step(client, mine, step_id)
    await post(client, mine, step_id, "stop", reason="unknown")
    await at(28, 10)
    assert (await post(client, mine, step_id, "resume")).status_code == 200
    [stop] = await stops(client, fixer)
    assert stop["ended_at"] is not None
    assert (await fix(client, fixer, stop)).status_code == 422
    assert (await reason(client, fixer, stop, "no_tool")).status_code == 204
    assert await stops(client, fixer) == []
    total = (await order_time(client, admin, order))["total"]
    assert total["idle_reasons"] == {"no_tool": 60}


async def test_breakdown_comes_with_its_reason_and_waits_for_a_busy_person(
    client, admin, at
) -> None:
    person = await worker(client, admin, "Бойко", 83)
    mine, fixer = await login(client, person["employee_code"]), await mechanic(client)
    first = await launch(client, admin, code="SB-01")
    second = await launch(client, admin, code="SB-02")
    await take_step(client, mine, first["steps"][0]["id"])
    await post(client, mine, first["steps"][0]["id"], "stop", reason="breakdown")
    await take_step(client, mine, second["steps"][0]["id"])
    [stop] = await stops(client, fixer)
    assert (await fix(client, fixer, stop)).status_code == 204
    result = await queue(client, mine)
    assert result["now"]["order_number"] == second["number"]
    assert result["next"]["order_number"] == first["number"]


async def test_only_mechanic_and_masters_see_stops(client, admin, at) -> None:
    person = await worker(client, admin, "Бойко", 84)
    mine, fixer = await login(client, person["employee_code"]), await mechanic(client)
    order = await launch(client, admin)
    step_id = order["steps"][0]["id"]
    await take_step(client, mine, step_id)
    await post(client, mine, step_id, "stop", reason="unknown")
    [stop] = await stops(client, admin)
    assert (await client.get("/api/stops", headers=mine)).status_code == 403
    assert (await reason(client, mine, stop, "breakdown")).status_code == 403
    assert (await fix(client, mine, stop)).status_code == 403
    # Механік працює лише із зупинками, а не з будь-якою операцією.
    assert (await post(client, fixer, step_id, "resume")).status_code == 403
    assert (await post(client, fixer, step_id, "stop", reason="unknown")).status_code == 403


async def test_undo_brings_back_the_unknown_reason(client, admin, at) -> None:
    person = await worker(client, admin, "Бойко", 85)
    mine = await login(client, person["employee_code"])
    order = await launch(client, admin)
    step_id = order["steps"][0]["id"]
    await take_step(client, mine, step_id)
    await post(client, mine, step_id, "stop", reason="unknown")
    [stop] = await stops(client, admin)
    assert (await reason(client, admin, stop, "other", "Світло")).status_code == 204
    undone = await client.post("/api/operator/undo", headers=admin)
    assert undone.status_code == 200, undone.text
    [stop] = await stops(client, admin)
    assert (stop["reason"], stop["note"]) == ("unknown", "")


async def test_done_today_starts_again_every_day(client, admin, at) -> None:
    person = await worker(client, admin, "Бойко", 86)
    mine = await login(client, person["employee_code"])
    order = await launch(client, admin)
    await take_step(client, mine, order["steps"][0]["id"])
    assert (await finish(client, mine, order["steps"][0])).status_code == 200
    [done] = (await queue(client, mine))["done_today"]
    assert (done["order_number"], done["qty_good"], done["qty_scrap"]) == (order["number"], 1, 0)
    await at(29, 8)
    assert (await queue(client, mine))["done_today"] == []
