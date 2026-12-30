"""Проєкти: строк, стан і прогноз за всіма нарядами."""

from __future__ import annotations

from collections import defaultdict
from datetime import date, datetime

from fastapi import APIRouter, Depends, HTTPException, Response
from pydantic import TypeAdapter
from sqlalchemy import func, select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app import clock
from app.audit import audit_text, record_audit
from app.auth import get_session, require_route
from app.dispatch import minutes_for
from app.forecast import OPEN, Forecast, build_forecast, seconds_left
from app.models import Order, OrderScrap, OrderStep, Project, User
from app.schemas import (
    ProjectCreate,
    ProjectDetailOut,
    ProjectOrderOut,
    ProjectOut,
    ProjectStepOut,
    ProjectUpdate,
    RowId,
)
from app.shared import shared
from app.shopcal import shop_day

router = APIRouter()
NAME_TAKEN = "Такий проєкт уже є."
STATUS_LABEL = {"active": "активний", "closed": "закритий"}
_LIST = TypeAdapter(list[ProjectOut])


def _clean_name(value: str) -> str:
    return " ".join(value.split())


def _required_name(value: str) -> str:
    name = _clean_name(value)
    if not name:
        raise HTTPException(status_code=422, detail="Вкажіть назву.")
    return name


async def project_for_order(
    session: AsyncSession, actor_id: int | None, *, name: str = "", project_id: int | None = None
) -> Project | None:
    """Проєкт для нового наряду: за номером або за назвою; нову назву додає сам.

    FOR KEY SHARE тримає рядок, щоб проєкт не видалили до кінця транзакції.
    """
    query = select(Project).with_for_update(read=True, key_share=True)
    if project_id is not None:
        project = await session.scalar(query.where(Project.id == project_id))
        if project is None:
            raise HTTPException(status_code=404, detail="Такого проєкту немає.")
    else:
        name = _clean_name(name)
        if not name:
            return None
        added = await session.scalar(
            insert(Project).values(name=name).on_conflict_do_nothing().returning(Project.id)
        )
        project = await session.scalar(query.where(func.lower(Project.name) == func.lower(name)))
        if project is None:
            raise HTTPException(status_code=409, detail="Проєкт щойно змінили. Спробуйте ще раз.")
        if added is not None:
            _audit(session, actor_id, project, "created", new=project.name)
    if project.status == "closed":
        # Нова робота означає, що проєкт знову триває.
        _set_status(session, actor_id, project, "active")
    return project


def _audit(
    session: AsyncSession,
    actor_id: int | None,
    project: Project,
    action: str,
    field: str = "",
    old: str | None = None,
    new: str | None = None,
) -> None:
    record_audit(
        session,
        actor_id=actor_id,
        entity_type="project",
        entity_id=project.id,
        action=action,
        field=field,
        old_value=old,
        new_value=new,
    )


def _set_status(session: AsyncSession, actor_id: int | None, project: Project, status: str) -> None:
    _audit(
        session,
        actor_id,
        project,
        "updated",
        "status",
        STATUS_LABEL[project.status],
        STATUS_LABEL[status],
    )
    project.status = status


async def _summaries(
    session: AsyncSession, forecast: Forecast, project_id: int | None = None
) -> list[ProjectOut]:
    projects = select(Project).order_by(
        Project.due_on.asc().nulls_last(), func.lower(Project.name), Project.id
    )
    counts = (
        select(Order.project_id, Order.status, func.count())
        .where(Order.project_id.is_not(None), Order.status != "cancelled")
        .group_by(Order.project_id, Order.status)
    )
    finished = (
        select(Order.project_id, func.max(OrderStep.finished_at))
        .join(OrderStep, OrderStep.order_id == Order.id)
        .where(Order.project_id.is_not(None), Order.status == "done")
        .group_by(Order.project_id)
    )
    scraps = (
        select(Order.project_id, func.sum(OrderScrap.qty))
        .join(OrderStep, OrderStep.order_id == Order.id)
        .join(OrderScrap, OrderScrap.step_id == OrderStep.id)
        .where(
            Order.project_id.is_not(None),
            Order.status != "cancelled",
            OrderScrap.decided_at.is_(None),
        )
        .group_by(Order.project_id)
    )
    if project_id is not None:
        projects = projects.where(Project.id == project_id)
        counts, finished, scraps = (
            query.where(Order.project_id == project_id) for query in (counts, finished, scraps)
        )
    by_status: dict[int, dict[str, int]] = defaultdict(dict)
    for key, status, count in await session.execute(counts):
        by_status[key][status] = count
    last_done = dict((await session.execute(finished)).all())
    waiting = dict((await session.execute(scraps)).all())
    plans = defaultdict(list)
    for plan in forecast.orders.values():
        plans[plan.order.project_id].append(plan)
    today = shop_day(forecast.now)

    result = []
    for project in await session.scalars(projects):
        count = by_status[project.id]
        total, done = sum(count.values()), count.get("done", 0)
        known = [plan.ready_at for plan in plans[project.id] if plan.ready_at is not None]
        ready_at = max(known, default=None)
        undated = total - done - len(known)
        moments = [value for value in (ready_at, last_done.get(project.id)) if value is not None]
        days = [shop_day(value) for value in moments]
        if undated:
            # Робота ще є, тож раніше за сьогодні проєкт не закінчиться.
            days.append(today)
        late = 0
        if project.due_on is not None:
            late = sum(shop_day(value) > project.due_on for value in known)
        result.append(
            ProjectOut(
                id=project.id,
                name=project.name,
                due_on=project.due_on,
                status=project.status,  # type: ignore[arg-type]
                orders_total=total,
                orders_done=done,
                ready_at=ready_at,
                finished_at=last_done.get(project.id) if total and total == done else None,
                undated_orders=undated,
                approximate=any(plan.approximate for plan in plans[project.id]),
                late_orders=late,
                scrap_waiting=int(waiting.get(project.id) or 0),
                reserve_days=(project.due_on - max(days)).days
                if project.due_on is not None and days
                else None,
            )
        )
    return result


def _step_out(order: Order, step: OrderStep, forecast: Forecast) -> ProjectStepOut:
    start, end = forecast.steps.get(step.id, (None, None))
    left = 0.0
    if order.status == "draft":
        left = float(minutes_for(step.operation_name, step.norm_minutes, order.quantity))
    elif step.status in OPEN:
        left = seconds_left(step, forecast.now) / 60
    if step.status == "done":
        start, end = step.started_at, step.finished_at
    person = step.assignee
    return ProjectStepOut(
        id=step.id,
        step_no=step.step_no,
        operation_name=step.operation_name,
        status=step.status,  # type: ignore[arg-type]
        assignee_name=None if person is None else f"{person.surname} {person.name}".strip(),
        left_minutes=round(left),
        start=start,
        end=end,
    )


def _order_out(order: Order, forecast: Forecast) -> ProjectOrderOut:
    plan = forecast.orders.get(order.id)
    steps = sorted(order.steps, key=lambda row: row.step_no)
    finished: datetime | None = None
    if order.status == "done":
        finished = max((row.finished_at for row in steps if row.finished_at), default=None)
    return ProjectOrderOut(
        id=order.id,
        number=order.number,
        part_code=order.part.code,
        part_name=order.part.name,
        quantity=order.quantity,
        status=order.status,  # type: ignore[arg-type]
        hot=order.hot,
        ready_at=None if plan is None else plan.ready_at,
        finished_at=finished,
        problem="draft" if order.status == "draft" else plan and plan.problem,  # type: ignore[arg-type]
        approximate=plan is not None and plan.approximate,
        steps=[_step_out(order, step, forecast) for step in steps],
    )


async def _summary(session: AsyncSession, project_id: int) -> ProjectOut:
    return (await _summaries(session, await build_forecast(session), project_id))[0]


async def _project_or_404(session: AsyncSession, project_id: int) -> Project:
    project = await session.get(Project, project_id, with_for_update=True)
    if project is None:
        raise HTTPException(status_code=404, detail="Такого проєкту немає.")
    return project


async def _flush_name(session: AsyncSession) -> None:
    try:
        await session.flush()
    except IntegrityError:
        await session.rollback()
        raise HTTPException(status_code=409, detail=NAME_TAKEN) from None


@router.get("/api/projects", response_model=list[ProjectOut])
async def list_projects(
    session: AsyncSession = Depends(get_session),
    _: User = Depends(require_route("projects.list")),
) -> Response:
    async def build(own: AsyncSession) -> bytes:
        return _LIST.dump_json(await _summaries(own, await build_forecast(own)))

    return Response(await shared("projects.list", session, build), media_type="application/json")


@router.get("/api/projects/{project_id}", response_model=ProjectDetailOut)
async def read_project(
    project_id: RowId,
    session: AsyncSession = Depends(get_session),
    _: User = Depends(require_route("projects.read")),
) -> Response:
    async def build(own: AsyncSession) -> bytes | None:
        forecast = await build_forecast(own)
        found = await _summaries(own, forecast, project_id)
        if not found:
            return None
        orders = await own.scalars(
            select(Order)
            .options(
                selectinload(Order.part),
                selectinload(Order.steps).selectinload(OrderStep.assignee),
            )
            .where(Order.project_id == project_id, Order.status != "cancelled")
            .order_by(Order.id)
        )
        return (
            ProjectDetailOut(
                project=found[0],
                now=forecast.now,
                orders=[_order_out(order, forecast) for order in orders],
            )
            .model_dump_json()
            .encode()
        )

    body = await shared(f"projects.read:{project_id}", session, build)
    if body is None:
        raise HTTPException(status_code=404, detail="Такого проєкту немає.")
    return Response(body, media_type="application/json")


@router.post("/api/projects", response_model=ProjectOut, status_code=201)
async def create_project(
    payload: ProjectCreate,
    session: AsyncSession = Depends(get_session),
    current: User = Depends(require_route("projects.create")),
) -> ProjectOut:
    actor_id = current.id
    project = Project(name=_required_name(payload.name), due_on=payload.due_on)
    session.add(project)
    await _flush_name(session)
    _audit(session, actor_id, project, "created", new=project.name)
    await session.commit()
    return await _summary(session, project.id)


def _day(value: date | None) -> str | None:
    return audit_text(None if value is None else value.isoformat())


@router.patch("/api/projects/{project_id}", response_model=ProjectOut)
async def update_project(
    project_id: RowId,
    payload: ProjectUpdate,
    session: AsyncSession = Depends(get_session),
    current: User = Depends(require_route("projects.update")),
) -> ProjectOut:
    fields = payload.model_fields_set
    if not fields or any(getattr(payload, name) is None for name in fields - {"due_on"}):
        raise HTTPException(status_code=422, detail="Вкажіть назву, строк або стан.")
    actor_id = current.id
    project = await _project_or_404(session, project_id)
    if payload.name is not None and (name := _required_name(payload.name)) != project.name:
        _audit(session, actor_id, project, "updated", "name", project.name, name)
        project.name = name
    if "due_on" in fields and payload.due_on != project.due_on:
        _audit(
            session,
            actor_id,
            project,
            "updated",
            "due_on",
            _day(project.due_on),
            _day(payload.due_on),
        )
        project.due_on = payload.due_on
    if payload.status is not None and payload.status != project.status:
        _set_status(session, actor_id, project, payload.status)
    project.updated_at = clock.now()
    await _flush_name(session)
    await session.commit()
    return await _summary(session, project_id)


@router.delete("/api/projects/{project_id}", status_code=204)
async def delete_project(
    project_id: RowId,
    session: AsyncSession = Depends(get_session),
    current: User = Depends(require_route("projects.delete")),
) -> None:
    project = await _project_or_404(session, project_id)
    if await session.scalar(select(Order.id).where(Order.project_id == project.id).limit(1)):
        raise HTTPException(
            status_code=409, detail="У проєкті є наряди. Його можна лише закрити."
        )
    _audit(session, current.id, project, "deleted", old=project.name)
    await session.delete(project)
    await session.commit()
