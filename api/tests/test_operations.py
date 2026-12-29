import pytest
from app.operation_names import OPERATION_NAMES
from tests.helpers import insert_user


async def login(client, code: str) -> dict[str, str]:
    response = await client.post("/api/auth/login", json={"employee_code": code})
    assert response.status_code == 200
    return {"Authorization": f"Bearer {response.json()['token']}"}


def operation_body(**overrides: object) -> dict[str, object]:
    body: dict[str, object] = {
        "name": "Нова операція",
        "description": "Опис",
    }
    body.update(overrides)
    return body


@pytest.mark.asyncio
async def test_seed_keeps_every_source_name(client, admin) -> None:
    response = await client.get("/api/operations?active=all&sort=code&order=asc", headers=admin)
    assert response.status_code == 200
    rows = response.json()
    assert len(rows) == 114
    assert [row["name"] for row in rows] == list(OPERATION_NAMES)
    assert rows[0]["code"] == "001"
    assert rows[0]["name"] == "ІС500"
    assert rows[-1]["code"] == "114"
    assert rows[-1]["name"] == "випробування на герметичность"
    names = [row["name"] for row in rows]
    assert "Розміткая" in names
    assert "Крышка" in names
    assert "Сателлит" in names
    assert "Отрезная" in names
    assert "Випробування" in names
    assert "випробування" in names
    assert "" not in names
    assert "complexity" not in rows[0]
    assert rows[0]["is_active"] is True
    assert rows[0]["description"] == ""


@pytest.mark.asyncio
async def test_search_filters_by_name_and_code(client, admin) -> None:
    by_name = await client.get("/api/operations?q=Крыш", headers=admin)
    assert by_name.status_code == 200
    assert [row["name"] for row in by_name.json()] == ["Крышка"]

    by_code = await client.get("/api/operations?q=001", headers=admin)
    assert [row["code"] for row in by_code.json()] == ["001"]


@pytest.mark.asyncio
async def test_inactive_filter_and_name_sort(client, admin) -> None:
    created = await client.post(
        "/api/operations",
        headers=admin,
        json=operation_body(name="Довга"),
    )
    assert created.status_code == 201
    assert created.json()["code"] == "115"
    short = await client.post(
        "/api/operations",
        headers=admin,
        json=operation_body(name="Коротка", code="ЦЕХ-2"),
    )
    assert short.status_code == 201
    assert short.json()["code"] == "116"

    hidden = await client.delete("/api/operations/1", headers=admin)
    assert hidden.status_code == 204
    again = await client.delete("/api/operations/1", headers=admin)
    assert again.status_code == 422
    assert again.json()["detail"] == "Операцію вже вимкнено."

    active = await client.get("/api/operations", headers=admin)
    codes = [row["code"] for row in active.json()]
    assert "001" not in codes
    assert "115" in codes

    inactive = await client.get("/api/operations?active=false", headers=admin)
    assert [row["code"] for row in inactive.json()] == ["001"]

    both = await client.get("/api/operations?active=all&sort=name&order=asc", headers=admin)
    names = [row["name"] for row in both.json()]
    assert names.index("Довга") < names.index("Коротка")

    restored = await client.put(
        "/api/operations/1",
        headers=admin,
        json={
            "name": "ІС500",
            "description": "",
            "is_active": True,
        },
    )
    assert restored.status_code == 200
    assert restored.json()["code"] == "001"
    assert restored.json()["is_active"] is True


@pytest.mark.asyncio
async def test_server_assigns_the_code_and_keeps_it(client, admin) -> None:
    created = await client.post(
        "/api/operations",
        headers=admin,
        json=operation_body(code="ЦЕХ-2"),
    )
    assert created.status_code == 201
    assert created.json()["code"] == "115"

    renamed = await client.put(
        f"/api/operations/{created.json()['id']}",
        headers=admin,
        json={"code": "ЦЕХ-9", "name": "Інша", "description": "", "is_active": True},
    )
    assert renamed.status_code == 200
    assert renamed.json()["code"] == "115"
    assert renamed.json()["name"] == "Інша"

    blank = await client.post(
        "/api/operations",
        headers=admin,
        json=operation_body(name="   "),
    )
    assert blank.status_code == 422
    assert blank.json()["detail"] == "Вкажіть назву."


@pytest.mark.asyncio
async def test_manager_writes_operations_others_do_not(client) -> None:
    insert_user(
        surname="Менеджер",
        name="Цех",
        phone="+380502220001",
        role_id=2,
        employee_code="MGR001",
    )
    insert_user(
        surname="Технолог",
        name="Цех",
        phone="+380502220002",
        role_id=3,
        employee_code="TECH01",
    )
    insert_user(
        surname="Виконавець",
        name="Цех",
        phone="+380502220003",
        role_id=4,
        employee_code="EXEC01",
    )
    manager = await login(client, "MGR001")
    created = await client.post("/api/operations", headers=manager, json=operation_body())
    assert created.status_code == 201
    operation_id = created.json()["id"]

    technologist = await login(client, "TECH01")
    listed = await client.get("/api/operations", headers=technologist)
    assert listed.status_code == 200
    assert any(row["id"] == operation_id for row in listed.json())
    denied_write = await client.post(
        "/api/operations", headers=technologist, json=operation_body()
    )
    assert denied_write.status_code == 403
    assert denied_write.json()["detail"] == "Немає доступу."

    executor = await login(client, "EXEC01")
    assert (await client.get("/api/operations", headers=executor)).status_code == 403
    assert (await client.delete(f"/api/operations/{operation_id}", headers=executor)).status_code == 403


@pytest.mark.asyncio
async def test_assignments_belong_only_to_an_executor(client, admin) -> None:
    insert_user(
        surname="Коваленко",
        name="Іван",
        phone="+380501112233",
        role_id=4,
        employee_code="EXEC01",
        qualification_level=3,
    )
    insert_user(
        surname="Менеджер",
        name="Цех",
        phone="+380502220001",
        role_id=2,
        employee_code="MGR001",
    )
    people = await client.get("/api/users", headers=admin)
    by_code = {row["employee_code"]: row["id"] for row in people.json()}
    executor_id = by_code["EXEC01"]
    manager_id = by_code["MGR001"]
    executors = await client.get("/api/executors", headers=admin)
    assert executors.status_code == 200
    executors_body = executors.json()
    executor_row = next(item for item in executors_body["items"] if item["employee_code"] == "EXEC01")
    assert executor_row["qualification_level"] == 3
    assert executor_row["absence"] == "none"
    assert executor_row["operations"] == []
    catalog = await client.get("/api/operations?q=Балансування", headers=admin)
    balancing = catalog.json()[0]["id"]
    inactive = await client.get("/api/operations?q=Крышка", headers=admin)
    cover_id = inactive.json()[0]["id"]
    assert (await client.delete(f"/api/operations/{cover_id}", headers=admin)).status_code == 204

    denied = await client.put(
        f"/api/users/{manager_id}/operations",
        headers=admin,
        json=[{"operation_id": balancing}],
    )
    assert denied.status_code == 422
    assert denied.json()["detail"] == "Призначати можна лише виконавцю."

    switched_off = await client.put(
        f"/api/users/{executor_id}/operations",
        headers=admin,
        json=[{"operation_id": cover_id}],
    )
    assert switched_off.status_code == 422
    assert switched_off.json()["detail"] == "Операція вимкнена."

    saved = await client.put(
        f"/api/users/{executor_id}/operations",
        headers=admin,
        json=[{"operation_id": balancing}],
    )
    assert saved.status_code == 200
    assert saved.json() == [
        {
            "operation_id": balancing,
            "code": "002",
            "name": "Балансування",
            "is_active": True,
            "group_code": "control",
        }
    ]

    listed = await client.get(f"/api/users/{executor_id}/operations", headers=admin)
    assert listed.json() == saved.json()
    listed_executors = await client.get("/api/executors", headers=admin)
    listed_row = next(
        item for item in listed_executors.json()["items"] if item["employee_code"] == "EXEC01"
    )
    assert listed_row["operations"] == saved.json()

    cleared = await client.put(
        f"/api/users/{executor_id}/operations",
        headers=admin,
        json=[],
    )
    assert cleared.status_code == 200
    assert cleared.json() == []

    saved = await client.put(
        f"/api/users/{executor_id}/operations",
        headers=admin,
        json=[{"operation_id": balancing}],
    )
    assert saved.status_code == 200

    executor = await login(client, "EXEC01")
    mine = await client.get("/api/me/operations", headers=executor)
    assert mine.status_code == 200
    assert mine.json()[0]["name"] == "Балансування"
    assert "skill_level" not in mine.json()[0]
    foreign = await client.get(f"/api/users/{executor_id}/operations", headers=executor)
    assert foreign.status_code == 403
    assert (
        await client.put(
            f"/api/users/{executor_id}/operations",
            headers=executor,
            json=[],
        )
    ).status_code == 403

    manager = await login(client, "MGR001")
    assert (await client.get("/api/executors", headers=manager)).status_code == 200
    assert (await client.get("/api/me/operations", headers=manager)).status_code == 403


@pytest.mark.asyncio
async def test_assigned_disabled_operation_can_be_kept_or_removed(client, admin) -> None:
    insert_user(
        surname="Коваленко",
        name="Іван",
        phone="+380501112233",
        role_id=4,
        employee_code="EXEC01",
        qualification_level=3,
    )
    people = await client.get("/api/users", headers=admin)
    executor_id = next(row["id"] for row in people.json() if row["employee_code"] == "EXEC01")
    catalog = await client.get("/api/operations?q=Балансування", headers=admin)
    balancing = catalog.json()[0]["id"]
    inactive = await client.get("/api/operations?q=Крышка", headers=admin)
    cover_id = inactive.json()[0]["id"]

    saved = await client.put(
        f"/api/users/{executor_id}/operations",
        headers=admin,
        json=[{"operation_id": balancing}],
    )
    assert saved.status_code == 200
    assert (await client.delete(f"/api/operations/{balancing}", headers=admin)).status_code == 204
    assert (await client.delete(f"/api/operations/{cover_id}", headers=admin)).status_code == 204

    listed = await client.get(f"/api/users/{executor_id}/operations", headers=admin)
    assert listed.json() == [
        {
            "operation_id": balancing,
            "code": "002",
            "name": "Балансування",
            "is_active": False,
            "group_code": "control",
        }
    ]
    executors = await client.get("/api/executors", headers=admin)
    row = next(item for item in executors.json()["items"] if item["employee_code"] == "EXEC01")
    assert row["operations"] == listed.json()

    kept = await client.put(
        f"/api/users/{executor_id}/operations",
        headers=admin,
        json=[{"operation_id": balancing}],
    )
    assert kept.status_code == 200
    assert kept.json() == listed.json()

    added_disabled = await client.put(
        f"/api/users/{executor_id}/operations",
        headers=admin,
        json=[{"operation_id": balancing}, {"operation_id": cover_id}],
    )
    assert added_disabled.status_code == 422
    assert added_disabled.json()["detail"] == "Операція вимкнена."

    cleared = await client.put(
        f"/api/users/{executor_id}/operations",
        headers=admin,
        json=[],
    )
    assert cleared.status_code == 200
    assert cleared.json() == []

    reassigned = await client.put(
        f"/api/users/{executor_id}/operations",
        headers=admin,
        json=[{"operation_id": balancing}],
    )
    assert reassigned.status_code == 422
    assert reassigned.json()["detail"] == "Операція вимкнена."


@pytest.mark.asyncio
async def test_executors_list_includes_operations_and_pages(client, admin) -> None:
    insert_user(
        surname="Авраменко",
        name="Олег",
        phone="+380501110011",
        role_id=4,
        employee_code="EXEC11",
        qualification_level=2,
    )
    insert_user(
        surname="Бойко",
        name="Іван",
        phone="+380501110012",
        role_id=4,
        employee_code="EXEC12",
        status="disabled",
        qualification_level=1,
    )
    people = await client.get("/api/users", headers=admin)
    by_code = {row["employee_code"]: row["id"] for row in people.json()}
    catalog = await client.get("/api/operations?q=Балансування", headers=admin)
    balancing = catalog.json()[0]
    saved = await client.put(
        f"/api/users/{by_code['EXEC11']}/operations",
        headers=admin,
        json=[{"operation_id": balancing["id"]}],
    )
    assert saved.status_code == 200

    first = await client.get("/api/executors?limit=1&offset=0", headers=admin)
    assert first.status_code == 200
    first_body = first.json()
    assert first_body["total"] == 2
    assert first_body["limit"] == 1
    assert first_body["offset"] == 0
    assert [row["employee_code"] for row in first_body["items"]] == ["EXEC11"]
    assert first_body["items"][0]["operations"] == [
        {
            "operation_id": balancing["id"],
            "code": balancing["code"],
            "name": balancing["name"],
            "is_active": True,
            "group_code": "control",
        }
    ]

    second = await client.get("/api/executors?limit=1&offset=1", headers=admin)
    assert [row["employee_code"] for row in second.json()["items"]] == ["EXEC12"]
    assert second.json()["items"][0]["operations"] == []

    active = await client.get("/api/executors?status=active", headers=admin)
    assert [row["employee_code"] for row in active.json()["items"]] == ["EXEC11"]
    disabled = await client.get("/api/executors?status=disabled", headers=admin)
    assert [row["employee_code"] for row in disabled.json()["items"]] == ["EXEC12"]

    for query, detail in (
        ("limit=0", "Ліміт має бути від 1 до 200."),
        ("limit=201", "Ліміт має бути від 1 до 200."),
        ("offset=-1", "Зсув не може бути від’ємним."),
        ("status=gone", "Оберіть фільтр стану."),
        ("qualification=9", "Оберіть рівень кваліфікації."),
        ("operations=gone", "Оберіть фільтр операцій."),
    ):
        bad = await client.get(f"/api/executors?{query}", headers=admin)
        assert bad.status_code == 422
        assert bad.json()["detail"] == detail


@pytest.mark.asyncio
async def test_executors_list_search_and_filters(client, admin) -> None:
    insert_user(
        surname="Авраменко",
        name="Олег",
        phone="+380501110011",
        role_id=4,
        employee_code="EXEC11",
        qualification_level=2,
    )
    insert_user(
        surname="Бойко",
        name="Іван",
        phone="+380501110012",
        role_id=4,
        employee_code="EXEC12",
        qualification_level=4,
    )
    people = await client.get("/api/users", headers=admin)
    by_code = {row["employee_code"]: row["id"] for row in people.json()}
    catalog = await client.get("/api/operations?q=Балансування", headers=admin)
    balancing = catalog.json()[0]
    saved = await client.put(
        f"/api/users/{by_code['EXEC11']}/operations",
        headers=admin,
        json=[{"operation_id": balancing["id"]}],
    )
    assert saved.status_code == 200

    by_surname = await client.get("/api/executors?q=Аврам", headers=admin)
    assert [row["employee_code"] for row in by_surname.json()["items"]] == ["EXEC11"]
    by_code_search = await client.get("/api/executors?q=EXEC12", headers=admin)
    assert [row["employee_code"] for row in by_code_search.json()["items"]] == ["EXEC12"]
    by_operation_name = await client.get("/api/executors?q=Баланс", headers=admin)
    assert [row["employee_code"] for row in by_operation_name.json()["items"]] == ["EXEC11"]
    by_operation_code = await client.get("/api/executors?q=002", headers=admin)
    assert [row["employee_code"] for row in by_operation_code.json()["items"]] == ["EXEC11"]

    by_level = await client.get("/api/executors?qualification=4", headers=admin)
    assert [row["employee_code"] for row in by_level.json()["items"]] == ["EXEC12"]
    by_assigned = await client.get(
        f"/api/executors?operation_id={balancing['id']}",
        headers=admin,
    )
    assert [row["employee_code"] for row in by_assigned.json()["items"]] == ["EXEC11"]
    with_operations = await client.get("/api/executors?operations=assigned", headers=admin)
    assert [row["employee_code"] for row in with_operations.json()["items"]] == ["EXEC11"]
    without_operations = await client.get("/api/executors?operations=none", headers=admin)
    assert [row["employee_code"] for row in without_operations.json()["items"]] == ["EXEC12"]
