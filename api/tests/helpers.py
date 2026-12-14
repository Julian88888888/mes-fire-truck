import os

import psycopg


def insert_role(name: str) -> int:
    url = os.environ["ALEMBIC_DATABASE_URL"].replace("+psycopg", "", 1)
    with psycopg.connect(url, autocommit=True) as connection:
        row = connection.execute(
            "INSERT INTO roles (name) VALUES (%s) RETURNING id",
            (name,),
        ).fetchone()
        assert row is not None
        return int(row[0])


def delete_role(role_id: int) -> None:
    url = os.environ["ALEMBIC_DATABASE_URL"].replace("+psycopg", "", 1)
    with psycopg.connect(url, autocommit=True) as connection:
        connection.execute("DELETE FROM users WHERE role_id = %s", (role_id,))
        connection.execute("DELETE FROM roles WHERE id = %s", (role_id,))


def insert_user(
    *,
    surname: str,
    name: str,
    role_id: int,
    phone: str,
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


def insert_open_step(user_id: int, minutes: int, *, finished: bool = False) -> None:
    url = os.environ["ALEMBIC_DATABASE_URL"].replace("+psycopg", "", 1)
    with psycopg.connect(url, autocommit=True) as connection:
        row = connection.execute(
            """
            INSERT INTO batches (part_name, quantity, appeared_at)
            VALUES ('Навантаження', 1, NOW())
            RETURNING id
            """
        ).fetchone()
        assert row is not None
        connection.execute(
            """
            INSERT INTO route_steps (
                batch_id, position, operation_name, complexity, norm_seconds,
                assignee_id, appeared_at, finished_at
            )
            VALUES (%s, 0, 'Навантаження', 1, %s, %s, NOW(), CASE WHEN %s THEN NOW() ELSE NULL END)
            """,
            (row[0], minutes * 60, user_id, finished),
        )
