from app.worktime import Away, Shift, day_time, part_state

BREAKS = ((600, 615), (720, 780), (900, 915))
MAIN = Shift(480, 1020, BREAKS)
EVENING = Shift(1020, 1200)


def day(shift=MAIN, away=(), approved=(), drafts=()):
    return day_time(shift, BREAKS, list(away), approved, drafts)


def test_full_day_is_seven_and_a_half_hours() -> None:
    result = day()
    assert (result.planned, result.base, result.extra, result.kind) == (450, 450, 0, None)


def test_part_day_counts_only_time_at_work() -> None:
    # З обіду, з другої години, до обіду — як у погодженому макеті.
    assert day(away=[Away("late", None, 780)]).base == 225
    assert day(away=[Away("unpaid", None, 840)]).base == 165
    assert day(away=[Away("unpaid", 720, None)]).base == 225
    both = day(away=[Away("sick", None, 540), Away("sick", 960, None)])
    assert both.base == 450 - 60 - 60
    assert (both.kind, both.whole_day) == ("sick", False)


def test_whole_day_absence_leaves_no_hours_even_approved_ones() -> None:
    result = day(away=[Away("vacation")], approved=[(1020, 1140)])
    assert (result.base, result.extra, result.kind, result.whole_day) == (0, 0, "vacation", True)


def test_extra_time_needs_approval_and_never_counts_twice() -> None:
    assert day(approved=[(1020, 1200)]).extra == 180
    waiting = day(drafts=[(1020, 1140)])
    assert (waiting.extra, waiting.draft) == (0, 120)
    assert day(approved=[(960, 1140)]).extra == 120
    assert day(approved=[(1020, 1140), (1080, 1200)]).extra == 180


def test_saturday_uses_the_same_breaks() -> None:
    result = day(shift=None, approved=[(480, 1020)])
    assert (result.planned, result.base, result.extra) == (0, 0, 450)


def test_evening_shift_is_three_hours() -> None:
    assert day(shift=EVENING).base == 180


def test_day_off_shows_no_absence() -> None:
    assert day(shift=None, away=[Away("vacation")]).kind is None


def test_state_follows_the_clock() -> None:
    later = [Away("unpaid", None, 840)]
    assert part_state(later, 600) == "coming"
    assert part_state(later, 840) is None
    gone = [Away("unpaid", 720, None)]
    assert part_state(gone, 600) is None
    assert part_state(gone, 720) == "left"
    assert part_state([Away("sick", 600, 720)], 660) == "coming"
    assert part_state([Away("no_show")], 0) == "no_show"
