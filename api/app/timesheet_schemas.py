from datetime import date, datetime, time
from typing import Annotated, Literal

from pydantic import BaseModel, Field

AbsenceKind = Literal["no_show", "sick", "vacation", "unpaid", "late"]


class TimesheetDayOut(BaseModel):
    date: date
    employed: bool
    planned_minutes: int
    base_minutes: int
    extra_minutes: int
    draft_minutes: int
    absence: AbsenceKind | None
    whole_day: bool
    segments: list[tuple[int, int, Literal["base", "away", "extra", "draft"]]]


class TimesheetPersonOut(BaseModel):
    id: int
    surname: str
    name: str
    patronymic: str
    role_name: str
    profession_id: int | None
    profession_name: str | None
    # Дільниця працівника; у майстра їх може бути кілька, тому тут порожньо.
    section_name: str | None = None
    status: Literal["active", "disabled"]
    days: list[TimesheetDayOut]


class TimesheetOut(BaseModel):
    today: date
    people: list[TimesheetPersonOut]


class PersonRefOut(BaseModel):
    id: int
    surname: str
    name: str
    patronymic: str
    profession_name: str | None


class AbsenceIn(BaseModel):
    user_id: int
    kind: AbsenceKind
    date_from: date
    date_to: date | None = None
    # Неповний день: з котрої по котру людина все-таки працює.
    work_from: time | None = None
    work_to: time | None = None
    note: str = Field(default="", max_length=500)


class AbsencePatch(BaseModel):
    kind: AbsenceKind | None = None
    date_from: date | None = None
    date_to: date | None = None
    note: str | None = Field(default=None, max_length=500)


class AbsenceReturnIn(BaseModel):
    at: time | None = None


class AbsenceOut(BaseModel):
    id: int
    person: PersonRefOut
    kind: AbsenceKind
    date_from: date
    date_to: date | None
    time_from: time | None
    time_to: time | None
    note: str


class MovedStepOut(BaseModel):
    order_number: str
    part_name: str
    operation_name: str
    started: bool
    to_name: str | None


class ShiftOut(BaseModel):
    """Наряд, у якого змінився день готовності."""

    order_id: int
    order_number: str
    part_name: str
    before: date | None
    after: date | None


class AbsenceSaveOut(BaseModel):
    items: list[AbsenceOut]
    moved: list[MovedStepOut]
    shifted: list[ShiftOut] = []


class ExtraWorkIn(BaseModel):
    user_ids: list[int] = Field(min_length=1, max_length=200)
    work_date: date
    start_time: time
    end_time: time
    work_note: str = Field(default="", max_length=500)
    # Вид роботи окремих людей; решта мають спільний work_note.
    notes: dict[int, Annotated[str, Field(max_length=500)]] = Field(default_factory=dict)


class ExtraWorkPatch(BaseModel):
    work_date: date | None = None
    start_time: time | None = None
    end_time: time | None = None
    work_note: str | None = Field(default=None, max_length=500)


class MemoIn(BaseModel):
    extra_ids: list[int] = Field(min_length=1, max_length=200)
    memo_date: date
    addressee: list[Annotated[str, Field(max_length=200)]] = Field(default_factory=list, max_length=8)
    signer_position: str = Field(default="", max_length=200)
    signer_name: str = Field(default="", max_length=200)


class MemoDefaultsOut(BaseModel):
    addressee: list[str]
    signer_position: str
    signer_name: str


class ShiftsOut(BaseModel):
    shifted: list[ShiftOut] = []


class ExtraStatusIn(BaseModel):
    ids: list[int] = Field(min_length=1, max_length=500)
    status: Literal["draft", "approved"]


class ExtraWorkOut(BaseModel):
    id: int
    person: PersonRefOut
    work_date: date
    start_time: time
    end_time: time
    minutes: int
    work_note: str
    status: Literal["draft", "approved"]
    approved_by_name: str | None
    approved_at: datetime | None


class BreakIO(BaseModel):
    start_time: time
    end_time: time


class ScheduleIn(BaseModel):
    name: str = Field(min_length=1, max_length=200)
    start_time: time
    end_time: time
    breaks: list[BreakIO] = Field(default_factory=list, max_length=10)
    valid_from: date | None = None


class ScheduleStatusIn(BaseModel):
    is_active: bool


class ScheduleVersionOut(BaseModel):
    valid_from: date
    start_time: time
    end_time: time
    breaks: list[BreakIO]
    minutes: int


class ScheduleOut(BaseModel):
    id: int
    name: str
    is_default: bool
    is_active: bool
    current: ScheduleVersionOut
    upcoming: list[ScheduleVersionOut]


class UserScheduleIn(BaseModel):
    user_ids: list[int] = Field(min_length=1, max_length=200)
    schedule_id: int
    date_from: date
    date_to: date | None = None


class UserScheduleEndIn(BaseModel):
    date_to: date


class UserScheduleOut(BaseModel):
    id: int
    person: PersonRefOut
    schedule_id: int
    schedule_name: str
    date_from: date
    date_to: date | None
