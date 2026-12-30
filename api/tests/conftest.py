import os
import sys
from pathlib import Path
from urllib.parse import urlparse, urlunparse

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

# Друга робоча папка з іншими міграціями бере свою базу: MES_TEST_DB=mes_test_….
TEST_DB = os.environ.get("MES_TEST_DB", "mes_test")
if not TEST_DB.startswith("mes_test"):
    raise RuntimeError("Тести очищають базу, тому її назва має починатися з mes_test.")
os.environ["DATABASE_URL"] = f"postgresql+asyncpg://mes:mes@db:5432/{TEST_DB}"
os.environ["ALEMBIC_DATABASE_URL"] = f"postgresql+psycopg://mes:mes@db:5432/{TEST_DB}"
os.environ["JWT_SECRET"] = "mes-test-secret-at-least-32-bytes!!"
os.environ["JWT_TTL_MINUTES"] = "720"
os.environ["LOGIN_RATE_LIMIT"] = "1000/minute"

import psycopg
import pytest
from alembic import command
from alembic.config import Config
from app.operation_names import OPERATION_NAMES
from app.settings import get_settings
from httpx import ASGITransport, AsyncClient
from psycopg import sql
from tests.helpers import insert_user

get_settings.cache_clear()

from app import shared
from app.main import app
from app.shopcal import Calendar, at_minute
from app.worktime import DAY_END

ROOT = Path(__file__).resolve().parents[1]


def _admin_url() -> str:
    parsed = urlparse(get_settings().alembic_database_url.replace("+psycopg", "", 1))
    return urlunparse(parsed._replace(path="/mes"))


def _ensure_test_database() -> None:
    with psycopg.connect(_admin_url(), autocommit=True) as connection:
        exists = connection.execute(
            "SELECT 1 FROM pg_database WHERE datname = %s", (TEST_DB,)
        ).fetchone()
        if exists is None:
            connection.execute(sql.SQL("CREATE DATABASE {}").format(sql.Identifier(TEST_DB)))


def _upgrade() -> None:
    config = Config(str(ROOT / "alembic.ini"))
    config.set_main_option("script_location", str(ROOT / "alembic"))
    config.set_main_option("sqlalchemy.url", get_settings().alembic_database_url)
    command.upgrade(config, "head")


@pytest.fixture(scope="session", autouse=True)
def migrated_database() -> None:
    _ensure_test_database()
    _upgrade()


def _reset_operations(connection: psycopg.Connection) -> None:
    codes = [f"{index:03d}" for index in range(1, len(OPERATION_NAMES) + 1)]
    connection.execute("DELETE FROM operations WHERE NOT (code = ANY(%s))", (codes,))
    for code, name in zip(codes, OPERATION_NAMES, strict=True):
        connection.execute(
            """
            INSERT INTO operations (code, name, description, is_active)
            VALUES (%s, %s, '', true)
            ON CONFLICT (code) DO UPDATE SET
                name = EXCLUDED.name,
                description = '',
                is_active = true
            """,
            (code, name),
        )


@pytest.fixture(autouse=True)
def clean_users() -> None:
    # База очищується повз сесію, тому спільний прогноз треба забути вручну.
    shared.forget()
    url = get_settings().alembic_database_url.replace("+psycopg", "", 1)
    with psycopg.connect(url, autocommit=True) as connection:
        connection.execute("TRUNCATE users RESTART IDENTITY CASCADE")
        connection.execute("TRUNCATE professions RESTART IDENTITY CASCADE")
        connection.execute("TRUNCATE sections RESTART IDENTITY CASCADE")
        connection.execute("DELETE FROM user_schedules")
        connection.execute(
            "DELETE FROM work_schedules WHERE name NOT IN ('Основний', 'Друга зміна')"
        )
        connection.execute("DELETE FROM work_schedule_versions WHERE valid_from > '2020-01-01'")
        connection.execute("UPDATE work_schedules SET is_active = true")
        connection.execute("TRUNCATE orders RESTART IDENTITY CASCADE")
        connection.execute("TRUNCATE projects RESTART IDENTITY CASCADE")
        connection.execute("TRUNCATE parts RESTART IDENTITY CASCADE")
        connection.execute("TRUNCATE audit_events RESTART IDENTITY CASCADE")
        connection.execute("TRUNCATE parts_import_runs RESTART IDENTITY CASCADE")
        connection.execute("SELECT setval('orders_number_seq', 1, false)")
        _reset_operations(connection)


@pytest.fixture
async def client():
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as http:
        yield http


@pytest.fixture
async def admin(client):
    insert_user(
        surname="Тест",
        name="Адмін",
        phone="+380501110000",
        role_id=1,
        employee_code="ADMIN1",
    )
    response = await client.post("/api/auth/login", json={"employee_code": "admin1"})
    assert response.status_code == 200
    return {"Authorization": f"Bearer {response.json()['token']}"}


@pytest.fixture(autouse=True)
def shop_never_sleeps(request, monkeypatch) -> None:
    """Тести йдуть і вночі, тож без маркера `shop_hours` робочим вважається будь-який час."""
    if request.node.get_closest_marker("shop_hours"):
        return
    monkeypatch.setattr(
        Calendar,
        "day_spans",
        lambda _self, _user_id, day: [(at_minute(day, 0), at_minute(day, DAY_END), "work")],
    )
