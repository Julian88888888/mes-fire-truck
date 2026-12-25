"""store part codes written by a catalog import

Revision ID: 0027_parts_import_run_items
Revises: 0026_order_dispatch_note
Create Date: 2026-12-25
"""

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects.postgresql import JSONB

revision = "0027_parts_import_run_items"
down_revision = "0026_order_dispatch_note"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "parts_import_runs",
        sa.Column(
            "inserted_items",
            JSONB,
            nullable=False,
            server_default=sa.text("'[]'::jsonb"),
        ),
    )
    op.add_column(
        "parts_import_runs",
        sa.Column(
            "updated_items",
            JSONB,
            nullable=False,
            server_default=sa.text("'[]'::jsonb"),
        ),
    )


def downgrade() -> None:
    op.drop_column("parts_import_runs", "updated_items")
    op.drop_column("parts_import_runs", "inserted_items")
