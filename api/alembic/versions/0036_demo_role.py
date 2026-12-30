"""demo role: shows the app, cannot delete or see login codes

Revision ID: 0036_demo_role
Revises: 0035_projects
Create Date: 2026-12-30
"""

from alembic import op

revision = "0036_demo_role"
down_revision = "0035_projects"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("INSERT INTO roles (code, name) VALUES ('demo', 'Демо')")


def downgrade() -> None:
    # Людей із цією роллю міграція не перепризначає: ключ users.role_id зупинить відкат.
    op.execute("DELETE FROM roles WHERE code = 'demo'")
