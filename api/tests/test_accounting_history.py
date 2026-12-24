from datetime import UTC, datetime, timedelta

import psycopg
import pytest
from tests.helpers import _db_url, insert_user
from tests.test_orders import login, make_executor, make_part, take_step
from tests.test_users import person


def titles(rows: list[dict]) -> list[str]:
    return [row["title"] for row in rows]


@pytest.mark.asyncio
async def test_accounting_history_requires_auth(client) -> None:
    response = await client.get("/api/accounting/history")
    assert response.status_code == 401


@pytest.mark.asyncio
async def test_executor_and_technologist_cannot_read_accounting_history(client, admin) -> None:
    insert_user(
        surname="Викон",
        name="",
        phone="+380501110088",
        role_id=4,
        employee_code="EXEC88",
        qualification_level=1,
    )
    insert_user(
        surname="Технолог",
        name="",
        phone="+380501110089",
        role_id=3,
        employee_code="TECH01",
    )
    executor = await login(client, "EXEC88")
    technologist = await login(client, "TECH01")
    denied_executor = await client.get("/api/accounting/history", headers=executor)
    denied_tech = await client.get("/api/accounting/history", headers=technologist)
    assert denied_executor.status_code == 403
    assert denied_executor.json()["detail"] == "Немає доступу."
    assert denied_tech.status_code == 403
    assert denied_tech.json()["detail"] == "Немає доступу."


@pytest.mark.asyncio
async def test_manager_reads_accounting_history(client, admin) -> None:
    insert_user(
        surname="Менеджер",
        name="",
        phone="+380501110090",
        role_id=2,
        employee_code="MGR001",
    )
    manager = await login(client, "MGR001")
    response = await client.get("/api/accounting/history", headers=manager)
    assert response.status_code == 200
    assert isinstance(response.json(), list)


@pytest.mark.asyncio
async def test_history_lists_launch_start_scrap_person_and_catalog(client, admin) -> None:
    part = await make_part(
        client,
        admin,
        "ACC-01",
        "Болт",
        [("Балансування", "10"), ("Вирубування", "5")],
    )
    worker = await make_executor(
        client,
        admin,
        surname="Бахмач",
        code="EXEC91",
        phone="+380501110091",
        operations=["Балансування", "Вирубування"],
    )
    created_user = await client.post(
        "/api/users",
        headers=admin,
        json=person(surname="Новак", name="Іван", phone="+380501110092", qualification_level=2),
    )
    assert created_user.status_code == 201
    created_op = await client.post(
        "/api/operations",
        headers=admin,
        json={"name": "Облік-операція", "description": ""},
    )
    assert created_op.status_code == 201
    renamed = await client.put(
        f"/api/parts/{part['id']}",
        headers=admin,
        json={"code": "ACC-01", "name": "Болт новий", "description": "", "is_active": True},
    )
    assert renamed.status_code == 200
    launched = await client.post(
        "/api/orders",
        headers=admin,
        json={"items": [{"part_id": part["id"], "quantity": 8, "project": "Цех"}]},
    )
    assert launched.status_code == 201
    order = launched.json()[0]
    await take_step(client, admin, order["steps"][0]["id"])
    finished = await client.post(
        f"/api/order-steps/{order['steps'][0]['id']}/finish",
        headers=admin,
        json={"qty_good": 6, "qty_scrap": 2, "scrap_note": "Розмір"},
    )
    assert finished.status_code == 200

    history = await client.get("/api/accounting/history", headers=admin)
    assert history.status_code == 200
    rows = history.json()
    text = " | ".join(f"{row['title']} {row['detail']}" for row in rows)
    assert "Наряд запущено" in text
    assert order["number"] in text
    assert "взято в роботу" in text
    assert "Бахмач" in text
    assert "Брак" in text
    assert "Розмір" in text
    assert "Людину додано" in text
    assert "Новак" in text
    assert "Операцію додано" in text
    assert "Облік-операція" in text
    assert "Деталь змінено" in text
    assert "Болт новий" in text
    start = next(row for row in rows if row["action"] == "started")
    assert start["order_number"] == order["number"]
    assert start["part_id"] == part["id"]
    assert start["user_id"] == worker["id"]
    assert start["actor_name"] == "Тест Адмін"
    scrap = next(row for row in rows if row["action"] == "scrap")
    assert scrap["actor_name"] == "Тест Адмін"
    assert "2 шт" in scrap["detail"]
    person_row = next(row for row in rows if row["action"] == "user_created")
    assert person_row["user_id"] == created_user.json()["id"]
    stamps = [row["created_at"] for row in rows]
    assert stamps == sorted(stamps, reverse=True)


@pytest.mark.asyncio
async def test_history_hides_events_older_than_two_days(client, admin) -> None:
    created = await client.post(
        "/api/users",
        headers=admin,
        json=person(surname="Старий", name="", phone="+380501110093", qualification_level=1),
    )
    assert created.status_code == 201
    user_id = created.json()["id"]
    old = datetime.now(UTC) - timedelta(hours=49)
    with psycopg.connect(_db_url(), autocommit=True) as connection:
        connection.execute(
            "UPDATE audit_events SET created_at = %s WHERE entity_type = 'user' AND entity_id = %s",
            (old, user_id),
        )
    history = await client.get("/api/accounting/history", headers=admin)
    assert history.status_code == 200
    assert all(row.get("user_id") != user_id for row in history.json())
    assert "Старий" not in " | ".join(titles(history.json()))


@pytest.mark.asyncio
async def test_history_keeps_close_snapshot_after_quantity_correction(client, admin) -> None:
    part = await make_part(
        client,
        admin,
        "ACC-02",
        "Вал",
        [("Балансування", "10"), ("Вирубування", "5")],
    )
    await make_executor(
        client,
        admin,
        surname="Бахмач",
        code="EXEC92",
        phone="+380501110094",
        operations=["Балансування", "Вирубування"],
    )
    launched = await client.post(
        "/api/orders",
        headers=admin,
        json={"items": [{"part_id": part["id"], "quantity": 8, "project": "Цех"}]},
    )
    assert launched.status_code == 201
    order = launched.json()[0]
    await take_step(client, admin, order["steps"][0]["id"])
    finished = await client.post(
        f"/api/order-steps/{order['steps'][0]['id']}/finish",
        headers=admin,
        json={"qty_good": 6, "qty_scrap": 2, "scrap_note": "Розмір"},
    )
    assert finished.status_code == 200
    corrected = await client.patch(
        f"/api/order-steps/{order['steps'][0]['id']}/quantities",
        headers=admin,
        json={"qty_good": 8, "qty_scrap": 0, "scrap_note": ""},
    )
    assert corrected.status_code == 200

    history = await client.get("/api/accounting/history", headers=admin)
    assert history.status_code == 200
    rows = history.json()
    scrap = next(row for row in rows if row["action"] == "scrap" and row["order_number"] == order["number"])
    assert "2 шт" in scrap["detail"]
    assert "Розмір" in scrap["detail"]
    assert "придатних 8" not in scrap["detail"]
    assert any(row["action"] == "order_quantities" for row in rows)


@pytest.mark.asyncio
async def test_history_keeps_legacy_scrap_note_after_quantity_correction(client, admin) -> None:
    part = await make_part(
        client,
        admin,
        "ACC-04",
        "Вал",
        [("Балансування", "10"), ("Вирубування", "5")],
    )
    await make_executor(
        client,
        admin,
        surname="Бахмач",
        code="EXEC95",
        phone="+380501110097",
        operations=["Балансування", "Вирубування"],
    )
    launched = await client.post(
        "/api/orders",
        headers=admin,
        json={"items": [{"part_id": part["id"], "quantity": 8, "project": "Цех"}]},
    )
    assert launched.status_code == 201
    order = launched.json()[0]
    step_id = order["steps"][0]["id"]
    await take_step(client, admin, step_id)
    finished = await client.post(
        f"/api/order-steps/{step_id}/finish",
        headers=admin,
        json={"qty_good": 6, "qty_scrap": 2, "scrap_note": "Розмір"},
    )
    assert finished.status_code == 200
    with psycopg.connect(_db_url(), autocommit=True) as connection:
        connection.execute(
            """
            UPDATE audit_events
            SET new_value = '1: 6/2'
            WHERE entity_type = 'order' AND entity_id = %s AND field = 'step'
            """,
            (order["id"],),
        )
    corrected = await client.patch(
        f"/api/order-steps/{step_id}/quantities",
        headers=admin,
        json={"qty_good": 7, "qty_scrap": 1, "scrap_note": "Розмір"},
    )
    assert corrected.status_code == 200

    history = await client.get("/api/accounting/history", headers=admin)
    assert history.status_code == 200
    scrap = next(
        row
        for row in history.json()
        if row["action"] == "scrap" and row["order_number"] == order["number"]
    )
    assert "2 шт" in scrap["detail"]
    assert "Розмір" in scrap["detail"]
    assert "причина не вказана" not in scrap["detail"]


@pytest.mark.asyncio
async def test_history_keeps_start_after_handoff_and_names_actor(client, admin) -> None:
    part = await make_part(
        client,
        admin,
        "ACC-03",
        "Кришка",
        [("Балансування", "10")],
    )
    first = await make_executor(
        client,
        admin,
        surname="Бахмач",
        code="EXEC93",
        phone="+380501110095",
        operations=["Балансування"],
    )
    second = await make_executor(
        client,
        admin,
        surname="Горбань",
        code="EXEC94",
        phone="+380501110096",
        operations=["Балансування"],
    )
    launched = await client.post(
        "/api/orders",
        headers=admin,
        json={"items": [{"part_id": part["id"], "quantity": 4, "project": "Цех"}]},
    )
    assert launched.status_code == 201
    order = launched.json()[0]
    assigned = await client.post(
        f"/api/order-steps/{order['steps'][0]['id']}/assign",
        headers=admin,
        json={"user_id": first["id"]},
    )
    assert assigned.status_code == 200
    first_headers = await login(client, "EXEC93")
    await take_step(client, first_headers, order["steps"][0]["id"])
    handed = await client.post(
        f"/api/order-steps/{order['steps'][0]['id']}/assign",
        headers=admin,
        json={"user_id": second["id"]},
    )
    assert handed.status_code == 200
    assert handed.json()["steps"][0]["started_at"] is None

    history = await client.get("/api/accounting/history", headers=admin)
    assert history.status_code == 200
    start = next(
        row
        for row in history.json()
        if row["action"] == "started" and row["order_number"] == order["number"]
    )
    assert start["actor_name"] == "Бахмач"
    assert start["user_id"] == first["id"]
    assert "Бахмач" in start["detail"]
    assert "Горбань" not in start["detail"]


@pytest.mark.asyncio
async def test_history_legacy_start_does_not_follow_handoff(client, admin) -> None:
    part = await make_part(
        client,
        admin,
        "ACC-05",
        "Кришка",
        [("Балансування", "10")],
    )
    first = await make_executor(
        client,
        admin,
        surname="Бахмач",
        code="EXEC96",
        phone="+380501110098",
        operations=["Балансування"],
    )
    second = await make_executor(
        client,
        admin,
        surname="Горбань",
        code="EXEC97",
        phone="+380501110099",
        operations=["Балансування"],
    )
    launched = await client.post(
        "/api/orders",
        headers=admin,
        json={"items": [{"part_id": part["id"], "quantity": 4, "project": "Цех"}]},
    )
    assert launched.status_code == 201
    order = launched.json()[0]
    assigned = await client.post(
        f"/api/order-steps/{order['steps'][0]['id']}/assign",
        headers=admin,
        json={"user_id": first["id"]},
    )
    assert assigned.status_code == 200
    first_headers = await login(client, "EXEC96")
    await take_step(client, first_headers, order["steps"][0]["id"])
    with psycopg.connect(_db_url(), autocommit=True) as connection:
        connection.execute(
            """
            UPDATE audit_events
            SET old_value = NULL
            WHERE entity_type = 'order' AND entity_id = %s AND field = 'started'
            """,
            (order["id"],),
        )
    handed = await client.post(
        f"/api/order-steps/{order['steps'][0]['id']}/assign",
        headers=admin,
        json={"user_id": second["id"]},
    )
    assert handed.status_code == 200

    history = await client.get("/api/accounting/history", headers=admin)
    assert history.status_code == 200
    start = next(
        row
        for row in history.json()
        if row["action"] == "started" and row["order_number"] == order["number"]
    )
    assert start["actor_name"] == "Бахмач"
    assert "Горбань" not in start["detail"]
    assert start["user_id"] != second["id"]


@pytest.mark.asyncio
async def test_history_legacy_start_keeps_assignee_while_still_running(client, admin) -> None:
    part = await make_part(
        client,
        admin,
        "ACC-06",
        "Кришка",
        [("Балансування", "10")],
    )
    worker = await make_executor(
        client,
        admin,
        surname="Бахмач",
        code="EXEC98",
        phone="+380501110100",
        operations=["Балансування"],
    )
    launched = await client.post(
        "/api/orders",
        headers=admin,
        json={"items": [{"part_id": part["id"], "quantity": 4, "project": "Цех"}]},
    )
    assert launched.status_code == 201
    order = launched.json()[0]
    assigned = await client.post(
        f"/api/order-steps/{order['steps'][0]['id']}/assign",
        headers=admin,
        json={"user_id": worker["id"]},
    )
    assert assigned.status_code == 200
    worker_headers = await login(client, "EXEC98")
    await take_step(client, worker_headers, order["steps"][0]["id"])
    with psycopg.connect(_db_url(), autocommit=True) as connection:
        connection.execute(
            """
            UPDATE audit_events
            SET old_value = NULL
            WHERE entity_type = 'order' AND entity_id = %s AND field = 'started'
            """,
            (order["id"],),
        )

    history = await client.get("/api/accounting/history", headers=admin)
    assert history.status_code == 200
    start = next(
        row
        for row in history.json()
        if row["action"] == "started" and row["order_number"] == order["number"]
    )
    assert start["user_id"] == worker["id"]
    assert "Бахмач" in start["detail"]


@pytest.mark.asyncio
async def test_history_names_released_step(client, admin) -> None:
    part = await make_part(
        client,
        admin,
        "ACC-07",
        "Кришка",
        [("Балансування", "10")],
    )
    worker = await make_executor(
        client,
        admin,
        surname="Бахмач",
        code="EXEC99",
        phone="+380501110101",
        operations=["Балансування"],
    )
    launched = await client.post(
        "/api/orders",
        headers=admin,
        json={"items": [{"part_id": part["id"], "quantity": 4, "project": "Цех"}]},
    )
    assert launched.status_code == 201
    order = launched.json()[0]
    taken = await client.post(
        f"/api/order-steps/{order['steps'][0]['id']}/start",
        headers=admin,
        json={"user_id": worker["id"]},
    )
    assert taken.status_code == 200
    released = await client.post(
        f"/api/order-steps/{order['steps'][0]['id']}/release",
        headers=admin,
    )
    assert released.status_code == 200
    history = await client.get("/api/accounting/history", headers=admin)
    assert history.status_code == 200
    row = next(
        item
        for item in history.json()
        if item["action"] == "order_released" and item["order_number"] == order["number"]
    )
    assert row["title"] == "Операцію знято з роботи"
