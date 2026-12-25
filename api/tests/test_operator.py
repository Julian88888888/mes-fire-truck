import psycopg
import pytest
from tests.helpers import _db_url, insert_user
from tests.test_orders import login, make_executor, make_part, team_ids


@pytest.mark.asyncio
async def test_operator_routes_require_auth(client) -> None:
    assert (await client.get("/api/operator/executors")).status_code == 401
    assert (await client.get("/api/operator/queue?executor_id=1")).status_code == 401
    assert (
        await client.put(
            "/api/operator/queue/order",
            json={"executor_id": 1, "step_ids": []},
        )
    ).status_code == 401
    assert (await client.post("/api/operator/undo")).status_code == 401
    assert (await client.post("/api/order-steps/1/release")).status_code == 401
    assert (
        await client.post(
            "/api/order-steps/1/handoff",
            json={"from_user_id": 1, "to_user_id": 2},
        )
    ).status_code == 401


@pytest.mark.asyncio
async def test_operator_pages_denied_for_technologist_and_executor(client, admin) -> None:
    insert_user(
        surname="Технолог",
        name="",
        phone="+380501110201",
        role_id=3,
        employee_code="TECH21",
    )
    await make_executor(
        client,
        admin,
        surname="Бахмач",
        code="EXEC21O",
        phone="+380501110202",
        operations=["Балансування"],
    )
    for code in ("TECH21", "EXEC21O"):
        headers = await login(client, code)
        denied = await client.get("/api/operator/executors", headers=headers)
        assert denied.status_code == 403
        assert denied.json()["detail"] == "Немає доступу."
        queue = await client.get("/api/operator/queue?executor_id=1", headers=headers)
        assert queue.status_code == 403
        ordered = await client.put(
            "/api/operator/queue/order",
            headers=headers,
            json={"executor_id": 1, "step_ids": []},
        )
        assert ordered.status_code == 403
        undone = await client.post("/api/operator/undo", headers=headers)
        assert undone.status_code == 403
        released = await client.post("/api/order-steps/1/release", headers=headers)
        assert released.status_code == 403
        handed = await client.post(
            "/api/order-steps/1/handoff",
            headers=headers,
            json={"from_user_id": 1, "to_user_id": 2},
        )
        assert handed.status_code == 403


@pytest.mark.asyncio
async def test_operator_queue_groups_drafts_and_capable_work(client, admin) -> None:
    part = await make_part(
        client,
        admin,
        "OP-01",
        "Вал",
        [("Балансування", "10"), ("Вирубування", "5")],
    )
    worker = await make_executor(
        client,
        admin,
        surname="Бахмач",
        code="EXEC22O",
        phone="+380501110203",
        operations=["Балансування", "Вирубування"],
    )
    other = await make_executor(
        client,
        admin,
        surname="Коляда",
        code="EXEC23O",
        phone="+380501110204",
        operations=["Вирубування"],
    )
    draft = (
        await client.post(
            "/api/orders",
            headers=admin,
            json={"launch": False, "items": [{"part_id": part["id"], "quantity": 2, "project": "2026"}]},
        )
    ).json()[0]
    launched = (
        await client.post(
            "/api/orders",
            headers=admin,
            json={"items": [{"part_id": part["id"], "quantity": 3}]},
        )
    ).json()[0]
    people = await client.get("/api/operator/executors", headers=admin)
    assert people.status_code == 200
    assert {row["id"] for row in people.json()} == {worker["id"], other["id"]}
    queue = await client.get(f"/api/operator/queue?executor_id={worker['id']}", headers=admin)
    assert queue.status_code == 200
    body = queue.json()
    assert body["executor"]["id"] == worker["id"]
    assert body["executor"]["operation_ids"]
    assert all("operation_id" in row for row in body["rows"])
    worker_ops = next(row for row in people.json() if row["id"] == worker["id"])
    assert worker_ops["operation_ids"] == body["executor"]["operation_ids"]
    ids = {row["order_id"] for row in body["rows"]}
    assert draft["id"] in ids
    assert launched["id"] in ids
    other_queue = await client.get(f"/api/operator/queue?executor_id={other['id']}", headers=admin)
    other_ids = {row["order_id"] for row in other_queue.json()["rows"]}
    assert draft["id"] in other_ids
    worker_draft = next(row for row in body["rows"] if row["order_id"] == draft["id"])
    other_draft = next(row for row in other_queue.json()["rows"] if row["order_id"] == draft["id"])
    assert worker_draft["step_no"] == 1
    assert worker_draft["step_id"] == draft["steps"][0]["id"]
    assert other_draft["step_no"] == 2
    assert other_draft["step_id"] == draft["steps"][1]["id"]
    assert launched["id"] not in other_ids
    waiting = next(row for row in queue.json()["rows"] if row["order_id"] == launched["id"] and row["step_no"] == 2)
    assert waiting["step_status"] == "waiting"


@pytest.mark.asyncio
async def test_draft_handoff_keeps_queue_visible_for_other_capable(client, admin) -> None:
    part = await make_part(client, admin, "OP-17", "Вал", [("Балансування", "10")])
    first = await make_executor(
        client,
        admin,
        surname="Бахмач",
        code="EXEC49O",
        phone="+380501110230",
        operations=["Балансування"],
    )
    second = await make_executor(
        client,
        admin,
        surname="Коляда",
        code="EXEC50O",
        phone="+380501110231",
        operations=["Балансування"],
    )
    third = await make_executor(
        client,
        admin,
        surname="Прийма",
        code="EXEC51O",
        phone="+380501110232",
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
    source = await client.get(f"/api/operator/queue?executor_id={first['id']}", headers=admin)
    other = await client.get(f"/api/operator/queue?executor_id={third['id']}", headers=admin)
    recipient = await client.get(f"/api/operator/queue?executor_id={second['id']}", headers=admin)
    assert draft["id"] not in {row["order_id"] for row in source.json()["rows"]}
    assert draft["id"] in {row["order_id"] for row in other.json()["rows"]}
    assert draft["id"] in {row["order_id"] for row in recipient.json()["rows"]}


@pytest.mark.asyncio
async def test_release_keeps_spent_time_and_designated_executor(client, admin) -> None:
    part = await make_part(client, admin, "OP-02", "Вал", [("Балансування", "10")])
    worker = await make_executor(
        client,
        admin,
        surname="Бахмач",
        code="EXEC24O",
        phone="+380501110205",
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
    taken = await client.post(
        f"/api/order-steps/{step_id}/start",
        headers={**admin, "Content-Type": "application/json"},
        json={"user_id": worker["id"]},
    )
    assert taken.status_code == 200
    released = await client.post(f"/api/order-steps/{step_id}/release", headers=admin)
    assert released.status_code == 200
    step = released.json()["steps"][0]
    assert step["status"] == "assigned"
    assert step["assignee_id"] == worker["id"]
    assert worker["id"] in team_ids(step)
    tasks = await client.get("/api/me/tasks", headers=await login(client, "EXEC24O"))
    assert [row["id"] for row in tasks.json()] == [step_id]


@pytest.mark.asyncio
async def test_handoff_moves_unstarted_step_and_undo_restores(client, admin) -> None:
    part = await make_part(client, admin, "OP-03", "Вал", [("Балансування", "10")])
    first = await make_executor(
        client,
        admin,
        surname="Бахмач",
        code="EXEC25O",
        phone="+380501110206",
        operations=["Балансування"],
    )
    second = await make_executor(
        client,
        admin,
        surname="Коляда",
        code="EXEC26O",
        phone="+380501110207",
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
    moved = await client.post(
        f"/api/order-steps/{step_id}/handoff",
        headers=admin,
        json={"from_user_id": first["id"], "to_user_id": second["id"]},
    )
    assert moved.status_code == 200
    assert first["id"] not in team_ids(moved.json()["steps"][0])
    assert second["id"] in team_ids(moved.json()["steps"][0])
    assert moved.json()["last_handoff_from"] == "Бахмач"
    assert moved.json()["last_handoff_to"] == "Коляда"
    gone = await client.get(f"/api/operator/queue?executor_id={first['id']}", headers=admin)
    assert all(row["step_id"] != step_id for row in gone.json()["rows"])
    arrived = await client.get(f"/api/operator/queue?executor_id={second['id']}", headers=admin)
    assert any(row["step_id"] == step_id for row in arrived.json()["rows"])
    undone = await client.post("/api/operator/undo", headers=admin)
    assert undone.status_code == 200
    restored = await client.get(f"/api/orders/{order['id']}", headers=admin)
    assert restored.json()["steps"][0]["assignee_id"] == first["id"]
    assert first["id"] in team_ids(restored.json()["steps"][0])
    assert second["id"] not in team_ids(restored.json()["steps"][0])


@pytest.mark.asyncio
async def test_queue_order_is_shared_with_executor_tasks(client, admin) -> None:
    part = await make_part(client, admin, "OP-04", "Вал", [("Балансування", "10")])
    worker = await make_executor(
        client,
        admin,
        surname="Бахмач",
        code="EXEC27O",
        phone="+380501110208",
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
    step_ids = [second["steps"][0]["id"], first["steps"][0]["id"]]
    saved = await client.put(
        "/api/operator/queue/order",
        headers=admin,
        json={"executor_id": worker["id"], "step_ids": step_ids},
    )
    assert saved.status_code == 200
    tasks = await client.get("/api/me/tasks", headers=await login(client, "EXEC27O"))
    assert [row["id"] for row in tasks.json()] == step_ids


@pytest.mark.asyncio
async def test_only_designated_executor_can_take_step(client, admin) -> None:
    part = await make_part(client, admin, "OP-05", "Вал", [("Балансування", "10")])
    first = await make_executor(
        client,
        admin,
        surname="Авраменко",
        code="EXEC28O",
        phone="+380501110209",
        operations=["Балансування"],
    )
    await make_executor(
        client,
        admin,
        surname="Бахмач",
        code="EXEC29O",
        phone="+380501110210",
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
    assert team_ids(order["steps"][0]) == {first["id"]}
    blocked_other = await client.post(
        f"/api/order-steps/{order['steps'][0]['id']}/start",
        headers=await login(client, "EXEC29O"),
    )
    assert blocked_other.status_code == 403
    taken = await client.post(
        f"/api/order-steps/{order['steps'][0]['id']}/start",
        headers=await login(client, "EXEC28O"),
    )
    assert taken.status_code == 200
    assert taken.json()["assignee_id"] == first["id"]
    blocked = await client.post(
        f"/api/order-steps/{order['steps'][0]['id']}/start",
        headers=await login(client, "EXEC29O"),
    )
    assert blocked.status_code == 403


@pytest.mark.asyncio
async def test_queue_order_rejects_unknown_executor_and_bad_steps(client, admin) -> None:
    part = await make_part(client, admin, "OP-06", "Вал", [("Балансування", "10")])
    worker = await make_executor(
        client,
        admin,
        surname="Бахмач",
        code="EXEC30O",
        phone="+380501110211",
        operations=["Балансування"],
    )
    other = await make_executor(
        client,
        admin,
        surname="Коляда",
        code="EXEC31O",
        phone="+380501110212",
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
    missing = await client.put(
        "/api/operator/queue/order",
        headers=admin,
        json={"executor_id": 999999, "step_ids": [step_id]},
    )
    assert missing.status_code == 404
    duplicate = await client.put(
        "/api/operator/queue/order",
        headers=admin,
        json={"executor_id": worker["id"], "step_ids": [step_id, step_id]},
    )
    assert duplicate.status_code == 422
    assert duplicate.json()["detail"] == "Операції черги не повинні повторюватися."
    foreign = await client.put(
        "/api/operator/queue/order",
        headers=admin,
        json={"executor_id": other["id"], "step_ids": [step_id]},
    )
    assert foreign.status_code == 422
    assert foreign.json()["detail"] == "У черзі є операція, якої немає в цього виконавця."
    empty = await client.put("/api/operator/queue/order", headers=admin, json={})
    assert empty.status_code == 422
    no_executor = await client.get("/api/operator/queue", headers=admin)
    assert no_executor.status_code == 422


@pytest.mark.asyncio
async def test_undo_refuses_after_later_order_change(client, admin) -> None:
    part = await make_part(client, admin, "OP-07", "Вал", [("Балансування", "10")])
    worker = await make_executor(
        client,
        admin,
        surname="Бахмач",
        code="EXEC32O",
        phone="+380501110213",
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
    taken = await client.post(
        f"/api/order-steps/{step_id}/start",
        headers=admin,
        json={"user_id": worker["id"]},
    )
    assert taken.status_code == 200
    finished = await client.post(
        f"/api/order-steps/{step_id}/finish",
        headers=await login(client, "EXEC32O"),
        json={"qty_good": 2, "qty_scrap": 0},
    )
    assert finished.status_code == 200
    queue = await client.get(f"/api/operator/queue?executor_id={worker['id']}", headers=admin)
    assert queue.status_code == 200
    assert queue.json()["can_undo"] is False
    undone = await client.post("/api/operator/undo", headers=admin)
    assert undone.status_code == 422
    assert undone.json()["detail"] == "Немає дії для скасування."
    listed = await client.get(f"/api/orders/{order['id']}", headers=admin)
    assert listed.json()["steps"][0]["status"] == "done"
    again = await client.post("/api/operator/undo", headers=admin)
    assert again.status_code == 422


@pytest.mark.asyncio
async def test_stale_undo_does_not_block_earlier_action(client, admin) -> None:
    first_part = await make_part(client, admin, "OP-13", "Вал", [("Балансування", "10")])
    second_part = await make_part(client, admin, "OP-14", "Вал", [("Вирубування", "5")])
    first = await make_executor(
        client,
        admin,
        surname="Бахмач",
        code="EXEC43O",
        phone="+380501110224",
        operations=["Балансування"],
    )
    second = await make_executor(
        client,
        admin,
        surname="Коляда",
        code="EXEC44O",
        phone="+380501110225",
        operations=["Балансування"],
    )
    cutter = await make_executor(
        client,
        admin,
        surname="Прийма",
        code="EXEC45O",
        phone="+380501110226",
        operations=["Вирубування"],
    )
    kept = (
        await client.post(
            "/api/orders",
            headers=admin,
            json={"items": [{"part_id": first_part["id"], "quantity": 2}]},
        )
    ).json()[0]
    other = (
        await client.post(
            "/api/orders",
            headers=admin,
            json={"items": [{"part_id": second_part["id"], "quantity": 2}]},
        )
    ).json()[0]
    moved = await client.post(
        f"/api/order-steps/{kept['steps'][0]['id']}/handoff",
        headers=admin,
        json={"from_user_id": first["id"], "to_user_id": second["id"]},
    )
    assert moved.status_code == 200
    taken = await client.post(
        f"/api/order-steps/{other['steps'][0]['id']}/start",
        headers=admin,
        json={"user_id": cutter["id"]},
    )
    assert taken.status_code == 200
    finished = await client.post(
        f"/api/order-steps/{other['steps'][0]['id']}/finish",
        headers=await login(client, "EXEC45O"),
        json={"qty_good": 2, "qty_scrap": 0},
    )
    assert finished.status_code == 200
    queue = await client.get(f"/api/operator/queue?executor_id={second['id']}", headers=admin)
    assert queue.json()["can_undo"] is True
    undone = await client.post("/api/operator/undo", headers=admin)
    assert undone.status_code == 200
    restored = await client.get(f"/api/orders/{kept['id']}", headers=admin)
    assert first["id"] in team_ids(restored.json()["steps"][0])
    closed = await client.get(f"/api/orders/{other['id']}", headers=admin)
    assert closed.json()["steps"][0]["status"] == "done"


@pytest.mark.asyncio
async def test_undo_after_hot_refuses_later_finish(client, admin) -> None:
    part = await make_part(client, admin, "OP-09", "Вал", [("Балансування", "10")])
    worker = await make_executor(
        client,
        admin,
        surname="Бахмач",
        code="EXEC35O",
        phone="+380501110216",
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
    taken = await client.post(
        f"/api/order-steps/{step_id}/start",
        headers=admin,
        json={"user_id": worker["id"]},
    )
    assert taken.status_code == 200
    hot = await client.patch(
        f"/api/orders/{order['id']}",
        headers=admin,
        json={"hot": True},
    )
    assert hot.status_code == 200
    finished = await client.post(
        f"/api/order-steps/{step_id}/finish",
        headers=await login(client, "EXEC35O"),
        json={"qty_good": 2, "qty_scrap": 0},
    )
    assert finished.status_code == 200
    queue = await client.get(f"/api/operator/queue?executor_id={worker['id']}", headers=admin)
    assert queue.json()["can_undo"] is False
    undone = await client.post("/api/operator/undo", headers=admin)
    assert undone.status_code == 422
    assert undone.json()["detail"] == "Немає дії для скасування."
    listed = await client.get(f"/api/orders/{order['id']}", headers=admin)
    assert listed.json()["hot"] is True
    assert listed.json()["steps"][0]["status"] == "done"


@pytest.mark.asyncio
async def test_handoff_survives_waiting_replan_and_open(client, admin) -> None:
    part = await make_part(
        client,
        admin,
        "OP-10",
        "Вал",
        [("Балансування", "10"), ("Вирубування", "5")],
    )
    first = await make_executor(
        client,
        admin,
        surname="Бахмач",
        code="EXEC36O",
        phone="+380501110217",
        operations=["Балансування", "Вирубування"],
    )
    second = await make_executor(
        client,
        admin,
        surname="Коляда",
        code="EXEC37O",
        phone="+380501110218",
        operations=["Балансування", "Вирубування"],
    )
    order = (
        await client.post(
            "/api/orders",
            headers=admin,
            json={"items": [{"part_id": part["id"], "quantity": 2}]},
        )
    ).json()[0]
    waiting_id = order["steps"][1]["id"]
    moved = await client.post(
        f"/api/order-steps/{waiting_id}/handoff",
        headers=admin,
        json={"from_user_id": first["id"], "to_user_id": second["id"]},
    )
    assert moved.status_code == 200
    assert first["id"] not in team_ids(moved.json()["steps"][1])
    patched = await client.patch(
        f"/api/users/{second['id']}",
        headers=admin,
        json={"absence": "sick"},
    )
    assert patched.status_code == 200
    back = await client.patch(
        f"/api/users/{second['id']}",
        headers=admin,
        json={"absence": "none"},
    )
    assert back.status_code == 200
    listed = await client.get(f"/api/orders/{order['id']}", headers=admin)
    assert first["id"] not in team_ids(listed.json()["steps"][1])
    started = await client.post(
        f"/api/order-steps/{order['steps'][0]['id']}/start",
        headers=admin,
        json={"user_id": first["id"]},
    )
    assert started.status_code == 200
    finished = await client.post(
        f"/api/order-steps/{order['steps'][0]['id']}/finish",
        headers=admin,
        json={"qty_good": 2, "qty_scrap": 0},
    )
    assert finished.status_code == 200
    opened = finished.json()["steps"][1]
    assert opened["status"] == "assigned"
    assert first["id"] not in team_ids(opened)
    assert second["id"] in team_ids(opened)


@pytest.mark.asyncio
async def test_same_name_handoff_does_not_block_the_other_person(client, admin) -> None:
    part = await make_part(client, admin, "OP-11", "Вал", [("Балансування", "10")])
    first = await make_executor(
        client,
        admin,
        surname="Бахмач",
        code="EXEC38O",
        phone="+380501110219",
        operations=["Балансування"],
    )
    twin = await make_executor(
        client,
        admin,
        surname="Бахмач",
        code="EXEC39O",
        phone="+380501110220",
        operations=["Балансування"],
    )
    other = await make_executor(
        client,
        admin,
        surname="Коляда",
        code="EXEC40O",
        phone="+380501110221",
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
    moved = await client.post(
        f"/api/order-steps/{step_id}/handoff",
        headers=admin,
        json={"from_user_id": first["id"], "to_user_id": other["id"]},
    )
    assert moved.status_code == 200
    sick = await client.patch(
        f"/api/users/{twin['id']}",
        headers=admin,
        json={"absence": "sick"},
    )
    assert sick.status_code == 200
    back = await client.patch(
        f"/api/users/{twin['id']}",
        headers=admin,
        json={"absence": "none"},
    )
    assert back.status_code == 200
    listed = await client.get(f"/api/orders/{order['id']}", headers=admin)
    team = team_ids(listed.json()["steps"][0])
    assert first["id"] not in team
    assert listed.json()["steps"][0]["assignee_id"] == other["id"]
    assert team == {other["id"]}
    assert twin["id"] not in team


@pytest.mark.asyncio
async def test_empty_team_after_handoff_does_not_restore_source(client, admin) -> None:
    part = await make_part(client, admin, "OP-12", "Вал", [("Балансування", "10")])
    first = await make_executor(
        client,
        admin,
        surname="Бахмач",
        code="EXEC41O",
        phone="+380501110222",
        operations=["Балансування"],
    )
    second = await make_executor(
        client,
        admin,
        surname="Коляда",
        code="EXEC42O",
        phone="+380501110223",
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
    moved = await client.post(
        f"/api/order-steps/{step_id}/handoff",
        headers=admin,
        json={"from_user_id": first["id"], "to_user_id": second["id"]},
    )
    assert moved.status_code == 200
    sick = await client.patch(
        f"/api/users/{second['id']}",
        headers=admin,
        json={"absence": "sick"},
    )
    assert sick.status_code == 200
    listed = await client.get(f"/api/orders/{order['id']}", headers=admin)
    assert first["id"] not in team_ids(listed.json()["steps"][0])
    assert second["id"] not in team_ids(listed.json()["steps"][0])


@pytest.mark.asyncio
async def test_release_and_handoff_reject_invalid_state(client, admin) -> None:
    part = await make_part(client, admin, "OP-08", "Вал", [("Балансування", "10")])
    first = await make_executor(
        client,
        admin,
        surname="Бахмач",
        code="EXEC33O",
        phone="+380501110214",
        operations=["Балансування"],
    )
    second = await make_executor(
        client,
        admin,
        surname="Коляда",
        code="EXEC34O",
        phone="+380501110215",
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
    released = await client.post(f"/api/order-steps/{step_id}/release", headers=admin)
    assert released.status_code == 422
    handed = await client.post(
        f"/api/order-steps/{step_id}/handoff",
        headers=admin,
        json={"from_user_id": first["id"], "to_user_id": first["id"]},
    )
    assert handed.status_code == 422
    missing = await client.post("/api/order-steps/999999/release", headers=admin)
    assert missing.status_code == 404
    moved = await client.post(
        f"/api/order-steps/{step_id}/handoff",
        headers=admin,
        json={"from_user_id": first["id"], "to_user_id": second["id"]},
    )
    assert moved.status_code == 200
    patched = await client.patch(
        f"/api/users/{first['id']}",
        headers=admin,
        json={"absence": "sick"},
    )
    assert patched.status_code == 200
    back = await client.patch(
        f"/api/users/{first['id']}",
        headers=admin,
        json={"absence": "none"},
    )
    assert back.status_code == 200
    listed = await client.get(f"/api/orders/{order['id']}", headers=admin)
    assert first["id"] not in team_ids(listed.json()["steps"][0])
    assert second["id"] in team_ids(listed.json()["steps"][0])
    undone = await client.post("/api/operator/undo", headers=admin)
    assert undone.status_code == 200
    restored = await client.get(f"/api/orders/{order['id']}", headers=admin)
    assert first["id"] in team_ids(restored.json()["steps"][0])


@pytest.mark.asyncio
async def test_assign_from_orders_can_be_undone(client, admin) -> None:
    part = await make_part(client, admin, "OP-15", "Вал", [("Балансування", "10")])
    first = await make_executor(
        client,
        admin,
        surname="Бахмач",
        code="EXEC46O",
        phone="+380501110227",
        operations=["Балансування"],
    )
    second = await make_executor(
        client,
        admin,
        surname="Коляда",
        code="EXEC47O",
        phone="+380501110228",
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
    moved = await client.post(
        f"/api/order-steps/{step_id}/handoff",
        headers=admin,
        json={"from_user_id": first["id"], "to_user_id": second["id"]},
    )
    assert moved.status_code == 200
    assigned = await client.post(
        f"/api/order-steps/{step_id}/assign",
        headers=admin,
        json={"user_id": first["id"]},
    )
    assert assigned.status_code == 200
    assert first["id"] in team_ids(assigned.json()["steps"][0])
    queue = await client.get(f"/api/operator/queue?executor_id={second['id']}", headers=admin)
    assert queue.json()["can_undo"] is True
    undone = await client.post("/api/operator/undo", headers=admin)
    assert undone.status_code == 200
    restored = await client.get(f"/api/orders/{order['id']}", headers=admin)
    assert first["id"] not in team_ids(restored.json()["steps"][0])
    assert second["id"] in team_ids(restored.json()["steps"][0])


@pytest.mark.asyncio
async def test_break_can_be_undone(client, admin) -> None:
    part = await make_part(client, admin, "OP-16", "Вал", [("Балансування", "10")])
    worker = await make_executor(
        client,
        admin,
        surname="Бахмач",
        code="EXEC48O",
        phone="+380501110229",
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
    taken = await client.post(
        f"/api/order-steps/{step_id}/start",
        headers=admin,
        json={"user_id": worker["id"]},
    )
    assert taken.status_code == 200
    broken = await client.post(f"/api/order-steps/{step_id}/break", headers=admin)
    assert broken.status_code == 200
    assert broken.json()["steps"][0]["broken"] is True
    queue = await client.get(f"/api/operator/queue?executor_id={worker['id']}", headers=admin)
    assert queue.json()["can_undo"] is True
    undone = await client.post("/api/operator/undo", headers=admin)
    assert undone.status_code == 200
    restored = await client.get(f"/api/orders/{order['id']}", headers=admin)
    assert restored.json()["steps"][0]["broken"] is False
    assert restored.json()["steps"][0]["status"] == "in_progress"


@pytest.mark.asyncio
async def test_undo_drops_absent_person_restored_to_team(client, admin) -> None:
    part = await make_part(client, admin, "OP-18", "Вал", [("Балансування", "10")])
    first = await make_executor(
        client,
        admin,
        surname="Бахмач",
        code="EXEC52O",
        phone="+380501110233",
        operations=["Балансування"],
    )
    second = await make_executor(
        client,
        admin,
        surname="Коляда",
        code="EXEC53O",
        phone="+380501110234",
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
    moved = await client.post(
        f"/api/order-steps/{step_id}/handoff",
        headers=admin,
        json={"from_user_id": first["id"], "to_user_id": second["id"]},
    )
    assert moved.status_code == 200
    sick = await client.patch(
        f"/api/users/{first['id']}",
        headers=admin,
        json={"absence": "sick"},
    )
    assert sick.status_code == 200
    undone = await client.post("/api/operator/undo", headers=admin)
    assert undone.status_code == 200
    restored = await client.get(f"/api/orders/{order['id']}", headers=admin)
    assert first["id"] not in team_ids(restored.json()["steps"][0])
    assert second["id"] in team_ids(restored.json()["steps"][0])
    started = await client.post(
        f"/api/order-steps/{step_id}/start",
        headers=admin,
        json={"user_id": first["id"]},
    )
    assert started.status_code == 422
    assert started.json()["detail"] == "Людина зараз відсутня."


@pytest.mark.asyncio
async def test_undo_drops_disabled_person_and_start_rejects(client, admin) -> None:
    part = await make_part(client, admin, "OP-24", "Вал", [("Балансування", "10")])
    first = await make_executor(
        client,
        admin,
        surname="Бахмач",
        code="EXEC61O",
        phone="+380501110242",
        operations=["Балансування"],
    )
    second = await make_executor(
        client,
        admin,
        surname="Коляда",
        code="EXEC62O",
        phone="+380501110243",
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
    moved = await client.post(
        f"/api/order-steps/{step_id}/handoff",
        headers=admin,
        json={"from_user_id": first["id"], "to_user_id": second["id"]},
    )
    assert moved.status_code == 200
    disabled = await client.patch(
        f"/api/users/{first['id']}",
        headers=admin,
        json={"status": "disabled"},
    )
    assert disabled.status_code == 200
    undone = await client.post("/api/operator/undo", headers=admin)
    assert undone.status_code == 200
    restored = await client.get(f"/api/orders/{order['id']}", headers=admin)
    assert first["id"] not in team_ids(restored.json()["steps"][0])
    assert second["id"] in team_ids(restored.json()["steps"][0])
    started = await client.post(
        f"/api/order-steps/{step_id}/start",
        headers=admin,
        json={"user_id": first["id"]},
    )
    assert started.status_code == 403
    assert started.json()["detail"] == "Немає доступу."


@pytest.mark.asyncio
async def test_undo_empty_team_returns_step_to_queue(client, admin) -> None:
    part = await make_part(client, admin, "OP-25", "Вал", [("Балансування", "10")])
    first = await make_executor(
        client,
        admin,
        surname="Бахмач",
        code="EXEC63O",
        phone="+380501110244",
        operations=["Балансування"],
    )
    second = await make_executor(
        client,
        admin,
        surname="Коляда",
        code="EXEC64O",
        phone="+380501110245",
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
    moved = await client.post(
        f"/api/order-steps/{step_id}/handoff",
        headers=admin,
        json={"from_user_id": first["id"], "to_user_id": second["id"]},
    )
    assert moved.status_code == 200
    with psycopg.connect(_db_url(), autocommit=True) as connection:
        connection.execute(
            "UPDATE users SET absence = 'sick' WHERE id IN (%s, %s)",
            (first["id"], second["id"]),
        )
    undone = await client.post("/api/operator/undo", headers=admin)
    assert undone.status_code == 200
    restored = await client.get(f"/api/orders/{order['id']}", headers=admin)
    step = restored.json()["steps"][0]
    assert team_ids(step) == set()
    assert step["status"] == "queued"
    assert step["assignee_id"] is None


@pytest.mark.asyncio
async def test_returning_executor_does_not_join_taken_step(
    client, admin
) -> None:
    part = await make_part(client, admin, "OP-19", "Вал", [("Балансування", "10")])
    first = await make_executor(
        client,
        admin,
        surname="Бахмач",
        code="EXEC54O",
        phone="+380501110235",
        operations=["Балансування"],
    )
    second = await make_executor(
        client,
        admin,
        surname="Коляда",
        code="EXEC55O",
        phone="+380501110236",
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
    taken = await client.post(
        f"/api/order-steps/{step_id}/start",
        headers=admin,
        json={"user_id": first["id"]},
    )
    assert taken.status_code == 200
    sick = await client.patch(
        f"/api/users/{second['id']}",
        headers=admin,
        json={"absence": "vacation"},
    )
    assert sick.status_code == 200
    away = await client.get(f"/api/orders/{order['id']}", headers=admin)
    assert second["id"] not in team_ids(away.json()["steps"][0])
    assert away.json()["steps"][0]["status"] == "in_progress"
    back = await client.patch(
        f"/api/users/{second['id']}",
        headers=admin,
        json={"absence": "none"},
    )
    assert back.status_code == 200
    listed = await client.get(f"/api/orders/{order['id']}", headers=admin)
    assert listed.json()["steps"][0]["status"] == "in_progress"
    assert listed.json()["steps"][0]["assignee_id"] == first["id"]
    assert second["id"] not in team_ids(listed.json()["steps"][0])
    released = await client.post(f"/api/order-steps/{step_id}/release", headers=admin)
    assert released.status_code == 200
    assert released.json()["steps"][0]["assignee_id"] == first["id"]
    assert second["id"] not in team_ids(released.json()["steps"][0])
    started = await client.post(
        f"/api/order-steps/{step_id}/start",
        headers=await login(client, "EXEC55O"),
    )
    assert started.status_code == 403


@pytest.mark.asyncio
async def test_new_operation_does_not_join_taken_step(client, admin) -> None:
    part = await make_part(client, admin, "OP-20", "Вал", [("Балансування", "10")])
    first = await make_executor(
        client,
        admin,
        surname="Бахмач",
        code="EXEC56O",
        phone="+380501110237",
        operations=["Балансування"],
    )
    late = await make_executor(
        client,
        admin,
        surname="Коляда",
        code="EXEC57O",
        phone="+380501110238",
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
    taken = await client.post(
        f"/api/order-steps/{step_id}/start",
        headers=admin,
        json={"user_id": first["id"]},
    )
    assert taken.status_code == 200
    catalog = {
        row["name"]: row
        for row in (
            await client.get("/api/operations?active=all&sort=code&order=asc", headers=admin)
        ).json()
    }
    assigned = await client.put(
        f"/api/users/{late['id']}/operations",
        headers=admin,
        json=[{"operation_id": catalog["Балансування"]["id"]}],
    )
    assert assigned.status_code == 200
    listed = await client.get(f"/api/orders/{order['id']}", headers=admin)
    assert listed.json()["steps"][0]["status"] == "in_progress"
    assert listed.json()["steps"][0]["assignee_id"] == first["id"]
    assert late["id"] not in team_ids(listed.json()["steps"][0])


@pytest.mark.asyncio
async def test_draft_create_can_be_undone(client, admin) -> None:
    part = await make_part(client, admin, "OP-21", "Вал", [("Балансування", "10")])
    worker = await make_executor(
        client,
        admin,
        surname="Бахмач",
        code="EXEC58O",
        phone="+380501110239",
        operations=["Балансування"],
    )
    draft = (
        await client.post(
            "/api/orders",
            headers=admin,
            json={"launch": False, "items": [{"part_id": part["id"], "quantity": 2}]},
        )
    ).json()[0]
    queue = await client.get(f"/api/operator/queue?executor_id={worker['id']}", headers=admin)
    assert queue.json()["can_undo"] is True
    undone = await client.post("/api/operator/undo", headers=admin)
    assert undone.status_code == 200
    missing = await client.get(f"/api/orders/{draft['id']}", headers=admin)
    assert missing.status_code == 404


@pytest.mark.asyncio
async def test_deleted_order_can_be_undone(client, admin) -> None:
    part = await make_part(client, admin, "OP-22", "Вал", [("Балансування", "10")])
    worker = await make_executor(
        client,
        admin,
        surname="Бахмач",
        code="EXEC59O",
        phone="+380501110240",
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
    queue = await client.get(f"/api/operator/queue?executor_id={worker['id']}", headers=admin)
    assert queue.json()["can_undo"] is True
    undone = await client.post("/api/operator/undo", headers=admin)
    assert undone.status_code == 200
    restored = await client.get(f"/api/orders/{order['id']}", headers=admin)
    assert restored.status_code == 200
    assert restored.json()["number"] == order["number"]
    assert restored.json()["steps"][0]["id"] == order["steps"][0]["id"]
    assert worker["id"] in team_ids(restored.json()["steps"][0])


@pytest.mark.asyncio
async def test_queue_order_can_be_undone(client, admin) -> None:
    part = await make_part(client, admin, "OP-23", "Вал", [("Балансування", "10")])
    worker = await make_executor(
        client,
        admin,
        surname="Бахмач",
        code="EXEC60O",
        phone="+380501110241",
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
    original = await client.get("/api/me/tasks", headers=await login(client, "EXEC60O"))
    original_ids = [row["id"] for row in original.json()]
    step_ids = [second["steps"][0]["id"], first["steps"][0]["id"]]
    saved = await client.put(
        "/api/operator/queue/order",
        headers=admin,
        json={"executor_id": worker["id"], "step_ids": step_ids},
    )
    assert saved.status_code == 200
    queue = await client.get(f"/api/operator/queue?executor_id={worker['id']}", headers=admin)
    assert queue.json()["can_undo"] is True
    undone = await client.post("/api/operator/undo", headers=admin)
    assert undone.status_code == 200
    tasks = await client.get("/api/me/tasks", headers=await login(client, "EXEC60O"))
    assert [row["id"] for row in tasks.json()] == original_ids


@pytest.mark.asyncio
async def test_undo_keeps_family_handoff_receiver(client, admin) -> None:
    part = await make_part(client, admin, "OP-26", "Вал", [("Токарна", "8")])
    holder = await make_executor(
        client,
        admin,
        surname="Коваль",
        code="EXEC64O",
        phone="+380501110245",
        operations=["Токарна"],
    )
    cnc = await make_executor(
        client,
        admin,
        surname="Назим",
        code="EXEC65O",
        phone="+380501110246",
        operations=["Токарна з ЧПК"],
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
    hot = await client.patch(
        f"/api/orders/{order['id']}",
        headers=admin,
        json={"hot": True},
    )
    assert hot.status_code == 200
    undone = await client.post("/api/operator/undo", headers=admin)
    assert undone.status_code == 200
    restored = await client.get(f"/api/orders/{order['id']}", headers=admin)
    assert restored.json()["hot"] is False
    assert restored.json()["steps"][0]["assignee_id"] == cnc["id"]
    assert team_ids(restored.json()["steps"][0]) == {cnc["id"]}


@pytest.mark.asyncio
async def test_undo_launch_leaves_draft_without_assignees(client, admin) -> None:
    part = await make_part(client, admin, "OP-27", "Вал", [("Балансування", "10")])
    worker = await make_executor(
        client,
        admin,
        surname="Бахмач",
        code="EXEC66O",
        phone="+380501110247",
        operations=["Балансування"],
    )
    draft = (
        await client.post(
            "/api/orders",
            headers=admin,
            json={"launch": False, "items": [{"part_id": part["id"], "quantity": 2}]},
        )
    ).json()[0]
    launched = await client.post(
        "/api/orders/launch",
        headers=admin,
        json={"ids": [draft["id"]]},
    )
    assert launched.status_code == 200
    assert launched.json()[0]["steps"][0]["assignee_id"] == worker["id"]
    undone = await client.post("/api/operator/undo", headers=admin)
    assert undone.status_code == 200
    restored = await client.get(f"/api/orders/{draft['id']}", headers=admin)
    body = restored.json()
    assert body["status"] == "draft"
    assert body["steps"][0]["assignee_id"] is None
    assert body["steps"][0]["status"] == "waiting"
    assert body["people_chain"] == []
    assert team_ids(body["steps"][0]) == set()


@pytest.mark.asyncio
async def test_undo_deleted_draft_leaves_assignees_empty(client, admin) -> None:
    part = await make_part(client, admin, "OP-28", "Вал", [("Балансування", "10")])
    worker = await make_executor(
        client,
        admin,
        surname="Бахмач",
        code="EXEC67O",
        phone="+380501110248",
        operations=["Балансування"],
    )
    draft = (
        await client.post(
            "/api/orders",
            headers=admin,
            json={"launch": False, "items": [{"part_id": part["id"], "quantity": 2}]},
        )
    ).json()[0]
    deleted = await client.delete(f"/api/orders/{draft['id']}", headers=admin)
    assert deleted.status_code == 204
    undone = await client.post("/api/operator/undo", headers=admin)
    assert undone.status_code == 200
    restored = await client.get(f"/api/orders/{draft['id']}", headers=admin)
    body = restored.json()
    assert body["status"] == "draft"
    assert body["steps"][0]["assignee_id"] is None
    assert body["people_chain"] == []
    queue = await client.get(f"/api/operator/queue?executor_id={worker['id']}", headers=admin)
    assert draft["id"] in {row["order_id"] for row in queue.json()["rows"]}


@pytest.mark.asyncio
async def test_draft_queue_matches_alias_skill(client, admin) -> None:
    part = await make_part(client, admin, "OP-29", "Плита", [("Фрезерна", "8")])
    miller = await make_executor(
        client,
        admin,
        surname="Трохименко",
        code="EXEC68O",
        phone="+380501110249",
        operations=["Фрезерувальна"],
    )
    draft = (
        await client.post(
            "/api/orders",
            headers=admin,
            json={"launch": False, "items": [{"part_id": part["id"], "quantity": 2}]},
        )
    ).json()[0]
    queue = await client.get(f"/api/operator/queue?executor_id={miller['id']}", headers=admin)
    assert queue.status_code == 200
    assert draft["id"] in {row["order_id"] for row in queue.json()["rows"]}


@pytest.mark.asyncio
async def test_draft_queue_uses_capable_later_step_for_handoff(client, admin) -> None:
    part = await make_part(
        client,
        admin,
        "OP-30",
        "Вал",
        [("Балансування", "10"), ("Вирубування", "5")],
    )
    worker = await make_executor(
        client,
        admin,
        surname="Коляда",
        code="EXEC69O",
        phone="+380501110250",
        operations=["Вирубування"],
    )
    recipient = await make_executor(
        client,
        admin,
        surname="Прийма",
        code="EXEC70O",
        phone="+380501110251",
        operations=["Вирубування"],
    )
    balancer = await make_executor(
        client,
        admin,
        surname="Бахмач",
        code="EXEC71O",
        phone="+380501110252",
        operations=["Балансування"],
    )
    draft = (
        await client.post(
            "/api/orders",
            headers=admin,
            json={"launch": False, "items": [{"part_id": part["id"], "quantity": 2}]},
        )
    ).json()[0]
    queue = await client.get(f"/api/operator/queue?executor_id={worker['id']}", headers=admin)
    assert queue.status_code == 200
    row = next(item for item in queue.json()["rows"] if item["order_id"] == draft["id"])
    assert row["step_no"] == 2
    assert row["step_id"] == draft["steps"][1]["id"]
    candidates = await client.get(
        f"/api/order-steps/{row['step_id']}/candidates",
        headers=admin,
    )
    assert candidates.status_code == 200
    candidate_ids = {item["id"] for item in candidates.json()}
    assert recipient["id"] in candidate_ids
    assert balancer["id"] not in candidate_ids
    moved = await client.post(
        f"/api/order-steps/{row['step_id']}/handoff",
        headers=admin,
        json={"from_user_id": worker["id"], "to_user_id": recipient["id"]},
    )
    assert moved.status_code == 200, moved.text
    after = await client.get(f"/api/operator/queue?executor_id={worker['id']}", headers=admin)
    recipient_queue = await client.get(
        f"/api/operator/queue?executor_id={recipient['id']}",
        headers=admin,
    )
    balancer_queue = await client.get(
        f"/api/operator/queue?executor_id={balancer['id']}",
        headers=admin,
    )
    assert draft["id"] not in {item["order_id"] for item in after.json()["rows"]}
    recipient_row = next(
        item for item in recipient_queue.json()["rows"] if item["order_id"] == draft["id"]
    )
    assert recipient_row["step_no"] == 2
    balancer_row = next(
        item for item in balancer_queue.json()["rows"] if item["order_id"] == draft["id"]
    )
    assert balancer_row["step_no"] == 1
