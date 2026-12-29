"""every operation belongs to a group

Revision ID: 0034_operation_groups
Revises: 0033_scrap_split
Create Date: 2026-12-29
"""

import re

import sqlalchemy as sa
from alembic import op

revision = "0034_operation_groups"
down_revision = "0033_scrap_split"
branch_labels = None
depends_on = None

# Знімок правил на день міграції: пізніші зміни в застосунку її не чіпають.
RULES = (
    ("welding", r"зварю|сварк"),
    ("turning", r"токар|револьвер|расточ"),
    ("gears", r"^зубо|шліце|протяж"),
    ("milling", r"фрез"),
    ("drilling", r"сверд|різ.?бо"),
    ("grinding", r"шліф|полір|полиров|галт"),
    ("cutting", r"відріз|отрез|різан|загот|розріз|вируб"),
    ("heat", r"терм|гарт|цемент|відпуст"),
    ("cleaning", r"зачищ|очищ|знежир|промив|продув|піскостр"),
    ("control", r"випроб|контрол|дефект|баланс"),
    ("assembly", r"склад|слюс|збир|запрес|комплект|регул|підгон|правк|рихт"),
)
GROUPS = (*(code for code, _ in RULES), "other")


def _group_for(name: str) -> str:
    text = name.strip().lower()
    return next((code for code, pattern in RULES if re.search(pattern, text)), "other")


def upgrade() -> None:
    op.add_column(
        "operations",
        sa.Column("group_code", sa.String(16), nullable=False, server_default="other"),
    )
    connection = op.get_bind()
    rows = connection.execute(sa.text("SELECT id, name FROM operations")).all()
    values = [{"id": row.id, "code": _group_for(row.name)} for row in rows]
    if values:
        connection.execute(
            sa.text("UPDATE operations SET group_code = :code WHERE id = :id"), values
        )
    listed = ", ".join(f"'{code}'" for code in GROUPS)
    op.create_check_constraint("ck_operations_group", "operations", f"group_code IN ({listed})")


def downgrade() -> None:
    op.drop_constraint("ck_operations_group", "operations", type_="check")
    op.drop_column("operations", "group_code")
