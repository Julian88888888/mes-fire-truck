"""Що робити зараз і далі, термінові деталі, «Перервати зараз» і вибір виконавця."""

import pytest
from tests.test_orders import login, take_step
from tests.test_step_time import at, finish, launch, live, post
from tests.test_timesheet import MONDAY, TUESDAY, absent, step_of, worker

__all__ = ["at"]
pytestmark = pytest.mark.shop_hours


async def queue(client, headers) -> dict:
    response = await client.get("/api/me/queue", headers=headers)
    assert response.status_code == 200, response.text
    return response.json()


def names(rows: list[dict]) -> list[str]:
    return [row["order_number"] for row in rows]


async def hot(client, admin, order, value=True, **params):
    response = await client.patch(
        f"/api/orders/{order['id']}", headers=admin, json={"hot": value}, params=params
    )
    assert response.status_code == 200, response.text
    return response.json()


async def test_queue_is_split_into_now_next_later_and_blocked(client, admin, at) -> None:
    person = await worker(client, admin, "Бойко", 41)
    await worker(client, admin, "Рой", 42, ("Токарна",))
    mine = await login(client, person["employee_code"])
    first, second, third, paused = [
        await launch(client, admin, code=f"PF-0{index}") for index in range(1, 5)
    ]
    waiting = await launch(
        client, admin, (("Токарна", "60"), ("Балансування", "30")), code="PF-05"
    )
    await client.patch(f"/api/orders/{paused['id']}", headers=admin, json={"status": "paused"})
    await hot(client, admin, third)
    await take_step(client, mine, third["steps"][0]["id"])
    result = await queue(client, mine)
    assert result["now"]["order_number"] == third["number"]
    assert result["next"]["order_number"] == first["number"]
    assert names(result["later"]) == [second["number"]]
    blocked = {row["order_number"]: row["blocked"] for row in result["blocked"]}
    assert blocked[paused["number"]] == "Наряд на паузі"
    assert blocked[waiting["number"]] == "Чекає: Токарна, Рой"


async def test_hot_goes_first_then_masters_order(client, admin, at) -> None:
    person = await worker(client, admin, "Бойко", 43)
    mine = await login(client, person["employee_code"])
    first, second, third = [
        await launch(client, admin, code=f"PH-0{index}") for index in range(1, 4)
    ]
    saved = await client.put(
        "/api/operator/queue/order",
        headers=admin,
        json={"executor_id": person["id"], "step_ids": [second["steps"][0]["id"]]},
    )
    assert saved.status_code == 200, saved.text
    result = await queue(client, mine)
    assert names([result["next"], *result["later"]]) == [
        second["number"],
        first["number"],
        third["number"],
    ]
    await hot(client, admin, third)
    result = await queue(client, mine)
    assert result["next"]["order_number"] == third["number"]
    tasks = (await client.get("/api/me/tasks", headers=mine)).json()
    assert tasks[0]["order_number"] == third["number"]


async def test_other_task_needs_a_reason(client, admin, at) -> None:
    person = await worker(client, admin, "Бойко", 44)
    mine = await login(client, person["employee_code"])
    first = await launch(client, admin, code="PO-01")
    second = await launch(client, admin, code="PO-02")
    step_id = second["steps"][0]["id"]
    refused = await post(client, mine, step_id, "start")
    assert refused.status_code == 422
    assert first["number"] in refused.json()["detail"]
    started = await post(client, mine, step_id, "start", note="Верстат налаштовано")
    assert started.status_code == 200, started.text
    history = (await client.get("/api/accounting/history", headers=admin)).json()
    [row] = [item for item in history if item["action"] == "order_out_of_order"]
    assert "Верстат налаштовано" in row["detail"]


async def test_stopped_work_frees_the_person_and_returns_first(client, admin, at) -> None:
    person = await worker(client, admin, "Бойко", 45)
    mine = await login(client, person["employee_code"])
    first = await launch(client, admin, code="PS-01")
    second = await launch(client, admin, code="PS-02")
    third = await launch(client, admin, code="PS-03")
    await take_step(client, mine, first["steps"][0]["id"])
    await at(28, 9, 30)
    await post(client, mine, first["steps"][0]["id"], "stop", reason="no_material")
    result = await queue(client, mine)
    assert result["now"] is None
    assert result["next"]["order_number"] == second["number"]
    assert result["blocked"][0]["blocked"] == "Немає матеріалу"
    await take_step(client, mine, second["steps"][0]["id"])
    await at(28, 9, 45)
    # Людина вже зайнята: операція чекає на неї, а не йде паралельно.
    resumed = await post(client, admin, first["steps"][0]["id"], "resume")
    assert resumed.status_code == 200, resumed.text
    step = await step_of(client, admin, first)
    assert (step["status"], step["spent_minutes"], step["clock_started_at"]) == (
        "assigned",
        30,
        None,
    )
    result = await queue(client, mine)
    assert result["now"]["order_number"] == second["number"]
    assert result["next"]["order_number"] == first["number"]
    assert names(result["later"]) == [third["number"]]


async def test_start_now_interrupts_and_gives_the_work_back(client, admin, at) -> None:
    person = await worker(client, admin, "Бойко", 46)
    mine = await login(client, person["employee_code"])
    usual = await launch(client, admin, code="PU-01")
    urgent = await launch(client, admin, code="PU-02")
    await take_step(client, mine, usual["steps"][0]["id"])
    urgent_id = urgent["steps"][0]["id"]
    assert (await post(client, admin, urgent_id, "start-now")).status_code == 422
    await hot(client, admin, urgent)
    # Звичайне «Терміново» поточну роботу не чіпає.
    assert (await queue(client, mine))["now"]["order_number"] == usual["number"]
    await at(28, 9, 30)
    assert (await post(client, mine, urgent_id, "start-now")).status_code == 403
    done = await post(client, admin, urgent_id, "start-now")
    assert done.status_code == 200, done.text
    result = await queue(client, mine)
    assert result["now"]["order_number"] == urgent["number"]
    assert result["blocked"][0]["blocked"] == "Термінова деталь"
    # Людина повернеться до перерваної роботи сама, тому дата готовності в неї лишається.
    assert (await live(client, admin, usual))["ready_at"] is not None
    await at(28, 10)
    assert (await finish(client, mine, urgent["steps"][0])).status_code == 200
    result = await queue(client, mine)
    assert (result["now"], result["next"]["order_number"]) == (None, usual["number"])
    await take_step(client, mine, usual["steps"][0]["id"])
    await at(28, 10, 45)
    closed = await finish(client, mine, usual["steps"][0])
    assert closed.json()["steps"][0]["spent_minutes"] == 60


async def test_hint_when_the_urgent_part_is_close(client, admin, at) -> None:
    turner = await worker(client, admin, "Рой", 47, ("Токарна",))
    person = await worker(client, admin, "Бойко", 48)
    mine = await login(client, person["employee_code"])
    urgent = await launch(
        client, admin, (("Токарна", "15"), ("Балансування", "30")), code="PX-01", hot=True
    )
    long = await launch(client, admin, (("Балансування", "120"),), code="PX-02")
    result = await queue(client, mine)
    assert result["next"]["order_number"] == long["number"]
    assert urgent["number"] in result["hint"]
    short = await launch(client, admin, (("Балансування", "10"),), code="PX-03")
    result = await queue(client, mine)
    assert result["next"]["order_number"] == short["number"]
    # Запропоновану коротку роботу беруть без пояснень.
    assert (await post(client, mine, short["steps"][0]["id"], "start")).status_code == 200
    assert turner["id"] != person["id"]


async def test_work_goes_to_who_finishes_earlier(client, admin, at) -> None:
    first = await worker(client, admin, "Авраменко", 49)
    second = await worker(client, admin, "Бойко", 50)
    schedules = (await client.get("/api/timesheet/schedules", headers=admin)).json()
    shift = next(row for row in schedules if row["name"] == "Друга зміна")
    assigned = await client.post(
        "/api/timesheet/assignments",
        headers=admin,
        json={"user_ids": [first["id"]], "schedule_id": shift["id"], "date_from": MONDAY},
    )
    assert assigned.status_code in {200, 201, 204}, assigned.text
    order = await launch(client, admin, code="PC-01")
    assert (await step_of(client, admin, order))["assignee_id"] == second["id"]


async def test_vacation_tomorrow_changes_the_choice(client, admin, at) -> None:
    first = await worker(client, admin, "Авраменко", 51)
    second = await worker(client, admin, "Бойко", 52)
    await absent(client, admin, first["id"], "vacation", TUESDAY, "2027-01-08")
    await at(28, 16, 30)
    order = await launch(client, admin, code="PC-02")
    assert (await step_of(client, admin, order))["assignee_id"] == second["id"]


async def test_hot_order_moves_to_a_free_person(client, admin, at) -> None:
    first = await worker(client, admin, "Авраменко", 53)
    usual = await launch(client, admin, (("Балансування", "300"),), code="PM-01")
    urgent = await launch(client, admin, (("Балансування", "30"),), code="PM-02")
    await take_step(client, admin, usual["steps"][0]["id"])
    second = await worker(client, admin, "Бойко", 54)
    assert (await step_of(client, admin, urgent))["assignee_id"] == first["id"]
    await hot(client, admin, urgent)
    assert (await step_of(client, admin, urgent))["assignee_id"] == second["id"]
    assert (await live(client, admin, urgent))["ready_at"] is not None


async def test_master_choice_survives_the_hot_mark(client, admin, at) -> None:
    first = await worker(client, admin, "Авраменко", 55)
    second = await worker(client, admin, "Бойко", 56)
    usual = await launch(client, admin, (("Балансування", "300"),), code="PN-01")
    owner = (await step_of(client, admin, usual))["assignee_id"]
    other = second["id"] if owner == first["id"] else first["id"]
    await take_step(client, admin, usual["steps"][0]["id"])
    urgent = await launch(client, admin, (("Балансування", "30"),), code="PN-02")
    assert (await step_of(client, admin, urgent))["assignee_id"] == other
    moved = await post(client, admin, urgent["steps"][0]["id"], "assign", user_id=owner)
    assert moved.status_code == 200, moved.text
    await hot(client, admin, urgent)
    assert (await step_of(client, admin, urgent))["assignee_id"] == owner


@pytest.mark.parametrize("action", ["delete", "assign"])
async def test_interrupted_work_returns_when_the_urgent_goes_away(
    client, admin, at, action
) -> None:
    person = await worker(client, admin, "Бойко", 60)
    mine = await login(client, person["employee_code"])
    usual = await launch(client, admin, code="PX-01")
    urgent = await launch(client, admin, code="PX-02")
    await take_step(client, mine, usual["steps"][0]["id"])
    await hot(client, admin, urgent)
    urgent_id = urgent["steps"][0]["id"]
    assert (await post(client, admin, urgent_id, "start-now")).status_code == 200
    if action == "delete":
        url = f"/api/orders/{urgent['id']}"
        assert (await client.delete(url, headers=admin)).status_code == 204
    else:
        other = await worker(client, admin, "Рой", 61)
        moved = await post(client, admin, urgent_id, "assign", user_id=other["id"])
        assert moved.status_code == 200, moved.text
    result = await queue(client, mine)
    assert result["next"]["order_number"] == usual["number"]
    assert result["blocked"] == []


async def test_forecast_is_shared_until_something_changes(client, admin, at, monkeypatch) -> None:
    from app import performer

    built = []
    build = performer.build_forecast

    async def counted(session):
        built.append(1)
        return await build(session)

    monkeypatch.setattr(performer, "build_forecast", counted)
    person = await worker(client, admin, "Бойко", 62)
    mine = await login(client, person["employee_code"])
    order = await launch(client, admin)
    await queue(client, mine)
    await queue(client, mine)
    assert len(built) == 1
    # Після зміни відповідь одразу нова, а не через кілька секунд.
    await post(client, admin, order["steps"][0]["id"], "start")
    assert (await queue(client, mine))["now"]["order_number"] == order["number"]
    assert len(built) == 2
