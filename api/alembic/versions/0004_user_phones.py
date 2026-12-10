"""several phones for one person

Revision ID: 0004_user_phones
Revises: 0003_phone_plus
Create Date: 2026-12-10
"""

from alembic import op
import sqlalchemy as sa

revision = "0004_user_phones"
down_revision = "0003_phone_plus"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "user_phones",
        sa.Column("id", sa.Integer, sa.Identity(), primary_key=True),
        sa.Column(
            "user_id",
            sa.Integer,
            sa.ForeignKey("users.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("phone", sa.String(32), nullable=False),
        sa.UniqueConstraint("phone", name="uq_user_phones_phone"),
    )
    op.execute(
        """
        INSERT INTO user_phones (user_id, phone)
        SELECT id, phone FROM users
        WHERE phone IS NOT NULL AND phone <> ''
        """
    )
    op.drop_constraint("uq_users_phone", "users", type_="unique")
    op.drop_column("users", "phone")


def downgrade() -> None:
    op.add_column("users", sa.Column("phone", sa.String(32), nullable=True))
    op.execute(
        """
        UPDATE users AS u
        SET phone = p.phone
        FROM (
            SELECT DISTINCT ON (user_id) user_id, phone
            FROM user_phones
            ORDER BY user_id, id
        ) AS p
        WHERE u.id = p.user_id
        """
    )
    op.execute("UPDATE users SET phone = '' WHERE phone IS NULL")
    op.alter_column("users", "phone", nullable=False)
    op.create_unique_constraint("uq_users_phone", "users", ["phone"])
    op.drop_table("user_phones")
