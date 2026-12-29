from datetime import datetime, timedelta

import psycopg
import pytest
from app.clock import SHOP_TZ
from tests.helpers import _db_url, insert_user, role_id_of
from tests.test_orders import login, make_executor, make_part


def run_sql(query: str, *values: object) -> None:
    with psycopg.connect(_db_url(), autocommit=True) as connection:
        connection.execute(query, values)


async def launch(client, admin, part: dict, quantity: int = 2) -> dict:
    created = await client.post(
        "/api/orders",
        headers=admin,
        json={"items": [{"part_id": part["id"], "quantity": quantity}]},
    )
    assert created.status_code == 201
    order = created.json()[0]
    assert order["status"] == "in_progress"
    return order


@pytest.mark.asyncio
async def test_finished_steps_cover_seven_shop_days(client, admin) -> None:
    await make_executor(
        client,
        admin,
        surname="Коваль",
        code="EXEC90",
        phone="+380501110090",
        operations=["Балансування"],
    )
    part = await make_part(client, admin, "SUM-1", "Вал", [("Балансування", "10")] * 5)
    steps = [step["id"] for step in (await launch(client, admin, part))["steps"]]
    midnight = datetime.now(SHOP_TZ).replace(hour=0, minute=0, second=0, microsecond=0)
    # Межа доби — за годинником цеху, а не за UTC.
    moments = [
        ("done", midnight + timedelta(minutes=1)),
        ("done", midnight - timedelta(minutes=1)),
        ("done", midnight - timedelta(days=6) + timedelta(minutes=1)),
        ("done", midnight - timedelta(days=6) - timedelta(minutes=1)),
        ("skipped", midnight + timedelta(minutes=1)),
    ]
    for step_id, (status, moment) in zip(steps, moments, strict=True):
        run_sql(
            "UPDATE order_steps SET status = %s, finished_at = %s WHERE id = %s",
            status,
            moment,
            step_id,
        )
    listed = await client.get("/api/summary/finished-steps", headers=admin)
    assert listed.status_code == 200
    today = midnight.date()
    assert listed.json() == [
        {"day": str(today - timedelta(days=back)), "count": count}
        for back, count in zip(range(6, -1, -1), [1, 0, 0, 0, 0, 1, 1], strict=True)
    ]


@pytest.mark.asyncio
async def test_section_load_counts_only_executors_on_duty(client, admin) -> None:
    section = (await client.post("/api/sections", headers=admin, json={"name": "Механічна"})).json()
    empty = (await client.post("/api/sections", headers=admin, json={"name": "Складальна"})).json()
    worker = await make_executor(
        client,
        admin,
        surname="Коваль",
        code="EXEC91",
        phone="+380501110091",
        operations=["Балансування"],
    )
    insert_user(
        surname="Ткач",
        name="",
        phone="+380501110092",
        role_id=role_id_of("executor"),
        employee_code="EXEC92",
    )
    insert_user(
        surname="Диспетчер",
        name="",
        phone="+380501110093",
        role_id=role_id_of("dispatcher"),
        employee_code="DISP93",
    )
    run_sql(
        "UPDATE users SET section_id = %s WHERE employee_code IN ('EXEC91', 'EXEC92', 'DISP93')",
        section["id"],
    )
    part = await make_part(client, admin, "SUM-2", "Вал", [("Балансування", "10")])
    await launch(client, admin, part, quantity=3)

    async def load() -> dict:
        response = await client.get("/api/summary/sections", headers=admin)
        assert response.status_code == 200
        rows = {row["id"]: row for row in response.json()}
        idle = rows[empty["id"]]
        assert (idle["on_duty_count"], float(idle["open_minutes"])) == (0, 0)
        assert idle["capacity_minutes"] == 0
        return rows[section["id"]]

    row = await load()
    assert (row["on_duty_count"], row["capacity_minutes"]) == (2, 1920)
    assert float(row["open_minutes"]) == 30
    # Хто пішов раніше, того хвилини й ліміт сьогодні не рахуються.
    run_sql("UPDATE users SET absence = 'left' WHERE id = %s", worker["id"])
    row = await load()
    assert (row["on_duty_count"], row["capacity_minutes"]) == (1, 960)
    assert float(row["open_minutes"]) == 0


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("role", "status"),
    [
        ("manager", 200),
        ("master_1", 200),
        ("dispatcher", 200),
        ("technologist", 403),
        ("mechanic", 403),
        ("executor", 403),
    ],
)
async def test_summary_is_open_only_to_overview_and_sections(client, role, status) -> None:
    insert_user(
        surname="Перевірка",
        name="",
        phone="+380501110094",
        role_id=role_id_of(role),
        employee_code="ROLE94",
    )
    headers = await login(client, "ROLE94")
    for path in ("finished-steps", "sections"):
        response = await client.get(f"/api/summary/{path}", headers=headers)
        assert response.status_code == status


@pytest.mark.asyncio
async def test_operation_shows_routes_and_active_executors(client, admin) -> None:
    await make_part(client, admin, "SUM-3", "Вал", [("Балансування", "10"), ("Балансування", "5")])
    await make_part(client, admin, "SUM-4", "Болт", [("Балансування", "10")])
    for index in (5, 6):
        await make_executor(
            client,
            admin,
            surname=f"Виконавець{index}",
            code=f"EXEC9{index}",
            phone=f"+38050111009{index}",
            operations=["Балансування"],
        )
    run_sql("UPDATE users SET status = 'disabled' WHERE employee_code = 'EXEC96'")
    rows = (await client.get("/api/operations?active=all", headers=admin)).json()
    counts = {row["name"]: (row["routes_count"], row["people_count"]) for row in rows}
    assert counts["Балансування"] == (2, 1)
    assert counts["ІС500"] == (0, 0)
    row = next(row for row in rows if row["name"] == "Балансування")
    saved = await client.put(
        f"/api/operations/{row['id']}",
        headers=admin,
        json={"name": row["name"], "description": "опис", "is_active": True},
    )
    assert (saved.json()["routes_count"], saved.json()["people_count"]) == (2, 1)
