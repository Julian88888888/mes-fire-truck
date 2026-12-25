from datetime import datetime
from zoneinfo import ZoneInfo

import psycopg
import pytest
from tests.helpers import _db_url, insert_user


async def login(client, code: str) -> dict[str, str]:
    response = await client.post("/api/auth/login", json={"employee_code": code})
    assert response.status_code == 200
    return {"Authorization": f"Bearer {response.json()['token']}"}


async def take_step(client, headers, step_id: int) -> dict:
    started = await client.post(f"/api/order-steps/{step_id}/start", headers=headers)
    assert started.status_code == 200, started.text
    return started.json()


def rewind_clock(step_id: int, minutes: int = 0, seconds: int = 0) -> None:
    with psycopg.connect(_db_url(), autocommit=True) as connection:
        connection.execute(
            """
            UPDATE order_steps
            SET clock_started_at = clock_started_at
                - make_interval(mins => %s)
                - make_interval(secs => %s)
            WHERE id = %s
            """,
            (minutes, seconds, step_id),
        )


async def make_part(client, admin, code: str, name: str, steps: list[tuple[str, str]]) -> dict:
    created = await client.post(
        "/api/parts",
        headers=admin,
        json={"code": code, "name": name, "description": ""},
    )
    assert created.status_code == 201
    part = created.json()
    catalog = {
        row["name"]: row
        for row in (await client.get("/api/operations?active=all&sort=code&order=asc", headers=admin)).json()
    }
    payload = []
    for index, (operation_name, norm) in enumerate(steps, start=1):
        payload.append(
            {
                "step_no": index,
                "operation_id": catalog[operation_name]["id"],
                "norm_minutes": norm,
            }
        )
    saved = await client.put(f"/api/parts/{part['id']}/route", headers=admin, json=payload)
    assert saved.status_code == 200
    return part


async def make_executor(
    client,
    admin,
    *,
    surname: str,
    code: str,
    phone: str,
    operations: list[str],
) -> dict:
    insert_user(
        surname=surname,
        name="",
        phone=phone,
        role_id=4,
        employee_code=code,
        qualification_level=3,
    )
    people = await client.get("/api/users", headers=admin)
    person = next(row for row in people.json() if row["employee_code"] == code)
    catalog = {
        row["name"]: row
        for row in (await client.get("/api/operations?active=all&sort=code&order=asc", headers=admin)).json()
    }
    saved = await client.put(
        f"/api/users/{person['id']}/operations",
        headers=admin,
        json=[{"operation_id": catalog[name]["id"]} for name in operations],
    )
    assert saved.status_code == 200
    return person


def team_ids(step: dict) -> set[int]:
    return {row["id"] for row in step.get("assignees") or []}


@pytest.mark.asyncio
async def test_launch_copies_route_sets_today_and_assigns(client, admin) -> None:
    part = await make_part(
        client,
        admin,
        "ORD-01",
        "Болт",
        [("Балансування", "10"), ("Вирубування", "5")],
    )
    worker = await make_executor(
        client,
        admin,
        surname="Бахмач",
        code="EXEC21",
        phone="+380501110021",
        operations=["Балансування", "Вирубування"],
    )
    launched = await client.post(
        "/api/orders",
        headers=admin,
        json={"items": [{"part_id": part["id"], "quantity": 40}]},
    )
    assert launched.status_code == 201
    order = launched.json()[0]
    today = datetime.now(ZoneInfo("Europe/Kyiv")).date().isoformat()
    assert order["number"] == "Н-0001"
    assert order["planned_on"] == today
    assert order["quantity"] == 40
    assert order["qty_current"] == 40
    assert order["status"] == "in_progress"
    assert [step["step_no"] for step in order["steps"]] == [1, 2]
    first, second = order["steps"]
    assert first["qty_in"] == 40
    assert float(first["planned_minutes"]) == 400
    assert first["assignee_id"] == worker["id"]
    assert team_ids(first) == {worker["id"]}
    assert first["status"] == "assigned"
    assert second["status"] == "waiting"
    assert second["qty_in"] == 40
    assert float(second["planned_minutes"]) == 200
    assert second["assignee_id"] == worker["id"]
    assert team_ids(second) == {worker["id"]}
    assert second["assignee_name"] == "Бахмач"
    assert order["people_chain"] == ["Бахмач"]
    assert order["dispatch_note"] == ""


@pytest.mark.asyncio
async def test_bulk_launch_assigns_one_executor_per_step(client, admin) -> None:
    part = await make_part(client, admin, "ORD-02", "Вал", [("Балансування", "10")])
    first = await make_executor(
        client,
        admin,
        surname="Авраменко",
        code="EXEC22",
        phone="+380501110022",
        operations=["Балансування"],
    )
    second = await make_executor(
        client,
        admin,
        surname="Бойко",
        code="EXEC23",
        phone="+380501110023",
        operations=["Балансування"],
    )
    launched = await client.post(
        "/api/orders",
        headers=admin,
        json={
            "items": [
                {"part_id": part["id"], "quantity": 4},
                {"part_id": part["id"], "quantity": 4},
            ]
        },
    )
    assert launched.status_code == 201
    rows = launched.json()
    assert rows[0]["steps"][0]["assignee_id"] == first["id"]
    assert rows[1]["steps"][0]["assignee_id"] == second["id"]
    for row in rows:
        step = row["steps"][0]
        assert team_ids(step) == {step["assignee_id"]}
        assert "," not in (step["assignee_name"] or "")


@pytest.mark.asyncio
async def test_step_chain_shows_one_executor_not_the_whole_team(client, admin) -> None:
    part = await make_part(
        client,
        admin,
        "ORD-02B",
        "Фланець",
        [("Балансування", "10"), ("Вирубування", "5")],
    )
    first = await make_executor(
        client,
        admin,
        surname="Бульба",
        code="EXEC02B1",
        phone="+380501110201",
        operations=["Вирубування"],
    )
    second = await make_executor(
        client,
        admin,
        surname="Конопенко",
        code="EXEC02B2",
        phone="+380501110202",
        operations=["Вирубування"],
    )
    cutter = await make_executor(
        client,
        admin,
        surname="Прийма",
        code="EXEC02B3",
        phone="+380501110203",
        operations=["Балансування"],
    )
    launched = await client.post(
        "/api/orders",
        headers=admin,
        json={"items": [{"part_id": part["id"], "quantity": 6}]},
    )
    assert launched.status_code == 201
    steps = launched.json()[0]["steps"]
    assert steps[0]["assignee_id"] == cutter["id"]
    assert steps[0]["assignee_name"] == "Прийма"
    assert steps[1]["assignee_id"] == first["id"]
    assert steps[1]["assignee_name"] == "Бульба"
    assert "," not in steps[1]["assignee_name"]
    assert team_ids(steps[1]) == {first["id"]}
    assert second["id"] not in team_ids(steps[1])
    assert team_ids(steps[0]) == {cutter["id"]}
    assert launched.json()[0]["people_chain"] == ["Прийма", "Бульба"]


@pytest.mark.asyncio
async def test_finish_with_scrap_opens_next_step_from_good_qty(client, admin) -> None:
    part = await make_part(
        client,
        admin,
        "ORD-03",
        "Болт",
        [("Балансування", "10"), ("Вирубування", "5")],
    )
    await make_executor(
        client,
        admin,
        surname="Бахмач",
        code="EXEC24",
        phone="+380501110024",
        operations=["Балансування", "Вирубування"],
    )
    order = (
        await client.post(
            "/api/orders",
            headers=admin,
            json={"items": [{"part_id": part["id"], "quantity": 40}]},
        )
    ).json()[0]
    await take_step(client, admin, order["steps"][0]["id"])
    finished = await client.post(
        f"/api/order-steps/{order['steps'][0]['id']}/finish",
        headers=admin,
        json={"qty_good": 35, "qty_scrap": 5, "scrap_note": "тріщина"},
    )
    assert finished.status_code == 200
    body = finished.json()
    assert body["qty_current"] == 35
    assert body["qty_scrap"] == 5
    assert body["steps"][0]["status"] == "done"
    assert body["steps"][0]["started_at"] is not None
    assert body["steps"][0]["finished_at"] is not None
    assert body["steps"][1]["qty_in"] == 35
    assert float(body["steps"][1]["planned_minutes"]) == 175
    assert body["steps"][1]["status"] == "assigned"


@pytest.mark.asyncio
async def test_zero_good_closes_order_and_skips_rest(client, admin) -> None:
    part = await make_part(
        client,
        admin,
        "ORD-04",
        "Болт",
        [("Балансування", "10"), ("Вирубування", "5")],
    )
    await make_executor(
        client,
        admin,
        surname="Бахмач",
        code="EXEC25",
        phone="+380501110025",
        operations=["Балансування", "Вирубування"],
    )
    order = (
        await client.post(
            "/api/orders",
            headers=admin,
            json={"items": [{"part_id": part["id"], "quantity": 8}]},
        )
    ).json()[0]
    await take_step(client, admin, order["steps"][0]["id"])
    finished = await client.post(
        f"/api/order-steps/{order['steps'][0]['id']}/finish",
        headers=admin,
        json={"qty_good": 0, "qty_scrap": 8, "scrap_note": "Розмір"},
    )
    assert finished.status_code == 200
    body = finished.json()
    assert body["status"] == "done"
    assert body["qty_finished"] == 0
    assert body["steps"][1]["status"] == "skipped"


@pytest.mark.asyncio
async def test_finish_requires_matching_quantities(client, admin) -> None:
    part = await make_part(client, admin, "ORD-05", "Болт", [("Балансування", "10")])
    await make_executor(
        client,
        admin,
        surname="Бахмач",
        code="EXEC26",
        phone="+380501110026",
        operations=["Балансування"],
    )
    order = (
        await client.post(
            "/api/orders",
            headers=admin,
            json={"items": [{"part_id": part["id"], "quantity": 4}]},
        )
    ).json()[0]
    early = await client.post(
        f"/api/order-steps/{order['steps'][0]['id']}/finish",
        headers=admin,
        json={"qty_good": 4, "qty_scrap": 0},
    )
    assert early.status_code == 422
    assert early.json()["detail"] == "Спочатку візьміть операцію в роботу."
    await take_step(client, admin, order["steps"][0]["id"])
    bad = await client.post(
        f"/api/order-steps/{order['steps'][0]['id']}/finish",
        headers=admin,
        json={"qty_good": 3, "qty_scrap": 0},
    )
    assert bad.status_code == 422
    assert bad.json()["detail"] == "Придатні й брак разом мають дорівнювати кількості операції."
    missing_reason = await client.post(
        f"/api/order-steps/{order['steps'][0]['id']}/finish",
        headers=admin,
        json={"qty_good": 3, "qty_scrap": 1},
    )
    assert missing_reason.status_code == 422
    assert missing_reason.json()["detail"] == "Вкажіть причину браку."


@pytest.mark.asyncio
async def test_transfer_lists_only_people_with_the_step_operation(client, admin) -> None:
    part = await make_part(client, admin, "ORD-06", "Болт", [("Балансування", "10")])
    holder = await make_executor(
        client,
        admin,
        surname="Бахмач",
        code="EXEC27",
        phone="+380501110027",
        operations=["Балансування"],
    )
    other = await make_executor(
        client,
        admin,
        surname="Коляда",
        code="EXEC28",
        phone="+380501110028",
        operations=["Балансування"],
    )
    await make_executor(
        client,
        admin,
        surname="Бульба",
        code="EXEC29",
        phone="+380501110029",
        operations=["Вирубування"],
    )
    order = (
        await client.post(
            "/api/orders",
            headers=admin,
            json={"items": [{"part_id": part["id"], "quantity": 2}]},
        )
    ).json()[0]
    step_id = order["steps"][0]["id"]
    listed = await client.get(f"/api/order-steps/{step_id}/candidates", headers=admin)
    assert listed.status_code == 200
    assert [row["id"] for row in listed.json()] == [other["id"]]
    extra = await make_executor(
        client,
        admin,
        surname="Гнатюк",
        code="EXEC28A",
        phone="+380501110128",
        operations=["Вирубування"],
    )
    listed = await client.get(f"/api/order-steps/{step_id}/candidates", headers=admin)
    assert extra["id"] not in {row["id"] for row in listed.json()}
    moved = await client.post(
        f"/api/order-steps/{step_id}/handoff",
        headers=admin,
        json={"from_user_id": holder["id"], "to_user_id": other["id"]},
    )
    assert moved.status_code == 200
    assert moved.json()["steps"][0]["assignee_id"] == other["id"]
    listed = await client.get(f"/api/order-steps/{step_id}/candidates", headers=admin)
    assert [row["id"] for row in listed.json()] == [holder["id"]]
    assigned = await client.post(
        f"/api/order-steps/{step_id}/assign",
        headers=admin,
        json={"user_id": holder["id"]},
    )
    assert assigned.status_code == 200
    assert assigned.json()["steps"][0]["assignee_id"] == holder["id"]
    assert team_ids(assigned.json()["steps"][0]) == {holder["id"]}


@pytest.mark.asyncio
async def test_cannot_transfer_to_absent_person(client, admin) -> None:
    part = await make_part(client, admin, "ORD-07", "Болт", [("Балансування", "10")])
    await make_executor(
        client,
        admin,
        surname="Бахмач",
        code="EXEC30",
        phone="+380501110030",
        operations=["Балансування"],
    )
    absent = await make_executor(
        client,
        admin,
        surname="Коляда",
        code="EXEC31",
        phone="+380501110031",
        operations=["Балансування"],
    )
    patched = await client.patch(
        f"/api/users/{absent['id']}",
        headers=admin,
        json={"absence": "vacation"},
    )
    assert patched.status_code == 200
    order = (
        await client.post(
            "/api/orders",
            headers=admin,
            json={"items": [{"part_id": part["id"], "quantity": 2}]},
        )
    ).json()[0]
    denied = await client.post(
        f"/api/order-steps/{order['steps'][0]['id']}/assign",
        headers=admin,
        json={"user_id": absent["id"]},
    )
    assert denied.status_code == 422
    assert denied.json()["detail"] == "Людина зараз відсутня."


@pytest.mark.asyncio
async def test_executor_starts_and_finishes_own_step(client, admin) -> None:
    part = await make_part(client, admin, "ORD-08", "Болт", [("Балансування", "10")])
    worker = await make_executor(
        client,
        admin,
        surname="Бахмач",
        code="EXEC32",
        phone="+380501110032",
        operations=["Балансування"],
    )
    headers = await login(client, "EXEC32")
    order = (
        await client.post(
            "/api/orders",
            headers=admin,
            json={"items": [{"part_id": part["id"], "quantity": 3}]},
        )
    ).json()[0]
    tasks = await client.get("/api/me/tasks", headers=headers)
    assert tasks.status_code == 200
    assert tasks.json()[0]["id"] == order["steps"][0]["id"]
    early = await client.post(
        f"/api/order-steps/{order['steps'][0]['id']}/finish",
        headers=headers,
        json={"qty_good": 3, "qty_scrap": 0},
    )
    assert early.status_code == 422
    started = await client.post(
        f"/api/order-steps/{order['steps'][0]['id']}/start",
        headers=headers,
    )
    assert started.status_code == 200
    assert started.json()["status"] == "in_progress"
    assert started.json()["started_at"] is not None
    finished = await client.post(
        f"/api/order-steps/{order['steps'][0]['id']}/finish",
        headers=headers,
        json={"qty_good": 3, "qty_scrap": 0},
    )
    assert finished.status_code == 200
    assert finished.json()["status"] == "done"
    closed = finished.json()["steps"][0]
    assert closed["started_at"] is not None
    assert closed["finished_at"] is not None
    assert closed["finished_at"] >= closed["started_at"]
    assert worker["id"] in team_ids(order["steps"][0])
    denied = await client.get("/api/orders", headers=headers)
    assert denied.status_code == 403


@pytest.mark.asyncio
async def test_admin_takes_step_before_finish(client, admin) -> None:
    part = await make_part(client, admin, "ORD-08A", "Болт", [("Балансування", "10")])
    await make_executor(
        client,
        admin,
        surname="Бахмач",
        code="EXEC32A",
        phone="+380501110132",
        operations=["Балансування"],
    )
    order = (
        await client.post(
            "/api/orders",
            headers=admin,
            json={"items": [{"part_id": part["id"], "quantity": 3}]},
        )
    ).json()[0]
    step_id = order["steps"][0]["id"]
    early = await client.post(
        f"/api/order-steps/{step_id}/finish",
        headers=admin,
        json={"qty_good": 3, "qty_scrap": 0},
    )
    assert early.status_code == 422
    assert early.json()["detail"] == "Спочатку візьміть операцію в роботу."
    taken = await take_step(client, admin, step_id)
    assert taken["status"] == "in_progress"
    assert taken["started_at"] is not None
    finished = await client.post(
        f"/api/order-steps/{step_id}/finish",
        headers=admin,
        json={"qty_good": 3, "qty_scrap": 0},
    )
    assert finished.status_code == 200
    assert finished.json()["status"] == "done"


@pytest.mark.asyncio
async def test_correct_scrap_updates_next_assigned_step(client, admin) -> None:
    part = await make_part(
        client,
        admin,
        "ORD-09",
        "Болт",
        [("Балансування", "10"), ("Вирубування", "4")],
    )
    await make_executor(
        client,
        admin,
        surname="Бахмач",
        code="EXEC33",
        phone="+380501110033",
        operations=["Балансування", "Вирубування"],
    )
    order = (
        await client.post(
            "/api/orders",
            headers=admin,
            json={"items": [{"part_id": part["id"], "quantity": 10}]},
        )
    ).json()[0]
    await take_step(client, admin, order["steps"][0]["id"])
    finished = await client.post(
        f"/api/order-steps/{order['steps'][0]['id']}/finish",
        headers=admin,
        json={"qty_good": 8, "qty_scrap": 2, "scrap_note": "Розмір"},
    )
    assert float(finished.json()["steps"][1]["planned_minutes"]) == 32
    corrected = await client.patch(
        f"/api/order-steps/{order['steps'][0]['id']}/quantities",
        headers=admin,
        json={"qty_good": 7, "qty_scrap": 3, "scrap_note": "Поверхня"},
    )
    assert corrected.status_code == 200
    assert corrected.json()["steps"][1]["qty_in"] == 7
    assert float(corrected.json()["steps"][1]["planned_minutes"]) == 28


@pytest.mark.asyncio
async def test_absence_releases_unstarted_step(client, admin) -> None:
    part = await make_part(client, admin, "ORD-10", "Болт", [("Балансування", "10")])
    first = await make_executor(
        client,
        admin,
        surname="Авраменко",
        code="EXEC34",
        phone="+380501110034",
        operations=["Балансування"],
    )
    second = await make_executor(
        client,
        admin,
        surname="Бойко",
        code="EXEC35",
        phone="+380501110035",
        operations=["Балансування"],
    )
    order = (
        await client.post(
            "/api/orders",
            headers=admin,
            json={"items": [{"part_id": part["id"], "quantity": 2}]},
        )
    ).json()[0]
    assert order["steps"][0]["assignee_id"] == first["id"]
    patched = await client.patch(
        f"/api/users/{first['id']}",
        headers=admin,
        json={"absence": "sick"},
    )
    assert patched.status_code == 200
    again = await client.get(f"/api/orders/{order['id']}", headers=admin)
    assert team_ids(again.json()["steps"][0]) == {second["id"]}
    assert again.json()["steps"][0]["assignee_id"] == second["id"]
    back = await client.patch(
        f"/api/users/{first['id']}",
        headers=admin,
        json={"absence": "none"},
    )
    assert back.status_code == 200
    restored = await client.get(f"/api/orders/{order['id']}", headers=admin)
    assert restored.json()["steps"][0]["assignee_id"] == second["id"]
    assert team_ids(restored.json()["steps"][0]) == {second["id"]}


@pytest.mark.asyncio
async def test_technologist_cannot_open_orders(client, admin) -> None:
    insert_user(
        surname="Технолог",
        name="",
        phone="+380501110036",
        role_id=3,
        employee_code="TECH36",
    )
    headers = await login(client, "TECH36")
    denied = await client.get("/api/orders", headers=headers)
    assert denied.status_code == 403
    assert denied.json()["detail"] == "Немає доступу."


@pytest.mark.asyncio
async def test_disabled_route_operation_blocks_launch(client, admin) -> None:
    part = await make_part(client, admin, "ORD-11", "Болт", [("Балансування", "10")])
    catalog = await client.get("/api/operations?active=all&sort=code&order=asc", headers=admin)
    operation = next(row for row in catalog.json() if row["name"] == "Балансування")
    hidden = await client.put(
        f"/api/operations/{operation['id']}",
        headers=admin,
        json={"name": operation["name"], "description": "", "is_active": False},
    )
    assert hidden.status_code == 200
    launched = await client.post(
        "/api/orders",
        headers=admin,
        json={"items": [{"part_id": part["id"], "quantity": 2}]},
    )
    assert launched.status_code == 422
    assert launched.json()["detail"] == "Операція вимкнена."


@pytest.mark.asyncio
async def test_removing_operation_releases_unstarted_step(client, admin) -> None:
    part = await make_part(client, admin, "ORD-12", "Болт", [("Балансування", "10")])
    first = await make_executor(
        client,
        admin,
        surname="Авраменко",
        code="EXEC37",
        phone="+380501110037",
        operations=["Балансування"],
    )
    second = await make_executor(
        client,
        admin,
        surname="Бойко",
        code="EXEC38",
        phone="+380501110038",
        operations=["Балансування"],
    )
    order = (
        await client.post(
            "/api/orders",
            headers=admin,
            json={"items": [{"part_id": part["id"], "quantity": 2}]},
        )
    ).json()[0]
    assert order["steps"][0]["assignee_id"] == first["id"]
    cleared = await client.put(
        f"/api/users/{first['id']}/operations",
        headers=admin,
        json=[],
    )
    assert cleared.status_code == 200
    again = await client.get(f"/api/orders/{order['id']}", headers=admin)
    assert team_ids(again.json()["steps"][0]) == {second["id"]}
    assert again.json()["steps"][0]["assignee_id"] == second["id"]


@pytest.mark.asyncio
async def test_pause_drops_load_and_resume_keeps_assignee(client, admin) -> None:
    part = await make_part(client, admin, "ORD-13", "Болт", [("Балансування", "10")])
    worker = await make_executor(
        client,
        admin,
        surname="Бахмач",
        code="EXEC39",
        phone="+380501110039",
        operations=["Балансування"],
    )
    order = (
        await client.post(
            "/api/orders",
            headers=admin,
            json={"items": [{"part_id": part["id"], "quantity": 3}]},
        )
    ).json()[0]
    step_id = order["steps"][0]["id"]
    await take_step(client, admin, step_id)
    rewind_clock(step_id, seconds=50)
    paused = await client.patch(
        f"/api/orders/{order['id']}",
        headers=admin,
        json={"status": "paused"},
    )
    assert paused.status_code == 200
    assert paused.json()["status"] == "paused"
    paused_step = paused.json()["steps"][0]
    assert paused_step["clock_started_at"] is None
    assert paused_step["spent_minutes"] == 0
    load = await client.get("/api/orders/load", headers=admin)
    person = next(row for row in load.json() if row["id"] == worker["id"])
    assert float(person["open_minutes"]) == 0
    resumed = await client.patch(
        f"/api/orders/{order['id']}",
        headers=admin,
        json={"status": "in_progress"},
    )
    assert resumed.json()["steps"][0]["assignee_id"] == worker["id"]
    assert resumed.json()["steps"][0]["clock_started_at"] is not None
    rewind_clock(step_id, seconds=50)
    paused_again = await client.patch(
        f"/api/orders/{order['id']}",
        headers=admin,
        json={"status": "paused"},
    )
    again_step = paused_again.json()["steps"][0]
    assert again_step["clock_started_at"] is None
    assert again_step["spent_minutes"] >= 1
    listed = await client.get("/api/orders?unassigned=true", headers=admin)
    assert listed.json()["total"] == 0


@pytest.mark.asyncio
async def test_list_includes_the_full_step_chain(client, admin) -> None:
    part = await make_part(
        client,
        admin,
        "ORD-14",
        "Болт",
        [("Балансування", "10"), ("Вирубування", "5")],
    )
    await make_executor(
        client,
        admin,
        surname="Бахмач",
        code="EXEC40",
        phone="+380501110040",
        operations=["Балансування", "Вирубування"],
    )
    launched = await client.post(
        "/api/orders",
        headers=admin,
        json={"items": [{"part_id": part["id"], "quantity": 4}]},
    )
    assert launched.status_code == 201
    listed = await client.get("/api/orders", headers=admin)
    assert listed.status_code == 200
    order = listed.json()["items"][0]
    assert [step["step_no"] for step in order["steps"]] == [1, 2]
    assert order["steps"][0]["operation_name"] == "Балансування"
    assert order["steps"][1]["operation_name"] == "Вирубування"
    assert order["steps"][1]["status"] == "waiting"
    assert order["steps"][0]["assignee_name"] == "Бахмач"
    assert order["steps"][1]["assignee_name"] == "Бахмач"


@pytest.mark.asyncio
async def test_admin_can_delete_an_order(client, admin) -> None:
    part = await make_part(client, admin, "ORD-15", "Болт", [("Балансування", "10")])
    worker = await make_executor(
        client,
        admin,
        surname="Бахмач",
        code="EXEC41",
        phone="+380501110041",
        operations=["Балансування"],
    )
    order = (
        await client.post(
            "/api/orders",
            headers=admin,
            json={"items": [{"part_id": part["id"], "quantity": 2}]},
        )
    ).json()[0]
    deleted = await client.delete(f"/api/orders/{order['id']}", headers=admin)
    assert deleted.status_code == 204
    missing = await client.get(f"/api/orders/{order['id']}", headers=admin)
    assert missing.status_code == 404
    listed = await client.get("/api/orders", headers=admin)
    assert listed.json()["total"] == 0
    load = await client.get("/api/orders/load", headers=admin)
    person = next(row for row in load.json() if row["id"] == worker["id"])
    assert float(person["open_minutes"]) == 0
    again = await client.delete(f"/api/orders/{order['id']}", headers=admin)
    assert again.status_code == 404


@pytest.mark.asyncio
async def test_executor_cannot_delete_an_order(client, admin) -> None:
    part = await make_part(client, admin, "ORD-16", "Болт", [("Балансування", "10")])
    await make_executor(
        client,
        admin,
        surname="Бахмач",
        code="EXEC42",
        phone="+380501110042",
        operations=["Балансування"],
    )
    headers = await login(client, "EXEC42")
    order = (
        await client.post(
            "/api/orders",
            headers=admin,
            json={"items": [{"part_id": part["id"], "quantity": 2}]},
        )
    ).json()[0]
    denied = await client.delete(f"/api/orders/{order['id']}", headers=headers)
    assert denied.status_code == 403
    assert denied.json()["detail"] == "Немає доступу."


@pytest.mark.asyncio
async def test_launch_assigns_every_step_and_keeps_later_steps_closed(client, admin) -> None:
    part = await make_part(
        client,
        admin,
        "ORD-17",
        "Гайка",
        [("Відрізна", "1"), ("Токарно-револьверна", "2"), ("Токарна", "3")],
    )
    cutter = await make_executor(
        client,
        admin,
        surname="Прийма",
        code="EXEC43",
        phone="+380501110043",
        operations=["Відрізна"],
    )
    turner = await make_executor(
        client,
        admin,
        surname="Коваль",
        code="EXEC44",
        phone="+380501110044",
        operations=["Токарно-револьверна", "Токарна"],
    )
    launched = await client.post(
        "/api/orders",
        headers=admin,
        json={"items": [{"part_id": part["id"], "quantity": 6}]},
    )
    assert launched.status_code == 201
    body = launched.json()[0]
    steps = body["steps"]
    assert [step["assignee_id"] for step in steps] == [cutter["id"], turner["id"], turner["id"]]
    assert team_ids(steps[0]) == {cutter["id"]}
    assert team_ids(steps[1]) == {turner["id"]}
    assert team_ids(steps[2]) == {turner["id"]}
    assert [step["assignee_name"] for step in steps] == ["Прийма", "Коваль", "Коваль"]
    assert steps[0]["status"] == "done"
    assert steps[0]["qty_good"] == 6
    assert steps[1]["status"] == "assigned"
    assert steps[2]["status"] == "waiting"
    assert body["people_chain"] == ["Прийма", "Коваль"]
    load = await client.get("/api/orders/load", headers=admin)
    cutter_load = next(row for row in load.json() if row["id"] == cutter["id"])
    turner_load = next(row for row in load.json() if row["id"] == turner["id"])
    assert float(cutter_load["open_minutes"]) == 0
    assert float(turner_load["open_minutes"]) == 30
    unassigned = await client.get("/api/orders?unassigned=true", headers=admin)
    assert unassigned.json()["total"] == 0
    helper = await make_executor(
        client,
        admin,
        surname="Лисенко",
        code="EXEC43B",
        phone="+380501110143",
        operations=["Відрізна"],
    )
    listed = await client.get(f"/api/orders/{body['id']}", headers=admin)
    assert listed.json()["steps"][0]["assignee_id"] == cutter["id"]
    assert helper["id"] not in team_ids(listed.json()["steps"][0])
    headers = await login(client, "EXEC44")
    tasks = await client.get("/api/me/tasks", headers=headers)
    assert tasks.status_code == 200
    assert [row["id"] for row in tasks.json()] == [steps[1]["id"]]
    taken = await client.post(f"/api/order-steps/{steps[1]['id']}/start", headers=headers)
    assert taken.status_code == 200
    assert taken.json()["status"] == "in_progress"
    handed = steps[0]
    assert handed["started_at"] is not None
    assert handed["finished_at"] is not None
    assert handed["finished_at"] >= handed["started_at"]
    listed = await client.get(f"/api/orders?assignee_id={cutter['id']}", headers=admin)
    assert listed.status_code == 200
    assert listed.json()["total"] == 1
    assert listed.json()["items"][0]["steps"][0]["finished_at"] == handed["finished_at"]
    other = await client.get(f"/api/orders?assignee_id={turner['id']}", headers=admin)
    assert other.json()["total"] == 1


@pytest.mark.asyncio
async def test_orders_require_auth(client) -> None:
    assert (await client.get("/api/orders")).status_code == 401
    assert (await client.get("/api/orders/load")).status_code == 401
    assert (
        await client.post("/api/orders", json={"items": [{"part_id": 1, "quantity": 1}]})
    ).status_code == 401
    assert (await client.get("/api/orders/1")).status_code == 401
    assert (await client.patch("/api/orders/1", json={"status": "paused"})).status_code == 401
    assert (await client.delete("/api/orders/1")).status_code == 401
    assert (await client.get("/api/order-steps/1/candidates")).status_code == 401
    assert (
        await client.post("/api/order-steps/1/assign", json={"user_id": 1})
    ).status_code == 401
    assert (await client.post("/api/order-steps/1/start")).status_code == 401
    assert (
        await client.post(
            "/api/order-steps/1/finish",
            json={"qty_good": 1, "qty_scrap": 0},
        )
    ).status_code == 401
    assert (
        await client.patch(
            "/api/order-steps/1/quantities",
            json={"qty_good": 1, "qty_scrap": 0},
        )
    ).status_code == 401
    assert (await client.post("/api/orders/launch", json={"ids": [1]})).status_code == 401
    assert (await client.post("/api/order-steps/1/break")).status_code == 401
    assert (await client.post("/api/order-steps/1/repair")).status_code == 401
    assert (await client.post("/api/order-steps/1/release")).status_code == 401
    assert (
        await client.post(
            "/api/order-steps/1/handoff",
            json={"from_user_id": 1, "to_user_id": 2},
        )
    ).status_code == 401
    assert (await client.get("/api/me/tasks")).status_code == 401


@pytest.mark.asyncio
async def test_executor_cannot_start_or_finish_another_persons_step(client, admin) -> None:
    part = await make_part(client, admin, "ORD-24", "Болт", [("Балансування", "10")])
    first = await make_executor(
        client,
        admin,
        surname="Авраменко",
        code="EXEC51",
        phone="+380501110051",
        operations=["Балансування"],
    )
    second = await make_executor(
        client,
        admin,
        surname="Бахмач",
        code="EXEC52",
        phone="+380501110052",
        operations=["Балансування"],
    )
    outsider = await make_executor(
        client,
        admin,
        surname="Сторонній",
        code="EXEC52B",
        phone="+380501110152",
        operations=["Вирубування"],
    )
    order = (
        await client.post(
            "/api/orders",
            headers=admin,
            json={"items": [{"part_id": part["id"], "quantity": 3}]},
        )
    ).json()[0]
    step_id = order["steps"][0]["id"]
    assert order["steps"][0]["assignee_id"] == first["id"]
    assert team_ids(order["steps"][0]) == {first["id"]}
    headers = await login(client, "EXEC52B")
    started = await client.post(f"/api/order-steps/{step_id}/start", headers=headers)
    assert started.status_code == 403
    assert started.json()["detail"] == "Немає доступу."
    other_take = await client.post(
        f"/api/order-steps/{step_id}/start",
        headers=await login(client, "EXEC52"),
    )
    assert other_take.status_code == 403
    taken = await client.post(f"/api/order-steps/{step_id}/start", headers=await login(client, "EXEC51"))
    assert taken.status_code == 200
    finished = await client.post(
        f"/api/order-steps/{step_id}/finish",
        headers=await login(client, "EXEC52"),
        json={"qty_good": 3, "qty_scrap": 0},
    )
    assert finished.status_code == 403
    assert finished.json()["detail"] == "Немає доступу."
    assert outsider["id"] not in team_ids(order["steps"][0])
    assert second["id"] not in team_ids(order["steps"][0])


@pytest.mark.asyncio
async def test_executor_cannot_launch_break_or_repair(client, admin) -> None:
    part = await make_part(client, admin, "ORD-24B", "Болт", [("Балансування", "10")])
    await make_executor(
        client,
        admin,
        surname="Бахмач",
        code="EXEC74",
        phone="+380501110074",
        operations=["Балансування"],
    )
    headers = await login(client, "EXEC74")
    draft = (
        await client.post(
            "/api/orders",
            headers=admin,
            json={"items": [{"part_id": part["id"], "quantity": 2}], "launch": False},
        )
    ).json()[0]
    launched = await client.post("/api/orders/launch", headers=headers, json={"ids": [draft["id"]]})
    assert launched.status_code == 403
    assert launched.json()["detail"] == "Немає доступу."
    order = (
        await client.post(
            "/api/orders",
            headers=admin,
            json={"items": [{"part_id": part["id"], "quantity": 2}]},
        )
    ).json()[0]
    step_id = order["steps"][0]["id"]
    await take_step(client, admin, step_id)
    broken = await client.post(f"/api/order-steps/{step_id}/break", headers=headers)
    assert broken.status_code == 403
    assert broken.json()["detail"] == "Немає доступу."
    marked = await client.post(f"/api/order-steps/{step_id}/break", headers=admin)
    assert marked.status_code == 200
    repaired = await client.post(f"/api/order-steps/{step_id}/repair", headers=headers)
    assert repaired.status_code == 403
    assert repaired.json()["detail"] == "Немає доступу."


@pytest.mark.asyncio
async def test_cancel_stops_in_progress_step(client, admin) -> None:
    part = await make_part(client, admin, "ORD-19", "Болт", [("Балансування", "10")])
    await make_executor(
        client,
        admin,
        surname="Бахмач",
        code="EXEC45",
        phone="+380501110045",
        operations=["Балансування"],
    )
    order = (
        await client.post(
            "/api/orders",
            headers=admin,
            json={"items": [{"part_id": part["id"], "quantity": 4}]},
        )
    ).json()[0]
    step_id = order["steps"][0]["id"]
    await take_step(client, admin, step_id)
    cancelled = await client.patch(
        f"/api/orders/{order['id']}",
        headers=admin,
        json={"status": "cancelled"},
    )
    assert cancelled.status_code == 200
    step = cancelled.json()["steps"][0]
    assert step["status"] == "queued"
    assert step["assignee_id"] is None
    assert step["started_at"] is None
    closed = await client.post(
        f"/api/order-steps/{step_id}/finish",
        headers=admin,
        json={"qty_good": 4, "qty_scrap": 0},
    )
    assert closed.status_code == 422
    assert closed.json()["detail"] == "Завдання не в роботі."


@pytest.mark.asyncio
async def test_correct_quantities_only_while_order_open(client, admin) -> None:
    part = await make_part(
        client,
        admin,
        "ORD-20",
        "Болт",
        [("Балансування", "10"), ("Вирубування", "4")],
    )
    await make_executor(
        client,
        admin,
        surname="Бахмач",
        code="EXEC46",
        phone="+380501110046",
        operations=["Балансування", "Вирубування"],
    )
    order = (
        await client.post(
            "/api/orders",
            headers=admin,
            json={"items": [{"part_id": part["id"], "quantity": 10}]},
        )
    ).json()[0]
    await take_step(client, admin, order["steps"][0]["id"])
    finished = await client.post(
        f"/api/order-steps/{order['steps'][0]['id']}/finish",
        headers=admin,
        json={"qty_good": 8, "qty_scrap": 2, "scrap_note": "Розмір"},
    )
    assert finished.status_code == 200
    cancelled = await client.patch(
        f"/api/orders/{order['id']}",
        headers=admin,
        json={"status": "cancelled"},
    )
    assert cancelled.status_code == 200
    denied = await client.patch(
        f"/api/order-steps/{order['steps'][0]['id']}/quantities",
        headers=admin,
        json={"qty_good": 7, "qty_scrap": 3, "scrap_note": "Поверхня"},
    )
    assert denied.status_code == 422
    assert denied.json()["detail"] == "Виправити можна лише завдання в роботі, на паузі або вже закрите."
    listed = await client.get(f"/api/orders/{order['id']}", headers=admin)
    assert listed.json()["steps"][0]["qty_good"] == 8
    assert listed.json()["steps"][1]["status"] == "queued"
    assert listed.json()["steps"][1]["qty_in"] == 8


@pytest.mark.asyncio
async def test_correct_last_step_after_order_done(client, admin) -> None:
    part = await make_part(client, admin, "ORD-20B", "Болт", [("Балансування", "10")])
    await make_executor(
        client,
        admin,
        surname="Бахмач",
        code="EXEC46B",
        phone="+380501110146",
        operations=["Балансування"],
    )
    order = (
        await client.post(
            "/api/orders",
            headers=admin,
            json={"items": [{"part_id": part["id"], "quantity": 4}]},
        )
    ).json()[0]
    await take_step(client, admin, order["steps"][0]["id"])
    finished = await client.post(
        f"/api/order-steps/{order['steps'][0]['id']}/finish",
        headers=admin,
        json={"qty_good": 4, "qty_scrap": 0},
    )
    assert finished.status_code == 200
    assert finished.json()["status"] == "done"
    corrected = await client.patch(
        f"/api/order-steps/{order['steps'][0]['id']}/quantities",
        headers=admin,
        json={"qty_good": 3, "qty_scrap": 1, "scrap_note": "Розмір"},
    )
    assert corrected.status_code == 200
    body = corrected.json()
    assert body["status"] == "done"
    assert body["qty_finished"] == 3
    assert body["qty_scrap"] == 1
    assert body["steps"][0]["scrap_note"] == "Розмір"


@pytest.mark.asyncio
async def test_correct_all_scrap_reopens_later_steps(client, admin) -> None:
    part = await make_part(
        client,
        admin,
        "ORD-20C",
        "Болт",
        [("Балансування", "10"), ("Вирубування", "4")],
    )
    await make_executor(
        client,
        admin,
        surname="Бахмач",
        code="EXEC46C",
        phone="+380501110147",
        operations=["Балансування", "Вирубування"],
    )
    order = (
        await client.post(
            "/api/orders",
            headers=admin,
            json={"items": [{"part_id": part["id"], "quantity": 4}]},
        )
    ).json()[0]
    await take_step(client, admin, order["steps"][0]["id"])
    finished = await client.post(
        f"/api/order-steps/{order['steps'][0]['id']}/finish",
        headers=admin,
        json={"qty_good": 0, "qty_scrap": 4, "scrap_note": "Розмір"},
    )
    assert finished.status_code == 200
    assert finished.json()["status"] == "done"
    assert finished.json()["steps"][1]["status"] == "skipped"
    corrected = await client.patch(
        f"/api/order-steps/{order['steps'][0]['id']}/quantities",
        headers=admin,
        json={"qty_good": 3, "qty_scrap": 1, "scrap_note": "Поверхня"},
    )
    assert corrected.status_code == 200
    body = corrected.json()
    assert body["status"] == "in_progress"
    assert body["qty_current"] == 3
    assert body["steps"][1]["status"] == "assigned"
    assert body["steps"][1]["qty_in"] == 3


@pytest.mark.asyncio
async def test_deleting_assignee_redispatches_open_step(client, admin) -> None:
    part = await make_part(client, admin, "ORD-21", "Болт", [("Балансування", "10")])
    first = await make_executor(
        client,
        admin,
        surname="Авраменко",
        code="EXEC47",
        phone="+380501110047",
        operations=["Балансування"],
    )
    second = await make_executor(
        client,
        admin,
        surname="Бахмач",
        code="EXEC48",
        phone="+380501110048",
        operations=["Балансування"],
    )
    order = (
        await client.post(
            "/api/orders",
            headers=admin,
            json={"items": [{"part_id": part["id"], "quantity": 3}]},
        )
    ).json()[0]
    assert order["steps"][0]["assignee_id"] == first["id"]
    deleted = await client.delete(f"/api/users/{first['id']}", headers=admin)
    assert deleted.status_code == 204
    listed = await client.get(f"/api/orders/{order['id']}", headers=admin)
    step = listed.json()["steps"][0]
    assert step["status"] == "assigned"
    assert step["assignee_id"] == second["id"]
    assert team_ids(step) == {second["id"]}


@pytest.mark.asyncio
async def test_deleting_assignee_releases_in_progress_step(client, admin) -> None:
    part = await make_part(client, admin, "ORD-25", "Болт", [("Балансування", "10")])
    first = await make_executor(
        client,
        admin,
        surname="Авраменко",
        code="EXEC53",
        phone="+380501110053",
        operations=["Балансування"],
    )
    second = await make_executor(
        client,
        admin,
        surname="Бахмач",
        code="EXEC54",
        phone="+380501110054",
        operations=["Балансування"],
    )
    order = (
        await client.post(
            "/api/orders",
            headers=admin,
            json={"items": [{"part_id": part["id"], "quantity": 3}]},
        )
    ).json()[0]
    taken = await take_step(client, admin, order["steps"][0]["id"])
    assigned_id = taken["assignee_id"]
    other_id = second["id"] if assigned_id == first["id"] else first["id"]
    deleted = await client.delete(f"/api/users/{assigned_id}", headers=admin)
    assert deleted.status_code == 204
    listed = await client.get(f"/api/orders/{order['id']}", headers=admin)
    step = listed.json()["steps"][0]
    assert step["status"] == "assigned"
    assert step["assignee_id"] == other_id
    assert team_ids(step) == {other_id}
    assert step["started_at"] is None
    queue = await client.get("/api/orders?unassigned=true", headers=admin)
    assert queue.json()["total"] == 0


@pytest.mark.asyncio
async def test_deleting_assignee_redispatches_paused_order(client, admin) -> None:
    part = await make_part(client, admin, "ORD-26", "Болт", [("Балансування", "10")])
    first = await make_executor(
        client,
        admin,
        surname="Авраменко",
        code="EXEC55",
        phone="+380501110055",
        operations=["Балансування"],
    )
    second = await make_executor(
        client,
        admin,
        surname="Бахмач",
        code="EXEC56",
        phone="+380501110056",
        operations=["Балансування"],
    )
    third = await make_executor(
        client,
        admin,
        surname="Коваль",
        code="EXEC57",
        phone="+380501110057",
        operations=["Балансування"],
    )
    assigned_order = (
        await client.post(
            "/api/orders",
            headers=admin,
            json={"items": [{"part_id": part["id"], "quantity": 3}]},
        )
    ).json()[0]
    assert assigned_order["steps"][0]["assignee_id"] == first["id"]
    paused = await client.patch(
        f"/api/orders/{assigned_order['id']}",
        headers=admin,
        json={"status": "paused"},
    )
    assert paused.status_code == 200
    deleted = await client.delete(f"/api/users/{first['id']}", headers=admin)
    assert deleted.status_code == 204
    listed = await client.get(f"/api/orders/{assigned_order['id']}", headers=admin)
    step = listed.json()["steps"][0]
    assert listed.json()["status"] == "paused"
    assert step["status"] == "assigned"
    assert step["assignee_id"] == second["id"]
    assert team_ids(step) == {second["id"]}

    started_order = (
        await client.post(
            "/api/orders",
            headers=admin,
            json={"items": [{"part_id": part["id"], "quantity": 2}]},
        )
    ).json()[0]
    taken = await take_step(client, admin, started_order["steps"][0]["id"])
    started_id = taken["assignee_id"]
    leftover_id = third["id"] if started_id == second["id"] else second["id"]
    paused_started = await client.patch(
        f"/api/orders/{started_order['id']}",
        headers=admin,
        json={"status": "paused"},
    )
    assert paused_started.status_code == 200
    deleted_started = await client.delete(f"/api/users/{started_id}", headers=admin)
    assert deleted_started.status_code == 204
    after = await client.get(f"/api/orders/{started_order['id']}", headers=admin)
    started_step = after.json()["steps"][0]
    assert after.json()["status"] == "paused"
    assert started_step["status"] == "assigned"
    assert started_step["assignee_id"] == leftover_id
    assert team_ids(started_step) == {leftover_id}
    assert started_id not in team_ids(started_step)
    assert started_step["started_at"] is None


@pytest.mark.asyncio
async def test_list_and_detail_do_not_replan_waiting_steps(client, admin) -> None:
    part = await make_part(
        client,
        admin,
        "ORD-22",
        "Болт",
        [("Балансування", "10"), ("Вирубування", "4")],
    )
    await make_executor(
        client,
        admin,
        surname="Бахмач",
        code="EXEC49",
        phone="+380501110049",
        operations=["Балансування", "Вирубування"],
    )
    order = (
        await client.post(
            "/api/orders",
            headers=admin,
            json={"items": [{"part_id": part["id"], "quantity": 5}]},
        )
    ).json()[0]
    waiting_id = order["steps"][1]["id"]
    with psycopg.connect(_db_url(), autocommit=True) as connection:
        connection.execute(
            "UPDATE order_steps SET assignee_id = NULL, assigned_at = NULL WHERE id = %s",
            (waiting_id,),
        )
    listed = await client.get("/api/orders", headers=admin)
    assert listed.status_code == 200
    item = next(row for row in listed.json()["items"] if row["id"] == order["id"])
    assert item["steps"][1]["assignee_id"] is None
    detail = await client.get(f"/api/orders/{order['id']}", headers=admin)
    assert detail.status_code == 200
    assert detail.json()["steps"][1]["assignee_id"] is None


@pytest.mark.asyncio
async def test_order_search_escapes_like_wildcards(client, admin) -> None:
    part = await make_part(client, admin, "ORD-23", "Болт", [("Балансування", "10")])
    await make_executor(
        client,
        admin,
        surname="Бахмач",
        code="EXEC50",
        phone="+380501110050",
        operations=["Балансування"],
    )
    launched = await client.post(
        "/api/orders",
        headers=admin,
        json={"items": [{"part_id": part["id"], "quantity": 2}]},
    )
    assert launched.status_code == 201
    matched = await client.get("/api/orders?q=ORD-23", headers=admin)
    assert matched.status_code == 200
    assert matched.json()["total"] == 1
    wildcard = await client.get("/api/orders?q=ORD_23", headers=admin)
    assert wildcard.status_code == 200
    assert wildcard.json()["total"] == 0
    percent = await client.get("/api/orders?q=%", headers=admin)
    assert percent.status_code == 200
    assert percent.json()["total"] == 0


@pytest.mark.asyncio
async def test_executor_cannot_start_a_second_step(client, admin) -> None:
    part = await make_part(client, admin, "ORD-27", "Болт", [("Балансування", "10")])
    worker = await make_executor(
        client,
        admin,
        surname="Прийма",
        code="EXEC58",
        phone="+380501110058",
        operations=["Балансування"],
    )
    first = (
        await client.post(
            "/api/orders",
            headers=admin,
            json={"items": [{"part_id": part["id"], "quantity": 2}]},
        )
    ).json()[0]
    second = (
        await client.post(
            "/api/orders",
            headers=admin,
            json={"items": [{"part_id": part["id"], "quantity": 3}]},
        )
    ).json()[0]
    assert worker["id"] in team_ids(first["steps"][0])
    assert worker["id"] in team_ids(second["steps"][0])
    headers = await login(client, "EXEC58")
    taken = await client.post(
        f"/api/order-steps/{first['steps'][0]['id']}/start",
        headers=headers,
    )
    assert taken.status_code == 200
    blocked = await client.post(
        f"/api/order-steps/{second['steps'][0]['id']}/start",
        headers=headers,
    )
    assert blocked.status_code == 422
    assert blocked.json()["detail"] == "Спочатку завершіть операцію, яка уже в роботі."
    admin_blocked = await client.post(
        f"/api/order-steps/{second['steps'][0]['id']}/start",
        headers=admin,
    )
    assert admin_blocked.status_code == 422
    assert admin_blocked.json()["detail"] == "Спочатку завершіть операцію, яка уже в роботі."
    finished = await client.post(
        f"/api/order-steps/{first['steps'][0]['id']}/finish",
        headers=headers,
        json={"qty_good": 2, "qty_scrap": 0},
    )
    assert finished.status_code == 200
    next_taken = await client.post(
        f"/api/order-steps/{second['steps'][0]['id']}/start",
        headers=headers,
    )
    assert next_taken.status_code == 200
    assert next_taken.json()["status"] == "in_progress"


@pytest.mark.asyncio
async def test_pause_lets_executor_start_another_step(client, admin) -> None:
    part = await make_part(client, admin, "ORD-28", "Болт", [("Балансування", "10")])
    worker = await make_executor(
        client,
        admin,
        surname="Прийма",
        code="EXEC59",
        phone="+380501110059",
        operations=["Балансування"],
    )
    first = (
        await client.post(
            "/api/orders",
            headers=admin,
            json={"items": [{"part_id": part["id"], "quantity": 2}]},
        )
    ).json()[0]
    second = (
        await client.post(
            "/api/orders",
            headers=admin,
            json={"items": [{"part_id": part["id"], "quantity": 3}]},
        )
    ).json()[0]
    assert worker["id"] in team_ids(first["steps"][0])
    assert worker["id"] in team_ids(second["steps"][0])
    headers = await login(client, "EXEC59")
    taken = await client.post(
        f"/api/order-steps/{first['steps'][0]['id']}/start",
        headers=headers,
    )
    assert taken.status_code == 200
    paused = await client.patch(
        f"/api/orders/{first['id']}",
        headers=admin,
        json={"status": "paused"},
    )
    assert paused.status_code == 200
    assert paused.json()["steps"][0]["status"] == "in_progress"
    mine = await client.get("/api/me/tasks", headers=headers)
    assert mine.status_code == 200
    assert [row["id"] for row in mine.json()] == [second["steps"][0]["id"]]
    blocked_finish = await client.post(
        f"/api/order-steps/{first['steps'][0]['id']}/finish",
        headers=headers,
        json={"qty_good": 2, "qty_scrap": 0},
    )
    assert blocked_finish.status_code == 422
    started_second = await client.post(
        f"/api/order-steps/{second['steps'][0]['id']}/start",
        headers=headers,
    )
    assert started_second.status_code == 200
    assert started_second.json()["status"] == "in_progress"
    blocked_resume = await client.patch(
        f"/api/orders/{first['id']}",
        headers=admin,
        json={"status": "in_progress"},
    )
    assert blocked_resume.status_code == 422
    assert blocked_resume.json()["detail"] == "У людини вже є інша операція у роботі."


@pytest.mark.asyncio
async def test_cannot_assign_in_progress_step_to_busy_person(client, admin) -> None:
    first_part = await make_part(client, admin, "ORD-29A", "Болт", [("Балансування", "10")])
    second_part = await make_part(client, admin, "ORD-29B", "Гайка", [("Балансування", "10")])
    holder = await make_executor(
        client,
        admin,
        surname="Прийма",
        code="EXEC60",
        phone="+380501110060",
        operations=["Балансування"],
    )
    other = await make_executor(
        client,
        admin,
        surname="Коляда",
        code="EXEC61",
        phone="+380501110061",
        operations=["Балансування"],
    )
    first = (
        await client.post(
            "/api/orders",
            headers=admin,
            json={"items": [{"part_id": first_part["id"], "quantity": 2}]},
        )
    ).json()[0]
    second = (
        await client.post(
            "/api/orders",
            headers=admin,
            json={"items": [{"part_id": second_part["id"], "quantity": 3}]},
        )
    ).json()[0]
    first_assignee = first["steps"][0]["assignee_id"]
    second_assignee = second["steps"][0]["assignee_id"]
    assert {first_assignee, second_assignee} == {holder["id"], other["id"]}
    started_first = await client.post(
        f"/api/order-steps/{first['steps'][0]['id']}/start",
        headers={**admin, "Content-Type": "application/json"},
        json={"user_id": first_assignee},
    )
    started_second = await client.post(
        f"/api/order-steps/{second['steps'][0]['id']}/start",
        headers={**admin, "Content-Type": "application/json"},
        json={"user_id": second_assignee},
    )
    assert started_first.status_code == 200
    assert started_second.status_code == 200
    blocked = await client.post(
        f"/api/order-steps/{first['steps'][0]['id']}/assign",
        headers=admin,
        json={"user_id": second_assignee},
    )
    assert blocked.status_code == 422
    assert blocked.json()["detail"] == "У людини вже є операція у роботі."
    still = await client.get(f"/api/orders/{first['id']}", headers=admin)
    assert still.json()["steps"][0]["assignee_id"] == first_assignee
    assert still.json()["steps"][0]["status"] == "in_progress"


@pytest.mark.asyncio
async def test_create_without_launch_stays_draft_until_launch(client, admin) -> None:
    part = await make_part(client, admin, "ORD-30", "Болт", [("Балансування", "10")])
    worker = await make_executor(
        client,
        admin,
        surname="Бахмач",
        code="EXEC70",
        phone="+380501110070",
        operations=["Балансування"],
    )
    created = await client.post(
        "/api/orders",
        headers=admin,
        json={
            "launch": False,
            "items": [
                {
                    "part_id": part["id"],
                    "quantity": 6,
                    "project": "2026 442R",
                    "material": "ст 45",
                    "hot": True,
                }
            ],
        },
    )
    assert created.status_code == 201
    draft = created.json()[0]
    assert draft["status"] == "draft"
    assert draft["hot"] is True
    assert draft["project"] == "2026 442R"
    assert draft["material"] == "ст 45"
    assert draft["steps"][0]["status"] == "waiting"
    assert draft["steps"][0]["assignee_id"] is None
    hidden = await client.get("/api/orders", headers=admin)
    assert hidden.json()["total"] == 0
    listed = await client.get("/api/orders?drafts=true", headers=admin)
    assert listed.json()["total"] == 1
    blocked = await client.post(
        f"/api/order-steps/{draft['steps'][0]['id']}/start",
        headers=admin,
    )
    assert blocked.status_code == 422
    launched = await client.post(
        "/api/orders/launch",
        headers=admin,
        json={"ids": [draft["id"]]},
    )
    assert launched.status_code == 200
    order = launched.json()[0]
    assert order["status"] == "in_progress"
    assert order["steps"][0]["status"] == "assigned"
    assert order["steps"][0]["assignee_id"] == worker["id"]
    assert team_ids(order["steps"][0]) == {worker["id"]}
    again = await client.post("/api/orders/launch", headers=admin, json={"ids": [draft["id"]]})
    assert again.status_code == 422


@pytest.mark.asyncio
async def test_hot_toggle_and_search_by_project(client, admin) -> None:
    part = await make_part(client, admin, "ORD-31", "Вал", [("Балансування", "10")])
    await make_executor(
        client,
        admin,
        surname="Бахмач",
        code="EXEC71H",
        phone="+380501110171",
        operations=["Балансування"],
    )
    created = await client.post(
        "/api/orders",
        headers=admin,
        json={
            "items": [
                {
                    "part_id": part["id"],
                    "quantity": 2,
                    "project": "2026 451R",
                    "material": "ст 40Х",
                }
            ]
        },
    )
    order = created.json()[0]
    patched = await client.patch(
        f"/api/orders/{order['id']}",
        headers=admin,
        json={"hot": True},
    )
    assert patched.status_code == 200
    assert patched.json()["hot"] is True
    found = await client.get("/api/orders?q=451R", headers=admin)
    assert found.json()["total"] == 1
    assert found.json()["items"][0]["id"] == order["id"]


@pytest.mark.asyncio
async def test_breakdown_stops_finish_until_repair(client, admin) -> None:
    part = await make_part(client, admin, "ORD-32", "Болт", [("Балансування", "10")])
    await make_executor(
        client,
        admin,
        surname="Бахмач",
        code="EXEC71",
        phone="+380501110071",
        operations=["Балансування"],
    )
    order = (
        await client.post(
            "/api/orders",
            headers=admin,
            json={"items": [{"part_id": part["id"], "quantity": 3}]},
        )
    ).json()[0]
    step_id = order["steps"][0]["id"]
    await take_step(client, admin, step_id)
    broken = await client.post(f"/api/order-steps/{step_id}/break", headers=admin)
    assert broken.status_code == 200
    assert broken.json()["steps"][0]["broken"] is True
    assert broken.json()["steps"][0]["clock_started_at"] is None
    blocked = await client.post(
        f"/api/order-steps/{step_id}/finish",
        headers=admin,
        json={"qty_good": 3, "qty_scrap": 0},
    )
    assert blocked.status_code == 422
    assert blocked.json()["detail"] == "Спочатку полагодьте операцію."
    repaired = await client.post(f"/api/order-steps/{step_id}/repair", headers=admin)
    assert repaired.status_code == 200
    assert repaired.json()["steps"][0]["broken"] is False
    assert repaired.json()["steps"][0]["clock_started_at"] is not None
    finished = await client.post(
        f"/api/order-steps/{step_id}/finish",
        headers=admin,
        json={"qty_good": 3, "qty_scrap": 0, "scrap_note": "Розмір"},
    )
    assert finished.status_code == 200
    assert finished.json()["status"] == "done"


@pytest.mark.asyncio
async def test_transfer_in_progress_keeps_minutes_and_requires_take(client, admin) -> None:
    part = await make_part(client, admin, "ORD-33", "Болт", [("Балансування", "10")])
    first = await make_executor(
        client,
        admin,
        surname="Бахмач",
        code="EXEC72",
        phone="+380501110072",
        operations=["Балансування"],
    )
    second = await make_executor(
        client,
        admin,
        surname="Коляда",
        code="EXEC73",
        phone="+380501110073",
        operations=["Балансування"],
    )
    order = (
        await client.post(
            "/api/orders",
            headers=admin,
            json={"items": [{"part_id": part["id"], "quantity": 2}]},
        )
    ).json()[0]
    step_id = order["steps"][0]["id"]
    taken = await take_step(client, admin, step_id)
    assigned_id = taken["assignee_id"]
    other_id = second["id"] if assigned_id == first["id"] else first["id"]
    rewind_clock(step_id, 5)
    before = (await client.get(f"/api/orders/{order['id']}", headers=admin)).json()["steps"][0]
    moved = await client.post(
        f"/api/order-steps/{step_id}/assign",
        headers=admin,
        json={"user_id": other_id},
    )
    assert moved.status_code == 200
    body = moved.json()
    step = body["steps"][0]
    assert step["assignee_id"] == other_id
    assert team_ids(step) == {other_id}
    assert step["status"] == "assigned"
    assert step["started_at"] is None
    assert step["clock_started_at"] is None
    assert step["spent_minutes"] >= 5
    assert step["spent_minutes"] >= (before["spent_minutes"] or 0)
    assert body["last_handoff_step_no"] == 1
    assert body["last_handoff_from"]
    assert body["last_handoff_to"]
    early = await client.post(
        f"/api/order-steps/{step_id}/finish",
        headers=admin,
        json={"qty_good": 2, "qty_scrap": 0},
    )
    assert early.status_code == 422
    taken = await take_step(client, admin, step_id)
    assert taken["status"] == "in_progress"
    assert taken["spent_minutes"] >= step["spent_minutes"]


@pytest.mark.asyncio
async def test_draft_handoff_launch_fills_other_capable(client, admin) -> None:
    part = await make_part(client, admin, "ORD-34", "Вал", [("Балансування", "10")])
    first = await make_executor(
        client,
        admin,
        surname="Бахмач",
        code="EXEC74",
        phone="+380501110074",
        operations=["Балансування"],
    )
    second = await make_executor(
        client,
        admin,
        surname="Коляда",
        code="EXEC75",
        phone="+380501110075",
        operations=["Балансування"],
    )
    third = await make_executor(
        client,
        admin,
        surname="Прийма",
        code="EXEC76",
        phone="+380501110076",
        operations=["Балансування"],
    )
    draft = (
        await client.post(
            "/api/orders",
            headers=admin,
            json={"launch": False, "items": [{"part_id": part["id"], "quantity": 2}]},
        )
    ).json()[0]
    moved = await client.post(
        f"/api/order-steps/{draft['steps'][0]['id']}/handoff",
        headers=admin,
        json={"from_user_id": first["id"], "to_user_id": second["id"]},
    )
    assert moved.status_code == 200
    launched = await client.post(
        "/api/orders/launch",
        headers=admin,
        json={"ids": [draft["id"]]},
    )
    assert launched.status_code == 200
    team = team_ids(launched.json()[0]["steps"][0])
    assigned_id = launched.json()[0]["steps"][0]["assignee_id"]
    assert first["id"] not in team
    assert assigned_id in {second["id"], third["id"]}
    assert team == {assigned_id}
    owner = "EXEC75" if assigned_id == second["id"] else "EXEC76"
    outsider = "EXEC76" if assigned_id == second["id"] else "EXEC75"
    tasks = await client.get("/api/me/tasks", headers=await login(client, owner))
    assert [row["id"] for row in tasks.json()] == [launched.json()[0]["steps"][0]["id"]]
    blocked = await client.post(
        f"/api/order-steps/{launched.json()[0]['steps'][0]['id']}/start",
        headers=await login(client, outsider),
    )
    assert blocked.status_code == 403


@pytest.mark.asyncio
async def test_correct_quantities_keeps_handoff_exclusions(client, admin) -> None:
    part = await make_part(
        client,
        admin,
        "ORD-35",
        "Вал",
        [("Балансування", "10"), ("Вирубування", "5")],
    )
    first = await make_executor(
        client,
        admin,
        surname="Бахмач",
        code="EXEC77",
        phone="+380501110077",
        operations=["Балансування", "Вирубування"],
    )
    second = await make_executor(
        client,
        admin,
        surname="Коляда",
        code="EXEC78",
        phone="+380501110078",
        operations=["Балансування", "Вирубування"],
    )
    order = (
        await client.post(
            "/api/orders",
            headers=admin,
            json={"items": [{"part_id": part["id"], "quantity": 4}]},
        )
    ).json()[0]
    await take_step(client, admin, order["steps"][0]["id"])
    finished = await client.post(
        f"/api/order-steps/{order['steps'][0]['id']}/finish",
        headers=admin,
        json={"qty_good": 4, "qty_scrap": 0},
    )
    assert finished.status_code == 200
    moved = await client.post(
        f"/api/order-steps/{order['steps'][1]['id']}/handoff",
        headers=admin,
        json={"from_user_id": first["id"], "to_user_id": second["id"]},
    )
    assert moved.status_code == 200
    assert first["id"] not in team_ids(moved.json()["steps"][1])
    corrected = await client.patch(
        f"/api/order-steps/{order['steps'][0]['id']}/quantities",
        headers=admin,
        json={"qty_good": 3, "qty_scrap": 1, "scrap_note": "Розмір"},
    )
    assert corrected.status_code == 200
    opened = corrected.json()["steps"][1]
    assert opened["status"] == "assigned"
    assert opened["qty_in"] == 3
    assert first["id"] not in team_ids(opened)
    assert second["id"] in team_ids(opened)


@pytest.mark.asyncio
async def test_correct_quantities_can_be_undone(client, admin) -> None:
    part = await make_part(
        client,
        admin,
        "ORD-36",
        "Вал",
        [("Балансування", "10"), ("Вирубування", "5")],
    )
    worker = await make_executor(
        client,
        admin,
        surname="Бахмач",
        code="EXEC79",
        phone="+380501110079",
        operations=["Балансування", "Вирубування"],
    )
    order = (
        await client.post(
            "/api/orders",
            headers=admin,
            json={"items": [{"part_id": part["id"], "quantity": 4}]},
        )
    ).json()[0]
    await take_step(client, admin, order["steps"][0]["id"])
    finished = await client.post(
        f"/api/order-steps/{order['steps'][0]['id']}/finish",
        headers=admin,
        json={"qty_good": 4, "qty_scrap": 0},
    )
    assert finished.status_code == 200
    corrected = await client.patch(
        f"/api/order-steps/{order['steps'][0]['id']}/quantities",
        headers=admin,
        json={"qty_good": 3, "qty_scrap": 1, "scrap_note": "Розмір"},
    )
    assert corrected.status_code == 200
    assert corrected.json()["steps"][0]["qty_good"] == 3
    queue = await client.get(f"/api/operator/queue?executor_id={worker['id']}", headers=admin)
    assert queue.json()["can_undo"] is True
    undone = await client.post("/api/operator/undo", headers=admin)
    assert undone.status_code == 200
    restored = await client.get(f"/api/orders/{order['id']}", headers=admin)
    assert restored.json()["steps"][0]["qty_good"] == 4
    assert restored.json()["steps"][0]["qty_scrap"] == 0
    assert restored.json()["steps"][1]["qty_in"] == 4


@pytest.mark.asyncio
async def test_absent_executor_cannot_start_step(client, admin) -> None:
    part = await make_part(client, admin, "ORD-37", "Болт", [("Балансування", "10")])
    worker = await make_executor(
        client,
        admin,
        surname="Бахмач",
        code="EXEC80",
        phone="+380501110080",
        operations=["Балансування"],
    )
    order = (
        await client.post(
            "/api/orders",
            headers=admin,
            json={"items": [{"part_id": part["id"], "quantity": 2}]},
        )
    ).json()[0]
    patched = await client.patch(
        f"/api/users/{worker['id']}",
        headers=admin,
        json={"absence": "sick"},
    )
    assert patched.status_code == 200
    started = await client.post(
        f"/api/order-steps/{order['steps'][0]['id']}/start",
        headers=admin,
        json={"user_id": worker["id"]},
    )
    assert started.status_code == 422
    assert started.json()["detail"] == "Людина зараз відсутня."


@pytest.mark.asyncio
async def test_disabled_executor_cannot_start_step(client, admin) -> None:
    part = await make_part(client, admin, "ORD-38", "Болт", [("Балансування", "10")])
    worker = await make_executor(
        client,
        admin,
        surname="Бахмач",
        code="EXEC81",
        phone="+380501110081",
        operations=["Балансування"],
    )
    other = await make_executor(
        client,
        admin,
        surname="Коляда",
        code="EXEC82",
        phone="+380501110082",
        operations=["Балансування"],
    )
    order = (
        await client.post(
            "/api/orders",
            headers=admin,
            json={"items": [{"part_id": part["id"], "quantity": 2}]},
        )
    ).json()[0]
    patched = await client.patch(
        f"/api/users/{worker['id']}",
        headers=admin,
        json={"status": "disabled"},
    )
    assert patched.status_code == 200
    started = await client.post(
        f"/api/order-steps/{order['steps'][0]['id']}/start",
        headers=admin,
        json={"user_id": worker["id"]},
    )
    assert started.status_code == 403
    assert started.json()["detail"] == "Немає доступу."
    taken = await client.post(
        f"/api/order-steps/{order['steps'][0]['id']}/start",
        headers=admin,
        json={"user_id": other["id"]},
    )
    assert taken.status_code == 200


@pytest.mark.asyncio
async def test_start_rejects_disabled_member_still_on_team(client, admin) -> None:
    part = await make_part(client, admin, "ORD-39", "Болт", [("Балансування", "10")])
    worker = await make_executor(
        client,
        admin,
        surname="Бахмач",
        code="EXEC83",
        phone="+380501110083",
        operations=["Балансування"],
    )
    order = (
        await client.post(
            "/api/orders",
            headers=admin,
            json={"items": [{"part_id": part["id"], "quantity": 2}]},
        )
    ).json()[0]
    with psycopg.connect(_db_url(), autocommit=True) as connection:
        connection.execute(
            "UPDATE users SET status = 'disabled' WHERE id = %s",
            (worker["id"],),
        )
    started = await client.post(
        f"/api/order-steps/{order['steps'][0]['id']}/start",
        headers=admin,
        json={"user_id": worker["id"]},
    )
    assert started.status_code == 422
    assert started.json()["detail"] == "Призначати можна лише виконавцю."


@pytest.mark.asyncio
async def test_incomplete_dispatch_keeps_draft_with_note(client, admin) -> None:
    part = await make_part(
        client,
        admin,
        "ORD-40",
        "Вал",
        [("Балансування", "10"), ("Вирубування", "5")],
    )
    await make_executor(
        client,
        admin,
        surname="Бахмач",
        code="EXEC84",
        phone="+380501110084",
        operations=["Балансування"],
    )
    created = await client.post(
        "/api/orders",
        headers=admin,
        json={"items": [{"part_id": part["id"], "quantity": 2}]},
    )
    assert created.status_code == 201
    order = created.json()[0]
    assert order["status"] == "draft"
    assert order["dispatch_note"]
    assert "[Нерозподілено: Вирубування]" in order["dispatch_note"]
    listed = await client.get("/api/orders?drafts=true", headers=admin)
    assert listed.json()["total"] == 1
    launched = await client.post(
        "/api/orders/launch",
        headers=admin,
        json={"ids": [order["id"]]},
    )
    assert launched.status_code == 200
    assert launched.json()[0]["status"] == "draft"
    assert "[Нерозподілено: Вирубування]" in launched.json()[0]["dispatch_note"]


@pytest.mark.asyncio
async def test_alias_skill_can_take_route_operation(client, admin) -> None:
    part = await make_part(client, admin, "ORD-41", "Плита", [("Фрезерна", "8")])
    miller = await make_executor(
        client,
        admin,
        surname="Трохименко",
        code="EXEC85",
        phone="+380501110085",
        operations=["Фрезерувальна"],
    )
    launched = await client.post(
        "/api/orders",
        headers=admin,
        json={"items": [{"part_id": part["id"], "quantity": 3}]},
    )
    assert launched.status_code == 201
    order = launched.json()[0]
    assert order["status"] == "in_progress"
    assert order["steps"][0]["assignee_id"] == miller["id"]
    assert float(order["steps"][0]["planned_minutes"]) == 24


@pytest.mark.asyncio
async def test_transfer_allows_turning_family(client, admin) -> None:
    part = await make_part(client, admin, "ORD-42", "Вал", [("Токарна", "8")])
    holder = await make_executor(
        client,
        admin,
        surname="Коваль",
        code="EXEC86",
        phone="+380501110086",
        operations=["Токарна"],
    )
    cnc = await make_executor(
        client,
        admin,
        surname="Назим",
        code="EXEC87",
        phone="+380501110087",
        operations=["Токарна з ЧПК"],
    )
    launched = await client.post(
        "/api/orders",
        headers=admin,
        json={"items": [{"part_id": part["id"], "quantity": 2}]},
    )
    order = launched.json()[0]
    assert order["steps"][0]["assignee_id"] == holder["id"]
    listed = await client.get(
        f"/api/order-steps/{order['steps'][0]['id']}/candidates",
        headers=admin,
    )
    assert [row["id"] for row in listed.json()] == [cnc["id"]]
    moved = await client.post(
        f"/api/order-steps/{order['steps'][0]['id']}/handoff",
        headers=admin,
        json={"from_user_id": holder["id"], "to_user_id": cnc["id"]},
    )
    assert moved.status_code == 200
    assert moved.json()["steps"][0]["assignee_id"] == cnc["id"]


@pytest.mark.asyncio
async def test_cutting_minutes_ignore_quantity(client, admin) -> None:
    part = await make_part(
        client,
        admin,
        "ORD-43",
        "Заготовка",
        [("Пило-відрізна", "10"), ("Зачищення", "5")],
    )
    cutter = await make_executor(
        client,
        admin,
        surname="Прийма",
        code="EXEC88",
        phone="+380501110088",
        operations=["Пило-відрізна", "Зачищення"],
    )
    launched = await client.post(
        "/api/orders",
        headers=admin,
        json={"items": [{"part_id": part["id"], "quantity": 6}]},
    )
    order = launched.json()[0]
    assert order["steps"][0]["status"] == "done"
    assert order["steps"][0]["assignee_id"] == cutter["id"]
    assert float(order["steps"][0]["planned_minutes"]) == 10
    assert order["steps"][1]["status"] == "done"
    assert order["steps"][1]["assignee_id"] == cutter["id"]
    assert float(order["steps"][1]["planned_minutes"]) == 5
    assert order["status"] == "done"


@pytest.mark.asyncio
async def test_redispatch_keeps_taken_step_on_one_executor(client, admin) -> None:
    part = await make_part(client, admin, "ORD-44", "Вал", [("Балансування", "10")])
    worker = await make_executor(
        client,
        admin,
        surname="Бахмач",
        code="EXEC89",
        phone="+380501110089",
        operations=["Балансування"],
    )
    extra = await make_executor(
        client,
        admin,
        surname="Коляда",
        code="EXEC90",
        phone="+380501110090",
        operations=["Балансування"],
    )
    order = (
        await client.post(
            "/api/orders",
            headers=admin,
            json={"items": [{"part_id": part["id"], "quantity": 2}]},
        )
    ).json()[0]
    started = await take_step(client, admin, order["steps"][0]["id"])
    assert started["assignee_id"] == worker["id"]
    with psycopg.connect(_db_url(), autocommit=True) as connection:
        connection.execute(
            "INSERT INTO order_step_assignees (step_id, user_id) VALUES (%s, %s)",
            (order["steps"][0]["id"], extra["id"]),
        )
    patched = await client.put(
        f"/api/users/{extra['id']}/operations",
        headers=admin,
        json=[],
    )
    assert patched.status_code == 200
    again = await client.get(f"/api/orders/{order['id']}", headers=admin)
    step = again.json()["steps"][0]
    assert step["status"] == "in_progress"
    assert step["assignee_id"] == worker["id"]
    assert team_ids(step) == {worker["id"]}
    finished = await client.post(
        f"/api/order-steps/{order['steps'][0]['id']}/finish",
        headers=admin,
        json={"qty_good": 2, "qty_scrap": 0, "scrap_note": ""},
    )
    assert finished.status_code == 200
    with psycopg.connect(_db_url(), autocommit=True) as connection:
        connection.execute(
            "INSERT INTO order_step_assignees (step_id, user_id) VALUES (%s, %s)",
            (order["steps"][0]["id"], extra["id"]),
        )
    again_ops = await client.put(
        f"/api/users/{extra['id']}/operations",
        headers=admin,
        json=[],
    )
    assert again_ops.status_code == 200
    closed = await client.get(f"/api/orders/{order['id']}", headers=admin)
    done_step = closed.json()["steps"][0]
    assert closed.json()["status"] == "done"
    assert done_step["assignee_id"] == worker["id"]
    assert team_ids(done_step) == {worker["id"]}


@pytest.mark.asyncio
async def test_redispatch_keeps_family_handoff_in_progress(client, admin) -> None:
    part = await make_part(client, admin, "ORD-45", "Вал", [("Токарна", "8")])
    holder = await make_executor(
        client,
        admin,
        surname="Коваль",
        code="EXEC91C",
        phone="+380501110191",
        operations=["Токарна"],
    )
    cnc = await make_executor(
        client,
        admin,
        surname="Назим",
        code="EXEC92C",
        phone="+380501110192",
        operations=["Токарна з ЧПК"],
    )
    extra = await make_executor(
        client,
        admin,
        surname="Бахмач",
        code="EXEC93C",
        phone="+380501110193",
        operations=["Балансування"],
    )
    order = (
        await client.post(
            "/api/orders",
            headers=admin,
            json={"items": [{"part_id": part["id"], "quantity": 2}]},
        )
    ).json()[0]
    moved = await client.post(
        f"/api/order-steps/{order['steps'][0]['id']}/handoff",
        headers=admin,
        json={"from_user_id": holder["id"], "to_user_id": cnc["id"]},
    )
    assert moved.status_code == 200
    started = await take_step(client, admin, order["steps"][0]["id"])
    assert started["assignee_id"] == cnc["id"]
    patched = await client.put(
        f"/api/users/{extra['id']}/operations",
        headers=admin,
        json=[],
    )
    assert patched.status_code == 200
    again = await client.get(f"/api/orders/{order['id']}", headers=admin)
    step = again.json()["steps"][0]
    assert step["status"] == "in_progress"
    assert step["assignee_id"] == cnc["id"]


@pytest.mark.asyncio
async def test_redispatch_keeps_marking_taken_by_next_skill(client, admin) -> None:
    part = await make_part(
        client,
        admin,
        "ORD-46",
        "Плита",
        [("Розмітка", "4"), ("Фрезерувальна", "8")],
    )
    miller = await make_executor(
        client,
        admin,
        surname="Трохименко",
        code="EXEC94M",
        phone="+380501110194",
        operations=["Фрезерувальна"],
    )
    extra = await make_executor(
        client,
        admin,
        surname="Бахмач",
        code="EXEC95M",
        phone="+380501110195",
        operations=["Балансування"],
    )
    order = (
        await client.post(
            "/api/orders",
            headers=admin,
            json={"items": [{"part_id": part["id"], "quantity": 2}]},
        )
    ).json()[0]
    assert order["steps"][0]["assignee_id"] == miller["id"]
    started = await take_step(client, admin, order["steps"][0]["id"])
    assert started["status"] == "in_progress"
    patched = await client.put(
        f"/api/users/{extra['id']}/operations",
        headers=admin,
        json=[],
    )
    assert patched.status_code == 200
    again = await client.get(f"/api/orders/{order['id']}", headers=admin)
    step = again.json()["steps"][0]
    assert step["status"] == "in_progress"
    assert step["assignee_id"] == miller["id"]


@pytest.mark.asyncio
async def test_launch_auto_closes_cutting_and_writes_journal(client, admin) -> None:
    part = await make_part(
        client,
        admin,
        "ORD-47",
        "Заготовка",
        [("Пило-відрізна", "10"), ("Зачищення", "5")],
    )
    cutter = await make_executor(
        client,
        admin,
        surname="Прийма",
        code="EXEC96P",
        phone="+380501110196",
        operations=["Пило-відрізна", "Зачищення"],
    )
    launched = await client.post(
        "/api/orders",
        headers=admin,
        json={"items": [{"part_id": part["id"], "quantity": 6}]},
    )
    assert launched.status_code == 201
    order = launched.json()[0]
    assert order["steps"][0]["status"] == "done"
    assert order["steps"][0]["assignee_id"] == cutter["id"]
    assert order["steps"][0]["qty_good"] == 6
    assert order["steps"][0]["qty_scrap"] == 0
    assert order["steps"][1]["status"] == "done"
    assert order["steps"][1]["assignee_id"] == cutter["id"]
    assert order["steps"][1]["qty_good"] == 6
    assert order["steps"][1]["qty_scrap"] == 0
    assert order["status"] == "done"
    history = await client.get("/api/accounting/history", headers=admin)
    assert history.status_code == 200
    rows = [row for row in history.json() if row.get("order_id") == order["id"]]
    started = [row for row in rows if row["action"] == "started"]
    finished = [row for row in rows if row["action"] == "finished"]
    assert {row["user_id"] for row in started} == {cutter["id"]}
    assert {row["user_id"] for row in finished} == {cutter["id"]}
    assert any("Пило-відрізна" in row["detail"] for row in started)
    assert any("Зачищення" in row["detail"] for row in started)
    assert any("придатних 6" in row["detail"] for row in finished)


@pytest.mark.asyncio
async def test_finish_previous_auto_closes_next_cutting(client, admin) -> None:
    part = await make_part(
        client,
        admin,
        "ORD-48",
        "Заготовка",
        [("Балансування", "10"), ("Пило-відрізна", "8")],
    )
    worker = await make_executor(
        client,
        admin,
        surname="Бахмач",
        code="EXEC97P",
        phone="+380501110197",
        operations=["Балансування"],
    )
    cutter = await make_executor(
        client,
        admin,
        surname="Прийма",
        code="EXEC98P",
        phone="+380501110198",
        operations=["Пило-відрізна"],
    )
    order = (
        await client.post(
            "/api/orders",
            headers=admin,
            json={"items": [{"part_id": part["id"], "quantity": 3}]},
        )
    ).json()[0]
    assert order["steps"][0]["assignee_id"] == worker["id"]
    assert order["steps"][1]["status"] == "waiting"
    await take_step(client, admin, order["steps"][0]["id"])
    finished = await client.post(
        f"/api/order-steps/{order['steps'][0]['id']}/finish",
        headers=admin,
        json={"qty_good": 3, "qty_scrap": 0, "scrap_note": ""},
    )
    assert finished.status_code == 200
    closed = finished.json()
    assert closed["status"] == "done"
    assert closed["steps"][1]["status"] == "done"
    assert closed["steps"][1]["assignee_id"] == cutter["id"]
    assert closed["steps"][1]["qty_good"] == 3
    assert closed["steps"][1]["qty_scrap"] == 0


@pytest.mark.asyncio
async def test_launch_keeps_deburr_without_cutting(client, admin) -> None:
    part = await make_part(client, admin, "ORD-51", "Вал", [("Зачищення", "5")])
    fitter = await make_executor(
        client,
        admin,
        surname="Бульба",
        code="EXEC103F",
        phone="+380501110203",
        operations=["Зачищення"],
    )
    launched = await client.post(
        "/api/orders",
        headers=admin,
        json={"items": [{"part_id": part["id"], "quantity": 4}]},
    )
    assert launched.status_code == 201
    order = launched.json()[0]
    assert order["status"] == "in_progress"
    assert order["steps"][0]["status"] == "assigned"
    assert order["steps"][0]["assignee_id"] == fitter["id"]


@pytest.mark.asyncio
async def test_redispatch_closes_assigned_cutter_deburr(client, admin) -> None:
    part = await make_part(
        client,
        admin,
        "ORD-49",
        "Заготовка",
        [("Пило-відрізна", "10"), ("Зачищення", "5"), ("Балансування", "8")],
    )
    cutter = await make_executor(
        client,
        admin,
        surname="Прийма",
        code="EXEC99P",
        phone="+380501110199",
        operations=["Пило-відрізна", "Зачищення"],
    )
    worker = await make_executor(
        client,
        admin,
        surname="Бахмач",
        code="EXEC100P",
        phone="+380501110200",
        operations=["Балансування"],
    )
    extra = await make_executor(
        client,
        admin,
        surname="Коляда",
        code="EXEC100Q",
        phone="+380501110206",
        operations=["Вирубування"],
    )
    order = (
        await client.post(
            "/api/orders",
            headers=admin,
            json={"items": [{"part_id": part["id"], "quantity": 4}]},
        )
    ).json()[0]
    assert order["steps"][0]["status"] == "done"
    assert order["steps"][1]["status"] == "done"
    with psycopg.connect(_db_url(), autocommit=True) as connection:
        connection.execute(
            """
            UPDATE orders
            SET status = 'in_progress'
            WHERE id = %s
            """,
            (order["id"],),
        )
        connection.execute(
            """
            UPDATE order_steps
            SET status = 'assigned',
                qty_good = NULL,
                qty_scrap = NULL,
                started_at = NULL,
                finished_at = NULL,
                finished_by = NULL
            WHERE id = %s
            """,
            (order["steps"][1]["id"],),
        )
        connection.execute(
            """
            UPDATE order_steps
            SET status = 'waiting',
                assignee_id = NULL,
                assigned_at = NULL,
                qty_in = NULL,
                planned_minutes = NULL
            WHERE id = %s
            """,
            (order["steps"][2]["id"],),
        )
        connection.execute(
            "DELETE FROM order_step_assignees WHERE step_id = %s",
            (order["steps"][2]["id"],),
        )
    patched = await client.put(
        f"/api/users/{extra['id']}/operations",
        headers=admin,
        json=[],
    )
    assert patched.status_code == 200
    again = await client.get(f"/api/orders/{order['id']}", headers=admin)
    body = again.json()
    assert body["status"] == "in_progress"
    assert body["steps"][1]["status"] == "done"
    assert body["steps"][1]["assignee_id"] == cutter["id"]
    assert body["steps"][2]["status"] == "assigned"
    assert body["steps"][2]["assignee_id"] == worker["id"]


@pytest.mark.asyncio
async def test_redispatch_keeps_taken_cutter_deburr(client, admin) -> None:
    part = await make_part(
        client,
        admin,
        "ORD-52",
        "Заготовка",
        [("Пило-відрізна", "10"), ("Зачищення", "5")],
    )
    cutter = await make_executor(
        client,
        admin,
        surname="Прийма",
        code="EXEC104P",
        phone="+380501110204",
        operations=["Пило-відрізна", "Зачищення"],
    )
    extra = await make_executor(
        client,
        admin,
        surname="Бахмач",
        code="EXEC105P",
        phone="+380501110205",
        operations=["Балансування"],
    )
    order = (
        await client.post(
            "/api/orders",
            headers=admin,
            json={"items": [{"part_id": part["id"], "quantity": 4}]},
        )
    ).json()[0]
    with psycopg.connect(_db_url(), autocommit=True) as connection:
        connection.execute(
            """
            UPDATE orders
            SET status = 'in_progress'
            WHERE id = %s
            """,
            (order["id"],),
        )
        connection.execute(
            """
            UPDATE order_steps
            SET status = 'in_progress',
                qty_good = NULL,
                qty_scrap = NULL,
                finished_at = NULL,
                finished_by = NULL,
                started_at = NOW()
            WHERE id = %s
            """,
            (order["steps"][1]["id"],),
        )
    patched = await client.put(
        f"/api/users/{extra['id']}/operations",
        headers=admin,
        json=[],
    )
    assert patched.status_code == 200
    again = await client.get(f"/api/orders/{order['id']}", headers=admin)
    body = again.json()
    assert body["status"] == "in_progress"
    assert body["steps"][1]["status"] == "in_progress"
    assert body["steps"][1]["assignee_id"] == cutter["id"]


@pytest.mark.asyncio
async def test_draft_handoff_excludes_only_that_step(client, admin) -> None:
    part = await make_part(
        client,
        admin,
        "ORD-50",
        "Вал",
        [("Балансування", "10"), ("Вирубування", "5")],
    )
    first = await make_executor(
        client,
        admin,
        surname="Бахмач",
        code="EXEC101D",
        phone="+380501110201",
        operations=["Балансування", "Вирубування"],
    )
    second = await make_executor(
        client,
        admin,
        surname="Коляда",
        code="EXEC102D",
        phone="+380501110202",
        operations=["Балансування"],
    )
    draft = (
        await client.post(
            "/api/orders",
            headers=admin,
            json={"launch": False, "items": [{"part_id": part["id"], "quantity": 2}]},
        )
    ).json()[0]
    moved = await client.post(
        f"/api/order-steps/{draft['steps'][0]['id']}/handoff",
        headers=admin,
        json={"from_user_id": first["id"], "to_user_id": second["id"]},
    )
    assert moved.status_code == 200
    launched = await client.post(
        "/api/orders/launch",
        headers=admin,
        json={"ids": [draft["id"]]},
    )
    assert launched.status_code == 200
    order = launched.json()[0]
    assert order["status"] == "in_progress"
    assert order["dispatch_note"] == ""
    assert order["steps"][0]["assignee_id"] == second["id"]
    assert order["steps"][1]["assignee_id"] == first["id"]
    with psycopg.connect(_db_url(), autocommit=True) as connection:
        first_excluded = {
            row[0]
            for row in connection.execute(
                "SELECT user_id FROM order_step_exclusions WHERE step_id = %s",
                (draft["steps"][0]["id"],),
            )
        }
        second_excluded = {
            row[0]
            for row in connection.execute(
                "SELECT user_id FROM order_step_exclusions WHERE step_id = %s",
                (draft["steps"][1]["id"],),
            )
        }
    assert first["id"] in first_excluded
    assert first["id"] not in second_excluded


@pytest.mark.asyncio
async def test_draft_handoff_keeps_step_without_assignee(client, admin) -> None:
    part = await make_part(client, admin, "ORD-51", "Вал", [("Балансування", "10")])
    first = await make_executor(
        client,
        admin,
        surname="Бахмач",
        code="EXEC103D",
        phone="+380501110203",
        operations=["Балансування"],
    )
    second = await make_executor(
        client,
        admin,
        surname="Коляда",
        code="EXEC104D",
        phone="+380501110204",
        operations=["Балансування"],
    )
    draft = (
        await client.post(
            "/api/orders",
            headers=admin,
            json={"launch": False, "items": [{"part_id": part["id"], "quantity": 2}]},
        )
    ).json()[0]
    moved = await client.post(
        f"/api/order-steps/{draft['steps'][0]['id']}/handoff",
        headers=admin,
        json={"from_user_id": first["id"], "to_user_id": second["id"]},
    )
    assert moved.status_code == 200, moved.text
    body = moved.json()
    assert body["status"] == "draft"
    assert body["steps"][0]["assignee_id"] is None
    assert body["people_chain"] == []
    launched = await client.post(
        "/api/orders/launch",
        headers=admin,
        json={"ids": [draft["id"]]},
    )
    assert launched.status_code == 200
    assert launched.json()[0]["steps"][0]["assignee_id"] == second["id"]


@pytest.mark.asyncio
async def test_failed_launch_clips_dispatch_note_to_column(client, admin) -> None:
    names = [f"Довга операція {index} " + ("я" * 90) for index in range(1, 6)]
    created_ops = []
    for name in names:
        created = await client.post(
            "/api/operations",
            headers=admin,
            json={"name": name, "description": ""},
        )
        assert created.status_code == 201, created.text
        created_ops.append(created.json())
    part = await make_part(
        client,
        admin,
        "ORD-52",
        "Вал",
        [(name, "1") for name in names],
    )
    draft = (
        await client.post(
            "/api/orders",
            headers=admin,
            json={"launch": True, "items": [{"part_id": part["id"], "quantity": 1}]},
        )
    ).json()[0]
    assert draft["status"] == "draft"
    assert draft["dispatch_note"]
    assert len(draft["dispatch_note"]) <= 500
    assert "[Нерозподілено:" in draft["dispatch_note"]

