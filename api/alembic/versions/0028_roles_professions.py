"""shop roles, professions and patronymic

Revision ID: 0028_roles_professions
Revises: 0027_parts_import_run_items
Create Date: 2026-12-28
"""

import sqlalchemy as sa
from alembic import op

revision = "0028_roles_professions"
down_revision = "0027_parts_import_run_items"
branch_labels = None
depends_on = None

ROLES = [
    ("deputy_manager", "Заступник начальника цеху"),
    ("master_1", "Майстер 1"),
    ("master_2", "Майстер 2"),
    ("master_3", "Майстер 3"),
    ("work_distributor", "Розподілювач робіт"),
    ("dispatcher", "Диспетчер"),
    ("mechanic", "Механік"),
    ("storekeeper_1", "Комірник 1"),
    ("storekeeper_2", "Комірник 2"),
]


def upgrade() -> None:
    op.execute("UPDATE roles SET name = 'Начальник цеху' WHERE code = 'manager'")
    roles = sa.table("roles", sa.column("code", sa.String), sa.column("name", sa.String))
    op.bulk_insert(roles, [{"code": code, "name": name} for code, name in ROLES])
    op.create_table(
        "professions",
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
    op.create_index("uq_professions_name", "professions", [sa.text("lower(name)")], unique=True)
    op.add_column(
        "users", sa.Column("patronymic", sa.String(200), nullable=False, server_default="")
    )
    op.add_column("users", sa.Column("profession_id", sa.Integer, nullable=True))
    op.create_foreign_key(
        "fk_users_profession_id", "users", "professions", ["profession_id"], ["id"]
    )


def downgrade() -> None:
    op.drop_constraint("fk_users_profession_id", "users", type_="foreignkey")
    op.drop_column("users", "profession_id")
    op.drop_column("users", "patronymic")
    op.drop_table("professions")
    # Людей на нових ролях міграція не перепризначає: ключ users.role_id зупинить відкат.
    codes = ", ".join(f"'{code}'" for code, _ in ROLES)
    op.execute(f"DELETE FROM roles WHERE code IN ({codes})")
    op.execute("UPDATE roles SET name = 'Менеджер' WHERE code = 'manager'")
