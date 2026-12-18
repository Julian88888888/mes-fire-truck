"""parts and part route steps

Revision ID: 0014_parts_and_routes
Revises: 0013_audit_events
Create Date: 2026-03-18
"""

import sqlalchemy as sa
from alembic import op

revision = "0014_parts_and_routes"
down_revision = "0013_audit_events"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "parts",
        sa.Column("id", sa.Integer, sa.Identity(), primary_key=True),
        sa.Column("code", sa.String(64), nullable=False, unique=True),
        sa.Column("name", sa.String(200), nullable=False),
        sa.Column("description", sa.String(2000), nullable=False, server_default=""),
        sa.Column("is_active", sa.Boolean, nullable=False, server_default=sa.true()),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            nullable=False,
            server_default=sa.func.now(),
        ),
        sa.Column(
            "updated_at",
            sa.DateTime(timezone=True),
            nullable=False,
            server_default=sa.func.now(),
        ),
    )
    op.create_table(
        "part_route_steps",
        sa.Column("id", sa.Integer, sa.Identity(), primary_key=True),
        sa.Column(
            "part_id",
            sa.Integer,
            sa.ForeignKey("parts.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("step_no", sa.Integer, nullable=False),
        sa.Column(
            "operation_id",
            sa.Integer,
            sa.ForeignKey("operations.id"),
            nullable=False,
        ),
        sa.Column("norm_minutes", sa.Numeric(12, 4), nullable=False),
        sa.UniqueConstraint("part_id", "step_no", name="uq_part_route_steps_part_step"),
        sa.CheckConstraint("step_no > 0", name="ck_part_route_steps_step_no"),
        sa.CheckConstraint("norm_minutes >= 0", name="ck_part_route_steps_norm"),
    )
    op.create_index(
        "ix_part_route_steps_operation_id",
        "part_route_steps",
        ["operation_id"],
    )


def downgrade() -> None:
    op.drop_index("ix_part_route_steps_operation_id", table_name="part_route_steps")
    op.drop_table("part_route_steps")
    op.drop_table("parts")
