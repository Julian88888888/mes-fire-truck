from __future__ import annotations

import json

from sqlalchemy.ext.asyncio import AsyncSession

from app.audit_limits import clip_audit_value
from app.models import AuditEvent


def record_audit(
    session: AsyncSession,
    *,
    actor_id: int | None,
    entity_type: str,
    entity_id: int,
    action: str,
    field: str = "",
    old_value: str | None = None,
    new_value: str | None = None,
) -> None:
    session.add(
        AuditEvent(
            actor_id=actor_id,
            entity_type=entity_type,
            entity_id=entity_id,
            action=action,
            field=field,
            old_value=clip_audit_value(old_value),
            new_value=clip_audit_value(new_value),
        )
    )


def audit_text(value: object | None) -> str | None:
    if value is None:
        return None
    return str(value)


def audit_json(value: object) -> str:
    return json.dumps(value, ensure_ascii=False)
