"""operation catalog

Revision ID: 0006_operations
Revises: 0005_one_phone
Create Date: 2026-12-11
"""

from alembic import op
import sqlalchemy as sa

revision = "0006_operations"
down_revision = "0005_one_phone"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "operations",
        sa.Column("id", sa.Integer, sa.Identity(), primary_key=True),
        sa.Column("name", sa.String(200), nullable=False),
        sa.Column("complexity", sa.Integer, nullable=False),
        sa.Column("norm_seconds", sa.Integer, nullable=False),
    )


def downgrade() -> None:
    op.drop_table("operations")
