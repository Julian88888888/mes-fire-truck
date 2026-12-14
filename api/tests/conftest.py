import os
import sys
from pathlib import Path
from urllib.parse import urlparse, urlunparse

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

os.environ["DATABASE_URL"] = "postgresql+asyncpg://mes:mes@db:5432/mes_test"
os.environ["ALEMBIC_DATABASE_URL"] = "postgresql+psycopg://mes:mes@db:5432/mes_test"
os.environ.setdefault("JWT_SECRET", "mes-dev-secret-for-local-docker-only")

import psycopg
import pytest
from alembic import command
from alembic.config import Config
from httpx import ASGITransport, AsyncClient

from app.main import app
from tests.helpers import insert_user

ROOT = Path(__file__).resolve().parents[1]


def _admin_url() -> str:
    parsed = urlparse(os.environ["ALEMBIC_DATABASE_URL"].replace("+psycopg", "", 1))
    return urlunparse(parsed._replace(path="/mes"))


def _ensure_test_database() -> None:
    with psycopg.connect(_admin_url(), autocommit=True) as connection:
        exists = connection.execute(
            "SELECT 1 FROM pg_database WHERE datname = 'mes_test'"
        ).fetchone()
        if exists is None:
            connection.execute("CREATE DATABASE mes_test")


def _upgrade() -> None:
    config = Config(str(ROOT / "alembic.ini"))
    config.set_main_option("script_location", str(ROOT / "alembic"))
    config.set_main_option("sqlalchemy.url", os.environ["ALEMBIC_DATABASE_URL"])
    command.upgrade(config, "head")


@pytest.fixture(scope="session", autouse=True)
def migrated_database() -> None:
    _ensure_test_database()
    _upgrade()


@pytest.fixture(autouse=True)
def clean_users() -> None:
    url = os.environ["ALEMBIC_DATABASE_URL"].replace("+psycopg", "", 1)
    with psycopg.connect(url, autocommit=True) as connection:
        connection.execute(
            "TRUNCATE route_steps, batches, user_operations, part_operations, parts, operations, users RESTART IDENTITY CASCADE"
        )


@pytest.fixture
async def client():
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as http:
        yield http


@pytest.fixture
async def admin(client):
    insert_user(surname="Тест", name="Адмін", phone="+380501110000", role_id=1)
    response = await client.post("/api/auth/login", json={"phone": "+380 50 111 00 00"})
    assert response.status_code == 200
    return {"Authorization": f"Bearer {response.json()['token']}"}
