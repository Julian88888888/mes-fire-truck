import asyncio
from contextlib import asynccontextmanager

import pytest
from app import live, shared
from app.db import Session, engine
from app.main import app
from app.models import Base, Operation, User
from sqlalchemy import select, update
from tests.helpers import insert_user


class Page:
    """Відкрита сторінка: ASGITransport віддає відповідь лише цілою, тому говоримо з ASGI самі."""

    def __init__(self) -> None:
        self.status = 0
        self.headers: dict[str, str] = {}
        self.chunks: asyncio.Queue[str | None] = asyncio.Queue()
        self.gone = asyncio.Event()

    async def _receive(self):
        await self.gone.wait()
        return {"type": "http.disconnect"}

    async def _send(self, message) -> None:
        if message["type"] == "http.response.start":
            self.status = message["status"]
            self.headers = {k.decode(): v.decode() for k, v in message["headers"]}
        elif message.get("body"):
            self.chunks.put_nowait(message["body"].decode())
        if message["type"] == "http.response.body" and not message.get("more_body"):
            self.chunks.put_nowait(None)

    async def next(self, timeout: float = 3) -> str | None:
        return await asyncio.wait_for(self.chunks.get(), timeout)

    async def topics(self) -> set[str]:
        """Наступний сигнал, пропускаючи пульс."""
        while True:
            chunk = await self.next()
            assert chunk is not None, "з'єднання закрито"
            if chunk.startswith("data: "):
                return set(chunk.removeprefix("data: ").strip().split(","))

    async def silent(self) -> bool:
        await asyncio.sleep(live.GATHER_SECONDS + 0.2)
        return self.chunks.empty()


@asynccontextmanager
async def opened(headers):
    page = Page()
    scope = {
        "type": "http",
        "asgi": {"version": "3.0", "spec_version": "2.3"},
        "http_version": "1.1",
        "method": "GET",
        "scheme": "http",
        "path": "/api/events",
        "raw_path": b"/api/events",
        "query_string": b"",
        "root_path": "",
        "headers": [(k.lower().encode(), v.encode()) for k, v in headers.items()],
        "client": ("test", 1),
        "server": ("test", 80),
    }
    task = asyncio.create_task(app(scope, page._receive, page._send))
    try:
        assert await page.next() == ": ok\n\n"
        yield page
    finally:
        page.gone.set()
        await asyncio.wait_for(task, 3)


@pytest.fixture(autouse=True)
def quick(monkeypatch):
    monkeypatch.setattr(live, "GATHER_SECONDS", 0.05)


def test_every_table_has_a_topic() -> None:
    assert set(live._TABLES) == set(Base.metadata.tables)
    assert set(live._TABLES.values()) == {*live.TOPICS, None}


async def test_stream_needs_a_login(client) -> None:
    assert (await client.get("/api/events")).status_code == 401
    bad = await client.get("/api/events", headers={"Authorization": "Bearer nope"})
    assert bad.status_code == 401
    assert not live._subscribers


async def test_a_change_reaches_every_open_page(client, admin) -> None:
    async with opened(admin) as first, opened(admin) as second:
        assert first.headers["content-type"].startswith("text/event-stream")
        assert first.headers["x-accel-buffering"] == "no"
        created = await client.post(
            "/api/professions", headers=admin, json={"name": "Токар", "description": ""}
        )
        assert created.status_code == 201, created.text
        assert await first.topics() == {"people"}
        assert await second.topics() == {"people"}
    assert not live._subscribers


async def test_reading_and_refusals_are_silent(client, admin) -> None:
    async with opened(admin) as page:
        me = (await client.get("/api/me", headers=admin)).json()
        for path in (
            "/api/orders",
            "/api/orders/live",
            "/api/users",
            "/api/scraps",
            "/api/stops",
            "/api/accounting/history",
            f"/api/operator/queue?executor_id={me['id']}",
            "/api/timesheet?date_from=2026-12-28&date_to=2026-12-29",
        ):
            await client.get(path, headers=admin)
        refused = await client.post("/api/professions", headers=admin, json={"name": " "})
        assert refused.status_code == 422
        assert await page.silent()


async def test_changes_in_a_row_come_as_one_signal(admin) -> None:
    async with opened(admin) as page:
        async with Session() as session:
            await session.execute(update(User).values(name="Інший"))
            await session.commit()
            await session.execute(update(Operation).values(description="опис"))
            await session.commit()
        assert await page.topics() == {"people", "catalog"}
        assert await page.silent()


async def test_rolled_back_changes_are_not_announced(admin) -> None:
    async with opened(admin) as page:
        async with Session() as session:
            await session.execute(update(User).values(name="Інший"))
            await session.rollback()
            await session.commit()
        assert await page.silent()


async def test_a_disabled_person_is_disconnected(client, monkeypatch, admin) -> None:
    monkeypatch.setattr(live, "PING_SECONDS", 0.2)
    insert_user(
        surname="Прийма", name="", phone="+380501110099", role_id=4, employee_code="EXEC99"
    )
    login = await client.post("/api/auth/login", json={"employee_code": "exec99"})
    person = login.json()["user"]["id"]
    headers = {"Authorization": f"Bearer {login.json()['token']}"}
    async with opened(headers) as page:
        assert await page.next() == ": ping\n\n"
        off = await client.patch(
            f"/api/users/{person}", headers=admin, json={"status": "disabled"}
        )
        assert off.status_code == 200, off.text
        # Останній сигнал може встигнути, але далі з'єднання закривається.
        while await page.next() is not None:
            pass


async def test_open_pages_do_not_hold_database_connections(admin) -> None:
    before = engine.pool.checkedout()
    async with opened(admin), opened(admin), opened(admin):
        assert engine.pool.checkedout() == before


async def test_a_crowd_waits_for_one_calculation(admin) -> None:
    calls = 0

    async def build(_session) -> int:
        nonlocal calls
        calls += 1
        number = calls
        await asyncio.sleep(0.2)
        return number

    async def ask() -> int:
        async with Session() as session:
            await session.execute(select(User))
            return await shared.shared("test", session, build)

    # Більше, ніж з'єднань у пулі: ті, хто чекає, не мають їх тримати.
    assert set(await asyncio.gather(*(ask() for _ in range(40)))) == {1}
    # Хто почав, може піти: решта однаково отримає відповідь.
    shared.forget()
    first, second = asyncio.create_task(ask()), asyncio.create_task(ask())
    await asyncio.sleep(0.1)
    first.cancel()
    assert await second == 2
    # Запис посеред розрахунку: новий запит рахує сам, старий результат не запам'ятовується.
    shared.forget()
    before = asyncio.create_task(ask())
    await asyncio.sleep(0.1)
    shared.forget()
    after = asyncio.create_task(ask())
    assert (await before, await after, await ask()) == (3, 4, 4)
    assert not shared._building
