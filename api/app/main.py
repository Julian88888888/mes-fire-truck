import asyncio
import logging
from contextlib import asynccontextmanager
from datetime import date, time

from fastapi import Depends, FastAPI, HTTPException, Request
from slowapi import Limiter
from slowapi.errors import RateLimitExceeded
from slowapi.util import get_remote_address
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload
from starlette.responses import JSONResponse

from app.accounting import router as accounting_router
from app.audit import audit_text, record_audit
from app.auth import get_session, issue_token, manages_admins, require_route, require_user
from app.codes import next_employee_code, normalize_employee_code
from app.db import Session
from app.live import router as live_router
from app.models import AuditEvent, Role, User
from app.operations import router as operations_router
from app.operator import router as operator_router
from app.order_time import router as order_time_router
from app.orders import lock_dispatch, redispatch
from app.orders import router as orders_router
from app.pages import ADMIN_ROLE, MASTER_ROLES, allows, pages_for
from app.parts import router as parts_router
from app.parts_import import router as parts_import_router
from app.performer import router as performer_router
from app.phones import normalize_phone
from app.presence import absence_details, sync_presence
from app.professions import ADMINS_ONLY, profession_for_person, set_profession
from app.professions import router as professions_router
from app.projects import router as projects_router
from app.schemas import (
    AuditEventOut,
    LedSectionOut,
    LoginIn,
    LoginOut,
    MeOut,
    PageOut,
    RoleOut,
    UserCreate,
    UserOut,
    UserPatch,
)
from app.scraps import router as scraps_router
from app.sections import (
    MASTER_LEADS,
    NOT_MASTER,
    change_led_sections,
    check_delta,
    clear_led_sections,
    section_for_person,
    set_section,
)
from app.sections import router as sections_router
from app.settings import get_settings
from app.stops import router as stops_router
from app.summary import router as summary_router
from app.timesheet import router as timesheet_router
from app.timesheet import set_absence_now

logger = logging.getLogger("uvicorn.error")
PRESENCE_EVERY_SECONDS = 60


async def _watch_presence() -> None:
    """Відпустка закінчується, а людина приходить без жодного запиту до сервера."""
    while True:
        await asyncio.sleep(PRESENCE_EVERY_SECONDS)
        try:
            async with Session() as session:
                await sync_presence(session)
                await session.commit()
        except Exception:
            logger.exception("Не вдалося оновити присутність людей")


@asynccontextmanager
async def lifespan(_app: FastAPI):
    get_settings()
    async with Session() as session:
        await lock_dispatch(session)
        if not await sync_presence(session):
            await redispatch(session)
        await session.commit()
    watcher = asyncio.create_task(_watch_presence())
    yield
    watcher.cancel()


limiter = Limiter(key_func=get_remote_address)
app = FastAPI(title="MES", lifespan=lifespan)
app.state.limiter = limiter
app.include_router(operations_router)
app.include_router(professions_router)
app.include_router(sections_router)
app.include_router(parts_import_router)
app.include_router(parts_router)
# Перед orders_router: інакше «live» сприймається як номер наряду.
app.include_router(order_time_router)
app.include_router(orders_router)
app.include_router(projects_router)
app.include_router(operator_router)
app.include_router(timesheet_router)
app.include_router(accounting_router)
app.include_router(performer_router)
app.include_router(stops_router)
app.include_router(scraps_router)
app.include_router(summary_router)
app.include_router(live_router)


@app.exception_handler(RateLimitExceeded)
async def rate_limit_exceeded(_request: Request, _exc: RateLimitExceeded) -> JSONResponse:
    return JSONResponse(
        status_code=429,
        content={"detail": "Забагато спроб входу. Спробуйте пізніше."},
    )


ADMIN_ROLE_ONLY = "Роль адміна надає лише адмін."
PERSON_CARD = (
    selectinload(User.role),
    selectinload(User.profession),
    selectinload(User.section),
    selectinload(User.led_sections),
)


def capital_first(value: str) -> str:
    text = value.strip()
    if not text:
        return ""
    return text[0].upper() + text[1:]


def to_user(
    user: User,
    *,
    show_admin_code: bool,
    show_contacts: bool = True,
    details: dict[int, tuple[date | None, time | None]] | None = None,
) -> UserOut:
    """Код — це вхід у систему, тому код адміна бачить лише той, хто керує адмінами."""
    hidden = not show_contacts or (user.role.code == ADMIN_ROLE and not show_admin_code)
    until, clock = (details or {}).get(user.id, (None, None))
    return UserOut(
        id=user.id,
        surname=user.surname,
        name=user.name,
        patronymic=user.patronymic,
        phone=user.phone if show_contacts else "",
        employee_code=None if hidden else user.employee_code,
        role_id=user.role_id,
        role_name=user.role.name,
        status=user.status,
        absence=user.absence,
        absence_until=until,
        absence_time=clock,
        qualification_level=user.qualification_level,
        profession_id=user.profession_id,
        profession_name=user.profession.name if user.profession is not None else None,
        section_id=user.section_id,
        section_name=user.section.name if user.section is not None else None,
        is_master=user.role.code in MASTER_ROLES,
        led_sections=[
            LedSectionOut(id=section.id, name=section.name) for section in user.led_sections
        ],
    )


def page_outs(role_code: str) -> list[PageOut]:
    return [
        PageOut(
            id=page.id,
            path=page.path,
            title=page.title,
            routes=sorted(page.routes),
        )
        for page in pages_for(role_code)
    ]


def to_me(user: User) -> MeOut:
    return MeOut(
        **to_user(user, show_admin_code=True).model_dump(), pages=page_outs(user.role.code)
    )


def actor_display(user: User | None) -> str | None:
    if user is None:
        return None
    full = f"{user.surname} {user.name}".strip()
    return full or user.surname


def to_audit(event: AuditEvent) -> AuditEventOut:
    return AuditEventOut(
        id=event.id,
        created_at=event.created_at,
        actor_id=event.actor_id,
        actor_name=actor_display(event.actor),
        entity_type=event.entity_type,
        entity_id=event.entity_id,
        action=event.action,
        field=event.field,
        old_value=event.old_value,
        new_value=event.new_value,
    )


@app.get("/api/health")
async def health() -> dict[str, str]:
    return {"status": "ok"}


@app.post("/api/auth/login", response_model=LoginOut)
@limiter.limit(get_settings().login_rate_limit)
async def login(
    request: Request,
    payload: LoginIn,
    session: AsyncSession = Depends(get_session),
) -> LoginOut:
    code = normalize_employee_code(payload.employee_code)
    user = await session.scalar(
        select(User).options(*PERSON_CARD).where(User.employee_code == code)
    )
    if user is None:
        raise HTTPException(status_code=401, detail="Такого коду немає.")
    if user.status != "active":
        raise HTTPException(status_code=401, detail="Цей код вимкнений.")
    return LoginOut(
        token=issue_token(user.id),
        user=to_user(user, show_admin_code=True),
        pages=page_outs(user.role.code),
    )


@app.get("/api/me", response_model=MeOut)
async def me(
    session: AsyncSession = Depends(get_session),
    user: User = Depends(require_user),
) -> MeOut:
    # require_user бере лише роль, а картці потрібні ще професія і дільниці.
    card = await session.scalar(select(User).options(*PERSON_CARD).where(User.id == user.id))
    return to_me(card)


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
    current: User = Depends(require_route("users.list")),
) -> list[UserOut]:
    users = list(
        await session.scalars(select(User).options(*PERSON_CARD).order_by(User.id.desc()))
    )
    show_admin_code = manages_admins(current)
    details = await absence_details(session, users)
    show_contacts = allows(current.role.code, "users.codes")
    return [
        to_user(
            user,
            show_admin_code=show_admin_code,
            show_contacts=show_contacts,
            details=details,
        )
        for user in users
    ]


@app.post("/api/users", response_model=UserOut, status_code=201)
async def create_user(
    payload: UserCreate,
    session: AsyncSession = Depends(get_session),
    current: User = Depends(require_route("users.create")),
) -> UserOut:
    role = await session.get(Role, payload.role_id)
    if role is None:
        raise HTTPException(status_code=422, detail="Оберіть роль зі списку.")
    can_manage_admins = manages_admins(current)
    if role.code == ADMIN_ROLE and not can_manage_admins:
        raise HTTPException(status_code=403, detail=ADMIN_ROLE_ONLY)
    surname = payload.surname.strip()
    if not surname:
        raise HTTPException(status_code=422, detail="Вкажіть прізвище.")
    qualification = None
    if role.code == "executor":
        qualification = payload.qualification_level
        if qualification is None or qualification < 1 or qualification > 5:
            raise HTTPException(status_code=422, detail="Вкажіть рівень кваліфікації.")
    master = role.code in MASTER_ROLES
    if master and payload.section_id is not None:
        raise HTTPException(status_code=422, detail=MASTER_LEADS)
    if not master and payload.led_section_ids:
        raise HTTPException(status_code=422, detail=NOT_MASTER)
    phone = normalize_phone(payload.phone)
    # Після rollback об’єкти сесії застарівають, тому id беремо заздалегідь.
    role_id, actor_id = role.id, current.id
    created_id: int | None = None
    for _ in range(5):
        # Rollback знімає і блокування довідників, тому перевіряємо їх у кожній спробі.
        profession = await profession_for_person(session, payload.profession_id)
        section = await section_for_person(session, payload.section_id)
        codes = list(await session.scalars(select(User.employee_code)))
        user = User(
            surname=capital_first(surname),
            name=capital_first(payload.name),
            patronymic=capital_first(payload.patronymic),
            phone=phone,
            employee_code=next_employee_code(codes),
            role_id=role_id,
            status=payload.status,
            absence="none",
            qualification_level=qualification,
            profession_id=profession.id if profession is not None else None,
            section_id=section.id if section is not None else None,
        )
        session.add(user)
        try:
            await session.flush()
            record_audit(
                session,
                actor_id=actor_id,
                entity_type="user",
                entity_id=user.id,
                action="created",
            )
            if section is not None:
                record_audit(
                    session,
                    actor_id=actor_id,
                    entity_type="user",
                    entity_id=user.id,
                    action="updated",
                    field="section",
                    new_value=section.name,
                )
            await change_led_sections(session, user.id, actor_id, add=payload.led_section_ids)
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
        .options(*PERSON_CARD)
        .where(User.id == created_id)
    )
    return to_user(created, show_admin_code=can_manage_admins)


@app.get("/api/users/{user_id}/history", response_model=list[AuditEventOut])
async def user_history(
    user_id: int,
    session: AsyncSession = Depends(get_session),
    _: User = Depends(require_route("users.history")),
) -> list[AuditEventOut]:
    user = await session.get(User, user_id)
    if user is None:
        raise HTTPException(status_code=404, detail="Такої людини немає.")
    result = await session.scalars(
        select(AuditEvent)
        .options(selectinload(AuditEvent.actor))
        .where(AuditEvent.entity_type == "user", AuditEvent.entity_id == user_id)
        .order_by(AuditEvent.created_at.desc(), AuditEvent.id.desc())
    )
    return [to_audit(event) for event in result]


@app.patch("/api/users/{user_id}", response_model=UserOut)
async def update_user(
    user_id: int,
    payload: UserPatch,
    session: AsyncSession = Depends(get_session),
    current: User = Depends(require_route("users.update")),
) -> UserOut:
    fields = payload.model_fields_set
    can_manage_admins = manages_admins(current)
    # Замок розподілу завжди перший: фонове оновлення бере його, а вже потім рядки людей.
    await lock_dispatch(session)
    # Блокуємо рядок, щоб людину не зробили адміном між перевіркою і збереженням.
    # populate_existing: власну картку вже прочитано під час входу, до блокування.
    user = await session.get(
        User, user_id, with_for_update={"key_share": True}, populate_existing=True
    )
    if user is None:
        raise HTTPException(status_code=404, detail="Такої людини немає.")
    current_role = await session.get(Role, user.role_id)
    if not can_manage_admins:
        if current_role is not None and current_role.code == ADMIN_ROLE:
            raise HTTPException(status_code=403, detail=ADMINS_ONLY)
        if payload.role_id is not None:
            next_role = await session.get(Role, payload.role_id)
            if next_role is not None and next_role.code == ADMIN_ROLE:
                raise HTTPException(status_code=403, detail=ADMIN_ROLE_ONLY)
    executor = current_role is not None and current_role.code == "executor"
    master = current_role is not None and current_role.code in MASTER_ROLES
    if master and payload.section_id is not None:
        raise HTTPException(status_code=422, detail=MASTER_LEADS)
    check_delta(payload.add_led_section_ids, payload.remove_led_section_ids)
    if not master and payload.add_led_section_ids:
        raise HTTPException(status_code=422, detail=NOT_MASTER)
    # Прибрати дільницю можна й у того, хто вже не майстер: її просто немає.
    led_keys = {"add_led_section_ids", "remove_led_section_ids"}
    identity_keys = {"surname", "name", "patronymic", "phone", "profession_id"} | led_keys
    if not master:
        identity_keys.add("section_id")
    if executor:
        identity_keys.add("qualification_level")
    identity = fields & identity_keys
    if identity and identity == fields:
        if "surname" in fields:
            surname = (payload.surname or "").strip()
            if not surname:
                raise HTTPException(status_code=422, detail="Вкажіть прізвище.")
            next_surname = capital_first(surname)
            if next_surname != user.surname:
                record_audit(
                    session,
                    actor_id=current.id,
                    entity_type="user",
                    entity_id=user.id,
                    action="updated",
                    field="surname",
                    old_value=user.surname,
                    new_value=next_surname,
                )
            user.surname = next_surname
        if "name" in fields:
            next_name = capital_first(payload.name or "")
            if next_name != user.name:
                record_audit(
                    session,
                    actor_id=current.id,
                    entity_type="user",
                    entity_id=user.id,
                    action="updated",
                    field="name",
                    old_value=user.name,
                    new_value=next_name,
                )
            user.name = next_name
        if "patronymic" in fields:
            next_patronymic = capital_first(payload.patronymic or "")
            if next_patronymic != user.patronymic:
                record_audit(
                    session,
                    actor_id=current.id,
                    entity_type="user",
                    entity_id=user.id,
                    action="updated",
                    field="patronymic",
                    old_value=user.patronymic,
                    new_value=next_patronymic,
                )
            user.patronymic = next_patronymic
        if "phone" in fields:
            next_phone = normalize_phone(payload.phone or "")
            if next_phone != user.phone:
                record_audit(
                    session,
                    actor_id=current.id,
                    entity_type="user",
                    entity_id=user.id,
                    action="updated",
                    field="phone",
                    old_value=user.phone,
                    new_value=next_phone,
                )
            user.phone = next_phone
        if "profession_id" in fields:
            profession = await profession_for_person(
                session, payload.profession_id, user.profession_id
            )
            await set_profession(session, user, profession, current.id)
        if "section_id" in fields:
            section = await section_for_person(session, payload.section_id, user.section_id)
            await set_section(session, user, section, current.id)
        if fields & led_keys:
            await change_led_sections(
                session,
                user.id,
                current.id,
                add=payload.add_led_section_ids,
                remove=payload.remove_led_section_ids,
            )
        if executor:
            # Не надісланий рівень лишаємо, щоб стара картка не повернула попередній.
            level = (
                payload.qualification_level
                if "qualification_level" in fields
                else user.qualification_level
            )
            if level is None or level < 1 or level > 5:
                raise HTTPException(status_code=422, detail="Вкажіть рівень кваліфікації.")
            if level != user.qualification_level:
                record_audit(
                    session,
                    actor_id=current.id,
                    entity_type="user",
                    entity_id=user.id,
                    action="updated",
                    field="qualification_level",
                    old_value=audit_text(user.qualification_level),
                    new_value=audit_text(level),
                )
            user.qualification_level = level
    elif fields not in ({"status"}, {"absence"}, {"role_id"}):
        raise HTTPException(status_code=422, detail="Змініть одне поле.")
    elif fields == {"status"}:
        if payload.status is None or payload.status == user.status:
            if user.status == "disabled":
                raise HTTPException(status_code=422, detail="Людину вже вимкнено.")
            raise HTTPException(status_code=422, detail="Людина вже активна.")
        if payload.status == "disabled" and user_id == current.id:
            raise HTTPException(status_code=422, detail="Себе вимкнути не можна.")
        record_audit(
            session,
            actor_id=current.id,
            entity_type="user",
            entity_id=user.id,
            action="updated",
            field="status",
            old_value=user.status,
            new_value=payload.status,
        )
        user.status = payload.status
    elif fields == {"absence"}:
        if user.status != "active":
            raise HTTPException(status_code=422, detail="Вимкненій людині відсутність не змінюють.")
        if payload.absence is None:
            raise HTTPException(status_code=422, detail="Змініть одне поле.")
        await set_absence_now(session, user, payload.absence, current)
        await sync_presence(session)
        await redispatch(session)
    else:
        if user_id == current.id:
            raise HTTPException(status_code=422, detail="Свою роль змінити не можна.")
        if user.status != "active":
            raise HTTPException(status_code=422, detail="Вимкненій людині роль не змінюють.")
        role = await session.get(Role, payload.role_id)
        if role is None:
            raise HTTPException(status_code=422, detail="Оберіть роль зі списку.")
        if role.id != user.role_id:
            old_role = current_role.code if current_role is not None else audit_text(user.role_id)
            record_audit(
                session,
                actor_id=current.id,
                entity_type="user",
                entity_id=user.id,
                action="updated",
                field="role_id",
                old_value=old_role,
                new_value=role.code,
            )
            # Майстер керує дільницями, решта працює на одній: зайве для нової ролі прибираємо.
            if role.code in MASTER_ROLES:
                await set_section(session, user, None, current.id)
            else:
                await clear_led_sections(session, user.id, current.id)
        user.role_id = role.id
        await session.flush()
        await redispatch(session)
    if fields == {"status"}:
        await sync_presence(session)
        await redispatch(session)
    await session.commit()
    updated = await session.scalar(
        select(User).options(*PERSON_CARD).where(User.id == user.id)
    )
    details = await absence_details(session, [updated])
    return to_user(updated, show_admin_code=can_manage_admins, details=details)


@app.delete("/api/users/{user_id}", status_code=204)
async def delete_user(
    user_id: int,
    session: AsyncSession = Depends(get_session),
    current: User = Depends(require_route("users.delete")),
) -> None:
    if user_id == current.id:
        raise HTTPException(status_code=422, detail="Себе видалити не можна.")
    await lock_dispatch(session)
    user = await session.get(User, user_id)
    if user is None:
        raise HTTPException(status_code=404, detail="Такої людини немає.")
    record_audit(
        session,
        actor_id=current.id,
        entity_type="user",
        entity_id=user.id,
        action="deleted",
        old_value=" ".join(filter(None, (user.surname, user.name, user.patronymic))),
    )
    await session.delete(user)
    await session.flush()
    await redispatch(session)
    await session.commit()
