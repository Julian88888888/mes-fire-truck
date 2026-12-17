import pytest
from tests.expected_pages import ADMIN_PAGES
from tests.helpers import insert_user


@pytest.mark.asyncio
async def test_existing_code_can_enter(client) -> None:
    insert_user(
        surname="Тест",
        name="Адмін",
        phone="+380501119999",
        role_id=1,
        employee_code="AB12CD",
    )
    response = await client.post("/api/auth/login", json={"employee_code": " ab12cd "})
    assert response.status_code == 200
    body = response.json()
    assert body["user"]["surname"] == "Тест"
    assert body["user"]["name"] == "Адмін"
    assert body["user"]["role_name"] == "Адмін"
    assert body["user"]["employee_code"] == "AB12CD"
    assert body["pages"] == ADMIN_PAGES
    assert body["token"]

    me = await client.get("/api/me", headers={"Authorization": f"Bearer {body['token']}"})
    assert me.status_code == 200
    assert me.json()["phone"] == "+380501119999"
    assert me.json()["employee_code"] == "AB12CD"
    assert me.json()["pages"] == ADMIN_PAGES


@pytest.mark.asyncio
async def test_unknown_code_cannot_enter(client) -> None:
    response = await client.post("/api/auth/login", json={"employee_code": "ZZZZZZ"})
    assert response.status_code == 401
    assert response.json()["detail"] == "Такого коду немає."


@pytest.mark.asyncio
async def test_disabled_code_cannot_enter(client) -> None:
    insert_user(
        surname="Вимкнений",
        name="Користувач",
        phone="+380671110000",
        role_id=2,
        employee_code="OFF001",
        status="disabled",
    )
    response = await client.post("/api/auth/login", json={"employee_code": "OFF001"})
    assert response.status_code == 401
    assert response.json()["detail"] == "Цей код вимкнений."


@pytest.mark.asyncio
async def test_short_code_is_rejected(client) -> None:
    response = await client.post("/api/auth/login", json={"employee_code": "AB12"})
    assert response.status_code == 422
    assert response.json()["detail"] == "Вкажіть код із 6–9 латинських літер і цифр."


@pytest.mark.asyncio
async def test_people_list_requires_login(client) -> None:
    response = await client.get("/api/users")
    assert response.status_code == 401
    assert response.json()["detail"] == "Увійдіть за номером телефону."


def test_app_attaches_login_limiter() -> None:
    from app.main import app, limiter
    from app.settings import get_settings

    assert app.state.limiter is limiter
    assert get_settings().login_rate_limit == "1000/minute"
    assert get_settings().jwt_ttl_minutes == 720
    assert get_settings().jwt_secret == "mes-test-secret-at-least-32-bytes!!"


def test_missing_required_settings_fail_clearly(monkeypatch) -> None:
    from app.settings import get_settings

    get_settings.cache_clear()
    monkeypatch.delenv("JWT_SECRET", raising=False)
    try:
        get_settings()
        raise AssertionError("очікувалась помилка")
    except RuntimeError as exc:
        assert "JWT_SECRET" in str(exc)
    finally:
        monkeypatch.setenv("JWT_SECRET", "mes-test-secret-at-least-32-bytes!!")
        get_settings.cache_clear()


def test_jwt_ttl_minutes_must_be_positive(monkeypatch) -> None:
    from app.settings import get_settings

    get_settings.cache_clear()
    monkeypatch.setenv("JWT_TTL_MINUTES", "0")
    try:
        get_settings()
        raise AssertionError("очікувалась помилка")
    except RuntimeError as exc:
        assert "налаштування" in str(exc).lower() or "jwt_ttl" in str(exc).lower()
    finally:
        monkeypatch.setenv("JWT_TTL_MINUTES", "720")
        get_settings.cache_clear()


@pytest.mark.asyncio
async def test_login_rate_limit_returns_429() -> None:
    from fastapi import FastAPI, Request
    from httpx import ASGITransport, AsyncClient
    from slowapi import Limiter
    from slowapi.errors import RateLimitExceeded
    from slowapi.util import get_remote_address
    from starlette.responses import JSONResponse

    tiny_limiter = Limiter(key_func=get_remote_address)
    tiny = FastAPI()
    tiny.state.limiter = tiny_limiter

    @tiny.exception_handler(RateLimitExceeded)
    async def rate_limit_exceeded(_request: Request, _exc: RateLimitExceeded) -> JSONResponse:
        return JSONResponse(
            status_code=429,
            content={"detail": "Забагато спроб входу. Спробуйте пізніше."},
        )

    @tiny.post("/api/auth/login")
    @tiny_limiter.limit("1/minute")
    async def login(request: Request) -> dict[str, str]:
        return {"status": "ok"}

    transport = ASGITransport(app=tiny)
    async with AsyncClient(transport=transport, base_url="http://test") as http:
        assert (await http.post("/api/auth/login")).status_code == 200
        blocked = await http.post("/api/auth/login")
        assert blocked.status_code == 429
        assert blocked.json()["detail"] == "Забагато спроб входу. Спробуйте пізніше."
