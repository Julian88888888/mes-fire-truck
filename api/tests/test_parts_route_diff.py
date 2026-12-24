from app.parts_route_diff import diff_routes


def _step(
    step_no: int,
    name: str,
    norm: str,
    complexity: int | None,
) -> dict[str, object]:
    return {
        "step_no": step_no,
        "operation_name": name,
        "norm_minutes": norm,
        "complexity": complexity,
    }


def test_diff_marks_added_step() -> None:
    current = [_step(1, "Відрізна", "1", 2)]
    incoming = [_step(1, "Відрізна", "1", 2), _step(2, "Токарна", "3", 1)]
    diff = diff_routes(current, incoming)
    kinds = [step["kind"] for step in diff["steps"]]
    assert kinds == ["same", "added"]
    assert diff["steps"][1]["operation_name"] == "Токарна"
    assert "стане 2" in str(diff["summary"])


def test_diff_marks_removed_step() -> None:
    current = [
        _step(1, "Відрізна", "1", 2),
        _step(2, "Токарна", "3", 1),
        _step(3, "Балансування", "4", 2),
    ]
    incoming = [_step(1, "Відрізна", "1", 2), _step(2, "Токарна", "3", 1)]
    diff = diff_routes(current, incoming)
    kinds = [step["kind"] for step in diff["steps"]]
    assert "removed" in kinds
    removed = next(step for step in diff["steps"] if step["kind"] == "removed")
    assert removed["operation_name"] == "Балансування"


def test_diff_marks_changed_norm() -> None:
    current = [_step(1, "Відрізна", "1", 2)]
    incoming = [_step(1, "Відрізна", "9", 2)]
    diff = diff_routes(current, incoming)
    assert diff["steps"][0]["kind"] == "changed"
    assert diff["steps"][0]["norm_before"] == "1"
    assert diff["steps"][0]["norm_after"] == "9"


def test_diff_marks_changed_complexity() -> None:
    current = [_step(1, "Відрізна", "1", 2)]
    incoming = [_step(1, "Відрізна", "1", 4)]
    diff = diff_routes(current, incoming)
    assert diff["steps"][0]["kind"] == "changed"
    assert diff["steps"][0]["complexity_before"] == 2
    assert diff["steps"][0]["complexity_after"] == 4


def test_diff_marks_reordered_steps() -> None:
    current = [_step(1, "Відрізна", "1", 2), _step(2, "Токарна", "3", 1)]
    incoming = [_step(1, "Токарна", "3", 1), _step(2, "Відрізна", "1", 2)]
    diff = diff_routes(current, incoming)
    kinds = [step["kind"] for step in diff["steps"]]
    assert kinds == ["moved", "moved"]
    assert [step["operation_name"] for step in diff["steps"]] == ["Токарна", "Відрізна"]


def test_diff_keeps_duplicate_adjacent_operations() -> None:
    current = [_step(1, "Токарна", "1", 2), _step(2, "Токарна", "1.5", 2)]
    incoming = [_step(1, "Токарна", "1", 2), _step(2, "Токарна", "4", 3)]
    diff = diff_routes(current, incoming)
    assert [step["kind"] for step in diff["steps"]] == ["same", "changed"]
    assert diff["steps"][1]["norm_before"] == "1.5"
    assert diff["steps"][1]["norm_after"] == "4"
    assert diff["steps"][1]["complexity_before"] == 2
    assert diff["steps"][1]["complexity_after"] == 3
