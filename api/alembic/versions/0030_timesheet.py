"""work schedules, absences with dates and extra time

Revision ID: 0030_timesheet
Revises: 0029_sections
Create Date: 2026-12-28
"""

import sqlalchemy as sa
from alembic import op

revision = "0030_timesheet"
down_revision = "0029_sections"
branch_labels = None
depends_on = None

FIRST_DAY = "2020-01-01"
OLD_STATES = ("none", "vacation", "sick")
STATES = (*OLD_STATES, "unpaid", "no_show", "coming", "left")


def _quoted(values: tuple[str, ...]) -> str:
    return ", ".join(f"'{value}'" for value in values)


def _stamp(name: str) -> sa.Column:
    return sa.Column(
        name, sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()
    )


def _user(name: str, table: str, *, nullable: bool = False) -> sa.Column:
    return sa.Column(
        name,
        sa.Integer,
        sa.ForeignKey(
            "users.id", name=f"fk_{table}_{name}", ondelete="SET NULL" if nullable else "CASCADE"
        ),
        nullable=nullable,
    )


def upgrade() -> None:
    op.create_table(
        "work_schedules",
        sa.Column("id", sa.Integer, sa.Identity(), primary_key=True),
        sa.Column("name", sa.String(200), nullable=False),
        sa.Column("is_default", sa.Boolean, nullable=False, server_default=sa.false()),
        sa.Column("is_active", sa.Boolean, nullable=False, server_default=sa.true()),
        _stamp("created_at"),
        _stamp("updated_at"),
    )
    op.create_index(
        "uq_work_schedules_name", "work_schedules", [sa.text("lower(name)")], unique=True
    )
    op.create_index(
        "uq_work_schedules_default",
        "work_schedules",
        ["is_default"],
        unique=True,
        postgresql_where=sa.text("is_default"),
    )
    op.create_table(
        "work_schedule_versions",
        sa.Column("id", sa.Integer, sa.Identity(), primary_key=True),
        sa.Column(
            "schedule_id",
            sa.Integer,
            sa.ForeignKey(
                "work_schedules.id",
                name="fk_work_schedule_versions_schedule_id",
                ondelete="CASCADE",
            ),
            nullable=False,
        ),
        sa.Column("valid_from", sa.Date, nullable=False),
        sa.Column("start_time", sa.Time, nullable=False),
        sa.Column("end_time", sa.Time, nullable=False),
        sa.UniqueConstraint("schedule_id", "valid_from", name="uq_work_schedule_versions_from"),
        sa.CheckConstraint("start_time < end_time", name="ck_work_schedule_versions_time"),
    )
    op.create_table(
        "work_schedule_breaks",
        sa.Column("id", sa.Integer, sa.Identity(), primary_key=True),
        sa.Column(
            "version_id",
            sa.Integer,
            sa.ForeignKey(
                "work_schedule_versions.id",
                name="fk_work_schedule_breaks_version_id",
                ondelete="CASCADE",
            ),
            nullable=False,
            index=True,
        ),
        sa.Column("start_time", sa.Time, nullable=False),
        sa.Column("end_time", sa.Time, nullable=False),
        sa.CheckConstraint("start_time < end_time", name="ck_work_schedule_breaks_time"),
    )
    op.create_table(
        "user_schedules",
        sa.Column("id", sa.Integer, sa.Identity(), primary_key=True),
        _user("user_id", "user_schedules"),
        sa.Column(
            "schedule_id",
            sa.Integer,
            sa.ForeignKey("work_schedules.id", name="fk_user_schedules_schedule_id"),
            nullable=False,
        ),
        sa.Column("date_from", sa.Date, nullable=False),
        sa.Column("date_to", sa.Date, nullable=True),
        sa.CheckConstraint(
            "date_to IS NULL OR date_from <= date_to", name="ck_user_schedules_dates"
        ),
    )
    op.create_index("ix_user_schedules_user", "user_schedules", ["user_id", "date_from"])
    op.create_table(
        "absences",
        sa.Column("id", sa.Integer, sa.Identity(), primary_key=True),
        _user("user_id", "absences"),
        sa.Column("kind", sa.String(16), nullable=False),
        sa.Column("date_from", sa.Date, nullable=False),
        sa.Column("date_to", sa.Date, nullable=True),
        sa.Column("time_from", sa.Time, nullable=True),
        sa.Column("time_to", sa.Time, nullable=True),
        sa.Column("note", sa.String(500), nullable=False, server_default=""),
        _user("created_by", "absences", nullable=True),
        _stamp("created_at"),
        sa.CheckConstraint(
            "kind IN ('no_show', 'sick', 'vacation', 'unpaid', 'late')", name="ck_absences_kind"
        ),
        sa.CheckConstraint("date_to IS NULL OR date_from <= date_to", name="ck_absences_dates"),
        # Години мають зміст лише для одного дня.
        sa.CheckConstraint(
            "(time_from IS NULL AND time_to IS NULL)"
            " OR (date_to IS NOT NULL AND date_to = date_from)",
            name="ck_absences_part_day",
        ),
        sa.CheckConstraint(
            "time_from IS NULL OR time_to IS NULL OR time_from < time_to",
            name="ck_absences_time",
        ),
    )
    op.create_index("ix_absences_user", "absences", ["user_id", "date_from"])
    op.create_table(
        "extra_work",
        sa.Column("id", sa.Integer, sa.Identity(), primary_key=True),
        _user("user_id", "extra_work"),
        sa.Column("work_date", sa.Date, nullable=False),
        sa.Column("start_time", sa.Time, nullable=False),
        sa.Column("end_time", sa.Time, nullable=False),
        sa.Column("work_note", sa.String(500), nullable=False, server_default=""),
        sa.Column("status", sa.String(16), nullable=False, server_default="draft"),
        _user("created_by", "extra_work", nullable=True),
        _user("approved_by", "extra_work", nullable=True),
        sa.Column("approved_at", sa.DateTime(timezone=True), nullable=True),
        _stamp("created_at"),
        sa.CheckConstraint("start_time < end_time", name="ck_extra_work_time"),
        sa.CheckConstraint("status IN ('draft', 'approved')", name="ck_extra_work_status"),
    )
    op.create_index("ix_extra_work_date", "extra_work", ["work_date", "user_id"])

    op.execute(
        "INSERT INTO work_schedules (name, is_default)"
        " VALUES ('Основний', true), ('Друга зміна', false)"
    )
    op.execute(
        "INSERT INTO work_schedule_versions (schedule_id, valid_from, start_time, end_time)"
        f" SELECT id, DATE '{FIRST_DAY}',"
        " CASE WHEN is_default THEN TIME '08:00' ELSE TIME '17:00' END,"
        " CASE WHEN is_default THEN TIME '17:00' ELSE TIME '20:00' END FROM work_schedules"
    )
    op.execute(
        "INSERT INTO work_schedule_breaks (version_id, start_time, end_time)"
        " SELECT v.id, b.s, b.e FROM work_schedule_versions v"
        " JOIN work_schedules w ON w.id = v.schedule_id AND w.is_default"
        " CROSS JOIN (VALUES (TIME '10:00', TIME '10:15'), (TIME '12:00', TIME '13:00'),"
        " (TIME '15:00', TIME '15:15')) AS b (s, e)"
    )
    # Поле показує стан «зараз», його ставить сервер за записами absences.
    op.drop_constraint("ck_users_absence", "users", type_="check")
    op.create_check_constraint("ck_users_absence", "users", f"absence IN ({_quoted(STATES)})")
    # Хто вже позначений відсутнім, лишається відсутнім: з сьогодні й без кінцевої дати.
    op.execute(
        "INSERT INTO absences (user_id, kind, date_from)"
        " SELECT id, absence, (now() AT TIME ZONE 'Europe/Kyiv')::date FROM users"
        " WHERE status = 'active' AND absence IN ('vacation', 'sick')"
    )


def downgrade() -> None:
    op.execute(f"UPDATE users SET absence = 'none' WHERE absence NOT IN ({_quoted(OLD_STATES)})")
    op.drop_constraint("ck_users_absence", "users", type_="check")
    op.create_check_constraint("ck_users_absence", "users", f"absence IN ({_quoted(OLD_STATES)})")
    for table in (
        "extra_work",
        "absences",
        "user_schedules",
        "work_schedule_breaks",
        "work_schedule_versions",
        "work_schedules",
    ):
        op.drop_table(table)
