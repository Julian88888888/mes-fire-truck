from collections import Counter
from typing import get_args

import psycopg
import pytest
from app.operation_groups import _RULES, OPERATION_GROUPS, group_for
from app.schemas import OperationGroupCode
from tests.helpers import _db_url


async def add(client, admin, name: str, **fields: object) -> dict:
    response = await client.post(
        "/api/operations", headers=admin, json={"name": name, "description": "", **fields}
    )
    assert response.status_code == 201
    return response.json()


def test_every_list_of_groups_is_the_same() -> None:
    assert set(get_args(OperationGroupCode)) == set(OPERATION_GROUPS)
    assert {code for code, _ in _RULES} | {"other"} == set(OPERATION_GROUPS)
    with psycopg.connect(_db_url()) as connection:
        rule = connection.execute(
            "SELECT pg_get_constraintdef(oid) FROM pg_constraint"
            " WHERE conname = 'ck_operations_group'"
        ).fetchone()[0]
    assert all(f"'{code}'" in rule for code in OPERATION_GROUPS)
    assert rule.count("::character varying") >= len(OPERATION_GROUPS)


@pytest.mark.parametrize(
    ("name", "group"),
    [
        ("Токарна з ЧПК (П2)", "turning"),
        ("Зубофрезерувальна", "gears"),
        ("Вертикально-фрезерна", "milling"),
        ("Вертикально-свердлильна", "drilling"),
        ("Плоскошліфувальна", "grinding"),
        ("Отрезная", "cutting"),
        ("Дуговая сварка в смеси инертных и активных газов плавящимся электродом", "welding"),
        ("Відпустка", "heat"),
        ("Піскоструменева", "cleaning"),
        ("Складальна", "assembly"),
        ("Випробування механічні", "control"),
        ("Маркування", "other"),
    ],
)
def test_group_is_found_by_name(name: str, group: str) -> None:
    assert group_for(name) == group


def test_migration_filled_the_seeded_catalog() -> None:
    with psycopg.connect(_db_url()) as connection:
        rows = connection.execute("SELECT name, group_code FROM operations").fetchall()
    assert Counter(code for _, code in rows) == Counter(group_for(name) for name, _ in rows)
    assert sorted(name for name, code in rows if code == "other") == [
        "ІС500",
        "Електроерозійна",
        "Крышка",
        "Маркування",
        "Разметка",
        "Розмітка",
        "Розміткая",
        "Сателлит",
    ]


@pytest.mark.asyncio
async def test_new_operation_takes_the_chosen_group_or_the_one_from_its_name(client, admin) -> None:
    assert (await add(client, admin, "Токарна чистова"))["group_code"] == "turning"
    chosen = await add(client, admin, "Токарна особлива", group_code="control")
    assert chosen["group_code"] == "control"
    denied = await client.post(
        "/api/operations", headers=admin, json={"name": "Нова", "group_code": "unknown"}
    )
    assert denied.status_code == 422


@pytest.mark.asyncio
async def test_group_is_changed_by_hand_and_survives_renaming(client, admin) -> None:
    operation = await add(client, admin, "Токарна чистова")
    url = f"/api/operations/{operation['id']}"
    body = {"name": "Фрезерна чистова", "description": "", "is_active": True}
    renamed = await client.put(url, headers=admin, json=body)
    assert renamed.json()["group_code"] == "turning"
    moved = await client.put(url, headers=admin, json={**body, "group_code": "milling"})
    assert moved.json()["group_code"] == "milling"
    history = (await client.get("/api/accounting/history", headers=admin)).json()
    assert "група: Токарні → Фрезерні" in history[0]["detail"]
    listed = (await client.get("/api/operations?active=all", headers=admin)).json()
    assert next(row for row in listed if row["id"] == operation["id"])["group_code"] == "milling"
