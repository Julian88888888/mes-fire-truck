"""drop operation time norm

Revision ID: 0008_drop_operation_norm
Revises: 0007_operations
Create Date: 2026-12-15
"""

import sqlalchemy as sa
from alembic import op

revision = "0008_drop_operation_norm"
down_revision = "0007_operations"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.drop_constraint("ck_operations_default_time", "operations", type_="check")
    op.drop_column("operations", "default_time")


def downgrade() -> None:
    op.add_column(
        "operations",
        sa.Column("default_time", sa.Integer, nullable=False, server_default="0"),
    )
    op.create_check_constraint(
        "ck_operations_default_time",
        "operations",
        "default_time >= 0",
    )
