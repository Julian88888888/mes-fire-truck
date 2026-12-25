---
name: add-migration
description: >-
  Adds an Alembic migration and matching SQLAlchemy model change for MES
  PostgreSQL. Use when changing database schema, tables, columns, or constraints.
---

# Додати міграцію

## Порядок

1. Подивись останній файл у `api/alembic/versions/` — наступний номер і `down_revision`.
2. Додай файл `api/alembic/versions/00NN_short_slug.py` з `revision`, `down_revision`, `upgrade`, `downgrade`.
3. Онови моделі в `api/app/models.py` під ту саму схему.
4. За потреби схеми в `schemas.py`, хелпери тестів (`api/tests/helpers.py`), якщо INSERT явно перелічує колонки.
5. Підніми або перезапусти API / виконай `alembic upgrade head` у контейнері — entrypoint робить upgrade при старті.
6. Онови `docs/database.md`: таблиці, колонки, ключі, діаграми і номер ревізії.
7. Додай або перепиши pytest під нову схему. Прожени тести API.

## Шаблон файлу

```python
"""short human reason

Revision ID: 00NN_short_slug
Revises: 00MM_previous
Create Date: YYYY-MM-DD
"""

import sqlalchemy as sa
from alembic import op

revision = "00NN_short_slug"
down_revision = "00MM_previous"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("users", sa.Column("example", sa.String(32), nullable=True))


def downgrade() -> None:
    op.drop_column("users", "example")
```

## Правила

- Одна логічна зміна схеми — одна ревізія. Не змішуй з UI.
- `downgrade` має відкочувати `upgrade`.
- Не створюй таблиці руками поза Alembic.
- Після міграції, яка чіпає людей/операції, перевір хелпери `insert_user` тощо.
