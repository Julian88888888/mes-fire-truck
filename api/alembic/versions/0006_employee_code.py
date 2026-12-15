"""employee code and absence

Revision ID: 0006_employee_code
Revises: 0005_one_phone
Create Date: 2026-12-15
"""

from alembic import op
import sqlalchemy as sa

revision = "0006_employee_code"
down_revision = "0005_one_phone"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.drop_constraint("uq_users_phone", "users", type_="unique")
    op.add_column("users", sa.Column("employee_code", sa.String(9), nullable=True))
    op.execute("UPDATE users SET employee_code = lpad(id::text, 6, '0')")
    op.alter_column("users", "employee_code", nullable=False)
    op.create_unique_constraint("uq_users_employee_code", "users", ["employee_code"])
    op.add_column(
        "users",
        sa.Column("absence", sa.String(16), nullable=False, server_default="none"),
    )
    op.create_check_constraint(
        "ck_users_absence",
        "users",
        "absence IN ('none', 'vacation', 'sick')",
    )


def downgrade() -> None:
    op.drop_constraint("ck_users_absence", "users", type_="check")
    op.drop_column("users", "absence")
    op.drop_constraint("uq_users_employee_code", "users", type_="unique")
    op.drop_column("users", "employee_code")
    op.create_unique_constraint("uq_users_phone", "users", ["phone"])
