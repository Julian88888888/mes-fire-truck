from datetime import UTC, datetime, timedelta

import jwt
from fastapi import Depends, Header, HTTPException
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.db import Session
from app.models import User
from app.pages import allows
from app.settings import get_settings


def issue_token(user_id: int) -> str:
    settings = get_settings()
    payload = {
        "sub": str(user_id),
        "exp": datetime.now(UTC) + timedelta(minutes=settings.jwt_ttl_minutes),
    }
    return jwt.encode(payload, settings.jwt_secret, algorithm="HS256")


async def get_session():
    async with Session() as session:
        yield session


async def require_user(
    authorization: str | None = Header(default=None),
    session: AsyncSession = Depends(get_session),
) -> User:
    user = await _user_from_header(authorization, session)
    if user is None or user.status != "active":
        raise HTTPException(status_code=401, detail="Увійдіть за номером телефону.")
    return user


def require_route(route_id: str):
    async def checker(user: User = Depends(require_user)) -> User:
        if not allows(user.role.code, route_id):
            raise HTTPException(status_code=403, detail="Немає доступу.")
        return user

    return checker


def manages_admins(user: User) -> bool:
    return allows(user.role.code, "users.admins")


def visible_code(viewer: User, person: User) -> str | None:
    """Код — це вхід у систему, тож без права `users.codes` його не віддаємо."""
    return person.employee_code if allows(viewer.role.code, "users.codes") else None


async def _user_from_header(authorization: str | None, session: AsyncSession) -> User | None:
    if authorization is None or not authorization.lower().startswith("bearer "):
        return None
    token = authorization.split(" ", 1)[1].strip()
    try:
        payload = jwt.decode(token, get_settings().jwt_secret, algorithms=["HS256"])
        user_id = int(payload["sub"])
    except (jwt.PyJWTError, KeyError, ValueError):
        return None
    return await session.scalar(
        select(User)
        .options(selectinload(User.role))
        .where(User.id == user_id)
    )
