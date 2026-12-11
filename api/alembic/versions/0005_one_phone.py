"""one unique phone on the person

Revision ID: 0005_one_phone
Revises: 0004_user_phones
Create Date: 2026-12-11
"""

from alembic import op
import sqlalchemy as sa

revision = "0005_one_phone"
down_revision = "0004_user_phones"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("users", sa.Column("phone", sa.String(32), nullable=True))
    op.execute(
        """
        DO $$
        BEGIN
            IF EXISTS (
                SELECT 1
                FROM users AS u
                LEFT JOIN user_phones AS p ON p.user_id = u.id
                WHERE p.id IS NULL
            ) THEN
                RAISE EXCEPTION 'people without a phone cannot be migrated';
            END IF;
        END $$;
        """
    )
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
    op.alter_column("users", "phone", nullable=False)
    op.create_unique_constraint("uq_users_phone", "users", ["phone"])
    op.drop_table("user_phones")


def downgrade() -> None:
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
        """
    )
    op.drop_constraint("uq_users_phone", "users", type_="unique")
    op.drop_column("users", "phone")
