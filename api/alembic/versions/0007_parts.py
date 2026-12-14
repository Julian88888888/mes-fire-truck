"""part composition

Revision ID: 0007_parts
Revises: 0006_operations
Create Date: 2026-12-11
"""

from alembic import op
import sqlalchemy as sa

revision = "0007_parts"
down_revision = "0006_operations"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "parts",
        sa.Column("id", sa.Integer, sa.Identity(), primary_key=True),
        sa.Column("name", sa.String(200), nullable=False),
    )
    op.create_table(
        "part_operations",
        sa.Column("id", sa.Integer, sa.Identity(), primary_key=True),
        sa.Column("part_id", sa.Integer, sa.ForeignKey("parts.id", ondelete="CASCADE"), nullable=False),
        sa.Column("operation_id", sa.Integer, sa.ForeignKey("operations.id"), nullable=False),
        sa.Column("position", sa.Integer, nullable=False),
    )


def downgrade() -> None:
    op.drop_table("part_operations")
    op.drop_table("parts")
