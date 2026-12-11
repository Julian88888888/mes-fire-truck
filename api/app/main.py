from fastapi import Depends, FastAPI, HTTPException
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.auth import get_session, issue_token, require_route, require_user
from app.models import Role, User
from app.pages import pages_for
from app.phones import normalize_phone
from app.schemas import LoginIn, LoginOut, MeOut, PageOut, RoleOut, UserCreate, UserOut

app = FastAPI(title="MES")


def capital_first(value: str) -> str:
    text = value.strip()
    if not text:
        return ""
    return text[0].upper() + text[1:]


def to_user(user: User) -> UserOut:
    return UserOut(
        id=user.id,
        surname=user.surname,
        name=user.name,
        phone=user.phone,
        role_id=user.role_id,
        role_name=user.role.name,
        status=user.status,
    )


def page_outs(role_name: str) -> list[PageOut]:
    return [PageOut(id=page.id, path=page.path, title=page.title) for page in pages_for(role_name)]


def to_me(user: User) -> MeOut:
    return MeOut(**to_user(user).model_dump(), pages=page_outs(user.role.name))


@app.get("/api/health")
async def health() -> dict[str, str]:
    return {"status": "ok"}


@app.post("/api/auth/login", response_model=LoginOut)
async def login(payload: LoginIn, session: AsyncSession = Depends(get_session)) -> LoginOut:
    phone = normalize_phone(payload.phone)
    user = await session.scalar(
        select(User).options(selectinload(User.role)).where(User.phone == phone)
    )
    if user is None:
        raise HTTPException(status_code=401, detail="Цього номера немає в списку.")
    if user.status != "active":
        raise HTTPException(status_code=401, detail="Цей номер вимкнений.")
    return LoginOut(token=issue_token(user.id), user=to_user(user), pages=page_outs(user.role.name))


@app.get("/api/me", response_model=MeOut)
async def me(user: User = Depends(require_user)) -> MeOut:
    return to_me(user)


@app.get("/api/roles", response_model=list[RoleOut])
async def list_roles(
    session: AsyncSession = Depends(get_session),
    _: User = Depends(require_route("roles.list")),
) -> list[Role]:
    result = await session.scalars(select(Role).order_by(Role.id))
    return list(result)


@app.get("/api/users", response_model=list[UserOut])
async def list_users(
    session: AsyncSession = Depends(get_session),
    _: User = Depends(require_route("users.list")),
) -> list[UserOut]:
    result = await session.scalars(
        select(User).options(selectinload(User.role)).order_by(User.id.desc())
    )
    return [to_user(user) for user in result]


@app.post("/api/users", response_model=UserOut, status_code=201)
async def create_user(
    payload: UserCreate,
    session: AsyncSession = Depends(get_session),
    _: User = Depends(require_route("users.create")),
) -> UserOut:
    role = await session.get(Role, payload.role_id)
    if role is None:
        raise HTTPException(status_code=422, detail="Оберіть роль зі списку.")
    surname = payload.surname.strip()
    if not surname:
        raise HTTPException(status_code=422, detail="Вкажіть фамілію.")
    user = User(
        surname=capital_first(surname),
        name=capital_first(payload.name),
        phone=normalize_phone(payload.phone),
        role_id=role.id,
        status=payload.status,
    )
    session.add(user)
    try:
        await session.commit()
    except IntegrityError:
        await session.rollback()
        raise HTTPException(status_code=409, detail="Такий телефон уже є.")
    created = await session.scalar(
        select(User)
        .options(selectinload(User.role))
        .where(User.id == user.id)
    )
    return to_user(created)


@app.delete("/api/users/{user_id}", status_code=204)
async def delete_user(
    user_id: int,
    session: AsyncSession = Depends(get_session),
    current: User = Depends(require_route("users.delete")),
) -> None:
    if user_id == current.id:
        raise HTTPException(status_code=422, detail="Себе видалити не можна.")
    user = await session.get(User, user_id)
    if user is None:
        raise HTTPException(status_code=404, detail="Такої людини немає.")
    await session.delete(user)
    await session.commit()
