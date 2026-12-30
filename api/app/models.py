from __future__ import annotations

from datetime import date, datetime, time
from decimal import Decimal

from sqlalchemy import (
    Boolean,
    CheckConstraint,
    Date,
    DateTime,
    ForeignKey,
    Index,
    Integer,
    Numeric,
    String,
    Text,
    Time,
    UniqueConstraint,
    func,
    text,
)
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column, relationship

from app import clock


class Base(DeclarativeBase):
    pass


class Role(Base):
    __tablename__ = "roles"

    id: Mapped[int] = mapped_column(primary_key=True)
    code: Mapped[str] = mapped_column(String(32), unique=True)
    name: Mapped[str] = mapped_column(String(100), unique=True)


class Profession(Base):
    __tablename__ = "professions"
    __table_args__ = (Index("uq_professions_name", func.lower(text("name")), unique=True),)

    id: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str] = mapped_column(String(200))
    is_active: Mapped[bool] = mapped_column(Boolean, default=True, server_default="true")
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )


class Section(Base):
    __tablename__ = "sections"
    __table_args__ = (Index("uq_sections_name", func.lower(text("name")), unique=True),)

    id: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str] = mapped_column(String(200))
    is_active: Mapped[bool] = mapped_column(Boolean, default=True, server_default="true")
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )


class SectionMaster(Base):
    __tablename__ = "section_masters"

    section_id: Mapped[int] = mapped_column(
        ForeignKey("sections.id", name="fk_section_masters_section_id"), primary_key=True
    )
    user_id: Mapped[int] = mapped_column(
        ForeignKey("users.id", name="fk_section_masters_user_id", ondelete="CASCADE"),
        primary_key=True,
    )


class User(Base):
    __tablename__ = "users"

    id: Mapped[int] = mapped_column(primary_key=True)
    surname: Mapped[str] = mapped_column(String(200))
    name: Mapped[str] = mapped_column(String(200))
    patronymic: Mapped[str] = mapped_column(String(200), default="", server_default="")
    phone: Mapped[str] = mapped_column(String(32))
    employee_code: Mapped[str] = mapped_column(String(9), unique=True)
    role_id: Mapped[int] = mapped_column(ForeignKey("roles.id"))
    status: Mapped[str] = mapped_column(String(16))
    absence: Mapped[str] = mapped_column(String(16), default="none", server_default="none")
    qualification_level: Mapped[int | None] = mapped_column(Integer, nullable=True)
    profession_id: Mapped[int | None] = mapped_column(
        ForeignKey("professions.id", name="fk_users_profession_id"), nullable=True
    )
    section_id: Mapped[int | None] = mapped_column(
        ForeignKey("sections.id", name="fk_users_section_id"), nullable=True
    )
    role: Mapped[Role] = relationship()
    profession: Mapped[Profession | None] = relationship()
    section: Mapped[Section | None] = relationship()
    led_sections: Mapped[list[Section]] = relationship(
        secondary="section_masters",
        order_by=lambda: (func.lower(Section.name), Section.id),
        viewonly=True,
    )


class Operation(Base):
    __tablename__ = "operations"
    __table_args__ = (
        CheckConstraint(
            "group_code IN ('welding', 'turning', 'gears', 'milling', 'drilling', 'grinding',"
            " 'cutting', 'heat', 'cleaning', 'control', 'assembly', 'other')",
            name="ck_operations_group",
        ),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    code: Mapped[str] = mapped_column(String(32), unique=True)
    name: Mapped[str] = mapped_column(String(200))
    description: Mapped[str] = mapped_column(String(2000), default="", server_default="")
    group_code: Mapped[str] = mapped_column(String(16), default="other", server_default="other")
    is_active: Mapped[bool] = mapped_column(Boolean, default=True, server_default="true")
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )


class UserOperation(Base):
    __tablename__ = "user_operations"

    user_id: Mapped[int] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), primary_key=True
    )
    operation_id: Mapped[int] = mapped_column(ForeignKey("operations.id"), primary_key=True)
    operation: Mapped[Operation] = relationship()


class Part(Base):
    __tablename__ = "parts"

    id: Mapped[int] = mapped_column(primary_key=True)
    code: Mapped[str] = mapped_column(String(64), unique=True)
    name: Mapped[str] = mapped_column(String(200))
    description: Mapped[str] = mapped_column(String(2000), default="", server_default="")
    is_active: Mapped[bool] = mapped_column(Boolean, default=True, server_default="true")
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )
    route_steps: Mapped[list[PartRouteStep]] = relationship(
        back_populates="part", cascade="all, delete-orphan"
    )


class PartRouteStep(Base):
    __tablename__ = "part_route_steps"
    __table_args__ = (
        UniqueConstraint("part_id", "step_no", name="uq_part_route_steps_part_step"),
        CheckConstraint("step_no > 0", name="ck_part_route_steps_step_no"),
        CheckConstraint("norm_minutes >= 0", name="ck_part_route_steps_norm"),
        CheckConstraint(
            "complexity IS NULL OR (complexity >= 1 AND complexity <= 5)",
            name="ck_part_route_steps_complexity",
        ),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    part_id: Mapped[int] = mapped_column(ForeignKey("parts.id", ondelete="CASCADE"))
    step_no: Mapped[int] = mapped_column(Integer)
    operation_id: Mapped[int] = mapped_column(ForeignKey("operations.id"))
    norm_minutes: Mapped[Decimal] = mapped_column(Numeric(12, 4))
    complexity: Mapped[int | None] = mapped_column(Integer, nullable=True)
    part: Mapped[Part] = relationship(back_populates="route_steps")
    operation: Mapped[Operation] = relationship()


class PartsImportRun(Base):
    __tablename__ = "parts_import_runs"

    id: Mapped[int] = mapped_column(primary_key=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )
    actor_id: Mapped[int | None] = mapped_column(
        ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    filename: Mapped[str] = mapped_column(String(255))
    mode: Mapped[str] = mapped_column(String(32))
    reactivate: Mapped[bool] = mapped_column(Boolean, default=False, server_default="false")
    inserted: Mapped[int] = mapped_column(Integer, default=0, server_default="0")
    updated_parts: Mapped[int] = mapped_column(Integer, default=0, server_default="0")
    new_operations: Mapped[int] = mapped_column(Integer, default=0, server_default="0")
    inserted_items: Mapped[list[dict[str, object]]] = mapped_column(
        JSONB, nullable=False, server_default="[]"
    )
    updated_items: Mapped[list[dict[str, object]]] = mapped_column(
        JSONB, nullable=False, server_default="[]"
    )
    actor: Mapped[User | None] = relationship(foreign_keys=[actor_id])


class AuditEvent(Base):
    __tablename__ = "audit_events"

    id: Mapped[int] = mapped_column(primary_key=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=lambda: clock.now(), server_default=func.now()
    )
    actor_id: Mapped[int | None] = mapped_column(
        ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    entity_type: Mapped[str] = mapped_column(String(32))
    entity_id: Mapped[int] = mapped_column(Integer)
    action: Mapped[str] = mapped_column(String(16))
    field: Mapped[str] = mapped_column(String(64), default="", server_default="")
    old_value: Mapped[str | None] = mapped_column(String(2000), nullable=True)
    new_value: Mapped[str | None] = mapped_column(String(2000), nullable=True)
    actor: Mapped[User | None] = relationship(foreign_keys=[actor_id])


class Project(Base):
    __tablename__ = "projects"
    __table_args__ = (
        CheckConstraint("status IN ('active', 'closed')", name="ck_projects_status"),
        Index("uq_projects_name_lower", text("lower(name)"), unique=True),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str] = mapped_column(String(200))
    due_on: Mapped[date | None] = mapped_column(Date, nullable=True)
    status: Mapped[str] = mapped_column(String(16), default="active", server_default="active")
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )


class Order(Base):
    __tablename__ = "orders"
    __table_args__ = (
        CheckConstraint("quantity > 0", name="ck_orders_quantity"),
        CheckConstraint(
            "status IN ('draft', 'in_progress', 'paused', 'done', 'cancelled')",
            name="ck_orders_status",
        ),
        CheckConstraint(
            "(parent_id IS NULL AND batch_kind IS NULL)"
            " OR (parent_id IS NOT NULL AND batch_kind IS NOT NULL"
            " AND batch_kind IN ('rework', 'replace'))",
            name="ck_orders_batch",
        ),
        Index("ix_orders_parent_id", "parent_id"),
        Index("ix_orders_project_id", "project_id"),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    number: Mapped[str] = mapped_column(String(16), unique=True)
    part_id: Mapped[int] = mapped_column(ForeignKey("parts.id"))
    quantity: Mapped[int] = mapped_column(Integer)
    planned_on: Mapped[date] = mapped_column(Date)
    status: Mapped[str] = mapped_column(String(16))
    hot: Mapped[bool] = mapped_column(Boolean, default=False, server_default="false")
    project_id: Mapped[int | None] = mapped_column(
        ForeignKey("projects.id", name="fk_orders_project_id"), nullable=True
    )
    material: Mapped[str] = mapped_column(String(200), default="", server_default="")
    last_handoff_step_no: Mapped[int | None] = mapped_column(Integer, nullable=True)
    last_handoff_from: Mapped[str | None] = mapped_column(String(200), nullable=True)
    last_handoff_to: Mapped[str | None] = mapped_column(String(200), nullable=True)
    dispatch_note: Mapped[str] = mapped_column(String(500), default="", server_default="")
    created_by: Mapped[int | None] = mapped_column(
        ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=lambda: clock.now(), server_default=func.now()
    )
    # Партія після браку: головний наряд і чи це переробка, чи заміна.
    parent_id: Mapped[int | None] = mapped_column(
        ForeignKey("orders.id", name="fk_orders_parent_id"), nullable=True
    )
    batch_kind: Mapped[str | None] = mapped_column(String(16), nullable=True)
    # Операції головного наряду: з них видно весь маршрут, коли партія починається з середини.
    root_steps: Mapped[list[OrderStep]] = relationship(
        primaryjoin="Order.parent_id == foreign(OrderStep.order_id)",
        viewonly=True,
        # Завантажує `load_root_steps`; забутий виклик має одразу дати помилку.
        lazy="raise",
        order_by="OrderStep.step_no",
    )
    part: Mapped[Part] = relationship()
    # Назва проєкту потрібна всюди, де видно наряд. Новому наряду вказуйте й `None`.
    project_ref: Mapped[Project | None] = relationship(lazy="selectin")
    steps: Mapped[list[OrderStep]] = relationship(
        back_populates="order", cascade="all, delete-orphan"
    )

    @property
    def project(self) -> str:
        return "" if self.project_ref is None else self.project_ref.name


class OrderStep(Base):
    __tablename__ = "order_steps"
    __table_args__ = (
        UniqueConstraint("order_id", "step_no", name="uq_order_steps_order_step"),
        CheckConstraint("step_no > 0", name="ck_order_steps_step_no"),
        CheckConstraint("norm_minutes >= 0", name="ck_order_steps_norm"),
        CheckConstraint("qty_in IS NULL OR qty_in >= 0", name="ck_order_steps_qty_in"),
        CheckConstraint("qty_good IS NULL OR qty_good >= 0", name="ck_order_steps_qty_good"),
        CheckConstraint("qty_scrap IS NULL OR qty_scrap >= 0", name="ck_order_steps_qty_scrap"),
        CheckConstraint(
            "status IN ('waiting', 'queued', 'assigned', 'in_progress', 'done', 'skipped')",
            name="ck_order_steps_status",
        ),
        CheckConstraint("spent_minutes >= 0", name="ck_order_steps_spent"),
        CheckConstraint(
            "spent_seconds >= 0 AND spent_seconds < 60",
            name="ck_order_steps_spent_seconds",
        ),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    order_id: Mapped[int] = mapped_column(ForeignKey("orders.id", ondelete="CASCADE"))
    step_no: Mapped[int] = mapped_column(Integer)
    operation_id: Mapped[int] = mapped_column(ForeignKey("operations.id"))
    operation_code: Mapped[str] = mapped_column(String(32))
    operation_name: Mapped[str] = mapped_column(String(200))
    norm_minutes: Mapped[Decimal] = mapped_column(Numeric(12, 4))
    qty_in: Mapped[int | None] = mapped_column(Integer, nullable=True)
    qty_good: Mapped[int | None] = mapped_column(Integer, nullable=True)
    qty_scrap: Mapped[int | None] = mapped_column(Integer, nullable=True)
    scrap_note: Mapped[str] = mapped_column(String(500), default="", server_default="")
    planned_minutes: Mapped[Decimal | None] = mapped_column(Numeric(12, 4), nullable=True)
    assignee_id: Mapped[int | None] = mapped_column(
        ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    status: Mapped[str] = mapped_column(String(16))
    assigned_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    started_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    clock_started_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    finished_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    broken: Mapped[bool] = mapped_column(Boolean, default=False, server_default="false")
    spent_minutes: Mapped[int] = mapped_column(Integer, default=0, server_default="0")
    spent_seconds: Mapped[int] = mapped_column(Integer, default=0, server_default="0")
    finished_by: Mapped[int | None] = mapped_column(
        ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    order: Mapped[Order] = relationship(back_populates="steps")
    assignee: Mapped[User | None] = relationship(foreign_keys=[assignee_id])
    team: Mapped[list[OrderStepAssignee]] = relationship(
        back_populates="step", cascade="all, delete-orphan"
    )
    exclusions: Mapped[list[OrderStepExclusion]] = relationship(
        back_populates="step", cascade="all, delete-orphan"
    )
    stops: Mapped[list[OrderStepStop]] = relationship(
        cascade="all, delete-orphan",
        passive_deletes=True,
        lazy="selectin",
        order_by="OrderStepStop.started_at, OrderStepStop.id",
    )
    scraps: Mapped[list[OrderScrap]] = relationship(
        cascade="all, delete-orphan",
        passive_deletes=True,
        lazy="selectin",
        order_by="OrderScrap.created_at, OrderScrap.id",
    )


class OrderStepAssignee(Base):
    __tablename__ = "order_step_assignees"

    step_id: Mapped[int] = mapped_column(
        ForeignKey("order_steps.id", ondelete="CASCADE"), primary_key=True
    )
    user_id: Mapped[int] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), primary_key=True
    )
    step: Mapped[OrderStep] = relationship(back_populates="team")
    user: Mapped[User] = relationship()


class OrderStepExclusion(Base):
    __tablename__ = "order_step_exclusions"

    step_id: Mapped[int] = mapped_column(
        ForeignKey("order_steps.id", ondelete="CASCADE"), primary_key=True
    )
    user_id: Mapped[int] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), primary_key=True
    )
    step: Mapped[OrderStep] = relationship(back_populates="exclusions")
    user: Mapped[User] = relationship()


class OrderStepStop(Base):
    """Коли операція стояла і чому. Відкрита зупинка не має кінця."""

    __tablename__ = "order_step_stops"
    __table_args__ = (
        CheckConstraint(
            "reason IN ('breakdown', 'no_material', 'no_tool', 'drawing', 'pause', 'urgent',"
            " 'released', 'other', 'unknown')",
            name="ck_order_step_stops_reason",
        ),
        CheckConstraint(
            "ended_at IS NULL OR started_at <= ended_at", name="ck_order_step_stops_time"
        ),
        Index("ix_order_step_stops_step", "step_id", "started_at"),
        Index(
            "uq_order_step_stops_open",
            "step_id",
            unique=True,
            postgresql_where=text("ended_at IS NULL"),
        ),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    step_id: Mapped[int] = mapped_column(
        ForeignKey("order_steps.id", name="fk_order_step_stops_step_id", ondelete="CASCADE")
    )
    reason: Mapped[str] = mapped_column(String(16))
    started_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    ended_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    stopped_by: Mapped[int | None] = mapped_column(
        ForeignKey("users.id", name="fk_order_step_stops_stopped_by", ondelete="SET NULL"),
        nullable=True,
    )
    # Причину записує механік або майстер, часто вже після зупинки.
    note: Mapped[str] = mapped_column(String(200), default="", server_default="")
    reason_by: Mapped[int | None] = mapped_column(
        ForeignKey("users.id", name="fk_order_step_stops_reason_by", ondelete="SET NULL"),
        nullable=True,
    )
    reason_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)


class ExecutorQueueItem(Base):
    __tablename__ = "executor_queue_items"
    __table_args__ = (CheckConstraint("position >= 0", name="ck_executor_queue_items_position"),)

    user_id: Mapped[int] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), primary_key=True
    )
    step_id: Mapped[int] = mapped_column(
        ForeignKey("order_steps.id", ondelete="CASCADE"), primary_key=True
    )
    position: Mapped[int] = mapped_column(Integer)


class OrderScrap(Base):
    """Брак операції й рішення майстра. Без `decided_at` він ще чекає."""

    __tablename__ = "order_scraps"
    __table_args__ = (
        CheckConstraint("qty > 0", name="ck_order_scraps_qty"),
        CheckConstraint(
            "rework_qty >= 0 AND replace_qty >= 0 AND writeoff_qty >= 0"
            " AND rework_qty + replace_qty + writeoff_qty"
            " = CASE WHEN decided_at IS NULL THEN 0 ELSE qty END",
            name="ck_order_scraps_decision",
        ),
        Index("ix_order_scraps_step", "step_id"),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    step_id: Mapped[int] = mapped_column(
        ForeignKey("order_steps.id", name="fk_order_scraps_step_id", ondelete="CASCADE")
    )
    qty: Mapped[int] = mapped_column(Integer)
    reason: Mapped[str] = mapped_column(String(500))
    created_by: Mapped[int | None] = mapped_column(
        ForeignKey("users.id", name="fk_order_scraps_created_by", ondelete="SET NULL"),
        nullable=True,
    )
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    rework_qty: Mapped[int] = mapped_column(Integer, default=0, server_default="0")
    replace_qty: Mapped[int] = mapped_column(Integer, default=0, server_default="0")
    writeoff_qty: Mapped[int] = mapped_column(Integer, default=0, server_default="0")
    rework_order_id: Mapped[int | None] = mapped_column(
        ForeignKey("orders.id", name="fk_order_scraps_rework_order_id", ondelete="SET NULL"),
        nullable=True,
    )
    replace_order_id: Mapped[int | None] = mapped_column(
        ForeignKey("orders.id", name="fk_order_scraps_replace_order_id", ondelete="SET NULL"),
        nullable=True,
    )
    decided_by: Mapped[int | None] = mapped_column(
        ForeignKey("users.id", name="fk_order_scraps_decided_by", ondelete="SET NULL"),
        nullable=True,
    )
    decided_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)


class OperatorUndo(Base):
    __tablename__ = "operator_undo"

    id: Mapped[int] = mapped_column(primary_key=True)
    actor_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"))
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )
    kind: Mapped[str] = mapped_column(String(32))
    snapshot: Mapped[str] = mapped_column(Text)


class WorkSchedule(Base):
    __tablename__ = "work_schedules"
    __table_args__ = (
        Index("uq_work_schedules_name", func.lower(text("name")), unique=True),
        Index(
            "uq_work_schedules_default",
            "is_default",
            unique=True,
            postgresql_where=text("is_default"),
        ),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str] = mapped_column(String(200))
    is_default: Mapped[bool] = mapped_column(Boolean, default=False, server_default="false")
    is_active: Mapped[bool] = mapped_column(Boolean, default=True, server_default="true")
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )
    versions: Mapped[list[WorkScheduleVersion]] = relationship(
        cascade="all, delete-orphan", order_by="WorkScheduleVersion.valid_from"
    )


class WorkScheduleVersion(Base):
    """Час графіка з певної дати: зміна не перераховує минулі дні."""

    __tablename__ = "work_schedule_versions"
    __table_args__ = (
        UniqueConstraint("schedule_id", "valid_from", name="uq_work_schedule_versions_from"),
        CheckConstraint("start_time < end_time", name="ck_work_schedule_versions_time"),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    schedule_id: Mapped[int] = mapped_column(
        ForeignKey(
            "work_schedules.id", name="fk_work_schedule_versions_schedule_id", ondelete="CASCADE"
        )
    )
    valid_from: Mapped[date] = mapped_column(Date)
    start_time: Mapped[time] = mapped_column(Time)
    end_time: Mapped[time] = mapped_column(Time)
    breaks: Mapped[list[WorkScheduleBreak]] = relationship(
        cascade="all, delete-orphan", order_by="WorkScheduleBreak.start_time"
    )


class WorkScheduleBreak(Base):
    __tablename__ = "work_schedule_breaks"
    __table_args__ = (
        CheckConstraint("start_time < end_time", name="ck_work_schedule_breaks_time"),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    version_id: Mapped[int] = mapped_column(
        ForeignKey(
            "work_schedule_versions.id",
            name="fk_work_schedule_breaks_version_id",
            ondelete="CASCADE",
        ),
        index=True,
    )
    start_time: Mapped[time] = mapped_column(Time)
    end_time: Mapped[time] = mapped_column(Time)


class UserSchedule(Base):
    """Без запису на дату людина працює за основним графіком."""

    __tablename__ = "user_schedules"
    __table_args__ = (
        CheckConstraint("date_to IS NULL OR date_from <= date_to", name="ck_user_schedules_dates"),
        Index("ix_user_schedules_user", "user_id", "date_from"),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    user_id: Mapped[int] = mapped_column(
        ForeignKey("users.id", name="fk_user_schedules_user_id", ondelete="CASCADE")
    )
    schedule_id: Mapped[int] = mapped_column(
        ForeignKey("work_schedules.id", name="fk_user_schedules_schedule_id")
    )
    date_from: Mapped[date] = mapped_column(Date)
    date_to: Mapped[date | None] = mapped_column(Date, nullable=True)
    user: Mapped[User] = relationship()
    schedule: Mapped[WorkSchedule] = relationship()


class Absence(Base):
    """Без годин — цілі дні. Години бувають лише в запису на один день."""

    __tablename__ = "absences"
    __table_args__ = (
        CheckConstraint(
            "kind IN ('no_show', 'sick', 'vacation', 'unpaid', 'late')", name="ck_absences_kind"
        ),
        CheckConstraint("date_to IS NULL OR date_from <= date_to", name="ck_absences_dates"),
        CheckConstraint(
            "(time_from IS NULL AND time_to IS NULL)"
            " OR (date_to IS NOT NULL AND date_to = date_from)",
            name="ck_absences_part_day",
        ),
        CheckConstraint(
            "time_from IS NULL OR time_to IS NULL OR time_from < time_to",
            name="ck_absences_time",
        ),
        Index("ix_absences_user", "user_id", "date_from"),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    user_id: Mapped[int] = mapped_column(
        ForeignKey("users.id", name="fk_absences_user_id", ondelete="CASCADE")
    )
    kind: Mapped[str] = mapped_column(String(16))
    date_from: Mapped[date] = mapped_column(Date)
    date_to: Mapped[date | None] = mapped_column(Date, nullable=True)
    time_from: Mapped[time | None] = mapped_column(Time, nullable=True)
    time_to: Mapped[time | None] = mapped_column(Time, nullable=True)
    note: Mapped[str] = mapped_column(String(500), default="", server_default="")
    created_by: Mapped[int | None] = mapped_column(
        ForeignKey("users.id", name="fk_absences_created_by", ondelete="SET NULL"), nullable=True
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )
    user: Mapped[User] = relationship(foreign_keys=[user_id])


class ExtraWork(Base):
    """Додатковий час рахується лише погодженим."""

    __tablename__ = "extra_work"
    __table_args__ = (
        CheckConstraint("start_time < end_time", name="ck_extra_work_time"),
        CheckConstraint("status IN ('draft', 'approved')", name="ck_extra_work_status"),
        Index("ix_extra_work_date", "work_date", "user_id"),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    user_id: Mapped[int] = mapped_column(
        ForeignKey("users.id", name="fk_extra_work_user_id", ondelete="CASCADE")
    )
    work_date: Mapped[date] = mapped_column(Date)
    start_time: Mapped[time] = mapped_column(Time)
    end_time: Mapped[time] = mapped_column(Time)
    work_note: Mapped[str] = mapped_column(String(500), default="", server_default="")
    status: Mapped[str] = mapped_column(String(16), default="draft", server_default="draft")
    created_by: Mapped[int | None] = mapped_column(
        ForeignKey("users.id", name="fk_extra_work_created_by", ondelete="SET NULL"), nullable=True
    )
    approved_by: Mapped[int | None] = mapped_column(
        ForeignKey("users.id", name="fk_extra_work_approved_by", ondelete="SET NULL"),
        nullable=True,
    )
    approved_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )
    user: Mapped[User] = relationship(foreign_keys=[user_id])
    approver: Mapped[User | None] = relationship(foreign_keys=[approved_by])
