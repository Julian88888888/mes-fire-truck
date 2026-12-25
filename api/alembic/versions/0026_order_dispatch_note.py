"""store why a draft order was not dispatched

Revision ID: 0026_order_dispatch_note
Revises: 0025_step_handoff_exclusions
Create Date: 2026-12-24
"""

import sqlalchemy as sa
from alembic import op

revision = "0026_order_dispatch_note"
down_revision = "0025_step_handoff_exclusions"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "orders",
        sa.Column("dispatch_note", sa.String(500), nullable=False, server_default=""),
    )


def downgrade() -> None:
    op.drop_column("orders", "dispatch_note")
