"""drop operation skill and add executor qualification

Revision ID: 0012_qualification_level
Revises: 0011_executor_role
Create Date: 2026-12-16
"""

import sqlalchemy as sa
from alembic import op

revision = "0012_qualification_level"
down_revision = "0011_executor_role"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.drop_constraint("ck_user_operations_skill_level", "user_operations", type_="check")
    op.drop_column("user_operations", "skill_level")
    op.add_column("users", sa.Column("qualification_level", sa.Integer(), nullable=True))
    op.create_check_constraint(
        "ck_users_qualification_level",
        "users",
        "qualification_level IS NULL OR (qualification_level >= 1 AND qualification_level <= 5)",
    )


def downgrade() -> None:
    op.drop_constraint("ck_users_qualification_level", "users", type_="check")
    op.drop_column("users", "qualification_level")
    op.add_column(
        "user_operations",
        sa.Column("skill_level", sa.Integer(), nullable=False, server_default="1"),
    )
    op.alter_column("user_operations", "skill_level", server_default=None)
    op.create_check_constraint(
        "ck_user_operations_skill_level",
        "user_operations",
        "skill_level >= 1 AND skill_level <= 5",
    )
