"""drop operation complexity

Revision ID: 0009_drop_operation_complexity
Revises: 0008_drop_operation_norm
Create Date: 2026-12-15
"""

import sqlalchemy as sa
from alembic import op

revision = "0009_drop_operation_complexity"
down_revision = "0008_drop_operation_norm"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.drop_constraint("ck_operations_complexity", "operations", type_="check")
    op.drop_column("operations", "complexity")


def downgrade() -> None:
    op.add_column("operations", sa.Column("complexity", sa.Integer, nullable=True))
    op.create_check_constraint(
        "ck_operations_complexity",
        "operations",
        "complexity IS NULL OR (complexity >= 1 AND complexity <= 5)",
    )
