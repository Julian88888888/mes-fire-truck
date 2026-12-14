import pytest

from tests.helpers import insert_open_step, insert_user


async def manager_headers(client) -> dict[str, str]:
    insert_user(surname="Менеджер", name="Цеху", phone="+380504440001", role_id=2)
    login = await client.post("/api/auth/login", json={"phone": "+380504440001"})
    assert login.status_code == 200
    return {"Authorization": f"Bearer {login.json()['token']}"}


async def operation_id(client, headers, name: str, complexity: int, norm_seconds: int = 60) -> int:
    response = await client.post(
        "/api/operations",
        headers=headers,
        json={"name": name, "complexity": complexity, "norm_seconds": norm_seconds},
    )
    assert response.status_code == 201
    return int(response.json()["id"])


async def part_id(client, headers, operation_ids: list[int]) -> int:
    response = await client.post(
        "/api/parts",
        headers=headers,
        json={"name": "Вал", "operation_ids": operation_ids},
    )
    assert response.status_code == 201
    return int(response.json()["id"])


async def executor_id(
    client,
    admin,
    *,
    surname: str,
    phone: str,
    grade: int,
    operation_ids: list[int],
    name: str = "Робота",
    status: str = "active",
    minutes: int = 0,
) -> int:
    response = await client.post(
        "/api/users",
        headers=admin,
        json={
            "surname": surname,
            "name": name,
            "phone": phone,
            "role_id": 4,
            "grade": grade,
            "operation_ids": operation_ids,
            "status": status,
        },
    )
    assert response.status_code == 201
    user_id = int(response.json()["id"])
    if minutes:
        insert_open_step(user_id, minutes)
    return user_id


async def launch(client, headers, part: int, quantity: int = 1):
    return await client.post(
        "/api/batches",
        headers=headers,
        json={"part_id": part, "quantity": quantity},
    )


@pytest.mark.asyncio
async def test_exact_grade_under_the_limit_wins(client, admin) -> None:
    headers = await manager_headers(client)
    cutting = await operation_id(client, headers, "Відрізка", 5)
    part = await part_id(client, headers, [cutting])
    await executor_id(client, admin, surname="Петро", phone="+380504441001", grade=5, operation_ids=[cutting], minutes=100)
    await executor_id(client, admin, surname="Олена", phone="+380504441002", grade=5, operation_ids=[cutting], minutes=300)
    await executor_id(client, admin, surname="Марія", phone="+380504441003", grade=3, operation_ids=[cutting], minutes=20)

    response = await launch(client, headers, part)
    assert response.status_code == 201
    assert response.json()["quantity"] == 1
    assert response.json()["steps"][0]["assignee"]["surname"] == "Петро"


@pytest.mark.asyncio
async def test_overloaded_exact_grade_moves_down(client, admin) -> None:
    headers = await manager_headers(client)
    cutting = await operation_id(client, headers, "Відрізка", 5)
    part = await part_id(client, headers, [cutting])
    await executor_id(client, admin, surname="Олена", phone="+380504441011", grade=5, operation_ids=[cutting], minutes=300)
    await executor_id(client, admin, surname="Марія", phone="+380504441012", grade=3, operation_ids=[cutting], minutes=20)
    await executor_id(client, admin, surname="Ігор", phone="+380504441013", grade=1, operation_ids=[cutting], minutes=10)

    response = await launch(client, headers, part)
    assert response.status_code == 201
    assert response.json()["steps"][0]["assignee"]["surname"] == "Марія"


@pytest.mark.asyncio
async def test_overloaded_low_grade_moves_up(client, admin) -> None:
    headers = await manager_headers(client)
    cutting = await operation_id(client, headers, "Відрізка", 1)
    part = await part_id(client, headers, [cutting])
    await executor_id(client, admin, surname="Андрій", phone="+380504441021", grade=1, operation_ids=[cutting], minutes=400)
    await executor_id(client, admin, surname="Богдан", phone="+380504441022", grade=2, operation_ids=[cutting], minutes=30)
    await executor_id(client, admin, surname="Катерина", phone="+380504441023", grade=5, operation_ids=[cutting], minutes=0)

    response = await launch(client, headers, part)
    assert response.status_code == 201
    assert response.json()["steps"][0]["assignee"]["surname"] == "Богдан"


@pytest.mark.asyncio
async def test_everyone_over_the_limit_gets_the_least_loaded(client, admin) -> None:
    headers = await manager_headers(client)
    cutting = await operation_id(client, headers, "Відрізка", 5)
    part = await part_id(client, headers, [cutting])
    await executor_id(client, admin, surname="Важкий", phone="+380504441031", grade=5, operation_ids=[cutting], minutes=400)
    await executor_id(client, admin, surname="Легший", phone="+380504441032", grade=2, operation_ids=[cutting], minutes=250)

    response = await launch(client, headers, part)
    assert response.status_code == 201
    assert response.json()["steps"][0]["assignee"]["surname"] == "Легший"


@pytest.mark.asyncio
async def test_step_stays_empty_when_nobody_can_do_it(client, admin) -> None:
    headers = await manager_headers(client)
    cutting = await operation_id(client, headers, "Відрізка", 5)
    part = await part_id(client, headers, [cutting])
    await executor_id(client, admin, surname="Інший", phone="+380504441041", grade=5, operation_ids=[], minutes=0)

    response = await launch(client, headers, part)
    assert response.status_code == 201
    assert response.json()["steps"][0]["assignee"] is None


@pytest.mark.asyncio
async def test_same_load_picks_the_earlier_surname(client, admin) -> None:
    headers = await manager_headers(client)
    cutting = await operation_id(client, headers, "Відрізка", 3)
    part = await part_id(client, headers, [cutting])
    await executor_id(client, admin, surname="Бойко", phone="+380504441051", grade=3, operation_ids=[cutting], minutes=10)
    await executor_id(client, admin, surname="Авраменко", phone="+380504441052", grade=3, operation_ids=[cutting], minutes=10)

    response = await launch(client, headers, part)
    assert response.status_code == 201
    assert response.json()["steps"][0]["assignee"]["surname"] == "Авраменко"


@pytest.mark.asyncio
async def test_inactive_executor_is_not_assigned(client, admin) -> None:
    headers = await manager_headers(client)
    cutting = await operation_id(client, headers, "Відрізка", 5)
    part = await part_id(client, headers, [cutting])
    await executor_id(
        client,
        admin,
        surname="Вимкнений",
        phone="+380504441061",
        grade=5,
        operation_ids=[cutting],
        status="disabled",
    )
    await executor_id(client, admin, surname="Робочий", phone="+380504441062", grade=3, operation_ids=[cutting], minutes=10)

    response = await launch(client, headers, part)
    assert response.status_code == 201
    assert response.json()["steps"][0]["assignee"]["surname"] == "Робочий"


@pytest.mark.asyncio
async def test_exact_load_of_240_minutes_still_fits(client, admin) -> None:
    headers = await manager_headers(client)
    cutting = await operation_id(client, headers, "Відрізка", 5)
    part = await part_id(client, headers, [cutting])
    await executor_id(client, admin, surname="Межа", phone="+380504441071", grade=5, operation_ids=[cutting], minutes=240)
    await executor_id(client, admin, surname="Нижче", phone="+380504441072", grade=4, operation_ids=[cutting], minutes=0)

    response = await launch(client, headers, part)
    assert response.status_code == 201
    assert response.json()["steps"][0]["assignee"]["surname"] == "Межа"


@pytest.mark.asyncio
async def test_batch_assigns_one_row_per_operation_and_counts_new_load(client, admin) -> None:
    headers = await manager_headers(client)
    first = await operation_id(client, headers, "Відрізка", 5, norm_seconds=1200)
    second = await operation_id(client, headers, "Шліфування", 5, norm_seconds=60)
    part = await part_id(client, headers, [first, second])
    await executor_id(client, admin, surname="Точний", phone="+380504441081", grade=5, operation_ids=[first, second], minutes=230)
    await executor_id(client, admin, surname="Нижчий", phone="+380504441082", grade=4, operation_ids=[first, second], minutes=0)

    response = await launch(client, headers, part, quantity=5)
    assert response.status_code == 201
    body = response.json()
    assert body["quantity"] == 5
    assert len(body["steps"]) == 2
    assert [step["operation_name"] for step in body["steps"]] == ["Відрізка", "Шліфування"]
    assert body["steps"][0]["assignee"]["surname"] == "Точний"
    assert body["steps"][1]["assignee"]["surname"] == "Нижчий"
    assert body["steps"][0]["appeared_at"] == body["steps"][1]["appeared_at"]
    assert body["steps"][0]["finished_at"] is None
    assert body["steps"][0]["norm_seconds"] == 1200
    assert body["steps"][0]["complexity"] == 5


@pytest.mark.asyncio
async def test_overloaded_exact_grade_steps_down_by_one(client, admin) -> None:
    headers = await manager_headers(client)
    cutting = await operation_id(client, headers, "Відрізка", 5)
    part = await part_id(client, headers, [cutting])
    await executor_id(client, admin, surname="Старший", phone="+380504442001", grade=5, operation_ids=[cutting], minutes=241)
    await executor_id(client, admin, surname="Середній", phone="+380504442002", grade=4, operation_ids=[cutting], minutes=10)
    await executor_id(client, admin, surname="Молодший", phone="+380504442003", grade=3, operation_ids=[cutting], minutes=0)

    response = await launch(client, headers, part)
    assert response.status_code == 201
    assert response.json()["steps"][0]["assignee"]["surname"] == "Середній"


@pytest.mark.asyncio
async def test_absent_exact_grade_prefers_lower_over_higher(client, admin) -> None:
    headers = await manager_headers(client)
    cutting = await operation_id(client, headers, "Відрізка", 3)
    part = await part_id(client, headers, [cutting])
    await executor_id(client, admin, surname="Вищий", phone="+380504442011", grade=5, operation_ids=[cutting], minutes=0)
    await executor_id(client, admin, surname="Нижчий", phone="+380504442012", grade=1, operation_ids=[cutting], minutes=20)

    response = await launch(client, headers, part)
    assert response.status_code == 201
    assert response.json()["steps"][0]["assignee"]["surname"] == "Нижчий"


@pytest.mark.asyncio
async def test_exact_grade_without_the_skill_is_skipped(client, admin) -> None:
    headers = await manager_headers(client)
    cutting = await operation_id(client, headers, "Відрізка", 5)
    grinding = await operation_id(client, headers, "Шліфування", 5)
    part = await part_id(client, headers, [cutting])
    await executor_id(client, admin, surname="Чужа", phone="+380504442021", grade=5, operation_ids=[grinding])
    await executor_id(client, admin, surname="Своя", phone="+380504442022", grade=2, operation_ids=[cutting])

    response = await launch(client, headers, part)
    assert response.status_code == 201
    assert response.json()["steps"][0]["assignee"]["surname"] == "Своя"


@pytest.mark.asyncio
async def test_same_surname_and_load_picks_the_earlier_name(client, admin) -> None:
    headers = await manager_headers(client)
    cutting = await operation_id(client, headers, "Відрізка", 3)
    part = await part_id(client, headers, [cutting])
    await executor_id(
        client, admin, surname="Коваль", name="Богдан", phone="+380504442031", grade=3, operation_ids=[cutting], minutes=10
    )
    await executor_id(
        client, admin, surname="Коваль", name="Андрій", phone="+380504442032", grade=3, operation_ids=[cutting], minutes=10
    )

    response = await launch(client, headers, part)
    assert response.status_code == 201
    assert response.json()["steps"][0]["assignee"]["name"] == "Андрій"


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("payload", "detail"),
    [
        ({"part_id": 1, "quantity": 0}, "Вкажіть кількість."),
        ({"part_id": 999, "quantity": 1}, "Оберіть деталь зі списку."),
    ],
)
async def test_batch_rejects_invalid_values(client, payload, detail) -> None:
    headers = await manager_headers(client)
    response = await client.post("/api/batches", headers=headers, json=payload)
    assert response.status_code == 422
    assert response.json()["detail"] == detail


@pytest.mark.asyncio
async def test_executor_cannot_launch_a_batch(client) -> None:
    insert_user(surname="Виконавець", name="Цеху", phone="+380504441091", role_id=4)
    login = await client.post("/api/auth/login", json={"phone": "+380504441091"})
    headers = {"Authorization": f"Bearer {login.json()['token']}"}
    response = await client.post("/api/batches", headers=headers, json={"part_id": 1, "quantity": 1})
    assert response.status_code == 403
    assert response.json()["detail"] == "Немає доступу."


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("role_id", "phone"),
    [
        (1, "+380501110000"),
        (3, "+380504442041"),
    ],
)
async def test_other_roles_cannot_launch_or_list_batches(client, admin, role_id, phone) -> None:
    if role_id == 1:
        headers = admin
    else:
        insert_user(surname="Технолог", name="Цеху", phone=phone, role_id=role_id)
        login = await client.post("/api/auth/login", json={"phone": phone})
        assert login.status_code == 200
        headers = {"Authorization": f"Bearer {login.json()['token']}"}
    launched = await client.post("/api/batches", headers=headers, json={"part_id": 1, "quantity": 1})
    assert launched.status_code == 403
    assert launched.json()["detail"] == "Немає доступу."
    listed = await client.get("/api/batches", headers=headers)
    assert listed.status_code == 403
    assert listed.json()["detail"] == "Немає доступу."
