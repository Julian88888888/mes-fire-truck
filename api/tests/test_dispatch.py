from decimal import Decimal

from app.dispatch import (
    Person,
    RouteStep,
    can_take,
    canon_name,
    is_cutter_prep,
    minutes_for,
    pick_person,
    plan_route,
    unique_chain,
)


def person(pid: int, surname: str, *skills: str, absence: str = "none") -> Person:
    return Person(
        id=pid,
        surname=surname,
        name="",
        employee_code=f"E{pid:03d}",
        absence=absence,
        status="active",
        skills=set(skills),
    )


def route(*names: str) -> list[RouteStep]:
    return [
        RouteStep(step_no=index, operation_id=index, operation_name=name)
        for index, name in enumerate(names, start=1)
    ]


def test_aliases_match_mill_and_press() -> None:
    assert canon_name("Фрезерна") == canon_name("Фрезерувальна")
    assert canon_name("Запресовка") == canon_name("Запресовування")
    miller = person(1, "Трохименко", "Фрезерувальна")
    steps = route("Фрезерна")
    assert can_take(miller, steps, 0, {})


def test_absent_person_is_not_a_candidate() -> None:
    worker = person(1, "Бахмач", "Балансування", absence="vacation")
    assert not can_take(worker, route("Балансування"), 0, {})


def test_cnc_cannot_take_fitter_work_before_own_previous_step() -> None:
    cnc = person(1, "Назим", "Расточна з ЧПК (N)", "Слюсарна")
    fitter = person(2, "Бульба", "Слюсарна")
    steps = route("Расточна з ЧПК (N)", "Слюсарна")
    assert not can_take(cnc, steps, 1, {1: 2})
    assert can_take(cnc, steps, 1, {1: 1})
    assert can_take(fitter, steps, 1, {1: 1})


def test_cnc_can_take_press_first() -> None:
    cnc = person(1, "Назим", "Запресовка", "Расточна з ЧПК (N)")
    steps = route("Запресовка")
    assert can_take(cnc, steps, 0, {})


def test_welder_takes_fitter_next_to_welding() -> None:
    welder = person(1, "Фурса", "Зварювання", "Зачищення", "Комплектування")
    fitter = person(2, "Бульба", "Зачищення", "Комплектування")
    steps = route("Зварювання", "Зачищення")
    assert can_take(welder, steps, 1, {1: 1})
    assert not can_take(fitter, steps, 1, {1: 1})


def test_welder_skipped_when_route_has_no_welding() -> None:
    welder = person(1, "Фурса", "Зварювання", "Зачищення")
    cutter_deburr = person(2, "Прийма", "Зачищення")
    steps = route("Зачищення")
    assert not can_take(welder, steps, 0, {})
    assert can_take(cutter_deburr, steps, 0, {})


def test_cutter_cannot_deburr_without_cutting_on_route() -> None:
    cutter = person(1, "Прийма", "Пило-відрізна", "Зачищення")
    fitter = person(2, "Бульба", "Зачищення")
    steps = route("Зачищення")
    assert not can_take(cutter, steps, 0, {})
    with_cut = route("Пило-відрізна", "Зачищення")
    assert can_take(cutter, with_cut, 1, {1: 1})
    assert can_take(fitter, steps, 0, {})


def test_marking_can_go_to_next_operation_owner() -> None:
    miller = person(1, "Трохименко", "Фрезерувальна")
    steps = route("Розмітка", "Фрезерувальна")
    assert can_take(miller, steps, 0, {})


def test_priority_prefers_person_who_did_same_operation() -> None:
    first = person(1, "Авраменко", "Токарна")
    second = person(2, "Мороз", "Токарна")
    chosen = pick_person(
        [first, second],
        route("Токарна"),
        0,
        {},
        {1: Decimal("0"), 2: Decimal("0")},
        [(2, "Токарна")],
    )
    assert chosen is not None
    assert chosen.id == 2


def test_priority_keeps_previous_worker_when_they_can_continue() -> None:
    first = person(1, "Мороз", "Токарна", "Токарно-гвинторізна")
    second = person(2, "Коляда", "Токарно-гвинторізна")
    chosen = pick_person(
        [first, second],
        route("Токарна", "Токарно-гвинторізна"),
        1,
        {1: 1},
        {1: Decimal("20"), 2: Decimal("0")},
        [],
    )
    assert chosen is not None
    assert chosen.id == 1


def test_priority_prefers_longer_run_then_lower_load() -> None:
    long_run = person(1, "Коваль", "Токарна", "Токарно-гвинторізна")
    short_run = person(2, "Мороз", "Токарна")
    chosen = pick_person(
        [short_run, long_run],
        route("Токарна", "Токарно-гвинторізна"),
        0,
        {},
        {1: Decimal("40"), 2: Decimal("0")},
        [],
    )
    assert chosen is not None
    assert chosen.id == 1
    equal_a = person(3, "Авраменко", "Балансування")
    equal_b = person(4, "Бойко", "Балансування")
    lighter = pick_person(
        [equal_b, equal_a],
        route("Балансування"),
        0,
        {},
        {3: Decimal("5"), 4: Decimal("12")},
        [],
    )
    assert lighter is not None
    assert lighter.id == 3


def test_cutting_and_deburr_minutes_ignore_quantity() -> None:
    assert minutes_for("Пило-відрізна", Decimal("10"), 6) == Decimal("10.0000")
    assert minutes_for("Зачищення", Decimal("5"), 6) == Decimal("5.0000")
    assert minutes_for("Токарна", Decimal("8"), 6) == Decimal("48.0000")


def test_cutter_prep_covers_cutting_and_deburr_after_cutting() -> None:
    assert is_cutter_prep("Пило-отрезная", False) is True
    assert is_cutter_prep("Зачищення", True) is True
    assert is_cutter_prep("Зачищення", False) is False
    assert is_cutter_prep("Токарна", True) is False


def test_plan_route_all_or_nothing() -> None:
    worker = person(1, "Бахмач", "Балансування")
    assigned, note = plan_route(
        [worker],
        route("Балансування", "Вирубування"),
        {},
        [],
        2,
        {1: Decimal("10"), 2: Decimal("5")},
    )
    assert assigned is None
    assert "Бахмач" in note
    assert "[Нерозподілено: Вирубування]" in note


def test_unique_chain_keeps_first_appearance() -> None:
    assert unique_chain(["Прийма", "Мороз", "Мороз", "Бахмач"]) == ["Прийма", "Мороз", "Бахмач"]
