"""Проєкти: довідник, прогноз за нарядами, права і перенесення назв."""

import importlib.util
from datetime import datetime
from pathlib import Path

import psycopg
import pytest
from alembic.migration import MigrationContext
from alembic.operations import Operations
from app.settings import get_settings
from sqlalchemy import create_engine, text
from tests.test_admin_rights import enter
from tests.test_forecast import when
from tests.test_orders import login, make_part
from tests.test_scraps import start_order
from tests.test_step_time import at, finish, launch, post
from tests.test_timesheet import worker

__all__ = ["at"]
pytestmark = pytest.mark.shop_hours


async def create(client, headers, name: str, **more) -> dict:
    response = await client.post("/api/projects", headers=headers, json={"name": name, **more})
    assert response.status_code == 201, response.text
    return response.json()


async def listed(client, headers) -> dict[str, dict]:
    response = await client.get("/api/projects", headers=headers)
    assert response.status_code == 200, response.text
    return {row["name"]: row for row in response.json()}


async def detail(client, headers, project_id: int) -> dict:
    response = await client.get(f"/api/projects/{project_id}", headers=headers)
    assert response.status_code == 200, response.text
    return response.json()


async def test_project_is_added_changed_and_deleted(client, admin) -> None:
    project = await create(client, admin, "  ПМ-Л   (JAC) ", due_on="2027-01-05")
    assert (project["name"], project["due_on"], project["status"]) == (
        "ПМ-Л (JAC)",
        "2027-01-05",
        "active",
    )
    assert (project["orders_total"], project["ready_at"], project["reserve_days"]) == (0, None, None)
    same = await client.post("/api/projects", headers=admin, json={"name": "пм-л (jac)"})
    assert (same.status_code, same.json()["detail"]) == (409, "Такий проєкт уже є.")
    url = f"/api/projects/{project['id']}"
    changed = await client.patch(
        url, headers=admin, json={"name": "ПМ-Л", "due_on": None, "status": "closed"}
    )
    assert (changed.json()["name"], changed.json()["due_on"], changed.json()["status"]) == (
        "ПМ-Л",
        None,
        "closed",
    )
    for body in ({}, {"name": None}, {"name": "  "}, {"status": None}, {"status": "інший"}):
        assert (await client.patch(url, headers=admin, json=body)).status_code == 422
    assert (await client.delete(url, headers=admin)).status_code == 204
    assert (await client.get(url, headers=admin)).status_code == 404
    assert (await client.patch(url, headers=admin, json={"name": "Х"})).status_code == 404
    assert await listed(client, admin) == {}


async def test_orders_join_a_project_by_name_or_id(client, admin, at) -> None:
    await worker(client, admin, "Бойко", 71)
    first = await launch(client, admin, code="PR-01", project="Цистерна  АЦ")
    second = await launch(client, admin, code="PR-02", project=" цистерна ац ")
    assert (first["project"], second["project"]) == ("Цистерна АЦ", "Цистерна АЦ")
    assert first["project_id"] == second["project_id"]
    project_id = first["project_id"]
    url = f"/api/projects/{project_id}"
    refused = await client.delete(url, headers=admin)
    assert (refused.status_code, refused.json()["detail"]) == (
        409,
        "У проєкті є наряди. Його можна лише закрити.",
    )
    # Нова назва одразу видна в нарядах і в пошуку.
    await client.patch(url, headers=admin, json={"name": "АЦ-8", "status": "closed"})
    found = (await client.get("/api/orders?q=ац-8", headers=admin)).json()
    assert {row["project"] for row in found["items"]} == {"АЦ-8"}
    assert found["total"] == 2
    # Нова робота повертає закритий проєкт у роботу.
    third = await launch(client, admin, code="PR-03", project_id=project_id)
    assert third["project"] == "АЦ-8"
    row = (await listed(client, admin))["АЦ-8"]
    assert (row["status"], row["orders_total"]) == ("active", 3)
    alone = await launch(client, admin, code="PR-04")
    assert (alone["project"], alone["project_id"]) == ("", None)
    part = await make_part(client, admin, "PR-05", "Вал", [("Балансування", "10")])
    missing = await client.post(
        "/api/orders",
        headers=admin,
        json={"items": [{"part_id": part["id"], "quantity": 1, "project_id": 999}]},
    )
    assert (missing.status_code, missing.json()["detail"]) == (404, "Такого проєкту немає.")


async def test_project_date_is_the_last_order(client, admin, at) -> None:
    await worker(client, admin, "Бойко", 72)
    project = await create(client, admin, "ПМ-Л", due_on="2026-12-28")
    short = await launch(client, admin, code="PD-01", project="ПМ-Л")
    # Чужий наряд займає ту саму людину, тож проєкт закінчиться пізніше.
    await launch(client, admin, (("Балансування", "240"),), code="PD-02", project="Інший")
    long = await launch(client, admin, (("Балансування", "300"),), code="PD-03", project="ПМ-Л")

    body = await detail(client, admin, project["id"])
    summary, orders = body["project"], {row["id"]: row for row in body["orders"]}
    assert set(orders) == {short["id"], long["id"]}
    assert datetime.fromisoformat(orders[short["id"]]["ready_at"]) == when(28, 10)
    assert summary["ready_at"] == orders[long["id"]]["ready_at"]
    assert datetime.fromisoformat(summary["ready_at"]).day == 29
    assert (summary["orders_total"], summary["orders_done"], summary["undated_orders"]) == (2, 0, 0)
    assert (summary["late_orders"], summary["reserve_days"]) == (1, -1)
    [step] = orders[short["id"]]["steps"]
    assert (step["left_minutes"], step["assignee_name"], step["status"]) == (
        60,
        "Бойко",
        "assigned",
    )
    assert datetime.fromisoformat(step["start"]) == when(28, 9)
    assert (await listed(client, admin))["ПМ-Л"] == summary


async def test_unknown_dates_are_counted_and_finish_is_shown(client, admin, at) -> None:
    mine = await login(client, (await worker(client, admin, "Бойко", 73))["employee_code"])
    order = await launch(client, admin, code="PU-01", project="ПМ-Л")
    paused = await launch(client, admin, code="PU-02", project="ПМ-Л")
    project_id = order["project_id"]
    await client.patch(
        f"/api/projects/{project_id}", headers=admin, json={"due_on": "2026-12-27"}
    )
    await client.patch(f"/api/orders/{paused['id']}", headers=admin, json={"status": "paused"})
    step = order["steps"][0]
    assert (await post(client, mine, step["id"], "start")).status_code == 200
    await at(28, 10)
    assert (await finish(client, admin, step)).status_code == 200

    row = (await listed(client, admin))["ПМ-Л"]
    assert (row["orders_done"], row["orders_total"], row["undated_orders"]) == (1, 2, 1)
    assert (row["ready_at"], row["finished_at"], row["reserve_days"]) == (None, None, -1)
    orders = (await detail(client, admin, project_id))["orders"]
    assert [item["problem"] for item in orders] == [None, "paused"]
    assert datetime.fromisoformat(orders[0]["finished_at"]) == when(28, 10)

    # Скасований наряд більше не заважає проєкту закінчитися.
    await client.patch(
        f"/api/orders/{paused['id']}", headers=admin, json={"status": "cancelled"}
    )
    row = (await listed(client, admin))["ПМ-Л"]
    assert (row["orders_done"], row["orders_total"], row["undated_orders"]) == (1, 1, 0)
    assert datetime.fromisoformat(row["finished_at"]) == when(28, 10)


async def test_draft_has_work_but_no_date(client, admin, at) -> None:
    part = await make_part(client, admin, "PF-01", "Вал", [("Балансування", "10")])
    created = await client.post(
        "/api/orders",
        headers=admin,
        json={"launch": False, "items": [{"part_id": part["id"], "quantity": 3, "project": "П"}]},
    )
    [order] = (await detail(client, admin, created.json()[0]["project_id"]))["orders"]
    assert (order["problem"], order["ready_at"]) == ("draft", None)
    assert order["steps"][0]["left_minutes"] == 30


async def test_undecided_scrap_is_shown(client, admin, at) -> None:
    mine, order = await start_order(client, admin, 74, project="П")
    await post(client, mine, order["steps"][0]["id"], "scrap", qty=2, reason="Розмір")
    assert (await listed(client, admin))["П"]["scrap_waiting"] == 2


async def test_deleted_order_returns_to_the_renamed_project(client, admin, at) -> None:
    await worker(client, admin, "Бойко", 75)
    order = await launch(client, admin, code="PX-01", project="Стара")
    project_id = order["project_id"]
    assert (await client.delete(f"/api/orders/{order['id']}", headers=admin)).status_code == 204
    await client.patch(f"/api/projects/{project_id}", headers=admin, json={"name": "Нова"})
    undone = await client.post("/api/operator/undo", headers=admin)
    assert undone.status_code in {200, 204}, undone.text
    back = (await client.get(f"/api/orders/{order['id']}", headers=admin)).json()
    assert (back["project"], back["project_id"]) == ("Нова", project_id)


async def test_access_by_role(client, admin) -> None:
    project = await create(client, admin, "П")
    url = f"/api/projects/{project['id']}"
    for number, role, reads, edits in (
        (1, "manager", True, True),
        (2, "deputy_manager", True, True),
        (3, "master_1", True, False),
        (4, "work_distributor", True, False),
        (5, "dispatcher", True, False),
        (6, "executor", False, False),
        (7, "technologist", False, False),
    ):
        _id, headers = await enter(client, role, f"ROLE0{number}")
        assert (await client.get("/api/projects", headers=headers)).status_code == (
            200 if reads else 403
        )
        assert (await client.get(url, headers=headers)).status_code == (200 if reads else 403)
        changed = await client.patch(url, headers=headers, json={"name": f"П{number}"})
        assert changed.status_code == (200 if edits else 403)
        if not edits:
            assert (
                await client.post("/api/projects", headers=headers, json={"name": "Ще"})
            ).status_code == 403
            assert (await client.delete(url, headers=headers)).status_code == 403


async def test_migration_moves_names_there_and_back(client, admin) -> None:
    """Міграцію програємо в транзакції й скасовуємо, щоб решта тестів її не помітила."""
    part = await make_part(client, admin, "PM-01", "Вал", [("Балансування", "10")])
    url = get_settings().alembic_database_url
    path = next((Path(__file__).parents[1] / "alembic/versions").glob("0035_*.py"))
    spec = importlib.util.spec_from_file_location("projects_migration", path)
    migration = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(migration)
    engine = create_engine(url)
    with engine.connect() as connection:
        transaction = connection.begin()
        with Operations.context(MigrationContext.configure(connection)):
            migration.downgrade()
            for number, name in enumerate(("442R  (6шт)", "", " 442r (6ШТ)", "АЦ-8\\40"), 1):
                connection.execute(
                    text(
                        "INSERT INTO orders (number, part_id, quantity, planned_on, status, project)"
                        " VALUES (:number, :part, 1, '2026-12-28', 'draft', :name)"
                    ),
                    {"number": f"M-{number}", "part": part["id"], "name": name},
                )
            migration.upgrade()
            query = text(
                "SELECT projects.name FROM orders LEFT JOIN projects ON projects.id = project_id"
                " ORDER BY orders.number"
            )
            names = list(connection.scalars(query))
            assert names == ["442R (6шт)", None, "442R (6шт)", "АЦ-8\\40"]
            migration.downgrade()
            query = text("SELECT project FROM orders ORDER BY number")
            assert list(connection.scalars(query)) == [name or "" for name in names]
        transaction.rollback()
    engine.dispose()
    with psycopg.connect(url.replace("+psycopg", "", 1)) as connection:
        assert connection.execute("SELECT count(*) FROM projects").fetchone() == (0,)
