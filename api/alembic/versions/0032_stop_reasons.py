"""a stop may wait for its reason, and we keep who wrote it

Revision ID: 0032_stop_reasons
Revises: 0031_step_stops
Create Date: 2026-12-29
"""

import sqlalchemy as sa
from alembic import op

revision = "0032_stop_reasons"
down_revision = "0031_step_stops"
branch_labels = None
depends_on = None

OLD = ("breakdown", "no_material", "no_tool", "drawing", "pause", "urgent", "released")
NEW = (*OLD, "other", "unknown")


def _allow(reasons: tuple[str, ...]) -> None:
    op.create_check_constraint(
        "ck_order_step_stops_reason",
        "order_step_stops",
        "reason IN (" + ", ".join(f"'{value}'" for value in reasons) + ")",
    )


def upgrade() -> None:
    op.drop_constraint("ck_order_step_stops_reason", "order_step_stops", type_="check")
    _allow(NEW)
    op.add_column(
        "order_step_stops",
        sa.Column("note", sa.String(200), nullable=False, server_default=""),
    )
    op.add_column("order_step_stops", sa.Column("reason_by", sa.Integer, nullable=True))
    op.create_foreign_key(
        "fk_order_step_stops_reason_by",
        "order_step_stops",
        "users",
        ["reason_by"],
        ["id"],
        ondelete="SET NULL",
    )
    op.add_column(
        "order_step_stops", sa.Column("reason_at", sa.DateTime(timezone=True), nullable=True)
    )


def downgrade() -> None:
    op.drop_column("order_step_stops", "reason_at")
    op.drop_constraint("fk_order_step_stops_reason_by", "order_step_stops", type_="foreignkey")
    op.drop_column("order_step_stops", "reason_by")
    op.drop_column("order_step_stops", "note")
    op.drop_constraint("ck_order_step_stops_reason", "order_step_stops", type_="check")
    # Стара схема не знає цих причин; найближча до них — «є питання».
    op.execute(
        "UPDATE order_step_stops SET reason = 'drawing' WHERE reason IN ('other', 'unknown')"
    )
    _allow(OLD)
