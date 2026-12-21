"""orders and copied route steps

Revision ID: 0016_orders_and_steps
Revises: 0015_part_route_complexity
Create Date: 2026-12-21
"""

import sqlalchemy as sa
from alembic import op

revision = "0016_orders_and_steps"
down_revision = "0015_part_route_complexity"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("CREATE SEQUENCE orders_number_seq")
    op.create_table(
        "orders",
        sa.Column("id", sa.Integer, sa.Identity(), primary_key=True),
        sa.Column("number", sa.String(16), nullable=False, unique=True),
        sa.Column("part_id", sa.Integer, sa.ForeignKey("parts.id"), nullable=False),
        sa.Column("quantity", sa.Integer, nullable=False),
        sa.Column("planned_on", sa.Date, nullable=False),
        sa.Column("status", sa.String(16), nullable=False),
        sa.Column(
            "created_by",
            sa.Integer,
            sa.ForeignKey("users.id", ondelete="SET NULL"),
            nullable=True,
        ),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            nullable=False,
            server_default=sa.func.now(),
        ),
        sa.CheckConstraint("quantity > 0", name="ck_orders_quantity"),
        sa.CheckConstraint(
            "status IN ('in_progress', 'paused', 'done', 'cancelled')",
            name="ck_orders_status",
        ),
    )
    op.create_index("ix_orders_part_id", "orders", ["part_id"])
    op.create_index("ix_orders_status", "orders", ["status"])
    op.create_table(
        "order_steps",
        sa.Column("id", sa.Integer, sa.Identity(), primary_key=True),
        sa.Column(
            "order_id",
            sa.Integer,
            sa.ForeignKey("orders.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("step_no", sa.Integer, nullable=False),
        sa.Column("operation_id", sa.Integer, sa.ForeignKey("operations.id"), nullable=False),
        sa.Column("operation_code", sa.String(32), nullable=False),
        sa.Column("operation_name", sa.String(200), nullable=False),
        sa.Column("norm_minutes", sa.Numeric(12, 4), nullable=False),
        sa.Column("qty_in", sa.Integer, nullable=True),
        sa.Column("qty_good", sa.Integer, nullable=True),
        sa.Column("qty_scrap", sa.Integer, nullable=True),
        sa.Column("scrap_note", sa.String(500), nullable=False, server_default=""),
        sa.Column("planned_minutes", sa.Numeric(12, 4), nullable=True),
        sa.Column(
            "assignee_id",
            sa.Integer,
            sa.ForeignKey("users.id", ondelete="SET NULL"),
            nullable=True,
        ),
        sa.Column("status", sa.String(16), nullable=False),
        sa.Column("assigned_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("started_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("finished_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column(
            "finished_by",
            sa.Integer,
            sa.ForeignKey("users.id", ondelete="SET NULL"),
            nullable=True,
        ),
        sa.UniqueConstraint("order_id", "step_no", name="uq_order_steps_order_step"),
        sa.CheckConstraint("step_no > 0", name="ck_order_steps_step_no"),
        sa.CheckConstraint("norm_minutes >= 0", name="ck_order_steps_norm"),
        sa.CheckConstraint(
            "qty_in IS NULL OR qty_in >= 0",
            name="ck_order_steps_qty_in",
        ),
        sa.CheckConstraint(
            "qty_good IS NULL OR qty_good >= 0",
            name="ck_order_steps_qty_good",
        ),
        sa.CheckConstraint(
            "qty_scrap IS NULL OR qty_scrap >= 0",
            name="ck_order_steps_qty_scrap",
        ),
        sa.CheckConstraint(
            "status IN ('waiting', 'queued', 'assigned', 'in_progress', 'done', 'skipped')",
            name="ck_order_steps_status",
        ),
    )
    op.create_index("ix_order_steps_order_id", "order_steps", ["order_id"])
    op.create_index("ix_order_steps_assignee_id", "order_steps", ["assignee_id"])
    op.create_index("ix_order_steps_status", "order_steps", ["status"])
    op.create_index("ix_order_steps_operation_id", "order_steps", ["operation_id"])


def downgrade() -> None:
    op.drop_index("ix_order_steps_operation_id", table_name="order_steps")
    op.drop_index("ix_order_steps_status", table_name="order_steps")
    op.drop_index("ix_order_steps_assignee_id", table_name="order_steps")
    op.drop_index("ix_order_steps_order_id", table_name="order_steps")
    op.drop_table("order_steps")
    op.drop_index("ix_orders_status", table_name="orders")
    op.drop_index("ix_orders_part_id", table_name="orders")
    op.drop_table("orders")
    op.execute("DROP SEQUENCE orders_number_seq")
