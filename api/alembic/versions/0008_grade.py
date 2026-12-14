"""executor grade and skills

Revision ID: 0008_grade
Revises: 0007_parts
Create Date: 2026-12-11
"""

from alembic import op
import sqlalchemy as sa

revision = "0008_grade"
down_revision = "0007_parts"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("users", sa.Column("grade", sa.Integer, nullable=True))
    op.create_table(
        "user_operations",
        sa.Column("user_id", sa.Integer, sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False),
        sa.Column("operation_id", sa.Integer, sa.ForeignKey("operations.id"), nullable=False),
        sa.PrimaryKeyConstraint("user_id", "operation_id"),
    )


def downgrade() -> None:
    op.drop_table("user_operations")
    op.drop_column("users", "grade")
