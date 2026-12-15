"""operations and user operations

Revision ID: 0007_operations
Revises: 0006_employee_code
Create Date: 2026-12-15
"""

import sys
from pathlib import Path

import sqlalchemy as sa
from alembic import op

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))

from app.operation_names import OPERATION_NAMES

revision = "0007_operations"
down_revision = "0006_employee_code"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "operations",
        sa.Column("id", sa.Integer, sa.Identity(), primary_key=True),
        sa.Column("code", sa.String(32), nullable=False, unique=True),
        sa.Column("name", sa.String(200), nullable=False),
        sa.Column("description", sa.String(2000), nullable=False, server_default=""),
        sa.Column("default_time", sa.Integer, nullable=False, server_default="0"),
        sa.Column("complexity", sa.Integer, nullable=True),
        sa.Column("is_active", sa.Boolean, nullable=False, server_default=sa.true()),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            nullable=False,
            server_default=sa.func.now(),
        ),
        sa.Column(
            "updated_at",
            sa.DateTime(timezone=True),
            nullable=False,
            server_default=sa.func.now(),
        ),
        sa.CheckConstraint("default_time >= 0", name="ck_operations_default_time"),
        sa.CheckConstraint(
            "complexity IS NULL OR (complexity >= 1 AND complexity <= 5)",
            name="ck_operations_complexity",
        ),
    )
    operations = sa.table(
        "operations",
        sa.column("code", sa.String),
        sa.column("name", sa.String),
        sa.column("description", sa.String),
        sa.column("default_time", sa.Integer),
        sa.column("is_active", sa.Boolean),
    )
    op.bulk_insert(
        operations,
        [
            {
                "code": f"{index:03d}",
                "name": name,
                "description": "",
                "default_time": 0,
                "is_active": True,
            }
            for index, name in enumerate(OPERATION_NAMES, start=1)
        ],
    )
    op.create_table(
        "user_operations",
        sa.Column(
            "user_id",
            sa.Integer,
            sa.ForeignKey("users.id", ondelete="CASCADE"),
            primary_key=True,
        ),
        sa.Column(
            "operation_id",
            sa.Integer,
            sa.ForeignKey("operations.id"),
            primary_key=True,
        ),
        sa.Column("skill_level", sa.Integer, nullable=False),
        sa.CheckConstraint(
            "skill_level >= 1 AND skill_level <= 5",
            name="ck_user_operations_skill_level",
        ),
    )


def downgrade() -> None:
    op.drop_table("user_operations")
    op.drop_table("operations")
