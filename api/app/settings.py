from functools import lru_cache

from pydantic import Field, ValidationError
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(extra="ignore")

    database_url: str = Field(min_length=1)
    alembic_database_url: str = Field(min_length=1)
    jwt_secret: str = Field(min_length=1)
    jwt_ttl_minutes: int = Field(default=720, gt=0)
    login_rate_limit: str = "20/minute"
    # Типове «Кому» в службовій записці, рядки через «|».
    memo_addressee: str = ""


@lru_cache
def get_settings() -> Settings:
    try:
        return Settings()
    except ValidationError as exc:
        bad: list[str] = []
        for error in exc.errors():
            name = str(error["loc"][0]).upper()
            if error["type"] in {"missing", "string_too_short", "too_short"}:
                bad.append(name)
            else:
                bad.append(name)
        if bad:
            names = ", ".join(sorted(set(bad)))
            raise RuntimeError(
                f"Не задано або порожні обов’язкові змінні оточення: {names}."
            ) from exc
        raise RuntimeError(f"Некоректні налаштування: {exc}") from exc
