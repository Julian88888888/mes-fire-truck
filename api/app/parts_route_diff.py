from decimal import Decimal


def _operations_word(count: int) -> str:
    mod10 = count % 10
    mod100 = count % 100
    if mod10 == 1 and mod100 != 11:
        return "операція"
    if 2 <= mod10 <= 4 and not 12 <= mod100 <= 14:
        return "операції"
    return "операцій"


def _norm_text(value: object) -> str:
    text = format(Decimal(str(value)), "f")
    if "." in text:
        text = text.rstrip("0").rstrip(".")
    return text or "0"


def _keyed(steps: list[dict[str, object]]) -> list[tuple[tuple[str, int], int, dict[str, object]]]:
    seen: dict[str, int] = {}
    keyed: list[tuple[tuple[str, int], int, dict[str, object]]] = []
    for index, step in enumerate(steps):
        name = str(step["operation_name"])
        seen[name] = seen.get(name, 0) + 1
        keyed.append(((name, seen[name]), index, step))
    return keyed


def _step_out(
    *,
    kind: str,
    step: dict[str, object],
    before: dict[str, object] | None,
    after: dict[str, object] | None,
) -> dict[str, object]:
    source = after or before or step
    return {
        "kind": kind,
        "step_no": source.get("step_no"),
        "operation_name": str(source["operation_name"]),
        "norm_before": None if before is None else _norm_text(before["norm_minutes"]),
        "norm_after": None if after is None else _norm_text(after["norm_minutes"]),
        "complexity_before": None if before is None else before.get("complexity"),
        "complexity_after": None if after is None else after.get("complexity"),
    }


def diff_routes(
    current: list[dict[str, object]],
    incoming: list[dict[str, object]],
) -> dict[str, object]:
    current_keyed = _keyed(current)
    incoming_keyed = _keyed(incoming)
    current_by_key = {key: (index, step) for key, index, step in current_keyed}
    incoming_keys = {key for key, _index, _step in incoming_keyed}

    steps: list[dict[str, object]] = []
    for key, index, step in incoming_keyed:
        previous = current_by_key.get(key)
        if previous is None:
            steps.append(_step_out(kind="added", step=step, before=None, after=step))
            continue
        old_index, old_step = previous
        norm_changed = _norm_text(old_step["norm_minutes"]) != _norm_text(step["norm_minutes"])
        complexity_changed = old_step.get("complexity") != step.get("complexity")
        if norm_changed or complexity_changed:
            kind = "changed"
        elif old_index != index:
            kind = "moved"
        else:
            kind = "same"
        steps.append(_step_out(kind=kind, step=step, before=old_step, after=step))

    for key, _index, step in current_keyed:
        if key not in incoming_keys:
            steps.append(_step_out(kind="removed", step=step, before=step, after=None))

    return {
        "summary": (
            f"Було {len(current)} {_operations_word(len(current))}, "
            f"стане {len(incoming)} {_operations_word(len(incoming))}."
        ),
        "steps": steps,
    }
