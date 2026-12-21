"""add complexity on part route steps

Revision ID: 0015_part_route_complexity
Revises: 0014_parts_and_routes
Create Date: 2026-03-21
"""

import sqlalchemy as sa
from alembic import op

revision = "0015_part_route_complexity"
down_revision = "0014_parts_and_routes"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "part_route_steps",
        sa.Column("complexity", sa.Integer(), nullable=True),
    )
    op.create_check_constraint(
        "ck_part_route_steps_complexity",
        "part_route_steps",
        "complexity IS NULL OR (complexity >= 1 AND complexity <= 5)",
    )


def downgrade() -> None:
    op.drop_constraint(
        "ck_part_route_steps_complexity",
        "part_route_steps",
        type_="check",
    )
    op.drop_column("part_route_steps", "complexity")
