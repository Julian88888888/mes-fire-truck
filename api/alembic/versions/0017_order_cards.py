"""order cards: draft, hot, project, breakdown and spent minutes

Revision ID: 0017_order_cards
Revises: 0016_orders_and_steps
Create Date: 2026-12-22
"""

import sqlalchemy as sa
from alembic import op

revision = "0017_order_cards"
down_revision = "0016_orders_and_steps"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "orders",
        sa.Column("hot", sa.Boolean(), nullable=False, server_default=sa.false()),
    )
    op.add_column(
        "orders",
        sa.Column("project", sa.String(200), nullable=False, server_default=""),
    )
    op.add_column(
        "orders",
        sa.Column("material", sa.String(200), nullable=False, server_default=""),
    )
    op.add_column("orders", sa.Column("last_handoff_step_no", sa.Integer(), nullable=True))
    op.add_column("orders", sa.Column("last_handoff_from", sa.String(200), nullable=True))
    op.add_column("orders", sa.Column("last_handoff_to", sa.String(200), nullable=True))
    op.drop_constraint("ck_orders_status", "orders", type_="check")
    op.create_check_constraint(
        "ck_orders_status",
        "orders",
        "status IN ('draft', 'in_progress', 'paused', 'done', 'cancelled')",
    )
    op.add_column(
        "order_steps",
        sa.Column("broken", sa.Boolean(), nullable=False, server_default=sa.false()),
    )
    op.add_column(
        "order_steps",
        sa.Column("spent_minutes", sa.Integer(), nullable=False, server_default="0"),
    )
    op.add_column(
        "order_steps",
        sa.Column("clock_started_at", sa.DateTime(timezone=True), nullable=True),
    )
    op.create_check_constraint(
        "ck_order_steps_spent",
        "order_steps",
        "spent_minutes >= 0",
    )
    op.execute(
        """
        UPDATE order_steps AS step
        SET clock_started_at = step.started_at
        FROM orders
        WHERE step.order_id = orders.id
          AND orders.status = 'in_progress'
          AND step.status = 'in_progress'
          AND step.started_at IS NOT NULL
        """
    )


def downgrade() -> None:
    op.drop_constraint("ck_order_steps_spent", "order_steps", type_="check")
    op.drop_column("order_steps", "clock_started_at")
    op.drop_column("order_steps", "spent_minutes")
    op.drop_column("order_steps", "broken")
    op.execute("UPDATE orders SET status = 'cancelled' WHERE status = 'draft'")
    op.drop_constraint("ck_orders_status", "orders", type_="check")
    op.create_check_constraint(
        "ck_orders_status",
        "orders",
        "status IN ('in_progress', 'paused', 'done', 'cancelled')",
    )
    op.drop_column("orders", "last_handoff_to")
    op.drop_column("orders", "last_handoff_from")
    op.drop_column("orders", "last_handoff_step_no")
    op.drop_column("orders", "material")
    op.drop_column("orders", "project")
    op.drop_column("orders", "hot")
