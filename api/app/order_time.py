"""На що пішов час наряду: робота, черга, простій, перерви, поза графіком."""

from __future__ import annotations

from collections import Counter, defaultdict
from dataclasses import dataclass
from datetime import UTC, date, datetime, timedelta
from decimal import Decimal

from fastapi import APIRouter, Depends, HTTPException, Response
from pydantic import TypeAdapter
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app import clock
from app.auth import get_session, require_route
from app.forecast import SHIFT_FIELD, build_forecast, future_calendar, open_orders
from app.models import AuditEvent, Order, OrderStep, User
from app.orders import _order_or_404, _person_name
from app.schemas import (
    NowStateOut,
    OrderLiveOut,
    OrderShiftOut,
    OrderTimeOut,
    StepTimeOut,
    TimeReportOut,
    TimeReportRowOut,
    TimeSegmentOut,
    TimeTotalOut,
)
from app.shared import shared
from app.shopcal import Calendar, at_minute, load_calendar, shop_day
from app.stepclock import RELEASED, clock_seconds, current_stop

router = APIRouter()
KINDS = ("work", "queue", "idle", "break", "off")
MAX_REPORT_DAYS = 92
SHIFT_SHOWN = timedelta(days=2)


@dataclass(frozen=True)
class Segment:
    start: datetime
    end: datetime
    kind: str
    reason: str | None = None

    @property
    def seconds(self) -> float:
        return (self.end - self.start).total_seconds()


def _doing(step: OrderStep, start: datetime, end: datetime) -> list[tuple[datetime, datetime, str]]:
    """Що відбувалося з операцією: run, queue або причина зупинки."""
    stops = [
        (max(row.started_at, start), min(row.ended_at or end, end), row.reason)
        for row in step.stops
    ]
    points = {start, end}
    if step.started_at is not None:
        points.add(min(max(step.started_at, start), end))
    for left, right, _reason in stops:
        points.update((min(max(left, start), end), min(max(right, start), end)))
    ordered = sorted(points)
    result = []
    for left, right in zip(ordered, ordered[1:], strict=False):
        reason = next((row[2] for row in stops if row[0] <= left and right <= row[1]), None)
        if reason is None:
            running = step.started_at is not None and step.started_at <= left
            reason = "run" if running else "queue"
        result.append((left, right, "queue" if reason == RELEASED else reason))
    return result


def _classify(kind: str, doing: str) -> tuple[str, str | None]:
    """Спершу графік, потім причина."""
    if kind in {"off", "break"}:
        return kind, None
    if kind == "draft":
        return ("idle", "extra_draft") if doing == "run" else ("off", None)
    if doing not in {"run", "queue"}:
        return "idle", doing
    if kind == "away":
        return "idle", "away"
    return ("work" if doing == "run" else "queue"), None


def step_segments(
    calendar: Calendar, step: OrderStep, opened: datetime, now: datetime
) -> list[Segment]:
    end = step.finished_at or now
    start = min(opened, step.started_at or opened, end)
    result: list[Segment] = []
    for left, right, doing in _doing(step, start, end):
        for begin, finish, kind in calendar.spans(step.assignee_id, left, right):
            name, reason = _classify(kind, doing)
            last = result[-1] if result else None
            if last is not None and (last.kind, last.reason) == (name, reason):
                result[-1] = Segment(last.start, finish, name, reason)
            else:
                result.append(Segment(begin, finish, name, reason))
    return result


def totals(segments: list[Segment], step: OrderStep | None = None, now: datetime | None = None):
    """Секунди за видами й причинами простою."""
    kinds: Counter[str] = Counter()
    reasons: Counter[str] = Counter()
    for row in segments:
        kinds[row.kind] += row.seconds
        if row.reason is not None:
            reasons[row.reason] += row.seconds
    if (
        step is not None
        and now is not None
        and (step.started_at is None or any(row.reason == RELEASED for row in step.stops))
    ):
        # Після «зняти з роботи» початок попередньої спроби не зберігається, але час — так.
        lost = min(max(0, clock_seconds(step, now) - kinds["work"]), kinds["queue"])
        kinds["work"] += lost
        kinds["queue"] -= lost
    return kinds, reasons


def total_out(kinds: Counter[str], reasons: Counter[str]) -> TimeTotalOut:
    minutes = {name: round(kinds[name] / 60) for name in KINDS}
    return TimeTotalOut(
        **{f"{name}_minutes": value for name, value in minutes.items()},
        total_minutes=sum(minutes.values()),
        idle_reasons={name: round(value / 60) for name, value in sorted(reasons.items())},
    )


async def launched_at(session: AsyncSession, orders: list[Order]) -> dict[int, datetime]:
    result = {order.id: order.created_at for order in orders}
    rows = await session.scalars(
        select(AuditEvent)
        .where(
            AuditEvent.entity_type == "order",
            AuditEvent.entity_id.in_(result or {0}),
            AuditEvent.field == "status",
            AuditEvent.old_value == "draft",
        )
        .order_by(AuditEvent.id)
    )
    for event in rows:
        result[event.entity_id] = event.created_at
    return result


def opened_steps(order: Order, launched: datetime) -> list[tuple[OrderStep, datetime]]:
    """Операції, до яких уже дійшла черга, і момент, коли дійшла."""
    result = []
    moment: datetime | None = launched
    for step in sorted(order.steps, key=lambda row: row.step_no):
        if step.status == "skipped" or moment is None:
            break
        result.append((step, moment))
        moment = step.finished_at if step.status == "done" else None
    return result


def now_state(calendar: Calendar, order: Order, launched: datetime, now: datetime):
    opened = opened_steps(order, launched)
    if not opened or order.status not in {"in_progress", "paused"}:
        return None
    step, moment = opened[-1]
    if step.status == "done":
        return None
    kind = calendar.kind_at(step.assignee_id, now)
    stop = current_stop(step)
    if stop is not None:
        doing = "queue" if stop.reason == RELEASED else stop.reason
    else:
        doing = "run" if step.status == "in_progress" else "queue"
    name, reason = _classify(kind, doing)
    if name in {"break", "off"} and doing not in {"run", "queue"}:
        # Поломка важливіша за обід: показуємо, що операцію зупинено.
        name, reason = "idle", doing
    minutes = None
    if name in {"queue", "idle"}:
        kinds, reasons = totals(step_segments(calendar, step, moment, now), step, now)
        minutes = round((kinds["queue"] if name == "queue" else reasons[reason]) / 60)
    until = None
    if name in {"break", "off"} or reason in {"away", "extra_draft"}:
        until = calendar.next_work(step.assignee_id, now)
    return NowStateOut(kind=name, reason=reason, until=until, minutes=minutes)  # type: ignore[arg-type]


async def _last_shifts(session: AsyncSession, now: datetime) -> dict[int, OrderShiftOut]:
    result = {}
    rows = await session.scalars(
        select(AuditEvent)
        .where(
            AuditEvent.entity_type == "order",
            AuditEvent.field == SHIFT_FIELD,
            AuditEvent.created_at >= now - SHIFT_SHOWN,
        )
        .order_by(AuditEvent.id)
    )
    for event in rows:
        after, _, reason = (event.new_value or "").partition(" · ")
        result[event.entity_id] = OrderShiftOut(
            before=event.old_value or "", after=after, reason=reason
        )
    return result


_LIVE = TypeAdapter(list[OrderLiveOut])


@router.get("/api/orders/live", response_model=list[OrderLiveOut])
async def live_orders(
    session: AsyncSession = Depends(get_session),
    _: User = Depends(require_route("orders.list")),
) -> Response:
    """Стан відкритих нарядів саме зараз і дата готовності."""

    async def build(own: AsyncSession) -> bytes:
        return _LIVE.dump_json(await _live(own))

    return Response(await shared("orders.live", session, build), media_type="application/json")


async def _live(session: AsyncSession) -> list[OrderLiveOut]:
    now = clock.now()
    orders = await open_orders(session)
    if not orders:
        return []
    launched = await launched_at(session, orders)
    calendar = await future_calendar(session, now, back=min(launched.values()))
    forecast = await build_forecast(session, orders, calendar)
    shifts = await _last_shifts(session, now)
    return [
        OrderLiveOut(
            order_id=order_id,
            ready_at=plan.ready_at,
            approximate=plan.approximate,
            problem=plan.problem,  # type: ignore[arg-type]
            now=now_state(calendar, plan.order, launched[order_id], now),
            shift=shifts.get(order_id),
        )
        for order_id, plan in forecast.orders.items()
    ]


@router.get("/api/orders/{order_id}/time", response_model=OrderTimeOut)
async def order_time(
    order_id: int,
    session: AsyncSession = Depends(get_session),
    _: User = Depends(require_route("orders.read")),
) -> OrderTimeOut:
    now = clock.now()
    order = await _order_or_404(session, order_id)
    empty = OrderTimeOut(order_id=order.id, total=TimeTotalOut(), segments=[], steps=[])
    if order.status in {"draft", "cancelled"}:
        return empty
    launched = (await launched_at(session, [order]))[order.id]
    calendar = await load_calendar(session, shop_day(launched), shop_day(now))
    plans = {}
    if order.status in {"in_progress", "paused"}:
        plans = (await build_forecast(session)).steps
    opened = {step.id: moment for step, moment in opened_steps(order, launched)}
    kinds: Counter[str] = Counter()
    reasons: Counter[str] = Counter()
    for step in sorted(order.steps, key=lambda row: row.step_no):
        segments = (
            step_segments(calendar, step, opened[step.id], now) if step.id in opened else []
        )
        step_kinds, step_reasons = totals(segments, step, now)
        kinds.update(step_kinds)
        reasons.update(step_reasons)
        start, end = plans.get(step.id, (None, None))
        empty.segments.extend(
            TimeSegmentOut(start=row.start, end=row.end, kind=row.kind, reason=row.reason)  # type: ignore[arg-type]
            for row in segments
        )
        empty.steps.append(
            StepTimeOut(
                step_id=step.id,
                step_no=step.step_no,
                operation_name=step.operation_name,
                total=total_out(step_kinds, step_reasons),
                plan_start=start,
                plan_end=end,
            )
        )
    empty.total = total_out(kinds, reasons)
    return empty


@router.get("/api/accounting/time", response_model=TimeReportOut)
async def time_report(
    date_from: date,
    date_to: date,
    session: AsyncSession = Depends(get_session),
    _: User = Depends(require_route("accounting.time")),
) -> TimeReportOut:
    """Операції, закриті за період: спершу ті, де найбільше черги й простою."""
    if date_to < date_from:
        raise HTTPException(status_code=422, detail="Кінець періоду раніше за початок.")
    if (date_to - date_from).days >= MAX_REPORT_DAYS:
        raise HTTPException(status_code=422, detail="Період має бути не довший за три місяці.")
    first = at_minute(date_from, 0)
    last = at_minute(date_to + timedelta(days=1), 0)
    orders = list(
        await session.scalars(
            select(Order)
            .options(selectinload(Order.steps).selectinload(OrderStep.assignee))
            .where(
                Order.status.in_(("in_progress", "paused", "done")),
                Order.steps.any(
                    (OrderStep.status == "done")
                    & (OrderStep.finished_at >= first)
                    & (OrderStep.finished_at < last)
                ),
            )
        )
    )
    if not orders:
        return TimeReportOut(operations=[], people=[])
    launched = await launched_at(session, orders)
    since = min([first, *launched.values()])
    calendar = await load_calendar(session, shop_day(since), date_to)
    groups: dict[str, dict[int, list]] = {"operations": defaultdict(list), "people": defaultdict(list)}
    for order in orders:
        for step, moment in opened_steps(order, launched[order.id]):
            if step.status != "done" or step.finished_at is None:
                continue
            if not first <= step.finished_at.astimezone(UTC) < last:
                continue
            row = (step, *totals(step_segments(calendar, step, moment, last), step, last))
            groups["operations"][step.operation_id].append(row)
            if step.assignee_id is not None:
                groups["people"][step.assignee_id].append(row)

    def build(rows: dict[int, list], name) -> list[TimeReportRowOut]:
        result = []
        for key, items in rows.items():
            total = total_out(
                sum((item[1] for item in items), Counter()),
                sum((item[2] for item in items), Counter()),
            )
            result.append(
                TimeReportRowOut(
                    id=key,
                    name=name(items[0][0]),
                    count=len(items),
                    norm_minutes=sum(
                        (item[0].planned_minutes or Decimal("0") for item in items), Decimal("0")
                    ),
                    work_minutes=total.work_minutes,
                    queue_minutes=total.queue_minutes,
                    idle_minutes=total.idle_minutes,
                    idle_reasons=total.idle_reasons,
                )
            )
        result.sort(key=lambda row: (-(row.queue_minutes + row.idle_minutes), row.name))
        return result

    return TimeReportOut(
        operations=build(groups["operations"], lambda step: step.operation_name),
        people=build(groups["people"], lambda step: _person_name(step.assignee) or ""),
    )
