from __future__ import annotations

from collections.abc import Iterable
from datetime import UTC, date, datetime, time, timedelta
from urllib.parse import quote

from fastapi import APIRouter, Depends, HTTPException, Response
from sqlalchemy import func, or_, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.audit import record_audit
from app.auth import get_session, manages_admins, require_route
from app.dispatch import PRESENT
from app.forecast import note_shifts, ready_days
from app.memo import DOCX_TYPE, MemoRow, memo_docx
from app.models import (
    Absence,
    ExtraWork,
    Order,
    OrderStep,
    Part,
    Role,
    User,
    UserSchedule,
    WorkSchedule,
    WorkScheduleBreak,
    WorkScheduleVersion,
)
from app.orders import lock_dispatch
from app.pages import ADMIN_ROLE, allows
from app.presence import employed_on, employment, sync_presence
from app.professions import ADMINS_ONLY
from app.schemas import MyExtraIn
from app.settings import get_settings
from app.shopcal import (
    Calendar,
    at_minute,
    load_calendar,
    load_schedules,
    shop_now,
    to_away,
    to_shift,
    version_on,
)
from app.stepclock import credit_day, settle_clocks
from app.timesheet_schemas import (
    AbsenceIn,
    AbsenceOut,
    AbsencePatch,
    AbsenceReturnIn,
    AbsenceSaveOut,
    BreakIO,
    ExtraStatusIn,
    ExtraWorkIn,
    ExtraWorkOut,
    ExtraWorkPatch,
    MemoDefaultsOut,
    MemoIn,
    MovedStepOut,
    PersonRefOut,
    ScheduleIn,
    ScheduleOut,
    ScheduleStatusIn,
    ScheduleVersionOut,
    ShiftsOut,
    TimesheetDayOut,
    TimesheetOut,
    TimesheetPersonOut,
    UserScheduleEndIn,
    UserScheduleIn,
    UserScheduleOut,
)
from app.worktime import DAY_END, minutes_of, overlaps, subtract, time_of, total

router = APIRouter()

MAX_DAYS = 31
MAX_ABSENCE_DAYS = 366
MAX_EXTRA_ROWS = 1000
FIRST_DAY = date(2020, 1, 1)
KIND_LABEL = {
    "no_show": "Не прийшов",
    "sick": "Лікарняний",
    "vacation": "Відпустка",
    "unpaid": "Власний кошт",
    "late": "Запізнення",
}


Days = dict[int, tuple[Order, date | None]]


def bad(detail: str) -> HTTPException:
    return HTTPException(status_code=422, detail=detail)


def _day(value: date) -> str:
    return value.strftime("%d.%m.%Y")


def _hour(value: time) -> str:
    return value.strftime("%H:%M")


def person_ref(user: User) -> PersonRefOut:
    return PersonRefOut(
        id=user.id,
        surname=user.surname,
        name=user.name,
        patronymic=user.patronymic,
        profession_name=user.profession.name if user.profession is not None else None,
    )


def _title(user: User) -> str:
    return " ".join(part for part in (user.surname, user.name) if part)


async def _people(
    session: AsyncSession, ids: Iterable[int], actor: User | None = None
) -> list[User]:
    wanted = set(ids)
    people = list(
        await session.scalars(
            select(User)
            .options(selectinload(User.role), selectinload(User.profession))
            .where(User.id.in_(wanted))
            .order_by(User.surname, User.name, User.id)
        )
    )
    if len(people) != len(wanted):
        raise HTTPException(status_code=404, detail="Такої людини немає.")
    if actor is not None:
        if not manages_admins(actor) and any(row.role.code == ADMIN_ROLE for row in people):
            raise HTTPException(status_code=403, detail=ADMINS_ONLY)
        for person in people:
            if person.status != "active":
                raise bad(f"{_title(person)}: людину вимкнено.")
    return people


# --- Табель -----------------------------------------------------------------


@router.get("/api/timesheet", response_model=TimesheetOut)
async def read_timesheet(
    date_from: date,
    date_to: date,
    session: AsyncSession = Depends(get_session),
    _: User = Depends(require_route("timesheet.read")),
) -> TimesheetOut:
    if date_to < date_from:
        raise bad("Кінець періоду раніше за початок.")
    if (date_to - date_from).days >= MAX_DAYS:
        raise bad("Період має бути не довший за місяць.")
    users = list(
        await session.scalars(
            select(User)
            .options(selectinload(User.role), selectinload(User.profession), selectinload(User.section))
            .order_by(func.lower(User.surname), func.lower(User.name), User.id)
        )
    )
    calendar = await load_calendar(session, date_from, date_to)
    marks = await employment(session, users)
    days = [date_from + timedelta(days=step) for step in range((date_to - date_from).days + 1)]
    people = []
    for user in users:
        rows = []
        for day in days:
            employed = employed_on(marks[user.id], day)
            result = calendar.day(user.id, day)
            rows.append(
                TimesheetDayOut(
                    date=day,
                    employed=employed,
                    planned_minutes=result.planned if employed else 0,
                    base_minutes=result.base if employed else 0,
                    extra_minutes=result.extra if employed else 0,
                    draft_minutes=result.draft if employed else 0,
                    absence=result.kind if employed else None,  # type: ignore[arg-type]
                    whole_day=result.whole_day,
                    segments=result.segments if employed and len(days) == 1 else [],  # type: ignore[arg-type]
                )
            )
        if not any(row.employed for row in rows):
            continue
        people.append(
            TimesheetPersonOut(
                id=user.id,
                surname=user.surname,
                name=user.name,
                patronymic=user.patronymic,
                role_name=user.role.name,
                profession_id=user.profession_id,
                profession_name=user.profession.name if user.profession is not None else None,
                section_name=user.section.name if user.section is not None else None,
                status=user.status,  # type: ignore[arg-type]
                days=rows,
            )
        )
    return TimesheetOut(today=shop_now().date(), people=people)


# --- Відсутності --------------------------------------------------------------


def absence_text(row: Absence) -> str:
    text = KIND_LABEL[row.kind]
    if row.time_from is None and row.time_to is None:
        if row.date_to == row.date_from:
            return f"{text}, {_day(row.date_from)}"
        end = f" по {_day(row.date_to)}" if row.date_to is not None else ", ще не закрито"
        return f"{text} з {_day(row.date_from)}{end}"
    parts = [
        f"з {_hour(row.time_from)}" if row.time_from is not None else "",
        f"до {_hour(row.time_to)}" if row.time_to is not None else "",
    ]
    return f"{text}, {_day(row.date_from)} {' '.join(part for part in parts if part)}"


def _audit(session: AsyncSession, actor: User, user_id: int, old: str | None, new: str | None):
    if old != new:
        record_audit(
            session,
            actor_id=actor.id,
            entity_type="user",
            entity_id=user_id,
            action="updated",
            field="absence",
            old_value=old,
            new_value=new,
        )


def to_absence(row: Absence, user: User) -> AbsenceOut:
    return AbsenceOut(
        id=row.id,
        person=person_ref(user),
        kind=row.kind,  # type: ignore[arg-type]
        date_from=row.date_from,
        date_to=row.date_to,
        time_from=row.time_from,
        time_to=row.time_to,
        note=row.note,
    )


def _check_dates(kind: str, date_from: date, date_to: date | None, today: date) -> None:
    if date_to is None:
        if kind != "sick":
            raise bad("Вкажіть останній день.")
        return
    if date_to < date_from:
        raise bad("Останній день раніше за перший.")
    if (date_to - date_from).days >= MAX_ABSENCE_DAYS:
        raise bad("Відсутність має бути не довша за рік.")
    if kind == "no_show":
        if date_to != date_from:
            raise bad("«Не прийшов» записують на один день.")
        if date_from > today:
            raise bad("«Не прийшов» не можна записати наперед.")


async def _check_overlap(session: AsyncSession, row: Absence, ignore: set[int]) -> None:
    others = await session.scalars(
        select(Absence)
        .where(Absence.user_id == row.user_id)
        .where(or_(Absence.date_to.is_(None), Absence.date_to >= row.date_from))
        .where(Absence.date_from <= (row.date_to or date.max))
    )
    for other in others:
        if other.id in ignore:
            continue
        mine, theirs = to_away(row), to_away(other)
        if mine.whole_day or theirs.whole_day or overlaps(mine.interval, theirs.interval):
            raise HTTPException(
                status_code=409, detail=f"На ці дні вже є запис: {absence_text(other)}."
            )


async def _open_steps(session: AsyncSession) -> dict[int, tuple[int | None, str, str, str, str]]:
    rows = await session.execute(
        select(
            OrderStep.id,
            OrderStep.assignee_id,
            Order.number,
            Part.name,
            OrderStep.operation_name,
            OrderStep.status,
        )
        .join(Order, Order.id == OrderStep.order_id)
        .join(Part, Part.id == Order.part_id)
        .where(Order.status.in_(("in_progress", "paused")))
        .where(OrderStep.status.not_in(("done", "skipped")))
        .order_by(Order.id, OrderStep.step_no)
    )
    return {row[0]: tuple(row[1:]) for row in rows}


async def _apply(
    session: AsyncSession,
    rows: list[Absence],
    user: User,
    *,
    preview: bool,
    actor: User,
    days: Days,
    reason: str,
) -> AbsenceSaveOut:
    """Зберігає відсутність разом із передачею роботи; для перегляду — усе відкочує."""
    await session.flush()
    before = await _open_steps(session)
    await sync_presence(session)
    await session.flush()
    after = await _open_steps(session)
    names = {row.id: _title(row) for row in await session.scalars(select(User))}
    moved = []
    for step_id, (owner, number, part, operation, status) in before.items():
        now_owner = after[step_id][0] if step_id in after else owner
        if owner == user.id and now_owner != owner:
            moved.append(
                MovedStepOut(
                    order_number=number,
                    part_name=part,
                    operation_name=operation,
                    started=status == "in_progress",
                    to_name=names.get(now_owner) if now_owner is not None else None,
                )
            )
    result = AbsenceSaveOut(
        items=[to_absence(row, user) for row in rows],
        moved=moved,
        shifted=await note_shifts(session, actor, days, f"{reason}, {_title(user)}"),
    )
    if preview:
        await session.rollback()
    else:
        await session.commit()
    return result


async def _absence_or_404(
    session: AsyncSession, absence_id: int, actor: User
) -> tuple[Absence, User]:
    row = await session.get(Absence, absence_id, populate_existing=True)
    if row is None:
        raise HTTPException(status_code=404, detail="Такого запису немає.")
    [user] = await _people(session, [row.user_id])
    if not manages_admins(actor) and user.role.code == ADMIN_ROLE:
        raise HTTPException(status_code=403, detail=ADMINS_ONLY)
    return row, user


@router.get("/api/timesheet/absences", response_model=list[AbsenceOut])
async def list_absences(
    date_from: date,
    date_to: date,
    session: AsyncSession = Depends(get_session),
    _: User = Depends(require_route("timesheet.read")),
) -> list[AbsenceOut]:
    rows = await session.scalars(
        select(Absence)
        .options(selectinload(Absence.user).selectinload(User.profession))
        .where(Absence.date_from <= date_to)
        .where(or_(Absence.date_to.is_(None), Absence.date_to >= date_from))
        .order_by(Absence.date_from.desc(), Absence.id.desc())
    )
    return [to_absence(row, row.user) for row in rows]


@router.post("/api/timesheet/absences", response_model=AbsenceSaveOut)
async def create_absence(
    payload: AbsenceIn,
    preview: bool = False,
    session: AsyncSession = Depends(get_session),
    current: User = Depends(require_route("timesheet.absences")),
) -> AbsenceSaveOut:
    await lock_dispatch(session)
    days = await ready_days(session)
    [user] = await _people(session, [payload.user_id], current)
    today = shop_now().date()
    part_day = payload.work_from is not None or payload.work_to is not None
    spans: list[tuple[time | None, time | None]] = [(None, None)]
    if part_day:
        spans = await _part_spans(session, payload)
    elif payload.kind == "late":
        raise bad("Для запізнення вкажіть, з котрої людина працює.")
    _check_dates(payload.kind, payload.date_from, payload.date_to, today)
    rows = [
        Absence(
            user_id=user.id,
            kind=payload.kind,
            date_from=payload.date_from,
            date_to=payload.date_to,
            time_from=start,
            time_to=end,
            note=payload.note.strip(),
            created_by=current.id,
        )
        for start, end in spans
    ]
    for row in rows:
        await _check_overlap(session, row, set())
    session.add_all(rows)
    await session.flush()
    for row in rows:
        _audit(session, current, user.id, None, absence_text(row))
    return await _apply(
        session,
        rows,
        user,
        preview=preview,
        actor=current,
        days=days,
        reason=KIND_LABEL[rows[0].kind],
    )


async def _part_spans(
    session: AsyncSession, payload: AbsenceIn
) -> list[tuple[time | None, time | None]]:
    day = payload.date_from
    if payload.kind == "no_show":
        raise bad("«Не прийшов» — це весь день. Для частини дня оберіть іншу причину.")
    if payload.date_to != day:
        raise bad("Частину дня записують на один день.")
    if payload.work_from is None or payload.work_to is None:
        raise bad("Вкажіть початок і кінець роботи.")
    calendar = await load_calendar(session, day, day, user_ids={payload.user_id}, with_extra=False)
    shift = calendar.shift(payload.user_id, day)
    if shift is None:
        raise bad("За графіком цього дня вихідний.")
    start, end = minutes_of(payload.work_from), minutes_of(payload.work_to)
    if start >= end:
        raise bad("Кінець роботи має бути пізніше за початок.")
    if start < shift.start or end > shift.end:
        raise bad("Час роботи виходить за межі графіка.")
    spans: list[tuple[time | None, time | None]] = []
    if start > shift.start:
        spans.append((None, payload.work_from))
    if end < shift.end:
        spans.append((payload.work_to, None))
    if not spans:
        raise bad("Це повний робочий день.")
    return spans


@router.patch("/api/timesheet/absences/{absence_id}", response_model=AbsenceSaveOut)
async def update_absence(
    absence_id: int,
    payload: AbsencePatch,
    preview: bool = False,
    session: AsyncSession = Depends(get_session),
    current: User = Depends(require_route("timesheet.absences")),
) -> AbsenceSaveOut:
    await lock_dispatch(session)
    days = await ready_days(session)
    row, user = await _absence_or_404(session, absence_id, current)
    fields = payload.model_fields_set
    old = absence_text(row)
    part_day = row.time_from is not None or row.time_to is not None
    kind = payload.kind or row.kind
    if part_day and fields & {"date_from", "date_to"}:
        raise bad("Для частини дня видаліть запис і додайте новий.")
    if part_day and kind == "no_show":
        raise bad("«Не прийшов» — це весь день. Для частини дня оберіть іншу причину.")
    if not part_day and kind == "late":
        raise bad("Запізнення записують лише на частину дня.")
    row.kind = kind
    if payload.date_from is not None:
        row.date_from = payload.date_from
    if "date_to" in fields:
        row.date_to = payload.date_to
    if payload.note is not None:
        row.note = payload.note.strip()
    with session.no_autoflush:
        _check_dates(row.kind, row.date_from, row.date_to, shop_now().date())
        await _check_overlap(session, row, {row.id})
    _audit(session, current, user.id, old, absence_text(row))
    return await _apply(
        session,
        [row],
        user,
        preview=preview,
        actor=current,
        days=days,
        reason=KIND_LABEL[row.kind],
    )


async def close_absence(
    session: AsyncSession, row: Absence, actor: User, now: datetime, at: time | None = None
) -> Absence | None:
    """Людина вийшла на роботу. Повертає запис, якщо від нього щось лишилося."""
    today = now.date()
    old = absence_text(row)
    whole_day = row.time_from is None and row.time_to is None
    kept: Absence | None = row
    if row.kind == "no_show" and whole_day and at is not None:
        calendar = await load_calendar(
            session, row.date_from, row.date_from, user_ids={row.user_id}, with_extra=False
        )
        shift = calendar.shift(row.user_id, row.date_from)
        if shift is not None and minutes_of(at) >= shift.end:
            raise bad("Зміна вже закінчилась. Запишіть додатковий час.")
        if shift is None or minutes_of(at) <= shift.start:
            kept = None
        else:
            row.kind = "late"
            row.time_to = at
    elif not whole_day and at is not None:
        if row.time_to is not None and at >= row.time_to:
            raise bad("Людина вже на роботі.")
        if row.time_from is not None and at <= row.time_from:
            kept = None
        else:
            row.time_to = at
    elif row.date_from >= today or not whole_day:
        kept = None
    else:
        row.date_to = today - timedelta(days=1)
    if kept is None:
        await session.delete(row)
    _audit(session, actor, row.user_id, old, absence_text(row) if kept is not None else None)
    await session.flush()
    return kept


@router.post("/api/timesheet/absences/{absence_id}/return", response_model=AbsenceSaveOut)
async def return_to_work(
    absence_id: int,
    payload: AbsenceReturnIn,
    session: AsyncSession = Depends(get_session),
    current: User = Depends(require_route("timesheet.absences")),
) -> AbsenceSaveOut:
    await lock_dispatch(session)
    days = await ready_days(session)
    row, user = await _absence_or_404(session, absence_id, current)
    now = shop_now()
    if row.date_from > now.date() or (row.date_to is not None and row.date_to < now.date()):
        raise bad("Сьогодні ця відсутність не діє.")
    at = payload.at
    part_day = row.time_from is not None or row.time_to is not None
    if (row.kind == "no_show" or part_day) and at is None:
        at = now.time().replace(second=0, microsecond=0)
    kept = await close_absence(session, row, current, now, at)
    return await _apply(
        session,
        [kept] if kept is not None else [],
        user,
        preview=False,
        actor=current,
        days=days,
        reason="Повернення на роботу",
    )


@router.delete("/api/timesheet/absences/{absence_id}", status_code=204)
async def delete_absence(
    absence_id: int,
    session: AsyncSession = Depends(get_session),
    current: User = Depends(require_route("timesheet.absences")),
) -> None:
    await lock_dispatch(session)
    days = await ready_days(session)
    row, user = await _absence_or_404(session, absence_id, current)
    _audit(session, current, user.id, absence_text(row), None)
    await session.delete(row)
    await _apply(
        session,
        [],
        user,
        preview=False,
        actor=current,
        days=days,
        reason="Відсутність видалено",
    )


async def set_absence_now(session: AsyncSession, user: User, kind: str, actor: User) -> None:
    """Проста зміна стану з картки людини: з сьогодні й без кінцевої дати."""
    now = shop_now()
    today = now.date()
    rows = list(
        await session.scalars(
            select(Absence)
            .where(Absence.user_id == user.id)
            .where(or_(Absence.date_to.is_(None), Absence.date_to >= today))
            .order_by(Absence.date_from)
        )
    )
    current = [row for row in rows if row.date_from <= today]
    if kind != PRESENT and any(row.kind == kind and row.time_from is None and row.time_to is None for row in current):
        return
    for row in current:
        await close_absence(session, row, actor, now)
    if kind == PRESENT:
        return
    following = next((row for row in rows if row.date_from > today), None)
    row = Absence(
        user_id=user.id,
        kind=kind,
        date_from=today,
        date_to=following.date_from - timedelta(days=1) if following is not None else None,
        created_by=actor.id,
    )
    session.add(row)
    _audit(session, actor, user.id, None, absence_text(row))


# --- Додатковий час -------------------------------------------------------------


def _extra_minutes(row: ExtraWork, breaks: tuple[tuple[int, int], ...]) -> int:
    return total(subtract([(minutes_of(row.start_time), minutes_of(row.end_time))], breaks))


@router.get("/api/timesheet/extra", response_model=list[ExtraWorkOut])
async def list_extra(
    date_from: date | None = None,
    date_to: date | None = None,
    session: AsyncSession = Depends(get_session),
    _: User = Depends(require_route("timesheet.read")),
) -> list[ExtraWorkOut]:
    statement = select(ExtraWork).options(
        selectinload(ExtraWork.user).selectinload(User.profession),
        selectinload(ExtraWork.user).selectinload(User.role),
        selectinload(ExtraWork.approver),
    )
    if date_from is not None:
        statement = statement.where(ExtraWork.work_date >= date_from)
    if date_to is not None:
        statement = statement.where(ExtraWork.work_date <= date_to)
    rows = list(
        await session.scalars(
            statement.order_by(
                ExtraWork.work_date.desc(), ExtraWork.start_time, ExtraWork.end_time, ExtraWork.id
            ).limit(MAX_EXTRA_ROWS)
        )
    )
    if not rows:
        return []
    calendar = await load_calendar(
        session, rows[-1].work_date, rows[0].work_date, user_ids=set(), with_extra=False
    )
    return [
        ExtraWorkOut(
            id=row.id,
            person=person_ref(row.user),
            work_date=row.work_date,
            start_time=row.start_time,
            end_time=row.end_time,
            minutes=_extra_minutes(row, calendar.extra_breaks(row.work_date)),
            work_note=row.work_note,
            status=row.status,  # type: ignore[arg-type]
            approved_by_name=_title(row.approver) if row.approver is not None else None,
            approved_at=row.approved_at,
        )
        for row in rows
    ]


def _check_extra(
    calendar: Calendar, person: User, day: date, start: time, end: time, ignore: int | None = None
) -> None:
    """Час має бути поза графіком і не на відсутності; `ignore` — запис, який змінюють."""
    if start >= end:
        raise bad("Кінець має бути пізніше за початок.")
    span = (minutes_of(start), minutes_of(end))
    if not subtract([span], calendar.extra_breaks(day)):
        raise bad("Увесь цей час припадає на перерву.")
    shift = calendar.shift(person.id, day)
    if shift is not None and overlaps(span, (shift.start, shift.end)):
        raise bad(f"{_title(person)}: час перетинається з графіком.")
    if any(overlaps(span, to_away(row).interval) for row in calendar.away_rows(person.id, day)):
        raise bad(f"{_title(person)}: цього часу людина відсутня.")
    for row in calendar.extra[(person.id, day)]:
        if row.id != ignore and overlaps(
            span, (minutes_of(row.start_time), minutes_of(row.end_time))
        ):
            raise HTTPException(
                status_code=409,
                detail=f"{_title(person)}: додатковий час на цей день уже записано.",
            )


@router.post("/api/timesheet/extra", status_code=204)
async def create_extra(
    payload: ExtraWorkIn,
    session: AsyncSession = Depends(get_session),
    current: User = Depends(require_route("timesheet.extra")),
) -> None:
    await lock_dispatch(session)
    people = await _people(session, payload.user_ids, current)
    day = payload.work_date
    calendar = await load_calendar(session, day, day, user_ids={row.id for row in people})
    for person in people:
        _check_extra(calendar, person, day, payload.start_time, payload.end_time)
        session.add(
            ExtraWork(
                user_id=person.id,
                work_date=day,
                start_time=payload.start_time,
                end_time=payload.end_time,
                work_note=payload.notes.get(person.id, payload.work_note).strip(),
                created_by=current.id,
            )
        )
        _extra_audit(session, current, person.id, day, payload.start_time, payload.end_time, "чернетка")
    await session.commit()


@router.post("/api/me/extra", status_code=204)
async def ask_extra(
    payload: MyExtraIn,
    session: AsyncSession = Depends(get_session),
    current: User = Depends(require_route("timesheet.extra_own")),
) -> None:
    """«Працюю додатково»: чернетка на сьогодні, яку ще має погодити керівник."""
    await lock_dispatch(session)
    now = shop_now()
    day = now.date()
    start = now.time().replace(second=0, microsecond=0)
    [person] = await _people(session, [current.id])
    calendar = await load_calendar(session, day, day, user_ids={person.id})
    shift = calendar.shift(person.id, day)
    if shift is not None and shift.start <= minutes_of(start) < shift.end:
        start = time_of(shift.end)
    _check_extra(calendar, person, day, start, payload.until)
    session.add(
        ExtraWork(
            user_id=person.id,
            work_date=day,
            start_time=start,
            end_time=payload.until,
            created_by=current.id,
        )
    )
    _extra_audit(session, current, person.id, day, start, payload.until, "чернетка")
    await session.commit()


class _ExtraChange:
    """Зміна додаткового часу: переносить минулі години в операції та показує зсуви дат."""

    def __init__(self, session: AsyncSession, actor: User) -> None:
        self.session = session
        self.actor = actor
        self.days: Days = {}
        self.keys: set[tuple[int, date]] = set()
        self.before: Calendar | None = None

    async def _calendar(self) -> Calendar:
        dates = [day for _user_id, day in self.keys]
        users = {user_id for user_id, _day in self.keys}
        return await load_calendar(self.session, min(dates), max(dates), user_ids=users)

    async def begin(self, *keys: tuple[int, date]) -> None:
        self.keys = set(keys)
        self.days = await ready_days(self.session)
        self.before = await self._calendar()
        for user_id, day in self.keys:
            # Записи в пам'яті ті самі, тож день треба порахувати до того, як їх змінять.
            self.before.spans(user_id, at_minute(day, 0), at_minute(day, DAY_END))

    async def finish(self, reason: str) -> ShiftsOut:
        await self.session.flush()
        after = await self._calendar()
        for user_id, day in sorted(self.keys):
            await credit_day(self.session, user_id, day, self.before, after)
        await settle_clocks(self.session)
        shifted = await note_shifts(self.session, self.actor, self.days, reason)
        await self.session.commit()
        return ShiftsOut(shifted=shifted)


async def _extra_or_404(session: AsyncSession, extra_id: int, actor: User) -> ExtraWork:
    row = await session.get(ExtraWork, extra_id, with_for_update=True, populate_existing=True)
    if row is None:
        raise HTTPException(status_code=404, detail="Такого запису немає.")
    if row.status == "approved" and not allows(actor.role.code, "timesheet.approve"):
        raise HTTPException(
            status_code=403, detail="Погоджений час змінює лише той, хто погоджує."
        )
    return row


@router.patch("/api/timesheet/extra/{extra_id}", status_code=204)
async def update_extra(
    extra_id: int,
    payload: ExtraWorkPatch,
    session: AsyncSession = Depends(get_session),
    current: User = Depends(require_route("timesheet.extra")),
) -> None:
    await lock_dispatch(session)
    row = await _extra_or_404(session, extra_id, current)
    values = payload.model_dump(exclude_none=True)
    if not values:
        raise bad("Немає що змінити.")
    if "work_note" in values:
        values["work_note"] = values["work_note"].strip()
    [person] = await _people(session, [row.user_id], current)
    day = values.get("work_date", row.work_date)
    start = values.get("start_time", row.start_time)
    end = values.get("end_time", row.end_time)
    if (day, start, end) != (row.work_date, row.start_time, row.end_time):
        calendar = await load_calendar(session, day, day, user_ids={person.id})
        _check_extra(calendar, person, day, start, end, ignore=row.id)
    change = _ExtraChange(session, current)
    await change.begin((row.user_id, row.work_date), (row.user_id, day))
    before = _extra_text(row)
    for name, value in values.items():
        setattr(row, name, value)
    if _extra_text(row) != before:
        record_audit(
            session,
            actor_id=current.id,
            entity_type="user",
            entity_id=row.user_id,
            action="updated",
            field="extra_work",
            old_value=before,
            new_value=_extra_text(row),
        )
    await change.finish("Змінено додатковий час")


def _extra_text(row: ExtraWork) -> str:
    note = f", {row.work_note}" if row.work_note else ""
    return f"{_day(row.work_date)} {_hour(row.start_time)}–{_hour(row.end_time)}{note}"


def _extra_audit(
    session: AsyncSession, actor: User, user_id: int, day: date, start: time, end: time, state: str
) -> None:
    record_audit(
        session,
        actor_id=actor.id,
        entity_type="user",
        entity_id=user_id,
        action="updated",
        field="extra_work",
        new_value=f"{_day(day)} {_hour(start)}–{_hour(end)}, {state}",
    )


@router.put("/api/timesheet/extra/status", response_model=ShiftsOut)
async def set_extra_status(
    payload: ExtraStatusIn,
    session: AsyncSession = Depends(get_session),
    current: User = Depends(require_route("timesheet.approve")),
) -> ShiftsOut:
    await lock_dispatch(session)
    ids = set(payload.ids)
    rows = list(
        await session.scalars(
            select(ExtraWork).where(ExtraWork.id.in_(ids)).order_by(ExtraWork.id).with_for_update()
        )
    )
    if len(rows) != len(ids):
        raise HTTPException(status_code=404, detail="Такого запису немає.")
    approved = payload.status == "approved"
    change = _ExtraChange(session, current)
    await change.begin(*((row.user_id, row.work_date) for row in rows))
    for row in rows:
        if row.status == payload.status:
            continue
        row.status = payload.status
        row.approved_by = current.id if approved else None
        row.approved_at = datetime.now(UTC) if approved else None
        _extra_audit(
            session,
            current,
            row.user_id,
            row.work_date,
            row.start_time,
            row.end_time,
            "погоджено" if approved else "повернуто в чернетки",
        )
    return await change.finish(
        "Погоджено додатковий час" if approved else "Додатковий час не погоджено"
    )


@router.delete("/api/timesheet/extra/{extra_id}", status_code=204)
async def delete_extra(
    extra_id: int,
    session: AsyncSession = Depends(get_session),
    current: User = Depends(require_route("timesheet.extra")),
) -> None:
    await lock_dispatch(session)
    row = await _extra_or_404(session, extra_id, current)
    _extra_audit(
        session, current, row.user_id, row.work_date, row.start_time, row.end_time, "видалено"
    )
    change = _ExtraChange(session, current)
    await change.begin((row.user_id, row.work_date))
    await session.delete(row)
    await change.finish("Видалено додатковий час")


# --- Службова записка -------------------------------------------------------------


@router.get("/api/timesheet/memo/defaults", response_model=MemoDefaultsOut)
async def memo_defaults(
    session: AsyncSession = Depends(get_session),
    _: User = Depends(require_route("timesheet.extra")),
) -> MemoDefaultsOut:
    chief = await session.scalar(
        select(User)
        .join(Role, Role.id == User.role_id)
        .where(Role.code == "manager", User.status == "active")
        .order_by(User.id)
        .limit(1)
    )
    name = ""
    if chief is not None:
        name = " ".join(part for part in (chief.name, chief.surname.upper()) if part)
    return MemoDefaultsOut(
        addressee=[line.strip() for line in get_settings().memo_addressee.split("|") if line.strip()],
        signer_position="Начальник МЦ",
        signer_name=name,
    )


@router.post("/api/timesheet/memo", response_class=Response)
async def make_memo(
    payload: MemoIn,
    session: AsyncSession = Depends(get_session),
    _: User = Depends(require_route("timesheet.extra")),
) -> Response:
    ids = set(payload.extra_ids)
    rows = list(
        await session.scalars(
            select(ExtraWork)
            .join(User, User.id == ExtraWork.user_id)
            .options(
                selectinload(ExtraWork.user).selectinload(User.profession),
                selectinload(ExtraWork.user).selectinload(User.role),
            )
            .where(ExtraWork.id.in_(ids))
            .order_by(func.lower(User.surname), func.lower(User.name), ExtraWork.id)
        )
    )
    if len(rows) != len(ids):
        raise HTTPException(status_code=404, detail="Такого запису немає. Оновіть сторінку.")
    if len({(row.work_date, row.start_time, row.end_time) for row in rows}) != 1:
        raise bad("Службова має бути на один день і один час.")
    first = rows[0]
    content = memo_docx(
        addressee=[line.strip() for line in payload.addressee if line.strip()],
        memo_date=payload.memo_date,
        work_date=first.work_date,
        start=first.start_time,
        end=first.end_time,
        people=[
            MemoRow(
                " ".join(
                    part for part in (row.user.surname, row.user.name, row.user.patronymic) if part
                ),
                row.user.profession.name if row.user.profession is not None else row.user.role.name,
                row.work_note,
            )
            for row in rows
        ],
        signer_position=payload.signer_position.strip(),
        signer_name=payload.signer_name.strip(),
    )
    name = f"Службова {_day(first.work_date)} до {first.end_time:%H-%M}.docx"
    return Response(
        content,
        media_type=DOCX_TYPE,
        headers={"Content-Disposition": f"attachment; filename*=UTF-8''{quote(name)}"},
    )


# --- Графіки --------------------------------------------------------------------


def _to_version(version: WorkScheduleVersion) -> ScheduleVersionOut:
    shift = to_shift(version)
    return ScheduleVersionOut(
        valid_from=version.valid_from,
        start_time=version.start_time,
        end_time=version.end_time,
        breaks=[BreakIO(start_time=row.start_time, end_time=row.end_time) for row in version.breaks],
        minutes=total(subtract([(shift.start, shift.end)], shift.breaks)),
    )


def _to_schedule(schedule: WorkSchedule, today: date) -> ScheduleOut:
    current = version_on(schedule, today) or schedule.versions[0]
    return ScheduleOut(
        id=schedule.id,
        name=schedule.name,
        is_default=schedule.is_default,
        is_active=schedule.is_active,
        current=_to_version(current),
        upcoming=[_to_version(row) for row in schedule.versions if row.valid_from > today],
    )


def _check_schedule(payload: ScheduleIn) -> list[WorkScheduleBreak]:
    if payload.start_time >= payload.end_time:
        raise bad("Кінець роботи має бути пізніше за початок.")
    rows = sorted(payload.breaks, key=lambda row: row.start_time)
    last = payload.start_time
    for row in rows:
        if row.start_time >= row.end_time:
            raise bad("Кінець перерви має бути пізніше за початок.")
        if row.start_time < last or row.end_time > payload.end_time:
            raise bad("Перерви мають бути в межах графіка й не перетинатися.")
        last = row.end_time
    worked = minutes_of(payload.end_time) - minutes_of(payload.start_time)
    if worked <= sum(minutes_of(row.end_time) - minutes_of(row.start_time) for row in rows):
        raise bad("Перерви займають увесь робочий час.")
    return [WorkScheduleBreak(start_time=row.start_time, end_time=row.end_time) for row in rows]


async def _schedule_or_404(session: AsyncSession, schedule_id: int) -> WorkSchedule:
    schedule = next((row for row in await load_schedules(session) if row.id == schedule_id), None)
    if schedule is None:
        raise HTTPException(status_code=404, detail="Такого графіка немає.")
    return schedule


async def _save_schedule(
    session: AsyncSession,
    schedule_id: int | None,
    actor: User | None = None,
    days: Days | None = None,
) -> ScheduleOut:
    try:
        await session.flush()
    except IntegrityError:
        await session.rollback()
        raise HTTPException(status_code=409, detail="Графік із такою назвою вже є.") from None
    # Новий час зміни може змінити, хто зараз на місці.
    await sync_presence(session)
    if actor is not None and days is not None:
        await note_shifts(session, actor, days, "Змінено час графіка")
    await session.commit()
    return _to_schedule(await _schedule_or_404(session, schedule_id), shop_now().date())


def _clean_name(value: str) -> str:
    name = " ".join(value.split())
    if not name:
        raise bad("Вкажіть назву.")
    return name


@router.get("/api/timesheet/schedules", response_model=list[ScheduleOut])
async def list_schedules(
    session: AsyncSession = Depends(get_session),
    _: User = Depends(require_route("timesheet.read")),
) -> list[ScheduleOut]:
    today = shop_now().date()
    return [_to_schedule(row, today) for row in await load_schedules(session)]


@router.post("/api/timesheet/schedules", response_model=ScheduleOut, status_code=201)
async def create_schedule(
    payload: ScheduleIn,
    session: AsyncSession = Depends(get_session),
    current: User = Depends(require_route("timesheet.schedules")),
) -> ScheduleOut:
    await lock_dispatch(session)
    schedule = WorkSchedule(
        name=_clean_name(payload.name),
        versions=[
            WorkScheduleVersion(
                # За новим графіком ще ніхто не працював, тож діє з самого початку.
                valid_from=FIRST_DAY,
                start_time=payload.start_time,
                end_time=payload.end_time,
                breaks=_check_schedule(payload),
            )
        ],
    )
    session.add(schedule)
    try:
        await session.flush()
    except IntegrityError:
        await session.rollback()
        raise HTTPException(status_code=409, detail="Графік із такою назвою вже є.") from None
    _schedule_audit(session, current, schedule.id, "created", None, _schedule_text(payload))
    return await _save_schedule(session, schedule.id)


def _schedule_text(row: ScheduleIn | WorkScheduleVersion) -> str:
    return f"{_hour(row.start_time)}–{_hour(row.end_time)}"


def _schedule_audit(
    session: AsyncSession, actor: User, schedule_id: int, action: str, old: str | None, new: str
) -> None:
    record_audit(
        session,
        actor_id=actor.id,
        entity_type="schedule",
        entity_id=schedule_id,
        action=action,
        old_value=old,
        new_value=new,
    )


@router.put("/api/timesheet/schedules/{schedule_id}", response_model=ScheduleOut)
async def update_schedule(
    schedule_id: int,
    payload: ScheduleIn,
    session: AsyncSession = Depends(get_session),
    current: User = Depends(require_route("timesheet.schedules")),
) -> ScheduleOut:
    await lock_dispatch(session)
    days = await ready_days(session)
    schedule = await _schedule_or_404(session, schedule_id)
    breaks = _check_schedule(payload)
    today = shop_now().date()
    valid_from = payload.valid_from or today
    old = version_on(schedule, valid_from) or schedule.versions[0]
    same = (
        old.start_time == payload.start_time
        and old.end_time == payload.end_time
        and [(row.start_time, row.end_time) for row in old.breaks]
        == [(row.start_time, row.end_time) for row in breaks]
    )
    schedule.name = _clean_name(payload.name)
    schedule.updated_at = datetime.now(UTC)
    if not same:
        if valid_from < today:
            raise bad("Новий час може діяти з сьогодні або пізніше, минулі дні не перераховуються.")
        previous = _schedule_text(old)
        if old.valid_from == valid_from:
            old.start_time, old.end_time = payload.start_time, payload.end_time
            old.breaks = breaks
        else:
            schedule.versions.append(
                WorkScheduleVersion(
                    valid_from=valid_from,
                    start_time=payload.start_time,
                    end_time=payload.end_time,
                    breaks=breaks,
                )
            )
        _schedule_audit(
            session,
            current,
            schedule.id,
            "updated",
            previous,
            f"{_schedule_text(payload)} з {_day(valid_from)}",
        )
    return await _save_schedule(session, schedule.id, current, days)


@router.put("/api/timesheet/schedules/{schedule_id}/status", response_model=ScheduleOut)
async def set_schedule_status(
    schedule_id: int,
    payload: ScheduleStatusIn,
    session: AsyncSession = Depends(get_session),
    current: User = Depends(require_route("timesheet.schedules")),
) -> ScheduleOut:
    await lock_dispatch(session)
    schedule = await _schedule_or_404(session, schedule_id)
    if schedule.is_default and not payload.is_active:
        raise bad("Основний графік вимкнути не можна.")
    if schedule.is_active != payload.is_active:
        schedule.is_active = payload.is_active
        state = "увімкнено" if payload.is_active else "вимкнено"
        _schedule_audit(session, current, schedule.id, "updated", None, state)
    return await _save_schedule(session, schedule.id)


@router.get("/api/timesheet/assignments", response_model=list[UserScheduleOut])
async def list_assignments(
    session: AsyncSession = Depends(get_session),
    _: User = Depends(require_route("timesheet.read")),
) -> list[UserScheduleOut]:
    rows = await session.scalars(
        select(UserSchedule)
        .options(
            selectinload(UserSchedule.user).selectinload(User.profession),
            selectinload(UserSchedule.schedule),
        )
        .order_by(UserSchedule.date_from.desc(), UserSchedule.id.desc())
    )
    return [
        UserScheduleOut(
            id=row.id,
            person=person_ref(row.user),
            schedule_id=row.schedule_id,
            schedule_name=row.schedule.name,
            date_from=row.date_from,
            date_to=row.date_to,
        )
        for row in rows
    ]


@router.post("/api/timesheet/assignments", status_code=204)
async def assign_schedule(
    payload: UserScheduleIn,
    session: AsyncSession = Depends(get_session),
    current: User = Depends(require_route("timesheet.schedules")),
) -> None:
    await lock_dispatch(session)
    days = await ready_days(session)
    if payload.date_to is not None and payload.date_to < payload.date_from:
        raise bad("Останній день раніше за перший.")
    schedule = await _schedule_or_404(session, payload.schedule_id)
    if not schedule.is_active or schedule.is_default:
        raise bad("Оберіть графік зі списку. Основний діє й без призначення.")
    for person in await _people(session, payload.user_ids, current):
        busy = await session.scalar(
            select(UserSchedule)
            .where(UserSchedule.user_id == person.id)
            .where(UserSchedule.date_from <= (payload.date_to or date.max))
            .where(or_(UserSchedule.date_to.is_(None), UserSchedule.date_to >= payload.date_from))
            .limit(1)
        )
        if busy is not None:
            raise HTTPException(
                status_code=409, detail=f"{_title(person)}: на ці дні вже призначено графік."
            )
        session.add(
            UserSchedule(
                user_id=person.id,
                schedule_id=schedule.id,
                date_from=payload.date_from,
                date_to=payload.date_to,
            )
        )
        _assignment_audit(session, current, person.id, None, schedule.name, payload)
    await session.flush()
    await sync_presence(session)
    await note_shifts(session, current, days, "Змінено графік людини")
    await session.commit()


def _assignment_audit(
    session: AsyncSession,
    actor: User,
    user_id: int,
    old: str | None,
    name: str | None,
    row: UserScheduleIn | UserSchedule,
) -> None:
    new = None
    if name is not None:
        end = f" по {_day(row.date_to)}" if row.date_to is not None else ""
        new = f"{name} з {_day(row.date_from)}{end}"
    record_audit(
        session,
        actor_id=actor.id,
        entity_type="user",
        entity_id=user_id,
        action="updated",
        field="schedule",
        old_value=old,
        new_value=new,
    )


async def _assignment_or_404(session: AsyncSession, assignment_id: int) -> UserSchedule:
    row = await session.scalar(
        select(UserSchedule)
        .options(selectinload(UserSchedule.schedule))
        .where(UserSchedule.id == assignment_id)
    )
    if row is None:
        raise HTTPException(status_code=404, detail="Такого запису немає.")
    return row


@router.patch("/api/timesheet/assignments/{assignment_id}", status_code=204)
async def end_assignment(
    assignment_id: int,
    payload: UserScheduleEndIn,
    session: AsyncSession = Depends(get_session),
    current: User = Depends(require_route("timesheet.schedules")),
) -> None:
    await lock_dispatch(session)
    days = await ready_days(session)
    row = await _assignment_or_404(session, assignment_id)
    if payload.date_to < row.date_from:
        raise bad("Останній день раніше за перший.")
    if row.date_to is not None and payload.date_to > row.date_to:
        raise bad("Подовжити можна лише новим призначенням.")
    row.date_to = payload.date_to
    _assignment_audit(session, current, row.user_id, None, row.schedule.name, row)
    await session.flush()
    await sync_presence(session)
    await note_shifts(session, current, days, "Змінено графік людини")
    await session.commit()


@router.delete("/api/timesheet/assignments/{assignment_id}", status_code=204)
async def delete_assignment(
    assignment_id: int,
    session: AsyncSession = Depends(get_session),
    current: User = Depends(require_route("timesheet.schedules")),
) -> None:
    await lock_dispatch(session)
    days = await ready_days(session)
    row = await _assignment_or_404(session, assignment_id)
    _assignment_audit(session, current, row.user_id, row.schedule.name, None, row)
    await session.delete(row)
    await session.flush()
    await sync_presence(session)
    await note_shifts(session, current, days, "Змінено графік людини")
    await session.commit()
