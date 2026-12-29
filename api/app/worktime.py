"""Розрахунок робочого часу. Лише дати й хвилини від півночі, без бази."""

from __future__ import annotations

from collections.abc import Iterable
from dataclasses import dataclass, field
from datetime import date, time

DAY_END = 24 * 60
Interval = tuple[int, int]


def minutes_of(value: time) -> int:
    return value.hour * 60 + value.minute


def time_of(minutes: int) -> time:
    return time(minutes // 60, minutes % 60)


def is_workday(day: date) -> bool:
    return day.weekday() < 5


@dataclass(frozen=True)
class Shift:
    start: int
    end: int
    breaks: tuple[Interval, ...] = ()


@dataclass(frozen=True)
class Away:
    """Без годин — увесь день. Порожній початок або кінець — від початку чи до кінця дня."""

    kind: str
    start: int | None = None
    end: int | None = None

    @property
    def whole_day(self) -> bool:
        return self.start is None and self.end is None

    @property
    def interval(self) -> Interval:
        return (self.start or 0, DAY_END if self.end is None else self.end)


@dataclass
class DayTime:
    planned: int = 0
    base: int = 0
    extra: int = 0
    draft: int = 0
    kind: str | None = None
    whole_day: bool = False
    segments: list[tuple[int, int, str]] = field(default_factory=list)


def subtract(intervals: Iterable[Interval], cuts: Iterable[Interval]) -> list[Interval]:
    result = sorted(intervals)
    for cut_start, cut_end in cuts:
        left: list[Interval] = []
        for start, end in result:
            if cut_end <= start or cut_start >= end:
                left.append((start, end))
                continue
            if start < cut_start:
                left.append((start, cut_start))
            if cut_end < end:
                left.append((cut_end, end))
        result = left
    return result


def merge(intervals: Iterable[Interval]) -> list[Interval]:
    result: list[Interval] = []
    for start, end in sorted(intervals):
        if result and start <= result[-1][1]:
            result[-1] = (result[-1][0], max(end, result[-1][1]))
        else:
            result.append((start, end))
    return result


def overlaps(left: Interval, right: Interval) -> bool:
    return left[0] < right[1] and right[0] < left[1]


def total(intervals: Iterable[Interval]) -> int:
    return sum(end - start for start, end in intervals)


def day_time(
    shift: Shift | None,
    extra_breaks: Iterable[Interval],
    away: list[Away],
    approved: Iterable[Interval],
    drafts: Iterable[Interval],
) -> DayTime:
    planned = subtract([(shift.start, shift.end)], shift.breaks) if shift else []
    cuts = [item.interval for item in away]
    base = subtract(planned, cuts)
    # Година графіка не може порахуватися ще й як додаткова.
    blocked = [*extra_breaks, *cuts]
    if shift:
        blocked.append((shift.start, shift.end))
    extra = subtract(merge(approved), blocked)
    draft = subtract(merge(drafts), [*blocked, *extra])
    result = DayTime(
        planned=total(planned), base=total(base), extra=total(extra), draft=total(draft)
    )
    if planned and away:
        whole = next((item for item in away if item.whole_day), None)
        result.kind = (whole or away[0]).kind
        result.whole_day = whole is not None
    missed = subtract(planned, base)
    for name, parts in (("base", base), ("away", missed), ("extra", extra), ("draft", draft)):
        result.segments.extend((start, end, name) for start, end in parts)
    result.segments.sort()
    return result


def part_state(away: list[Away], minute: int) -> str | None:
    """Стан людини зараз: причина на весь день, «ще прийде», «уже пішла» або на місці."""
    for item in away:
        if item.whole_day:
            return item.kind
    for item in away:
        start, end = item.interval
        if start <= minute < end:
            return "left" if item.end is None else "coming"
    return None
