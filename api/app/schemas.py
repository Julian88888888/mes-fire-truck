from datetime import date, datetime, time
from decimal import Decimal
from typing import Annotated, Literal

from pydantic import BaseModel, Field

# Номер рядка в PostgreSQL — integer: більше число має дати 422, а не помилку бази.
RowId = Annotated[int, Field(ge=1, le=2_147_483_647)]

# Стан людини зараз; причини й дати — у записах `absences`.
AbsenceState = Literal[
    "none", "vacation", "sick", "unpaid", "no_show", "coming", "left"
]


class RoleOut(BaseModel):
    id: int
    code: str
    name: str


class UserCreate(BaseModel):
    surname: str = Field(min_length=1, max_length=200)
    name: str = Field(default="", max_length=200)
    patronymic: str = Field(default="", max_length=200)
    phone: str = Field(default="", max_length=32)
    role_id: int
    status: Literal["active", "disabled"] = "active"
    qualification_level: int | None = None
    profession_id: RowId | None = None
    section_id: RowId | None = None
    led_section_ids: list[RowId] = Field(default_factory=list, max_length=200)


class LedSectionOut(BaseModel):
    id: int
    name: str


class UserOut(BaseModel):
    id: int
    surname: str
    name: str
    patronymic: str
    phone: str
    employee_code: str | None
    role_id: int
    role_name: str
    status: Literal["active", "disabled"]
    absence: AbsenceState
    # Останній день відсутності або година приходу чи виходу для неповного дня.
    absence_until: date | None = None
    absence_time: time | None = None
    qualification_level: int | None
    profession_id: int | None
    profession_name: str | None
    section_id: int | None
    section_name: str | None
    is_master: bool
    led_sections: list[LedSectionOut]


class UserPatch(BaseModel):
    status: Literal["active", "disabled"] | None = None
    absence: Literal["none", "vacation", "sick"] | None = None
    role_id: int | None = None
    surname: str | None = Field(default=None, max_length=200)
    name: str | None = Field(default=None, max_length=200)
    patronymic: str | None = Field(default=None, max_length=200)
    phone: str | None = Field(default=None, max_length=32)
    qualification_level: int | None = None
    profession_id: RowId | None = None
    section_id: RowId | None = None
    # Лише різниця: повний перелік зі старої картки затер би чужу зміну.
    add_led_section_ids: list[RowId] = Field(default_factory=list, max_length=200)
    remove_led_section_ids: list[RowId] = Field(default_factory=list, max_length=200)


class ProfessionCreate(BaseModel):
    name: str = Field(min_length=1, max_length=200)


class ProfessionUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=200)
    is_active: bool | None = None


class ProfessionPersonOut(BaseModel):
    id: int
    name: str
    status: Literal["active", "disabled"]


class ProfessionOut(BaseModel):
    id: int
    name: str
    is_active: bool
    people_count: int
    people: list[ProfessionPersonOut]


class ProfessionAssignIn(BaseModel):
    user_ids: list[int] = Field(min_length=1, max_length=500)
    profession_id: RowId | None


class ProfessionAssignOut(BaseModel):
    changed: int


class SectionCreate(BaseModel):
    name: str = Field(min_length=1, max_length=200)
    master_ids: list[RowId] = Field(default_factory=list, max_length=100)


class SectionUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=200)
    is_active: bool | None = None
    add_master_ids: list[RowId] = Field(default_factory=list, max_length=100)
    remove_master_ids: list[RowId] = Field(default_factory=list, max_length=100)


class SectionMasterOut(BaseModel):
    id: int
    name: str
    status: Literal["active", "disabled"]


class SectionOut(BaseModel):
    id: int
    name: str
    is_active: bool
    people_count: int
    masters: list[SectionMasterOut]


class SectionLoadOut(BaseModel):
    id: int
    name: str
    is_active: bool
    # Лише виконавці, яким зараз можна дати роботу; хвилини й ліміт теж їхні.
    on_duty_count: int
    open_minutes: Decimal
    capacity_minutes: int


class FinishedDayOut(BaseModel):
    day: date
    count: int


class SectionAssignIn(BaseModel):
    user_ids: list[RowId] = Field(min_length=1, max_length=500)
    section_id: RowId | None


class SectionAssignOut(BaseModel):
    changed: int


class LoginIn(BaseModel):
    employee_code: str = Field(min_length=1, max_length=32)


class PageOut(BaseModel):
    id: str
    path: str
    title: str
    routes: list[str]


OperationGroupCode = Literal[
    "turning",
    "drilling",
    "milling",
    "gears",
    "grinding",
    "cutting",
    "welding",
    "heat",
    "cleaning",
    "assembly",
    "control",
    "other",
]


class OperationCreate(BaseModel):
    name: str = Field(min_length=1, max_length=200)
    description: str = Field(default="", max_length=2000)
    # Без групи її визначить назва.
    group_code: OperationGroupCode | None = None


class OperationUpdate(BaseModel):
    name: str = Field(min_length=1, max_length=200)
    description: str = Field(default="", max_length=2000)
    is_active: bool
    # Без групи лишається та, що є.
    group_code: OperationGroupCode | None = None


class OperationOut(BaseModel):
    id: int
    code: str
    name: str
    description: str
    is_active: bool
    group_code: OperationGroupCode
    # У скількох маршрутах деталей є операція і скільки активних виконавців її вміють.
    routes_count: int
    people_count: int
    created_at: datetime
    updated_at: datetime


class AssignmentOut(BaseModel):
    operation_id: int
    code: str
    name: str
    is_active: bool
    group_code: OperationGroupCode


class ExecutorOut(BaseModel):
    id: int
    surname: str
    name: str
    employee_code: str | None
    status: Literal["active", "disabled"]
    absence: AbsenceState
    qualification_level: int | None
    operations: list[AssignmentOut] = []


class ExecutorListOut(BaseModel):
    items: list[ExecutorOut]
    total: int
    limit: int
    offset: int


class AssignmentIn(BaseModel):
    operation_id: int


class PartCreate(BaseModel):
    code: str = Field(min_length=1, max_length=64)
    name: str = Field(min_length=1, max_length=200)
    description: str = Field(default="", max_length=2000)


class PartUpdate(BaseModel):
    code: str = Field(min_length=1, max_length=64)
    name: str = Field(min_length=1, max_length=200)
    description: str = Field(default="", max_length=2000)
    is_active: bool


class PartRoutePreviewStep(BaseModel):
    step_no: int
    operation_name: str
    norm_minutes: Decimal


class PartOut(BaseModel):
    id: int
    code: str
    name: str
    description: str
    is_active: bool
    route_step_count: int = 0
    max_complexity: int | None = None
    route_preview: list[PartRoutePreviewStep] = Field(default_factory=list)
    created_at: datetime
    updated_at: datetime


class PartListOut(BaseModel):
    items: list[PartOut]
    total: int
    limit: int
    offset: int


class PartRouteStepIn(BaseModel):
    step_no: int = Field(gt=0)
    operation_id: int
    norm_minutes: Decimal = Field(ge=0, max_digits=12, decimal_places=4)
    complexity: int | None = Field(default=None, ge=1, le=5)


class PartRouteStepOut(BaseModel):
    id: int
    step_no: int
    operation_id: int
    operation_code: str
    operation_name: str
    norm_minutes: Decimal
    complexity: int | None


class PartsImportRouteStepDiff(BaseModel):
    kind: Literal["same", "added", "removed", "changed", "moved"]
    step_no: int | None = None
    operation_name: str
    norm_before: str | None = None
    norm_after: str | None = None
    complexity_before: int | None = None
    complexity_after: int | None = None


class PartsImportRouteDiff(BaseModel):
    summary: str
    steps: list[PartsImportRouteStepDiff]


class PartsImportStepOut(BaseModel):
    step_no: int
    operation_name: str
    norm_minutes: str
    complexity: int | None = None


class PartsImportPartItem(BaseModel):
    code: str
    name: str
    part_id: int | None = None
    note: str = ""
    source: str = ""
    file_code: str = ""
    steps: list[PartsImportStepOut] = []
    route_diff: PartsImportRouteDiff | None = None


class PartsImportErrorItem(BaseModel):
    message: str
    kind: str = ""
    code: str | None = None
    holder_part_id: int | None = None
    holder_code: str | None = None
    holder_name: str | None = None


class PartsImportRunItemOut(BaseModel):
    part_id: int
    code: str
    name: str


class PartsImportRunOut(BaseModel):
    id: int
    created_at: datetime
    actor_id: int | None
    filename: str
    mode: str
    reactivate: bool
    inserted: int
    updated_parts: int
    new_operations: int


class PartsImportRunDetailOut(PartsImportRunOut):
    inserted_items: list[PartsImportRunItemOut] = []
    updated_items: list[PartsImportRunItemOut] = []


class PartsImportOut(BaseModel):
    rows: int
    parts: int
    operations: int
    steps: int
    collapsed_routes: int
    new_parts: int
    updated_parts: int
    unchanged_parts: int
    renamed_parts: int
    absent_parts: int
    new_operations: int
    errors: list[str]
    inserted: int = 0
    updated: int = 0
    complexity_null: int = 0
    norm_zero: int = 0
    unmatched_operations: int = 0
    cnc_operations: int = 0
    new_part_items: list[PartsImportPartItem] = []
    updated_part_items: list[PartsImportPartItem] = []
    renamed_part_items: list[PartsImportPartItem] = []
    absent_part_items: list[PartsImportPartItem] = []
    warning_items: list[PartsImportPartItem] = []
    error_items: list[PartsImportErrorItem] = []
    preview_token: str = ""


class OrderCreateItem(BaseModel):
    part_id: int
    quantity: int = Field(gt=0)
    project: str = Field(default="", max_length=200)
    # Якщо вказано, назва не потрібна.
    project_id: RowId | None = None
    material: str = Field(default="", max_length=200)
    hot: bool = False


class OrderCreate(BaseModel):
    items: list[OrderCreateItem] = Field(min_length=1)
    launch: bool = True


class OrderLaunchIn(BaseModel):
    ids: list[int] = Field(min_length=1)


class StepAssigneeOut(BaseModel):
    id: int
    surname: str
    name: str


class OrderStepOut(BaseModel):
    id: int
    order_id: int
    order_number: str
    part_code: str
    part_name: str
    step_no: int
    operation_id: int
    operation_code: str
    operation_name: str
    norm_minutes: Decimal
    qty_in: int | None
    qty_good: int | None
    qty_scrap: int | None
    scrap_note: str
    planned_minutes: Decimal | None
    assignee_id: int | None
    assignee_name: str | None
    assignees: list[StepAssigneeOut] = []
    status: Literal["waiting", "queued", "assigned", "in_progress", "done", "skipped"]
    assigned_at: datetime | None
    started_at: datetime | None
    clock_started_at: datetime | None
    finished_at: datetime | None
    broken: bool
    spent_minutes: int
    stop_reason: str | None = None
    # Брак, записаний на операцію, також поки вона в роботі.
    scrap_recorded: int = 0


class ProjectCreate(BaseModel):
    name: str = Field(min_length=1, max_length=200)
    due_on: date | None = None


class ProjectUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=200)
    due_on: date | None = None
    status: Literal["active", "closed"] | None = None


class ProjectOut(BaseModel):
    id: int
    name: str
    due_on: date | None
    status: Literal["active", "closed"]
    # Скасовані наряди не рахуються.
    orders_total: int
    orders_done: int
    # Найпізніша відома дата; якщо є `undated_orders`, проєкт закінчиться не раніше.
    ready_at: datetime | None
    finished_at: datetime | None
    undated_orders: int
    approximate: bool
    late_orders: int
    # Брак, про який майстер ще не вирішив: після рішення можуть з'явитися нові наряди.
    scrap_waiting: int
    # Запас до строку в днях; від'ємний — запізнення.
    reserve_days: int | None


class ProjectStepOut(BaseModel):
    id: int
    step_no: int
    operation_name: str
    status: Literal["waiting", "queued", "assigned", "in_progress", "done", "skipped"]
    assignee_name: str | None
    left_minutes: int
    # Закрита операція має справжній час, решта — прогноз.
    start: datetime | None
    end: datetime | None


class ProjectOrderOut(BaseModel):
    id: int
    number: str
    part_code: str
    part_name: str
    quantity: int
    status: Literal["draft", "in_progress", "paused", "done"]
    hot: bool
    ready_at: datetime | None
    finished_at: datetime | None
    problem: Literal["draft", "paused", "stopped", "unassigned", "away"] | None
    approximate: bool
    steps: list[ProjectStepOut]


class ProjectDetailOut(BaseModel):
    project: ProjectOut
    now: datetime
    orders: list[ProjectOrderOut]


class OrderOut(BaseModel):
    id: int
    number: str
    part_id: int
    part_code: str
    part_name: str
    quantity: int
    planned_on: date
    status: Literal["draft", "in_progress", "paused", "done", "cancelled"]
    hot: bool
    project: str
    project_id: int | None = None
    material: str
    qty_current: int
    qty_scrap: int
    qty_finished: int | None
    current_step_no: int | None
    current_operation: str | None
    current_assignee: str | None
    last_handoff_step_no: int | None
    last_handoff_from: str | None
    last_handoff_to: str | None
    dispatch_note: str = ""
    people_chain: list[str] = []
    created_at: datetime
    parent_id: int | None = None
    batch_kind: Literal["rework", "replace"] | None = None
    # Лише у списку й картці головного наряду, з якого був брак.
    family: OrderFamilyOut | None = None
    steps: list[OrderStepOut] = []


class OrderListOut(BaseModel):
    items: list[OrderOut]
    total: int
    limit: int
    offset: int


class OrderStatusPatch(BaseModel):
    status: Literal["in_progress", "paused", "cancelled"] | None = None
    hot: bool | None = None


class StepFinishIn(BaseModel):
    qty_good: int = Field(ge=0)
    qty_scrap: int = Field(ge=0)
    scrap_note: str = Field(default="", max_length=500)


class StepAssignIn(BaseModel):
    user_id: int


class StepStartIn(BaseModel):
    user_id: int | None = None
    # Чому виконавець бере не ту операцію, яку йому запропоновано.
    note: str = Field(default="", max_length=200)


class StepStopIn(BaseModel):
    # unknown — виконавець лише зупинив роботу, причину запише механік або майстер.
    reason: Literal["breakdown", "no_material", "no_tool", "drawing", "unknown"] = "unknown"


class StopReasonIn(BaseModel):
    reason: Literal["breakdown", "no_material", "no_tool", "drawing", "other"]
    note: str = Field(default="", max_length=200)


class StopOut(BaseModel):
    id: int
    step_id: int
    order_number: str
    part_code: str
    part_name: str
    hot: bool
    step_no: int
    operation_name: str
    reason: Literal["breakdown", "no_material", "no_tool", "drawing", "other", "unknown"]
    note: str
    # Хто зупинив роботу.
    who: str | None
    started_at: datetime
    # Є значення — робота вже йде, бракує лише причини.
    ended_at: datetime | None


class ScrapIn(BaseModel):
    qty: int = Field(gt=0)
    reason: str = Field(min_length=1, max_length=500)


class ScrapDecisionIn(BaseModel):
    rework: int = Field(default=0, ge=0)
    replace: int = Field(default=0, ge=0)
    writeoff: int = Field(default=0, ge=0)
    # З якої операції переробляти.
    rework_step_no: int | None = None


class ScrapStepOut(BaseModel):
    step_no: int
    operation_name: str


class ScrapOut(BaseModel):
    id: int
    order_number: str
    part_code: str
    part_name: str
    hot: bool
    step_no: int
    operation_name: str
    qty: int
    reason: str
    # Хто записав брак і хто виконує операцію.
    who: str | None
    worker: str | None
    created_at: datetime
    decided_at: datetime | None
    rework: int
    replace: int
    writeoff: int
    batches: list[str]
    can_reopen: bool
    # Номер скасованої партії, з якої ці деталі повернулися.
    returned_from: str | None
    # Операції, з яких можна почати переробку.
    steps: list[ScrapStepOut]


class OrderFamilyOut(BaseModel):
    """Головний наряд разом із партіями після браку."""

    ordered: int
    ready: int
    in_work: int
    written_off: int
    waiting: int
    cancelled: int
    batches: list[str]
    complete: bool


class PerformerDoneOut(BaseModel):
    step_id: int
    order_number: str
    part_code: str
    part_name: str
    operation_name: str
    qty_good: int
    qty_scrap: int


class PerformerTaskOut(BaseModel):
    step_id: int
    order_id: int
    order_number: str
    part_code: str
    part_name: str
    project: str
    hot: bool
    step_no: int
    operation_name: str
    qty_in: int | None
    planned_minutes: Decimal | None
    spent_minutes: int
    clock_started_at: datetime | None
    status: Literal["waiting", "queued", "assigned", "in_progress"]
    started: bool
    broken: bool
    scrap_recorded: int = 0
    stop_reason: str | None = None
    blocked: str | None = None
    # Прогноз: коли почати й закінчити або коли операція звільниться.
    start_at: datetime | None = None
    end_at: datetime | None = None


class PerformerQueueOut(BaseModel):
    now: PerformerTaskOut | None = None
    next: PerformerTaskOut | None = None
    later: list[PerformerTaskOut] = []
    blocked: list[PerformerTaskOut] = []
    done_today: list[PerformerDoneOut] = []
    hint: str = ""
    # Що зараз із часом людини: work, break, away, draft або off.
    time_kind: Literal["work", "break", "away", "draft", "off"]
    time_until: datetime | None = None


class MyExtraIn(BaseModel):
    until: time


class TimeTotalOut(BaseModel):
    work_minutes: int = 0
    queue_minutes: int = 0
    idle_minutes: int = 0
    break_minutes: int = 0
    off_minutes: int = 0
    total_minutes: int = 0
    idle_reasons: dict[str, int] = {}


class TimeSegmentOut(BaseModel):
    start: datetime
    end: datetime
    kind: Literal["work", "queue", "idle", "break", "off"]
    reason: str | None = None


class StepTimeOut(BaseModel):
    step_id: int
    step_no: int
    operation_name: str
    total: TimeTotalOut
    plan_start: datetime | None = None
    plan_end: datetime | None = None


class OrderTimeOut(BaseModel):
    order_id: int
    total: TimeTotalOut
    segments: list[TimeSegmentOut]
    steps: list[StepTimeOut]


class NowStateOut(BaseModel):
    kind: Literal["work", "queue", "idle", "break", "off"]
    reason: str | None = None
    until: datetime | None = None
    # Скільки робочих хвилин операція вже чекає або стоїть.
    minutes: int | None = None


class OrderShiftOut(BaseModel):
    before: str
    after: str
    reason: str


class OrderLiveOut(BaseModel):
    order_id: int
    ready_at: datetime | None
    approximate: bool
    problem: Literal["paused", "stopped", "unassigned", "away"] | None
    now: NowStateOut | None
    shift: OrderShiftOut | None


class TimeReportRowOut(BaseModel):
    id: int
    name: str
    count: int
    norm_minutes: Decimal
    work_minutes: int
    queue_minutes: int
    idle_minutes: int
    idle_reasons: dict[str, int]


class TimeReportOut(BaseModel):
    operations: list[TimeReportRowOut]
    people: list[TimeReportRowOut]


class StepHandoffIn(BaseModel):
    from_user_id: int
    to_user_id: int


class OperatorExecutorOut(BaseModel):
    id: int
    surname: str
    name: str
    employee_code: str | None
    absence: AbsenceState
    busy: bool
    operation_ids: list[int]


class OperatorQueueRowOut(BaseModel):
    step_id: int
    order_id: int
    order_number: str
    part_name: str
    project: str
    quantity: int
    step_no: int
    step_count: int
    hot: bool
    launched: bool
    order_status: Literal["draft", "in_progress", "paused", "done", "cancelled"]
    step_status: Literal["waiting", "queued", "assigned", "in_progress", "done", "skipped"]
    broken: bool
    stop_reason: str | None = None
    taken_by_id: int | None
    taken_by_name: str | None
    team: list[StepAssigneeOut]
    operation_id: int
    norm_minutes: Decimal
    planned_minutes: Decimal | None
    spent_minutes: int
    clock_started_at: datetime | None
    current_step_no: int | None
    current_who: str | None
    qty_in: int | None
    scrap_recorded: int = 0
    position: int | None = None


class OperatorQueueOut(BaseModel):
    executor: OperatorExecutorOut
    rows: list[OperatorQueueRowOut]
    queue_count: int
    queue_minutes: Decimal
    can_undo: bool


class OperatorQueueOrderIn(BaseModel):
    executor_id: int
    step_ids: list[int]


class StepCandidateOut(BaseModel):
    id: int
    surname: str
    name: str
    employee_code: str | None
    absence: AbsenceState
    open_minutes: Decimal
    can_assign: bool


class ExecutorLoadOut(BaseModel):
    id: int
    surname: str
    name: str
    employee_code: str | None
    absence: AbsenceState
    open_minutes: Decimal
    capacity_minutes: int
    open_steps: int


class LoginOut(BaseModel):
    token: str
    user: UserOut
    pages: list[PageOut]


class MeOut(UserOut):
    pages: list[PageOut]


class AuditEventOut(BaseModel):
    id: int
    created_at: datetime
    actor_id: int | None
    actor_name: str | None
    entity_type: str
    entity_id: int
    action: str
    field: str
    old_value: str | None
    new_value: str | None


class AccountingHistoryOut(BaseModel):
    id: str
    created_at: datetime
    kind: Literal["order", "step", "user", "part", "operation", "import"]
    action: str
    title: str
    detail: str
    actor_name: str | None
    order_id: int | None = None
    order_number: str | None = None
    part_id: int | None = None
    part_code: str | None = None
    part_name: str | None = None
    user_id: int | None = None
    user_name: str | None = None
    operation_id: int | None = None

