"""surname and capital role names

Revision ID: 0002_surname
Revises: 0001_users
Create Date: 2026-12-10
"""

from alembic import op
import sqlalchemy as sa

revision = "0002_surname"
down_revision = "0001_users"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("users", sa.Column("surname", sa.String(200), nullable=True))
    op.execute("UPDATE users SET surname = '' WHERE surname IS NULL")
    op.alter_column("users", "surname", nullable=False)
    op.execute(
        """
        UPDATE roles SET name = 'Адмін' WHERE id = 1;
        UPDATE roles SET name = 'Менеджер' WHERE id = 2;
        UPDATE roles SET name = 'Технолог' WHERE id = 3;
        UPDATE roles SET name = 'Виконавець' WHERE id = 4;
        """
    )


def downgrade() -> None:
    op.execute(
        """
        UPDATE roles SET name = 'адмін' WHERE id = 1;
        UPDATE roles SET name = 'менеджер' WHERE id = 2;
        UPDATE roles SET name = 'технолог' WHERE id = 3;
        UPDATE roles SET name = 'виконавець' WHERE id = 4;
        """
    )
    op.drop_column("users", "surname")
