"""store phones with +380

Revision ID: 0003_phone_plus
Revises: 0002_surname
Create Date: 2026-12-10
"""

from alembic import op

revision = "0003_phone_plus"
down_revision = "0002_surname"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute(
        """
        UPDATE users
        SET phone = '+' || phone
        WHERE phone ~ '^380[0-9]{9}$'
        """
    )


def downgrade() -> None:
    op.execute(
        """
        UPDATE users
        SET phone = substring(phone from 2)
        WHERE phone ~ '^\\+380[0-9]{9}$'
        """
    )
