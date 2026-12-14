"""launched batches and route steps

Revision ID: 0009_batches
Revises: 0008_grade
Create Date: 2026-12-11
"""

from alembic import op
import sqlalchemy as sa

revision = "0009_batches"
down_revision = "0008_grade"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "batches",
        sa.Column("id", sa.Integer, sa.Identity(), primary_key=True),
        sa.Column("part_name", sa.String(200), nullable=False),
        sa.Column("quantity", sa.Integer, nullable=False),
        sa.Column("appeared_at", sa.DateTime(timezone=True), nullable=False),
    )
    op.create_table(
        "route_steps",
        sa.Column("id", sa.Integer, sa.Identity(), primary_key=True),
        sa.Column("batch_id", sa.Integer, sa.ForeignKey("batches.id", ondelete="CASCADE"), nullable=False),
        sa.Column("position", sa.Integer, nullable=False),
        sa.Column("operation_name", sa.String(200), nullable=False),
        sa.Column("complexity", sa.Integer, nullable=False),
        sa.Column("norm_seconds", sa.Integer, nullable=False),
        sa.Column("assignee_id", sa.Integer, sa.ForeignKey("users.id", ondelete="SET NULL"), nullable=True),
        sa.Column("appeared_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("finished_at", sa.DateTime(timezone=True), nullable=True),
    )


def downgrade() -> None:
    op.drop_table("route_steps")
    op.drop_table("batches")
