"""stable role codes

Revision ID: 0010_role_codes
Revises: 0009_drop_operation_complexity
Create Date: 2026-12-15
"""

import sqlalchemy as sa
from alembic import op

revision = "0010_role_codes"
down_revision = "0009_drop_operation_complexity"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("roles", sa.Column("code", sa.String(32), nullable=True))
    op.execute(
        """
        UPDATE roles
        SET code = CASE id
            WHEN 1 THEN 'admin'
            WHEN 2 THEN 'manager'
            WHEN 3 THEN 'technologist'
            WHEN 4 THEN 'employee'
            ELSE 'role-' || id::text
        END,
        name = CASE id WHEN 4 THEN 'Співробітник' ELSE name END
        """
    )
    op.alter_column("roles", "code", nullable=False)
    op.create_unique_constraint("uq_roles_code", "roles", ["code"])


def downgrade() -> None:
    op.execute("UPDATE roles SET name = 'Виконавець' WHERE id = 4 AND code = 'employee'")
    op.drop_constraint("uq_roles_code", "roles", type_="unique")
    op.drop_column("roles", "code")
