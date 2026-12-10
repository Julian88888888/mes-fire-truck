import os

import psycopg


def insert_user(
    *,
    surname: str,
    name: str,
    phone: str,
    role_id: int,
    status: str = "active",
) -> None:
    url = os.environ["ALEMBIC_DATABASE_URL"].replace("+psycopg", "", 1)
    with psycopg.connect(url, autocommit=True) as connection:
        connection.execute(
            """
            INSERT INTO users (surname, name, phone, role_id, status)
            VALUES (%s, %s, %s, %s, %s)
            """,
            (surname, name, phone, role_id, status),
        )
