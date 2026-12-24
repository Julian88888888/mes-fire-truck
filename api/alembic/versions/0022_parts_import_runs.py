"""journal of successful parts catalog imports

Revision ID: 0022_parts_import_runs
Revises: 0021_paused_no_journal
Create Date: 2026-12-23
"""

import sqlalchemy as sa
from alembic import op

revision = "0022_parts_import_runs"
down_revision = "0021_paused_no_journal"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "parts_import_runs",
        sa.Column("id", sa.Integer, sa.Identity(), primary_key=True),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            nullable=False,
            server_default=sa.func.now(),
        ),
        sa.Column(
            "actor_id",
            sa.Integer,
            sa.ForeignKey("users.id", ondelete="SET NULL"),
            nullable=True,
        ),
        sa.Column("filename", sa.String(255), nullable=False),
        sa.Column("mode", sa.String(32), nullable=False),
        sa.Column("reactivate", sa.Boolean, nullable=False, server_default=sa.false()),
        sa.Column("inserted", sa.Integer, nullable=False, server_default="0"),
        sa.Column("updated_parts", sa.Integer, nullable=False, server_default="0"),
        sa.Column("new_operations", sa.Integer, nullable=False, server_default="0"),
    )
    op.create_index(
        "ix_parts_import_runs_created_at",
        "parts_import_runs",
        ["created_at"],
    )


def downgrade() -> None:
    op.drop_index("ix_parts_import_runs_created_at", table_name="parts_import_runs")
    op.drop_table("parts_import_runs")
