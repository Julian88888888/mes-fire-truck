"""step teams, executor queue order and operator undo

Revision ID: 0023_operator_queue
Revises: 0022_parts_import_runs
Create Date: 2026-12-24
"""

import sqlalchemy as sa
from alembic import op

revision = "0023_operator_queue"
down_revision = "0022_parts_import_runs"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "order_step_assignees",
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
    op.create_index("ix_order_step_assignees_user_id", "order_step_assignees", ["user_id"])
    op.create_table(
        "executor_queue_items",
        sa.Column(
            "user_id",
            sa.Integer(),
            sa.ForeignKey("users.id", ondelete="CASCADE"),
            primary_key=True,
        ),
        sa.Column(
            "step_id",
            sa.Integer(),
            sa.ForeignKey("order_steps.id", ondelete="CASCADE"),
            primary_key=True,
        ),
        sa.Column("position", sa.Integer(), nullable=False),
        sa.CheckConstraint("position >= 0", name="ck_executor_queue_items_position"),
    )
    op.create_table(
        "operator_undo",
        sa.Column("id", sa.Integer(), sa.Identity(), primary_key=True),
        sa.Column(
            "actor_id",
            sa.Integer(),
            sa.ForeignKey("users.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            nullable=False,
            server_default=sa.func.now(),
        ),
        sa.Column("kind", sa.String(32), nullable=False),
        sa.Column("snapshot", sa.Text(), nullable=False),
    )
    op.create_index("ix_operator_undo_actor_id", "operator_undo", ["actor_id", "id"])


def downgrade() -> None:
    op.drop_index("ix_operator_undo_actor_id", table_name="operator_undo")
    op.drop_table("operator_undo")
    op.drop_table("executor_queue_items")
    op.drop_index("ix_order_step_assignees_user_id", table_name="order_step_assignees")
    op.drop_table("order_step_assignees")
