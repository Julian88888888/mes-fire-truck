import pytest
from app import clock
from app.demo_seed import require_demo_database, seed


def test_real_database_is_refused() -> None:
    with pytest.raises(RuntimeError, match="mes_demo"):
        require_demo_database()


@pytest.mark.asyncio
@pytest.mark.shop_hours
async def test_seed_fills_the_shop_once(client) -> None:
    before = clock.now
    code = await seed()
    assert clock.now is before
    assert code is not None
    body = (await client.post("/api/auth/login", json={"employee_code": code})).json()
    headers = {"Authorization": f"Bearer {body['token']}"}
    people = (await client.get("/api/users", headers=headers)).json()
    assert len(people) == 17
    # Коди випадкові: підряд їх не вгадати.
    assert not any(person["employee_code"].isdigit() for person in people)
    assert not any(person["phone"] for person in people)
    orders = (await client.get("/api/orders?limit=200&drafts=true", headers=headers)).json()["items"]
    assert {"draft", "in_progress", "done"} <= {order["status"] for order in orders}
    assert any(order["hot"] for order in orders)
    stops = (await client.get("/api/stops", headers=headers)).json()
    assert {stop["reason"] for stop in stops} == {"breakdown", "no_material"}
    # Зупинив роботу сам виконавець, а не адміністратор, який заповнював базу.
    assert not any("Демо" in stop["who"] for stop in stops)
    assert sum(person["absence"] != "none" for person in people) == 2
    # Кілька днів роботи, а не все за одну мить.
    history = (await client.get("/api/accounting/history", headers=headers)).json()
    assert len({row["created_at"][:13] for row in history}) > 5
    assert await seed() is None
