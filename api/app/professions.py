from datetime import UTC, datetime

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.audit import record_audit
from app.auth import get_session, manages_admins, require_route
from app.models import Profession, User
from app.pages import ADMIN_ROLE
from app.schemas import (
    ProfessionAssignIn,
    ProfessionAssignOut,
    ProfessionCreate,
    ProfessionOut,
    ProfessionPersonOut,
    ProfessionUpdate,
)

router = APIRouter()

NAME_TAKEN = "Така професія вже є."
ADMINS_ONLY = "Картку адміна змінює лише адмін."


def _clean_name(value: str) -> str:
    name = " ".join(value.split())
    if not name:
        raise HTTPException(status_code=422, detail="Вкажіть назву.")
    return name[0].upper() + name[1:]


def to_profession(profession: Profession, people: list[User]) -> ProfessionOut:
    return ProfessionOut(
        id=profession.id,
        name=profession.name,
        is_active=profession.is_active,
        people_count=len(people),
        people=[
            ProfessionPersonOut(
                id=user.id,
                name=" ".join(filter(None, (user.surname, user.name))),
                status=user.status,
            )
            for user in people
        ],
    )


async def _people(session: AsyncSession, profession_id: int | None = None) -> dict[int, list[User]]:
    query = (
        select(User)
        .where(User.profession_id.is_not(None))
        .order_by(func.lower(User.surname), func.lower(User.name), User.id)
    )
    if profession_id is not None:
        query = query.where(User.profession_id == profession_id)
    result: dict[int, list[User]] = {}
    for user in await session.scalars(query):
        result.setdefault(user.profession_id, []).append(user)
    return result


async def _profession_or_404(session: AsyncSession, profession_id: int) -> Profession:
    profession = await session.get(Profession, profession_id, with_for_update=True)
    if profession is None:
        raise HTTPException(status_code=404, detail="Такої професії немає.")
    return profession


async def profession_for_person(
    session: AsyncSession, profession_id: int | None, current_id: int | None = None
) -> Profession | None:
    """Вимкнену професію лишаємо тому, хто вже її має, але нікому не призначаємо.

    FOR KEY SHARE тримає рядок до кінця транзакції: вимкнення й видалення беруть
    FOR UPDATE, тож одне з двох дочекається іншого і побачить свіжий стан.
    """
    if profession_id is None:
        return None
    profession = await session.get(
        Profession, profession_id, with_for_update={"read": True, "key_share": True}
    )
    if profession is None or (not profession.is_active and profession.id != current_id):
        raise HTTPException(status_code=422, detail="Оберіть професію зі списку.")
    return profession


async def _name_of(session: AsyncSession, profession_id: int | None) -> str | None:
    if profession_id is None:
        return None
    return await session.scalar(select(Profession.name).where(Profession.id == profession_id))


async def set_profession(
    session: AsyncSession, user: User, profession: Profession | None, actor_id: int
) -> bool:
    next_id = profession.id if profession is not None else None
    if user.profession_id == next_id:
        return False
    record_audit(
        session,
        actor_id=actor_id,
        entity_type="user",
        entity_id=user.id,
        action="updated",
        field="profession",
        old_value=await _name_of(session, user.profession_id),
        new_value=profession.name if profession is not None else None,
    )
    user.profession_id = next_id
    return True


@router.get("/api/professions", response_model=list[ProfessionOut])
async def list_professions(
    session: AsyncSession = Depends(get_session),
    _: User = Depends(require_route("professions.list")),
) -> list[ProfessionOut]:
    rows = await session.scalars(
        select(Profession).order_by(func.lower(Profession.name), Profession.id)
    )
    professions = list(rows)
    people = await _people(session)
    return [to_profession(row, people.get(row.id, [])) for row in professions]


@router.post("/api/professions", response_model=ProfessionOut, status_code=201)
async def create_profession(
    payload: ProfessionCreate,
    session: AsyncSession = Depends(get_session),
    current: User = Depends(require_route("professions.create")),
) -> ProfessionOut:
    profession = Profession(name=_clean_name(payload.name), is_active=True)
    session.add(profession)
    try:
        await session.flush()
    except IntegrityError:
        await session.rollback()
        raise HTTPException(status_code=409, detail=NAME_TAKEN) from None
    record_audit(
        session,
        actor_id=current.id,
        entity_type="profession",
        entity_id=profession.id,
        action="created",
        new_value=profession.name,
    )
    created = to_profession(profession, [])
    await session.commit()
    return created


@router.put("/api/professions/{profession_id}", response_model=ProfessionOut)
async def update_profession(
    profession_id: int,
    payload: ProfessionUpdate,
    session: AsyncSession = Depends(get_session),
    current: User = Depends(require_route("professions.update")),
) -> ProfessionOut:
    fields = payload.model_fields_set
    if not fields or any(getattr(payload, field) is None for field in fields):
        raise HTTPException(status_code=422, detail="Вкажіть назву або стан.")
    profession = await _profession_or_404(session, profession_id)
    name = profession.name if payload.name is None else _clean_name(payload.name)
    if profession.name != name:
        record_audit(
            session,
            actor_id=current.id,
            entity_type="profession",
            entity_id=profession.id,
            action="updated",
            field="name",
            old_value=profession.name,
            new_value=name,
        )
        profession.name = name
    if payload.is_active is not None and profession.is_active != payload.is_active:
        record_audit(
            session,
            actor_id=current.id,
            entity_type="profession",
            entity_id=profession.id,
            action="updated",
            field="status",
            old_value="активна" if profession.is_active else "вимкнена",
            new_value="активна" if payload.is_active else "вимкнена",
        )
        profession.is_active = payload.is_active
    profession.updated_at = datetime.now(UTC)
    try:
        await session.flush()
    except IntegrityError:
        await session.rollback()
        raise HTTPException(status_code=409, detail=NAME_TAKEN) from None
    people = await _people(session, profession.id)
    updated = to_profession(profession, people.get(profession.id, []))
    await session.commit()
    return updated


@router.delete("/api/professions/{profession_id}", status_code=204)
async def delete_profession(
    profession_id: int,
    session: AsyncSession = Depends(get_session),
    current: User = Depends(require_route("professions.delete")),
) -> None:
    profession = await _profession_or_404(session, profession_id)
    if await _people(session, profession.id):
        raise HTTPException(
            status_code=409,
            detail="Професію призначено людям. Її можна лише вимкнути.",
        )
    record_audit(
        session,
        actor_id=current.id,
        entity_type="profession",
        entity_id=profession.id,
        action="deleted",
        old_value=profession.name,
    )
    await session.delete(profession)
    await session.commit()


@router.put("/api/users/profession", response_model=ProfessionAssignOut)
async def assign_profession(
    payload: ProfessionAssignIn,
    session: AsyncSession = Depends(get_session),
    current: User = Depends(require_route("users.update")),
) -> ProfessionAssignOut:
    can_manage_admins = manages_admins(current)
    ids = set(payload.user_ids)
    people = list(
        await session.scalars(
            select(User)
            .options(selectinload(User.role))
            .where(User.id.in_(ids))
            .order_by(User.id)
            .with_for_update(key_share=True)
            .execution_options(populate_existing=True)
        )
    )
    if len(people) != len(ids):
        raise HTTPException(status_code=404, detail="Такої людини немає.")
    if not can_manage_admins and any(person.role.code == ADMIN_ROLE for person in people):
        raise HTTPException(status_code=403, detail=ADMINS_ONLY)
    profession = await profession_for_person(session, payload.profession_id)
    changed = 0
    for person in people:
        changed += await set_profession(session, person, profession, current.id)
    await session.commit()
    return ProfessionAssignOut(changed=changed)
