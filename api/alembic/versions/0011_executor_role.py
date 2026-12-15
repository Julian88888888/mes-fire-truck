"""name the shop-floor role executor

Revision ID: 0011_executor_role
Revises: 0010_role_codes
Create Date: 2026-12-15
"""

from alembic import op

revision = "0011_executor_role"
down_revision = "0010_role_codes"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute(
        "UPDATE roles SET code = 'executor', name = 'Виконавець' WHERE code = 'employee'"
    )


def downgrade() -> None:
    op.execute(
        "UPDATE roles SET code = 'employee', name = 'Співробітник' WHERE code = 'executor'"
    )
