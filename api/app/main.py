from fastapi import Depends, FastAPI, HTTPException
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.auth import get_session, issue_token, require_route, require_user
from app.codes import next_employee_code, normalize_employee_code
from app.models import Role, User
from app.operations import router as operations_router
from app.pages import pages_for
from app.phones import normalize_phone
from app.schemas import LoginIn, LoginOut, MeOut, PageOut, RoleOut, UserCreate, UserOut, UserPatch

app = FastAPI(title="MES")
app.include_router(operations_router)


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
        employee_code=user.employee_code,
        role_id=user.role_id,
        role_name=user.role.name,
        status=user.status,
        absence=user.absence,
    )


def page_outs(role_name: str) -> list[PageOut]:
    return [
        PageOut(
            id=page.id,
            path=page.path,
            title=page.title,
            routes=sorted(page.routes),
        )
        for page in pages_for(role_name)
    ]


def to_me(user: User) -> MeOut:
    return MeOut(**to_user(user).model_dump(), pages=page_outs(user.role.name))


@app.get("/api/health")
async def health() -> dict[str, str]:
    return {"status": "ok"}


@app.post("/api/auth/login", response_model=LoginOut)
async def login(payload: LoginIn, session: AsyncSession = Depends(get_session)) -> LoginOut:
    code = normalize_employee_code(payload.employee_code)
    user = await session.scalar(
        select(User).options(selectinload(User.role)).where(User.employee_code == code)
    )
    if user is None:
        raise HTTPException(status_code=401, detail="Такого коду немає.")
    if user.status != "active":
        raise HTTPException(status_code=401, detail="Цей код вимкнений.")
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
        raise HTTPException(status_code=422, detail="Вкажіть прізвище.")
    phone = normalize_phone(payload.phone)
    created_id: int | None = None
    for _ in range(5):
        codes = list(await session.scalars(select(User.employee_code)))
        user = User(
            surname=capital_first(surname),
            name=capital_first(payload.name),
            phone=phone,
            employee_code=next_employee_code(codes),
            role_id=role.id,
            status=payload.status,
            absence="none",
        )
        session.add(user)
        try:
            await session.commit()
        except IntegrityError:
            await session.rollback()
            continue
        created_id = user.id
        break
    if created_id is None:
        raise HTTPException(status_code=409, detail="Такий код уже є.")
    created = await session.scalar(
        select(User)
        .options(selectinload(User.role))
        .where(User.id == created_id)
    )
    return to_user(created)


@app.patch("/api/users/{user_id}", response_model=UserOut)
async def update_user(
    user_id: int,
    payload: UserPatch,
    session: AsyncSession = Depends(get_session),
    current: User = Depends(require_route("users.update")),
) -> UserOut:
    fields = payload.model_fields_set
    identity = fields & {"surname", "name", "phone"}
    user = await session.get(User, user_id)
    if user is None:
        raise HTTPException(status_code=404, detail="Такої людини немає.")
    if identity and identity == fields:
        if "surname" in fields:
            surname = (payload.surname or "").strip()
            if not surname:
                raise HTTPException(status_code=422, detail="Вкажіть прізвище.")
            user.surname = capital_first(surname)
        if "name" in fields:
            user.name = capital_first(payload.name or "")
        if "phone" in fields:
            user.phone = normalize_phone(payload.phone or "")
    elif fields not in ({"status"}, {"absence"}, {"role_id"}):
        raise HTTPException(status_code=422, detail="Змініть одне поле.")
    elif fields == {"status"}:
        if payload.status is None or payload.status == user.status:
            if user.status == "disabled":
                raise HTTPException(status_code=422, detail="Людину вже вимкнено.")
            raise HTTPException(status_code=422, detail="Людина вже активна.")
        if payload.status == "disabled" and user_id == current.id:
            raise HTTPException(status_code=422, detail="Себе вимкнути не можна.")
        user.status = payload.status
        if payload.status == "disabled":
            user.absence = "none"
    elif fields == {"absence"}:
        if user.status != "active":
            raise HTTPException(status_code=422, detail="Вимкненій людині відсутність не змінюють.")
        if payload.absence is None:
            raise HTTPException(status_code=422, detail="Змініть одне поле.")
        user.absence = payload.absence
    else:
        if user_id == current.id:
            raise HTTPException(status_code=422, detail="Свою роль змінити не можна.")
        if user.status != "active":
            raise HTTPException(status_code=422, detail="Вимкненій людині роль не змінюють.")
        role = await session.get(Role, payload.role_id)
        if role is None:
            raise HTTPException(status_code=422, detail="Оберіть роль зі списку.")
        user.role_id = role.id
    await session.commit()
    updated = await session.scalar(
        select(User).options(selectinload(User.role)).where(User.id == user.id)
    )
    return to_user(updated)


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
