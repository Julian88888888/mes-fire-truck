"""shop sections, section of a person and section masters

Revision ID: 0029_sections
Revises: 0028_roles_professions
Create Date: 2026-12-28
"""

import sqlalchemy as sa
from alembic import op

revision = "0029_sections"
down_revision = "0028_roles_professions"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "sections",
        sa.Column("id", sa.Integer, sa.Identity(), primary_key=True),
        sa.Column("name", sa.String(200), nullable=False),
        sa.Column("is_active", sa.Boolean, nullable=False, server_default=sa.true()),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()
        ),
        sa.Column(
            "updated_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()
        ),
    )
    op.create_index("uq_sections_name", "sections", [sa.text("lower(name)")], unique=True)
    op.add_column("users", sa.Column("section_id", sa.Integer, nullable=True))
    op.create_foreign_key("fk_users_section_id", "users", "sections", ["section_id"], ["id"])
    op.create_table(
        "section_masters",
        sa.Column(
            "section_id",
            sa.Integer,
            sa.ForeignKey("sections.id", name="fk_section_masters_section_id"),
            primary_key=True,
        ),
        sa.Column(
            "user_id",
            sa.Integer,
            sa.ForeignKey("users.id", name="fk_section_masters_user_id", ondelete="CASCADE"),
            primary_key=True,
        ),
    )


def downgrade() -> None:
    op.drop_table("section_masters")
    op.drop_constraint("fk_users_section_id", "users", type_="foreignkey")
    op.drop_column("users", "section_id")
    op.drop_table("sections")
