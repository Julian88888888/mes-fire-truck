"""Shared audit value length. Keep in sync with DB varchar(2000)."""

AUDIT_VALUE_LIMIT = 2000


def clip_audit_value(value: str | None) -> str | None:
    if value is None:
        return None
    if len(value) <= AUDIT_VALUE_LIMIT:
        return value
    return value[: AUDIT_VALUE_LIMIT - 1] + "…"
