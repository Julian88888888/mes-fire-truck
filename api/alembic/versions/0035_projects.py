"""projects become a table with a due date, orders point to it

Revision ID: 0035_projects
Revises: 0034_operation_groups
Create Date: 2026-12-30
"""

import sqlalchemy as sa
from alembic import op

revision = "0035_projects"
down_revision = "0034_operation_groups"
branch_labels = None
depends_on = None

# Зайві пробіли й регістр не роблять проєкт іншим.
CLEAN = r"btrim(regexp_replace(project, '\s+', ' ', 'g'))"


def upgrade() -> None:
    op.create_table(
        "projects",
        sa.Column("id", sa.Integer(), sa.Identity(), primary_key=True),
        sa.Column("name", sa.String(200), nullable=False),
        sa.Column("due_on", sa.Date(), nullable=True),
        sa.Column("status", sa.String(16), nullable=False, server_default="active"),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()
        ),
        sa.Column(
            "updated_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()
        ),
        sa.CheckConstraint("status IN ('active', 'closed')", name="ck_projects_status"),
    )
    op.create_index("uq_projects_name_lower", "projects", [sa.text("lower(name)")], unique=True)
    op.add_column("orders", sa.Column("project_id", sa.Integer(), nullable=True))
    # Назва — з найранішого наряду проєкту.
    op.execute(
        f"""
        INSERT INTO projects (name)
        SELECT name FROM (
            SELECT DISTINCT ON (lower({CLEAN})) {CLEAN} AS name, id
            FROM orders WHERE {CLEAN} <> '' ORDER BY lower({CLEAN}), id
        ) AS first ORDER BY id
        """
    )
    op.execute(
        f"""
        UPDATE orders SET project_id = projects.id
        FROM projects WHERE lower(projects.name) = lower({CLEAN})
        """
    )
    op.create_foreign_key("fk_orders_project_id", "orders", "projects", ["project_id"], ["id"])
    op.create_index("ix_orders_project_id", "orders", ["project_id"])
    op.drop_column("orders", "project")


def downgrade() -> None:
    op.add_column(
        "orders", sa.Column("project", sa.String(200), nullable=False, server_default="")
    )
    op.execute(
        "UPDATE orders SET project = projects.name FROM projects"
        " WHERE projects.id = orders.project_id"
    )
    op.drop_index("ix_orders_project_id", table_name="orders")
    op.drop_constraint("fk_orders_project_id", "orders", type_="foreignkey")
    op.drop_column("orders", "project_id")
    op.drop_index("uq_projects_name_lower", table_name="projects")
    op.drop_table("projects")
