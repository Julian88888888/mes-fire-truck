import psycopg
from app.settings import get_settings


def _db_url() -> str:
    return get_settings().alembic_database_url.replace("+psycopg", "", 1)


def insert_role(name: str, code: str) -> int:
    with psycopg.connect(_db_url(), autocommit=True) as connection:
        row = connection.execute(
            "INSERT INTO roles (code, name) VALUES (%s, %s) RETURNING id",
            (code, name),
        ).fetchone()
        assert row is not None
        return int(row[0])


def role_id_of(code: str) -> int:
    with psycopg.connect(_db_url(), autocommit=True) as connection:
        row = connection.execute("SELECT id FROM roles WHERE code = %s", (code,)).fetchone()
        assert row is not None
        return int(row[0])


def delete_role(role_id: int) -> None:
    with psycopg.connect(_db_url(), autocommit=True) as connection:
        connection.execute("DELETE FROM users WHERE role_id = %s", (role_id,))
        connection.execute("DELETE FROM roles WHERE id = %s", (role_id,))


def insert_user(
    *,
    surname: str,
    name: str,
    role_id: int,
    phone: str,
    employee_code: str,
    status: str = "active",
    absence: str = "none",
    qualification_level: int | None = None,
) -> None:
    with psycopg.connect(_db_url(), autocommit=True) as connection:
        connection.execute(
            """
            INSERT INTO users (surname, name, phone, role_id, status, employee_code, absence, qualification_level)
            VALUES (%s, %s, %s, %s, %s, %s, %s, %s)
            """,
            (surname, name, phone, role_id, status, employee_code, absence, qualification_level),
        )
        if absence != "none":
            connection.execute(
                """
                INSERT INTO absences (user_id, kind, date_from)
                SELECT id, absence, (now() AT TIME ZONE 'Europe/Kyiv')::date
                FROM users WHERE employee_code = %s
                """,
                (employee_code,),
            )
