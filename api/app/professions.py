from datetime import UTC, datetime

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.audit import record_audit
from app.auth import get_session, require_route
from app.models import Profession, User
from app.schemas import (
    ProfessionAssignIn,
    ProfessionAssignOut,
    ProfessionCreate,
    ProfessionOut,
    ProfessionUpdate,
)

router = APIRouter()

NAME_TAKEN = "Така професія вже є."


def _clean_name(value: str) -> str:
    name = " ".join(value.split())
    if not name:
        raise HTTPException(status_code=422, detail="Вкажіть назву.")
    return name[0].upper() + name[1:]


def to_profession(profession: Profession, people_count: int) -> ProfessionOut:
    return ProfessionOut(
        id=profession.id,
        name=profession.name,
        is_active=profession.is_active,
        people_count=people_count,
    )


async def _people_count(session: AsyncSession, profession_id: int) -> int:
    count = await session.scalar(
        select(func.count()).select_from(User).where(User.profession_id == profession_id)
    )
    return count or 0


async def _profession_or_404(session: AsyncSession, profession_id: int) -> Profession:
    profession = await session.get(Profession, profession_id, with_for_update=True)
    if profession is None:
        raise HTTPException(status_code=404, detail="Такої професії немає.")
    return profession


async def profession_for_person(
    session: AsyncSession, profession_id: int | None, current_id: int | None = None
) -> Profession | None:
    """Вимкнену професію лишаємо тому, хто вже її має, але нікому не призначаємо."""
    if profession_id is None:
        return None
    profession = await session.get(Profession, profession_id)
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
    rows = await session.execute(
        select(Profession, func.count(User.id))
        .outerjoin(User, User.profession_id == Profession.id)
        .group_by(Profession.id)
        .order_by(func.lower(Profession.name), Profession.id)
    )
    return [to_profession(profession, count) for profession, count in rows]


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
    created = to_profession(profession, 0)
    await session.commit()
    return created


@router.put("/api/professions/{profession_id}", response_model=ProfessionOut)
async def update_profession(
    profession_id: int,
    payload: ProfessionUpdate,
    session: AsyncSession = Depends(get_session),
    current: User = Depends(require_route("professions.update")),
) -> ProfessionOut:
    profession = await _profession_or_404(session, profession_id)
    name = _clean_name(payload.name)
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
    if profession.is_active != payload.is_active:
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
    updated = to_profession(profession, await _people_count(session, profession.id))
    await session.commit()
    return updated


@router.delete("/api/professions/{profession_id}", status_code=204)
async def delete_profession(
    profession_id: int,
    session: AsyncSession = Depends(get_session),
    current: User = Depends(require_route("professions.delete")),
) -> None:
    profession = await _profession_or_404(session, profession_id)
    if await _people_count(session, profession.id):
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
    profession = await profession_for_person(session, payload.profession_id)
    ids = set(payload.user_ids)
    people = list(await session.scalars(select(User).where(User.id.in_(ids)).order_by(User.id)))
    if len(people) != len(ids):
        raise HTTPException(status_code=404, detail="Такої людини немає.")
    changed = 0
    for person in people:
        changed += await set_profession(session, person, profession, current.id)
    await session.commit()
    return ProfessionAssignOut(changed=changed)
