import importlib.util
from pathlib import Path

import psycopg
import pytest
from tests.helpers import _db_url


def _load_import_module():
    candidates = [
        Path("/scripts/import_parts_xlsx.py"),
        Path(__file__).resolve().parents[2] / "scripts" / "import_parts_xlsx.py",
    ]
    for path in candidates:
        if path.is_file():
            spec = importlib.util.spec_from_file_location("import_parts_xlsx", path)
            assert spec is not None and spec.loader is not None
            module = importlib.util.module_from_spec(spec)
            spec.loader.exec_module(module)
            return module
    raise FileNotFoundError("Немає scripts/import_parts_xlsx.py. Змонтуйте ./scripts у /scripts.")


imp = _load_import_module()


def _payload(**overrides: object) -> dict[str, object]:
    part = {
        "code": "IMP-00-00-01",
        "name": "Втулка",
        "steps": [
            {
                "step_no": 1,
                "operation_name": "Балансування",
                "norm_minutes": "1.5",
                "complexity": 2,
            }
        ],
    }
    part.update(overrides)
    return {"parts": [part], "stats": {"parts": 1, "operations": 1, "steps": 1}}


def _part_row(code: str) -> tuple[object, ...] | None:
    with psycopg.connect(_db_url()) as connection:
        return connection.execute(
            "SELECT name, is_active FROM parts WHERE code = %s",
            (code,),
        ).fetchone()


def _route_norm(code: str) -> str | None:
    with psycopg.connect(_db_url()) as connection:
        row = connection.execute(
            """
            SELECT s.norm_minutes
            FROM part_route_steps s
            JOIN parts p ON p.id = s.part_id
            WHERE p.code = %s
            """,
            (code,),
        ).fetchone()
        return None if row is None else str(row[0])


def test_parse_norm_and_complexity_reject_bad_rows() -> None:
    with pytest.raises(imp.CatalogImportError, match="порожня норма"):
        imp.parse_norm("", "Рядок 2")
    with pytest.raises(imp.CatalogImportError, match="некоректна норма"):
        imp.parse_norm("abc", "Рядок 3")
    with pytest.raises(imp.CatalogImportError, match="цілим числом"):
        imp.parse_complexity("3.1", "Рядок 4")
    assert imp.parse_complexity("СФЦ", "Рядок 5") is None
    assert imp.parse_complexity("", "Рядок 6") is None
    assert imp.parse_norm("1,5", "Рядок 7") == "1.5"


def test_clip_audit_uses_shared_limit() -> None:
    from app.audit_limits import AUDIT_VALUE_LIMIT, clip_audit_value

    long_value = "x" * (AUDIT_VALUE_LIMIT + 10)
    clipped = imp._clip_audit(long_value)
    assert clipped == clip_audit_value(long_value)
    assert len(clipped) == AUDIT_VALUE_LIMIT
    assert clipped.endswith("…")


def test_parse_step_no_requires_positive_int() -> None:
    with pytest.raises(imp.CatalogImportError, match="номер кроку"):
        imp.parse_step_no(0, "Рядок 2")
    with pytest.raises(imp.CatalogImportError, match="номер кроку"):
        imp.parse_step_no("x", "Рядок 3")
    assert imp.parse_step_no(10, "Рядок 4") == 10


def test_apply_payload_inserts_and_skips_existing_code() -> None:
    imp.apply_payload(_payload())
    assert _part_row("IMP-00-00-01") == ("Втулка", True)
    first_norm = _route_norm("IMP-00-00-01")

    changed = _payload(name="Інша")
    changed["parts"][0]["steps"][0]["norm_minutes"] = "9"
    imp.apply_payload(changed)
    assert _part_row("IMP-00-00-01") == ("Втулка", True)
    assert _route_norm("IMP-00-00-01") == first_norm


def test_apply_payload_replace_updates_name_and_route() -> None:
    imp.apply_payload(_payload())
    changed = _payload(name="Інша")
    changed["parts"][0]["steps"][0]["norm_minutes"] = "9"
    imp.apply_payload(changed, replace=True)
    assert _part_row("IMP-00-00-01") == ("Інша", True)
    assert float(_route_norm("IMP-00-00-01") or "0") == 9


def test_apply_payload_replace_does_not_reactivate_disabled_part() -> None:
    imp.apply_payload(_payload())
    with psycopg.connect(_db_url(), autocommit=True) as connection:
        connection.execute(
            "UPDATE parts SET is_active = false WHERE code = %s",
            ("IMP-00-00-01",),
        )

    with pytest.raises(SystemExit, match="вимкнена"):
        imp.apply_payload(_payload(name="Інша"), replace=True)
    assert _part_row("IMP-00-00-01") == ("Втулка", False)

    imp.apply_payload(_payload(name="Інша"), replace=True, reactivate=True)
    assert _part_row("IMP-00-00-01") == ("Інша", True)


def test_apply_payload_rejects_duplicate_operation_names() -> None:
    with psycopg.connect(_db_url(), autocommit=True) as connection:
        connection.execute(
            """
            INSERT INTO operations (code, name, description, is_active)
            VALUES ('900', 'Балансування', '', true)
            """
        )
    with pytest.raises(SystemExit, match="кілька рядків"):
        imp.apply_payload(_payload())
    assert _part_row("IMP-00-00-01") is None


def test_apply_payload_rejects_duplicate_step_numbers() -> None:
    payload = _payload()
    payload["parts"][0]["steps"].append(
        {
            "step_no": 1,
            "operation_name": "Балансування",
            "norm_minutes": "2",
            "complexity": None,
        }
    )
    with pytest.raises(SystemExit, match="повторюється"):
        imp.apply_payload(payload)
    assert _part_row("IMP-00-00-01") is None
