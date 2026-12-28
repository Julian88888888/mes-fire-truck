from collections.abc import Iterable
from datetime import UTC, datetime

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import delete, func, insert, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.audit import record_audit
from app.auth import get_session, manages_admins, require_route
from app.models import Section, SectionMaster, User
from app.pages import ADMIN_ROLE, MASTER_ROLES
from app.professions import ADMINS_ONLY
from app.schemas import (
    SectionAssignIn,
    SectionAssignOut,
    SectionCreate,
    SectionMasterOut,
    SectionOut,
    SectionUpdate,
)

router = APIRouter()

NAME_TAKEN = "Така дільниця вже є."
PICK_SECTION = "Оберіть дільницю зі списку."
MASTER_LEADS = "Майстер керує дільницями: вкажіть їх у його картці."
NOT_MASTER = "Керувати дільницею може лише майстер."


def _clean_name(value: str) -> str:
    name = " ".join(value.split())
    if not name:
        raise HTTPException(status_code=422, detail="Вкажіть назву.")
    return name[0].upper() + name[1:]


async def section_for_person(
    session: AsyncSession, section_id: int | None, current_id: int | None = None
) -> Section | None:
    """Вимкнену дільницю лишаємо тому, хто вже на ній, але нікого на неї не ставимо.

    FOR KEY SHARE тримає рядок до кінця транзакції, як і для професії.
    """
    if section_id is None:
        return None
    section = await session.get(
        Section, section_id, with_for_update={"read": True, "key_share": True}
    )
    if section is None or (not section.is_active and section.id != current_id):
        raise HTTPException(status_code=422, detail=PICK_SECTION)
    return section


async def set_section(
    session: AsyncSession, user: User, section: Section | None, actor_id: int
) -> bool:
    next_id = section.id if section is not None else None
    if user.section_id == next_id:
        return False
    old_name = await session.scalar(select(Section.name).where(Section.id == user.section_id))
    record_audit(
        session,
        actor_id=actor_id,
        entity_type="user",
        entity_id=user.id,
        action="updated",
        field="section",
        old_value=old_name,
        new_value=section.name if section is not None else None,
    )
    user.section_id = next_id
    return True


async def _led(session: AsyncSession, user_id: int) -> dict[int, str]:
    rows = await session.execute(
        select(Section.id, Section.name)
        .join(SectionMaster, SectionMaster.section_id == Section.id)
        .where(SectionMaster.user_id == user_id)
        .order_by(func.lower(Section.name), Section.id)
    )
    return {section_id: name for section_id, name in rows}


def _audit_led(
    session: AsyncSession, actor_id: int, user_id: int, before: dict[int, str], after: dict[int, str]
) -> None:
    record_audit(
        session,
        actor_id=actor_id,
        entity_type="user",
        entity_id=user_id,
        action="updated",
        field="led_sections",
        old_value=", ".join(before.values()) or None,
        new_value=", ".join(after.values()) or None,
    )


async def set_led_sections(
    session: AsyncSession, user_id: int, section_ids: Iterable[int], actor_id: int
) -> None:
    """Рядок людини вже має бути заблоковано або щойно створено."""
    wanted = set(section_ids)
    # Блокуємо дільниці до читання зв’язків: сторінка «Дільниці» бере їх FOR UPDATE.
    found = {
        section.id: section
        for section in await session.scalars(
            select(Section)
            .where(Section.id.in_(wanted))
            .order_by(Section.id)
            .with_for_update(read=True, key_share=True)
            .execution_options(populate_existing=True)
        )
    }
    before = await _led(session, user_id)
    added = wanted - before.keys()
    if wanted - found.keys() or any(not found[section_id].is_active for section_id in added):
        raise HTTPException(status_code=422, detail=PICK_SECTION)
    removed = before.keys() - wanted
    if not added and not removed:
        return
    if removed:
        await session.execute(
            delete(SectionMaster).where(
                SectionMaster.user_id == user_id, SectionMaster.section_id.in_(removed)
            )
        )
    if added:
        await session.execute(
            insert(SectionMaster),
            [{"section_id": section_id, "user_id": user_id} for section_id in sorted(added)],
        )
    _audit_led(session, actor_id, user_id, before, await _led(session, user_id))


async def _masters(session: AsyncSession, section_id: int | None = None) -> dict[int, list[User]]:
    query = (
        select(SectionMaster.section_id, User)
        .join(User, User.id == SectionMaster.user_id)
        .order_by(func.lower(User.surname), User.id)
    )
    if section_id is not None:
        query = query.where(SectionMaster.section_id == section_id)
    result: dict[int, list[User]] = {}
    for key, user in await session.execute(query):
        result.setdefault(key, []).append(user)
    return result


async def _people_count(session: AsyncSession, section_id: int) -> int:
    count = await session.scalar(
        select(func.count()).select_from(User).where(User.section_id == section_id)
    )
    return count or 0


def to_section(section: Section, people_count: int, masters: list[User]) -> SectionOut:
    return SectionOut(
        id=section.id,
        name=section.name,
        is_active=section.is_active,
        people_count=people_count,
        masters=[
            SectionMasterOut(
                id=user.id,
                name=" ".join(filter(None, (user.surname, user.name, user.patronymic))),
                status=user.status,
            )
            for user in masters
        ],
    )


async def _section_or_404(session: AsyncSession, section_id: int) -> Section:
    section = await session.get(Section, section_id, with_for_update=True)
    if section is None:
        raise HTTPException(status_code=404, detail="Такої дільниці немає.")
    return section


async def _set_masters(
    session: AsyncSession, section: Section, people: dict[int, User], actor_id: int
) -> None:
    current = {user.id for user in (await _masters(session, section.id)).get(section.id, [])}
    added = people.keys() - current
    for user_id in added:
        user = people[user_id]
        if user.role.code not in MASTER_ROLES or user.status != "active":
            raise HTTPException(status_code=422, detail=NOT_MASTER)
    changed = sorted(added | (current - people.keys()))
    before = {user_id: await _led(session, user_id) for user_id in changed}
    for user_id in changed:
        if user_id in added:
            await session.execute(
                insert(SectionMaster).values(section_id=section.id, user_id=user_id)
            )
        else:
            await session.execute(
                delete(SectionMaster).where(
                    SectionMaster.section_id == section.id, SectionMaster.user_id == user_id
                )
            )
        _audit_led(session, actor_id, user_id, before[user_id], await _led(session, user_id))


@router.get("/api/sections", response_model=list[SectionOut])
async def list_sections(
    session: AsyncSession = Depends(get_session),
    _: User = Depends(require_route("sections.list")),
) -> list[SectionOut]:
    rows = await session.execute(
        select(Section, func.count(User.id))
        .outerjoin(User, User.section_id == Section.id)
        .group_by(Section.id)
        .order_by(func.lower(Section.name), Section.id)
    )
    counted = [(section, count) for section, count in rows]
    masters = await _masters(session)
    return [to_section(section, count, masters.get(section.id, [])) for section, count in counted]


async def _lock_people(session: AsyncSession, ids: set[int]) -> dict[int, User]:
    people = await session.scalars(
        select(User)
        .options(selectinload(User.role))
        .where(User.id.in_(ids))
        .order_by(User.id)
        .with_for_update(key_share=True)
        .execution_options(populate_existing=True)
    )
    found = {user.id: user for user in people}
    if len(found) != len(ids):
        raise HTTPException(status_code=404, detail="Такої людини немає.")
    return found


async def _flush_name(session: AsyncSession) -> None:
    try:
        await session.flush()
    except IntegrityError:
        await session.rollback()
        raise HTTPException(status_code=409, detail=NAME_TAKEN) from None


async def _saved(session: AsyncSession, section: Section) -> SectionOut:
    masters = (await _masters(session, section.id)).get(section.id, [])
    return to_section(section, await _people_count(session, section.id), masters)


@router.post("/api/sections", response_model=SectionOut, status_code=201)
async def create_section(
    payload: SectionCreate,
    session: AsyncSession = Depends(get_session),
    current: User = Depends(require_route("sections.create")),
) -> SectionOut:
    actor_id = current.id
    people = await _lock_people(session, set(payload.master_ids))
    section = Section(name=_clean_name(payload.name), is_active=True)
    session.add(section)
    await _flush_name(session)
    record_audit(
        session,
        actor_id=actor_id,
        entity_type="section",
        entity_id=section.id,
        action="created",
        new_value=section.name,
    )
    await _set_masters(session, section, people, actor_id)
    created = await _saved(session, section)
    await session.commit()
    return created


@router.put("/api/sections/{section_id}", response_model=SectionOut)
async def update_section(
    section_id: int,
    payload: SectionUpdate,
    session: AsyncSession = Depends(get_session),
    current: User = Depends(require_route("sections.update")),
) -> SectionOut:
    fields = payload.model_fields_set
    if not fields or any(getattr(payload, field) is None for field in fields):
        raise HTTPException(status_code=422, detail="Вкажіть назву, майстрів або стан.")
    # Людей блокуємо раніше за дільницю, у тому ж порядку, що й картка людини.
    people = await _lock_people(session, set(payload.master_ids or []))
    section = await _section_or_404(session, section_id)
    name = section.name if payload.name is None else _clean_name(payload.name)
    if section.name != name:
        record_audit(
            session,
            actor_id=current.id,
            entity_type="section",
            entity_id=section.id,
            action="updated",
            field="name",
            old_value=section.name,
            new_value=name,
        )
        section.name = name
    if payload.is_active is not None and section.is_active != payload.is_active:
        record_audit(
            session,
            actor_id=current.id,
            entity_type="section",
            entity_id=section.id,
            action="updated",
            field="status",
            old_value="активна" if section.is_active else "вимкнена",
            new_value="активна" if payload.is_active else "вимкнена",
        )
        section.is_active = payload.is_active
    section.updated_at = datetime.now(UTC)
    await _flush_name(session)
    if payload.master_ids is not None:
        await _set_masters(session, section, people, current.id)
    updated = await _saved(session, section)
    await session.commit()
    return updated


@router.delete("/api/sections/{section_id}", status_code=204)
async def delete_section(
    section_id: int,
    session: AsyncSession = Depends(get_session),
    current: User = Depends(require_route("sections.delete")),
) -> None:
    section = await _section_or_404(session, section_id)
    if await _people_count(session, section.id) or await _masters(session, section.id):
        raise HTTPException(
            status_code=409, detail="На дільниці є люди або майстри. Її можна лише вимкнути."
        )
    record_audit(
        session,
        actor_id=current.id,
        entity_type="section",
        entity_id=section.id,
        action="deleted",
        old_value=section.name,
    )
    await session.delete(section)
    await session.commit()


@router.put("/api/users/section", response_model=SectionAssignOut)
async def assign_section(
    payload: SectionAssignIn,
    session: AsyncSession = Depends(get_session),
    current: User = Depends(require_route("users.update")),
) -> SectionAssignOut:
    can_manage_admins = manages_admins(current)
    people = await _lock_people(session, set(payload.user_ids))
    codes = {person.role.code for person in people.values()}
    if not can_manage_admins and ADMIN_ROLE in codes:
        raise HTTPException(status_code=403, detail=ADMINS_ONLY)
    if codes & MASTER_ROLES:
        raise HTTPException(status_code=422, detail=MASTER_LEADS)
    section = await section_for_person(session, payload.section_id)
    changed = 0
    for person in people.values():
        changed += await set_section(session, person, section, current.id)
    await session.commit()
    return SectionAssignOut(changed=changed)
