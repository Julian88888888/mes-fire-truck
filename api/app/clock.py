"""Єдиний годинник сервера: тести підміняють `now`, а не кожен модуль окремо."""

from datetime import UTC, datetime
from zoneinfo import ZoneInfo

SHOP_TZ = ZoneInfo("Europe/Kyiv")


def now() -> datetime:
    return datetime.now(UTC)
