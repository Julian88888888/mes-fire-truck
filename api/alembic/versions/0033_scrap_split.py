"""scrap waits for a decision and splits the route into batches

Revision ID: 0033_scrap_split
Revises: 0032_stop_reasons
Create Date: 2026-12-29
"""

import sqlalchemy as sa
from alembic import op

revision = "0033_scrap_split"
down_revision = "0032_stop_reasons"
branch_labels = None
depends_on = None


def _user(column: str) -> sa.Column:
    return sa.Column(
        column,
        sa.Integer,
        sa.ForeignKey("users.id", name=f"fk_order_scraps_{column}", ondelete="SET NULL"),
        nullable=True,
    )


def _batch(column: str) -> sa.Column:
    return sa.Column(
        column,
        sa.Integer,
        sa.ForeignKey("orders.id", name=f"fk_order_scraps_{column}", ondelete="SET NULL"),
        nullable=True,
    )


def upgrade() -> None:
    op.add_column("orders", sa.Column("parent_id", sa.Integer, nullable=True))
    op.add_column("orders", sa.Column("batch_kind", sa.String(16), nullable=True))
    op.create_foreign_key("fk_orders_parent_id", "orders", "orders", ["parent_id"], ["id"])
    op.create_index("ix_orders_parent_id", "orders", ["parent_id"])
    op.create_check_constraint(
        "ck_orders_batch",
        "orders",
        "(parent_id IS NULL AND batch_kind IS NULL)"
        " OR (parent_id IS NOT NULL AND batch_kind IS NOT NULL"
        " AND batch_kind IN ('rework', 'replace'))",
    )
    op.create_table(
        "order_scraps",
        sa.Column("id", sa.Integer, sa.Identity(), primary_key=True),
        sa.Column(
            "step_id",
            sa.Integer,
            sa.ForeignKey("order_steps.id", name="fk_order_scraps_step_id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("qty", sa.Integer, nullable=False),
        sa.Column("reason", sa.String(500), nullable=False),
        _user("created_by"),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("rework_qty", sa.Integer, nullable=False, server_default="0"),
        sa.Column("replace_qty", sa.Integer, nullable=False, server_default="0"),
        sa.Column("writeoff_qty", sa.Integer, nullable=False, server_default="0"),
        _batch("rework_order_id"),
        _batch("replace_order_id"),
        _user("decided_by"),
        sa.Column("decided_at", sa.DateTime(timezone=True), nullable=True),
        sa.CheckConstraint("qty > 0", name="ck_order_scraps_qty"),
        sa.CheckConstraint(
            "rework_qty >= 0 AND replace_qty >= 0 AND writeoff_qty >= 0"
            " AND rework_qty + replace_qty + writeoff_qty"
            " = CASE WHEN decided_at IS NULL THEN 0 ELSE qty END",
            name="ck_order_scraps_decision",
        ),
    )
    op.create_index("ix_order_scraps_step", "order_scraps", ["step_id"])


def downgrade() -> None:
    op.drop_table("order_scraps")
    op.drop_constraint("ck_orders_batch", "orders", type_="check")
    op.drop_index("ix_orders_parent_id", "orders")
    op.drop_constraint("fk_orders_parent_id", "orders", type_="foreignkey")
    # Партії лишаються звичайними нарядами зі своїми номерами.
    op.drop_column("orders", "batch_kind")
    op.drop_column("orders", "parent_id")
