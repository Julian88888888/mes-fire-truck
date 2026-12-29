"""Календар цеху: графіки, відсутності й додатковий час кожної людини з бази."""

from __future__ import annotations

from collections import defaultdict
from dataclasses import dataclass, field
from datetime import UTC, date, datetime, time, timedelta

from sqlalchemy import or_, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app import clock
from app.clock import SHOP_TZ
from app.dispatch import PRESENT
from app.models import (
    Absence,
    ExtraWork,
    UserSchedule,
    WorkSchedule,
    WorkScheduleVersion,
)
from app.worktime import (
    DAY_END,
    Away,
    DayTime,
    Interval,
    Shift,
    day_time,
    is_workday,
    merge,
    minutes_of,
    part_state,
    subtract,
)

LOOK_BACK_DAYS = 14


# Наскільки наперед шукати робочий час: далі графік і відпустки вже не показові.
AHEAD_DAYS = 120
Span = tuple[datetime, datetime, str]


def at_minute(day: date, minute: int) -> datetime:
    """Момент за годинником цеху; хвилина 1440 — північ наступного дня."""
    extra, minute = divmod(minute, DAY_END)
    local = datetime.combine(day + timedelta(days=extra), time(minute // 60, minute % 60), SHOP_TZ)
    return local.astimezone(UTC)


def shop_day(moment: datetime) -> date:
    return moment.astimezone(SHOP_TZ).date()


def shop_now() -> datetime:
    return clock.now().astimezone(SHOP_TZ)


def to_shift(version: WorkScheduleVersion) -> Shift:
    return Shift(
        minutes_of(version.start_time),
        minutes_of(version.end_time),
        tuple((minutes_of(row.start_time), minutes_of(row.end_time)) for row in version.breaks),
    )


def version_on(schedule: WorkSchedule, day: date) -> WorkScheduleVersion | None:
    fitting = [row for row in schedule.versions if row.valid_from <= day]
    return max(fitting, key=lambda row: row.valid_from) if fitting else None


def to_away(row: Absence) -> Away:
    return Away(
        row.kind,
        None if row.time_from is None else minutes_of(row.time_from),
        None if row.time_to is None else minutes_of(row.time_to),
    )


async def load_schedules(session: AsyncSession) -> list[WorkSchedule]:
    return list(
        await session.scalars(
            select(WorkSchedule)
            .options(selectinload(WorkSchedule.versions).selectinload(WorkScheduleVersion.breaks))
            .order_by(WorkSchedule.is_default.desc(), WorkSchedule.name)
            .execution_options(populate_existing=True)
        )
    )


@dataclass
class Calendar:
    schedules: dict[int, WorkSchedule]
    default: WorkSchedule
    # Далі цього дня відсутності не завантажено.
    last: date = date.max
    assigned: dict[int, list[UserSchedule]] = field(default_factory=lambda: defaultdict(list))
    absences: dict[int, list[Absence]] = field(default_factory=lambda: defaultdict(list))
    extra: dict[tuple[int, date], list[ExtraWork]] = field(
        default_factory=lambda: defaultdict(list)
    )
    _spans: dict[tuple[int | None, date], list[Span]] = field(default_factory=dict)

    def shift(self, user_id: int | None, day: date) -> Shift | None:
        if not is_workday(day):
            return None
        schedule = self.default
        for row in self.assigned[user_id]:
            if row.date_from <= day and (row.date_to is None or day <= row.date_to):
                schedule = self.schedules[row.schedule_id]
        version = version_on(schedule, day)
        return None if version is None else to_shift(version)

    def extra_breaks(self, day: date) -> tuple[Interval, ...]:
        """Додатковий час, зокрема субота, має перерви основного графіка."""
        version = version_on(self.default, day)
        return () if version is None else to_shift(version).breaks

    def away_rows(self, user_id: int | None, day: date) -> list[Absence]:
        return [
            row
            for row in self.absences[user_id]
            if row.date_from <= day and (row.date_to is None or day <= row.date_to)
        ]

    def day(self, user_id: int | None, day: date) -> DayTime:
        extra = self.extra[(user_id, day)]
        spans = {
            status: [
                (minutes_of(row.start_time), minutes_of(row.end_time))
                for row in extra
                if row.status == status
            ]
            for status in ("approved", "draft")
        }
        return day_time(
            self.shift(user_id, day),
            self.extra_breaks(day),
            [to_away(row) for row in self.away_rows(user_id, day)],
            spans["approved"],
            spans["draft"],
        )

    def day_spans(self, user_id: int | None, day: date) -> list[Span]:
        """Уся доба без пропусків: work, break, away, draft або off. Без людини — графік цеху."""
        shift = self.shift(user_id, day)
        kinds = {"base": "work", "extra": "work"}
        known = [
            (start, end, kinds.get(name, name))
            for start, end, name in self.day(user_id, day).segments
        ]
        breaks: list[Interval] = list(shift.breaks) if shift else []
        for row in self.extra[(user_id, day)]:
            if row.status != "approved":
                continue
            span = (minutes_of(row.start_time), minutes_of(row.end_time))
            for start, end in self.extra_breaks(day):
                if span[0] < end and start < span[1]:
                    breaks.append((max(start, span[0]), min(end, span[1])))
        for start, end in subtract(merge(breaks), [row[:2] for row in known]):
            known.append((start, end, "break"))
        off = subtract([(0, DAY_END)], [row[:2] for row in known])
        known.extend((start, end, "off") for start, end in off)
        return [(at_minute(day, a), at_minute(day, b), kind) for a, b, kind in sorted(known)]

    def spans(self, user_id: int | None, start: datetime, end: datetime) -> list[Span]:
        result: list[Span] = []
        day = shop_day(start)
        while at_minute(day, 0) < end:
            if (user_id, day) not in self._spans:
                self._spans[(user_id, day)] = self.day_spans(user_id, day)
            for left, right, kind in self._spans[(user_id, day)]:
                left, right = max(left, start), min(right, end)
                if left >= right:
                    continue
                if result and result[-1][2] == kind:
                    result[-1] = (result[-1][0], right, kind)
                else:
                    result.append((left, right, kind))
            day += timedelta(days=1)
        return result

    def work_seconds(self, user_id: int | None, start: datetime, end: datetime) -> int:
        return int(
            sum(
                (right - left).total_seconds()
                for left, right, kind in self.spans(user_id, start, end)
                if kind == "work"
            )
        )

    def kind_at(self, user_id: int | None, moment: datetime) -> str:
        return self.spans(user_id, moment, moment + timedelta(seconds=1))[0][2]

    def add_work(self, user_id: int | None, start: datetime, seconds: float) -> datetime | None:
        """Коли людина відпрацює стільки секунд; None — надто далеко."""
        day = shop_day(start)
        left_over = seconds
        for _ in range(AHEAD_DAYS):
            if day > self.last:
                return None
            for left, right, kind in self.spans(
                user_id, max(start, at_minute(day, 0)), at_minute(day, DAY_END)
            ):
                if kind != "work":
                    continue
                length = (right - left).total_seconds()
                if left_over < length:
                    return left + timedelta(seconds=left_over)
                if left_over == length and seconds > 0:
                    return right
                left_over -= length
            day += timedelta(days=1)
        return None

    def next_work(self, user_id: int | None, moment: datetime) -> datetime | None:
        """Найближчий робочий момент, зокрема зараз."""
        return self.add_work(user_id, moment, 0)

    def extra_starts(self, user_id: int, day: date) -> list[int]:
        rows = self.extra.get((user_id, day), [])
        return [minutes_of(row.start_time) for row in rows if row.status == "approved"]

    def state(self, user_id: int, now: datetime) -> tuple[str, Absence | None]:
        """Стан зараз і запис, через який людини немає."""
        today = now.date()
        minute = now.hour * 60 + now.minute
        for row in self.away_rows(user_id, today):
            state = part_state([to_away(row)], minute)
            if state is not None:
                return state, row
        # Хто пішов раніше, повертається до роботи з початком наступної зміни, а не опівночі.
        shift = self.shift(user_id, today)
        if shift is not None and minute >= shift.start:
            return PRESENT, None
        # Погоджений додатковий час у вихідний — теж робота, на яку людина повертається.
        if any(start <= minute for start in self.extra_starts(user_id, today)):
            return PRESENT, None
        for back in range(1, LOOK_BACK_DAYS):
            day = today - timedelta(days=back)
            for row in self.away_rows(user_id, day):
                if row.time_from is not None and row.time_to is None:
                    return "left", row
            if self.shift(user_id, day) is not None or self.extra_starts(user_id, day):
                break
        return PRESENT, None


async def load_calendar(
    session: AsyncSession,
    date_from: date,
    date_to: date,
    *,
    user_ids: set[int] | None = None,
    with_extra: bool = True,
) -> Calendar:
    schedules = await load_schedules(session)
    calendar = Calendar(
        {row.id: row for row in schedules},
        next(row for row in schedules if row.is_default),
        last=date_to,
    )
    for model, target in ((UserSchedule, calendar.assigned), (Absence, calendar.absences)):
        statement = (
            select(model)
            .where(model.date_from <= date_to)
            .where(or_(model.date_to.is_(None), model.date_to >= date_from))
            .order_by(model.date_from, model.id)
        )
        if user_ids is not None:
            statement = statement.where(model.user_id.in_(user_ids))
        for row in await session.scalars(statement):
            target[row.user_id].append(row)
    if with_extra:
        statement = select(ExtraWork).where(ExtraWork.work_date.between(date_from, date_to))
        if user_ids is not None:
            statement = statement.where(ExtraWork.user_id.in_(user_ids))
        for row in await session.scalars(statement):
            calendar.extra[(row.user_id, row.work_date)].append(row)
    return calendar
