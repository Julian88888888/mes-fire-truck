import os

import psycopg


def insert_user(
    *,
    surname: str,
    name: str,
    role_id: int,
    phone: str | None = None,
    phones: list[str] | None = None,
    status: str = "active",
) -> None:
    numbers = phones if phones is not None else [phone or ""]
    url = os.environ["ALEMBIC_DATABASE_URL"].replace("+psycopg", "", 1)
    with psycopg.connect(url, autocommit=True) as connection:
        user_id = connection.execute(
            """
            INSERT INTO users (surname, name, role_id, status)
            VALUES (%s, %s, %s, %s)
            RETURNING id
            """,
            (surname, name, role_id, status),
        ).fetchone()[0]
        for number in numbers:
            connection.execute(
                "INSERT INTO user_phones (user_id, phone) VALUES (%s, %s)",
                (user_id, number),
            )
