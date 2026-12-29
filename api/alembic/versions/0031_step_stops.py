"""periods when an operation stands still, with a reason

Revision ID: 0031_step_stops
Revises: 0030_timesheet
Create Date: 2026-12-29
"""

import sqlalchemy as sa
from alembic import op

revision = "0031_step_stops"
down_revision = "0030_timesheet"
branch_labels = None
depends_on = None

REASONS = ("breakdown", "no_material", "no_tool", "drawing", "pause", "urgent", "released")


def upgrade() -> None:
    op.create_table(
        "order_step_stops",
        sa.Column("id", sa.Integer, sa.Identity(), primary_key=True),
        sa.Column(
            "step_id",
            sa.Integer,
            sa.ForeignKey(
                "order_steps.id", name="fk_order_step_stops_step_id", ondelete="CASCADE"
            ),
            nullable=False,
        ),
        sa.Column("reason", sa.String(16), nullable=False),
        sa.Column("started_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("ended_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column(
            "stopped_by",
            sa.Integer,
            sa.ForeignKey(
                "users.id", name="fk_order_step_stops_stopped_by", ondelete="SET NULL"
            ),
            nullable=True,
        ),
        sa.CheckConstraint(
            "reason IN (" + ", ".join(f"'{value}'" for value in REASONS) + ")",
            name="ck_order_step_stops_reason",
        ),
        sa.CheckConstraint(
            "ended_at IS NULL OR started_at <= ended_at", name="ck_order_step_stops_time"
        ),
    )
    op.create_index("ix_order_step_stops_step", "order_step_stops", ["step_id", "started_at"])
    # Одночасно операція стоїть лише з однієї причини.
    op.create_index(
        "uq_order_step_stops_open",
        "order_step_stops",
        ["step_id"],
        unique=True,
        postgresql_where=sa.text("ended_at IS NULL"),
    )
    # Коли зупинили раніше, невідомо, тому точний облік починається з цього моменту.
    op.execute(
        "INSERT INTO order_step_stops (step_id, reason, started_at)"
        " SELECT s.id, CASE WHEN s.broken THEN 'breakdown' ELSE 'pause' END, now()"
        " FROM order_steps s JOIN orders o ON o.id = s.order_id"
        " WHERE (o.status IN ('in_progress', 'paused') AND s.status = 'in_progress' AND s.broken)"
        " OR (o.status = 'paused' AND s.status IN ('queued', 'assigned', 'in_progress'))"
    )


def downgrade() -> None:
    op.drop_table("order_step_stops")
