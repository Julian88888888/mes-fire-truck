from __future__ import annotations

from collections.abc import Callable
from dataclasses import dataclass, field
from decimal import Decimal


def _fold(name: str) -> str:
    return " ".join(name.casefold().replace("ё", "е").split())


def canon_name(name: str) -> str:
    folded = _fold(name)
    replacements = (
        ("пило-отрезная", "пило-відрізна"),
        ("отрезная", "відрізна"),
        ("разметка", "розмітка"),
        ("розміткая", "розмітка"),
        ("запресовка", "запресовування"),
        ("зачистка", "зачищення"),
        ("чпу", "чпк"),
    )
    for source, target in replacements:
        if folded == source or folded.startswith(source + " ") or folded.startswith(source + "("):
            folded = target + folded[len(source) :]
            break
    if folded == "фрезерна" or folded.startswith("фрезерна ") or folded.startswith("фрезерна("):
        folded = "фрезерувальна" + folded[len("фрезерна") :]
    return folded


def names_match(left: str, right: str) -> bool:
    return canon_name(left) == canon_name(right)


def is_cnc(name: str) -> bool:
    folded = _fold(name)
    return "чпк" in folded or "чпу" in folded


def is_cutting(name: str) -> bool:
    folded = canon_name(name)
    return any(
        token in folded
        for token in (
            "різан",
            "відріз",
            "отрез",
            "пило-",
            "розрізуван",
            "заготівельна(різ",
        )
    )


def is_deburr(name: str) -> bool:
    folded = canon_name(name)
    return "зачищ" in folded or "зачист" in folded


def is_cutter_prep(name: str, route_has_cutting: bool) -> bool:
    return is_cutting(name) or (is_deburr(name) and route_has_cutting)


def is_weld(name: str) -> bool:
    folded = _fold(name)
    return "звар" in folded or "свар" in folded


def is_fitter(name: str) -> bool:
    folded = canon_name(name)
    return "слюсар" in folded or "комплектуван" in folded or is_deburr(name)


def is_marking(name: str) -> bool:
    folded = canon_name(name)
    return "розміт" in folded or "размет" in folded


def is_press(name: str) -> bool:
    return "запрес" in canon_name(name)


def is_turning(name: str) -> bool:
    return "токар" in canon_name(name)


def is_milling_family(name: str) -> bool:
    folded = canon_name(name)
    return "фрезер" in folded or "фрезерув" in folded or "електроероз" in folded or "электроэроз" in folded


def minutes_for(operation_name: str, norm: Decimal, quantity: int) -> Decimal:
    if is_cutting(operation_name) or is_deburr(operation_name):
        return Decimal(norm).quantize(Decimal("0.0001"))
    return (Decimal(norm) * quantity).quantize(Decimal("0.0001"))


def same_transfer_family(step_name: str, skill_name: str) -> bool:
    if is_turning(step_name):
        return is_turning(skill_name)
    if is_milling_family(step_name):
        return is_milling_family(skill_name)
    return names_match(step_name, skill_name)


PRESENT = "none"
COMING = "coming"
LEFT = "left"


def gets_work(absence: str) -> bool:
    """Хто прийде пізніше, той сьогодні ще працюватиме, тож роботу отримує."""
    return absence in {PRESENT, COMING}


def keeps_work(absence: str) -> bool:
    """Хто пішов раніше, той завтра продовжить, тож розпочате лишається за ним."""
    return absence in {PRESENT, COMING, LEFT}


@dataclass
class Person:
    id: int
    surname: str
    name: str
    employee_code: str
    absence: str
    status: str
    skills: set[str] = field(default_factory=set)
    skill_ids: set[int] = field(default_factory=set)

    @property
    def title(self) -> str:
        return " ".join(part for part in (self.surname, self.name) if part)

    def has_skill(self, operation_name: str) -> bool:
        return any(names_match(skill, operation_name) for skill in self.skills)

    def has_cnc(self) -> bool:
        return any(is_cnc(skill) for skill in self.skills)

    def is_welder(self) -> bool:
        return any(is_weld(skill) for skill in self.skills)

    def is_cutter(self) -> bool:
        return any(is_cutting(skill) for skill in self.skills)

    def family_ok(self, operation_name: str) -> bool:
        if self.has_skill(operation_name):
            return True
        if is_turning(operation_name) or is_milling_family(operation_name):
            return any(same_transfer_family(operation_name, skill) for skill in self.skills)
        return False


@dataclass
class RouteStep:
    step_no: int
    operation_id: int
    operation_name: str
    excluded: set[int] = field(default_factory=set)


def _route_has(steps: list[RouteStep], predicate) -> bool:
    return any(predicate(step.operation_name) for step in steps)


def _neighbor_weld(steps: list[RouteStep], index: int) -> bool:
    if index > 0 and is_weld(steps[index - 1].operation_name):
        return True
    if index + 1 < len(steps) and is_weld(steps[index + 1].operation_name):
        return True
    return False


def can_take(
    person: Person,
    steps: list[RouteStep],
    index: int,
    assigned: dict[int, int],
) -> bool:
    if person.status != "active" or not gets_work(person.absence):
        return False
    step = steps[index]
    if person.id in step.excluded:
        return False
    marking_ok = False
    if is_marking(step.operation_name) and index + 1 < len(steps):
        marking_ok = person.has_skill(steps[index + 1].operation_name)
    if not person.has_skill(step.operation_name) and not marking_ok:
        return False
    part_has_cnc = _route_has(steps, is_cnc)
    if person.has_cnc() and not part_has_cnc and not is_cnc(step.operation_name):
        if not person.has_skill(step.operation_name):
            return False
    if person.has_cnc() and is_fitter(step.operation_name) and not is_press(step.operation_name):
        previous_ids = {assigned[row.step_no] for row in steps[:index] if row.step_no in assigned}
        if person.id not in previous_ids:
            return False
    if is_fitter(step.operation_name) and _neighbor_weld(steps, index) and not person.is_welder():
        return False
    if person.is_welder() and not _route_has(steps, is_weld):
        return False
    if person.is_cutter() and is_deburr(step.operation_name) and not _route_has(steps, is_cutting):
        return False
    return True


def _did_same_operation(
    person_id: int,
    operation_name: str,
    history: list[tuple[int, str]],
) -> bool:
    return any(owner == person_id and names_match(done, operation_name) for owner, done in history)


def _run_length(person: Person, steps: list[RouteStep], index: int, assigned: dict[int, int]) -> int:
    length = 0
    for cursor in range(index, len(steps)):
        if can_take(person, steps, cursor, assigned):
            length += 1
            continue
        break
    return length


def pick_person(
    people: list[Person],
    steps: list[RouteStep],
    index: int,
    assigned: dict[int, int],
    loads: dict[int, Decimal],
    history: list[tuple[int, str]],
    effort: Callable[[int, Decimal], tuple] | None = None,
    urgent: bool = False,
) -> Person | None:
    """`effort` каже, коли людина закінчить із такою чергою; без нього порівнюємо хвилини."""
    candidates = [person for person in people if can_take(person, steps, index, assigned)]
    if not candidates:
        return None
    step = steps[index]
    previous_id = assigned.get(steps[index - 1].step_no) if index else None
    next_name = steps[index + 1].operation_name if index + 1 < len(steps) else None

    def cost(person: Person):
        load = loads.get(person.id, Decimal("0"))
        return load if effort is None else effort(person.id, load)

    def key(person: Person) -> tuple:
        load = cost(person)
        same = 0 if _did_same_operation(person.id, step.operation_name, history) else 1
        marking = 0
        marking_load = None
        if is_marking(step.operation_name) and next_name and person.has_skill(next_name):
            marking = 0
            marking_load = load
        elif is_marking(step.operation_name):
            marking = 1
            marking_load = load
        previous = 0 if previous_id == person.id and person.has_skill(step.operation_name) else 1
        run = -_run_length(person, steps, index, assigned)
        # Для термінової роботи головне, хто почне раніше.
        first = load if urgent else None
        return (
            first,
            same,
            marking,
            marking_load,
            previous,
            run,
            load,
            person.surname,
            person.employee_code,
            person.id,
        )

    return min(candidates, key=key)


def plan_route(
    people: list[Person],
    steps: list[RouteStep],
    loads: dict[int, Decimal],
    history: list[tuple[int, str]],
    quantity: int,
    norms: dict[int, Decimal],
) -> tuple[dict[int, int] | None, str]:
    assigned: dict[int, int] = {}
    names: list[str] = []
    working = dict(loads)
    by_id = {person.id: person for person in people}
    for index, step in enumerate(steps):
        chosen = pick_person(people, steps, index, assigned, working, history)
        if chosen is None:
            prefix = ", ".join(names)
            reason = f"[Нерозподілено: {step.operation_name}]"
            note = f"{prefix} {reason}".strip() if prefix else reason
            if not people:
                note = f"[Немає виконавця: {step.operation_name}]"
            return None, note
        assigned[step.step_no] = chosen.id
        names.append(chosen.title)
        added = minutes_for(step.operation_name, norms[step.step_no], quantity)
        working[chosen.id] = working.get(chosen.id, Decimal("0")) + added
        history = [*history, (chosen.id, step.operation_name)]
        by_id[chosen.id] = chosen
    return assigned, ""


def unique_chain(names: list[str]) -> list[str]:
    seen: set[str] = set()
    chain: list[str] = []
    for name in names:
        if not name or name in seen:
            continue
        seen.add(name)
        chain.append(name)
    return chain
