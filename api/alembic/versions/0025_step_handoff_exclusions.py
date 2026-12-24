"""remember executors handed off a step

Revision ID: 0025_step_handoff_exclusions
Revises: 0024_operator_queue_data
Create Date: 2026-12-24
"""

import sqlalchemy as sa
from alembic import op

revision = "0025_step_handoff_exclusions"
down_revision = "0024_operator_queue_data"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "order_step_exclusions",
        sa.Column(
            "step_id",
            sa.Integer(),
            sa.ForeignKey("order_steps.id", ondelete="CASCADE"),
            primary_key=True,
        ),
        sa.Column(
            "user_id",
            sa.Integer(),
            sa.ForeignKey("users.id", ondelete="CASCADE"),
            primary_key=True,
        ),
    )
    op.create_index("ix_order_step_exclusions_user_id", "order_step_exclusions", ["user_id"])


def downgrade() -> None:
    op.drop_index("ix_order_step_exclusions_user_id", table_name="order_step_exclusions")
    op.drop_table("order_step_exclusions")
