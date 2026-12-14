from datetime import datetime, timezone

from fastapi import Depends, FastAPI, HTTPException
from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.assign import Candidate, choose_assignee
from app.auth import get_session, issue_token, require_route, require_user
from app.models import Batch, Operation, Part, PartOperation, Role, RouteStep, User
from app.pages import pages_for
from app.phones import normalize_phone
from app.schemas import (
    LoginIn,
    LoginOut,
    MeOut,
    OperationCreate,
    OperationOut,
    PageOut,
    PartCreate,
    PartOut,
    RoleOut,
    SkillOut,
    StepOut,
    UserCreate,
    UserOut,
    AssigneeOut,
    BatchCreate,
    BatchOut,
    ExecutorOut,
    WorkOut,
)

app = FastAPI(title="MES")


def capital_first(value: str) -> str:
    text = value.strip()
    if not text:
        return ""
    return text[0].upper() + text[1:]


def to_user(user: User) -> UserOut:
    return UserOut(
        id=user.id,
        surname=user.surname,
        name=user.name,
        phone=user.phone,
        role_id=user.role_id,
        role_name=user.role.name,
        status=user.status,
        grade=user.grade,
        operations=[
            SkillOut(id=skill.id, name=skill.name)
            for skill in sorted(user.skills, key=lambda skill: skill.id)
        ],
    )


def page_outs(role_name: str) -> list[PageOut]:
    return [PageOut(id=page.id, path=page.path, title=page.title) for page in pages_for(role_name)]


def to_me(user: User) -> MeOut:
    return MeOut(**to_user(user).model_dump(), pages=page_outs(user.role.name))


@app.get("/api/health")
async def health() -> dict[str, str]:
    return {"status": "ok"}


@app.post("/api/auth/login", response_model=LoginOut)
async def login(payload: LoginIn, session: AsyncSession = Depends(get_session)) -> LoginOut:
    phone = normalize_phone(payload.phone)
    user = await session.scalar(
        select(User).options(selectinload(User.role), selectinload(User.skills)).where(User.phone == phone)
    )
    if user is None:
        raise HTTPException(status_code=401, detail="Цього номера немає в списку.")
    if user.status != "active":
        raise HTTPException(status_code=401, detail="Цей номер вимкнений.")
    return LoginOut(token=issue_token(user.id), user=to_user(user), pages=page_outs(user.role.name))


@app.get("/api/me", response_model=MeOut)
async def me(user: User = Depends(require_user)) -> MeOut:
    return to_me(user)


@app.get("/api/roles", response_model=list[RoleOut])
async def list_roles(
    session: AsyncSession = Depends(get_session),
    _: User = Depends(require_route("roles.list")),
) -> list[Role]:
    result = await session.scalars(select(Role).order_by(Role.id))
    return list(result)


@app.get("/api/users", response_model=list[UserOut])
async def list_users(
    session: AsyncSession = Depends(get_session),
    _: User = Depends(require_route("users.list")),
) -> list[UserOut]:
    result = await session.scalars(
        select(User).options(selectinload(User.role), selectinload(User.skills)).order_by(User.id.desc())
    )
    return [to_user(user) for user in result]


@app.post("/api/users", response_model=UserOut, status_code=201)
async def create_user(
    payload: UserCreate,
    session: AsyncSession = Depends(get_session),
    _: User = Depends(require_route("users.create")),
) -> UserOut:
    role = await session.get(Role, payload.role_id)
    if role is None:
        raise HTTPException(status_code=422, detail="Оберіть роль зі списку.")
    surname = payload.surname.strip()
    if not surname:
        raise HTTPException(status_code=422, detail="Вкажіть фамілію.")
    grade = None
    skills: list[Operation] = []
    if role.name == "Виконавець":
        if payload.grade is None:
            raise HTTPException(status_code=422, detail="Вкажіть розряд.")
        if payload.grade < 1 or payload.grade > 5:
            raise HTTPException(status_code=422, detail="Розряд від 1 до 5.")
        grade = payload.grade
        if payload.operation_ids:
            found = {
                operation.id: operation
                for operation in await session.scalars(
                    select(Operation).where(Operation.id.in_(payload.operation_ids))
                )
            }
            if any(operation_id not in found for operation_id in payload.operation_ids):
                raise HTTPException(status_code=422, detail="Оберіть операцію зі списку.")
            skills = [found[operation_id] for operation_id in payload.operation_ids]
    user = User(
        surname=capital_first(surname),
        name=capital_first(payload.name),
        phone=normalize_phone(payload.phone),
        role_id=role.id,
        status=payload.status,
        grade=grade,
        skills=skills,
    )
    session.add(user)
    try:
        await session.commit()
    except IntegrityError:
        await session.rollback()
        raise HTTPException(status_code=409, detail="Такий телефон уже є.")
    created = await session.scalar(
        select(User)
        .options(selectinload(User.role), selectinload(User.skills))
        .where(User.id == user.id)
    )
    assert created is not None
    return to_user(created)


@app.delete("/api/users/{user_id}", status_code=204)
async def delete_user(
    user_id: int,
    session: AsyncSession = Depends(get_session),
    current: User = Depends(require_route("users.delete")),
) -> None:
    if user_id == current.id:
        raise HTTPException(status_code=422, detail="Себе видалити не можна.")
    user = await session.get(User, user_id)
    if user is None:
        raise HTTPException(status_code=404, detail="Такої людини немає.")
    await session.delete(user)
    await session.commit()


def to_operation(operation: Operation) -> OperationOut:
    return OperationOut(
        id=operation.id,
        name=operation.name,
        complexity=operation.complexity,
        norm_seconds=operation.norm_seconds,
    )


def validate_operation(payload: OperationCreate) -> str:
    name = capital_first(payload.name)
    if not name:
        raise HTTPException(status_code=422, detail="Вкажіть назву.")
    if payload.complexity < 1 or payload.complexity > 5:
        raise HTTPException(status_code=422, detail="Складність від 1 до 5.")
    if payload.norm_seconds <= 0:
        raise HTTPException(status_code=422, detail="Норма має бути більше нуля.")
    return name


@app.get("/api/operations", response_model=list[OperationOut])
async def list_operations(
    session: AsyncSession = Depends(get_session),
    _: User = Depends(require_route("operations.list")),
) -> list[OperationOut]:
    result = await session.scalars(select(Operation).order_by(Operation.id))
    return [to_operation(operation) for operation in result]


@app.post("/api/operations", response_model=OperationOut, status_code=201)
async def create_operation(
    payload: OperationCreate,
    session: AsyncSession = Depends(get_session),
    _: User = Depends(require_route("operations.create")),
) -> OperationOut:
    operation = Operation(
        name=validate_operation(payload),
        complexity=payload.complexity,
        norm_seconds=payload.norm_seconds,
    )
    session.add(operation)
    await session.commit()
    await session.refresh(operation)
    return to_operation(operation)


def parts_query():
    return (
        select(Part)
        .options(selectinload(Part.steps).selectinload(PartOperation.operation))
        .order_by(Part.id)
    )


def to_part(part: Part) -> PartOut:
    steps = sorted(part.steps, key=lambda step: step.position)
    return PartOut(
        id=part.id,
        name=part.name,
        operations=[to_operation(step.operation) for step in steps],
    )


@app.get("/api/parts", response_model=list[PartOut])
async def list_parts(
    session: AsyncSession = Depends(get_session),
    _: User = Depends(require_route("parts.list")),
) -> list[PartOut]:
    result = await session.scalars(parts_query())
    return [to_part(part) for part in result]


@app.post("/api/parts", response_model=PartOut, status_code=201)
async def create_part(
    payload: PartCreate,
    session: AsyncSession = Depends(get_session),
    _: User = Depends(require_route("parts.create")),
) -> PartOut:
    name = capital_first(payload.name)
    if not name:
        raise HTTPException(status_code=422, detail="Вкажіть назву.")
    if not payload.operation_ids:
        raise HTTPException(status_code=422, detail="Додайте операцію.")
    found = {
        operation.id: operation
        for operation in await session.scalars(
            select(Operation).where(Operation.id.in_(payload.operation_ids))
        )
    }
    if any(operation_id not in found for operation_id in payload.operation_ids):
        raise HTTPException(status_code=422, detail="Оберіть операцію зі списку.")
    part = Part(name=name)
    session.add(part)
    await session.flush()
    for position, operation_id in enumerate(payload.operation_ids):
        session.add(
            PartOperation(part_id=part.id, operation_id=operation_id, position=position)
        )
    await session.commit()
    created = await session.scalar(parts_query().where(Part.id == part.id))
    assert created is not None
    return to_part(created)


def batches_query():
    return select(Batch).options(selectinload(Batch.steps).selectinload(RouteStep.assignee))


def to_step(step: RouteStep) -> StepOut:
    assignee = None
    if step.assignee is not None and step.assignee.grade is not None:
        assignee = AssigneeOut(
            id=step.assignee.id,
            surname=step.assignee.surname,
            name=step.assignee.name,
            grade=step.assignee.grade,
        )
    return StepOut(
        id=step.id,
        operation_name=step.operation_name,
        complexity=step.complexity,
        norm_seconds=step.norm_seconds,
        assignee=assignee,
        appeared_at=step.appeared_at,
        finished_at=step.finished_at,
    )


def to_batch(batch: Batch) -> BatchOut:
    steps = sorted(batch.steps, key=lambda step: step.position)
    return BatchOut(
        id=batch.id,
        part_name=batch.part_name,
        quantity=batch.quantity,
        appeared_at=batch.appeared_at,
        steps=[to_step(step) for step in steps],
    )


async def open_load_seconds(session: AsyncSession, user_id: int) -> int:
    value = await session.scalar(
        select(func.coalesce(func.sum(Batch.quantity * RouteStep.norm_seconds), 0))
        .select_from(RouteStep)
        .join(Batch, RouteStep.batch_id == Batch.id)
        .where(RouteStep.assignee_id == user_id, RouteStep.finished_at.is_(None))
    )
    return int(value or 0)


@app.post("/api/batches", response_model=BatchOut, status_code=201)
async def create_batch(
    payload: BatchCreate,
    session: AsyncSession = Depends(get_session),
    _: User = Depends(require_route("batches.create")),
) -> BatchOut:
    if payload.quantity < 1:
        raise HTTPException(status_code=422, detail="Вкажіть кількість.")
    part = await session.scalar(parts_query().where(Part.id == payload.part_id))
    if part is None:
        raise HTTPException(status_code=422, detail="Оберіть деталь зі списку.")
    appeared = datetime.now(timezone.utc)
    batch = Batch(part_name=part.name, quantity=payload.quantity, appeared_at=appeared)
    session.add(batch)
    await session.flush()
    for position, part_step in enumerate(sorted(part.steps, key=lambda item: item.position)):
        operation = part_step.operation
        rows = await session.scalars(
            select(User)
            .options(selectinload(User.skills))
            .join(User.role)
            .where(Role.name == "Виконавець", User.status == "active")
        )
        candidates: list[Candidate] = []
        for person in rows:
            if person.grade is None:
                continue
            if operation.id not in {skill.id for skill in person.skills}:
                continue
            candidates.append(
                Candidate(
                    id=person.id,
                    grade=person.grade,
                    surname=person.surname,
                    name=person.name,
                    load_seconds=await open_load_seconds(session, person.id),
                )
            )
        chosen = choose_assignee(operation.complexity, candidates)
        session.add(
            RouteStep(
                batch_id=batch.id,
                position=position,
                operation_name=operation.name,
                complexity=operation.complexity,
                norm_seconds=operation.norm_seconds,
                assignee_id=chosen.id if chosen is not None else None,
                appeared_at=appeared,
            )
        )
        await session.flush()
    await session.commit()
    created = await session.scalar(batches_query().where(Batch.id == batch.id))
    assert created is not None
    return to_batch(created)


@app.get("/api/batches", response_model=list[BatchOut])
async def list_batches(
    session: AsyncSession = Depends(get_session),
    _: User = Depends(require_route("batches.list")),
) -> list[BatchOut]:
    result = await session.scalars(batches_query().order_by(Batch.id))
    return [to_batch(batch) for batch in result]


async def executor_or_404(session: AsyncSession, user_id: int) -> User:
    person = await session.scalar(
        select(User)
        .options(selectinload(User.role))
        .join(User.role)
        .where(User.id == user_id, Role.name == "Виконавець")
    )
    if person is None or person.grade is None:
        raise HTTPException(status_code=404, detail="Такого виконавця немає.")
    return person


@app.get("/api/executors", response_model=list[ExecutorOut])
async def list_executors(
    session: AsyncSession = Depends(get_session),
    _: User = Depends(require_route("executors.list")),
) -> list[ExecutorOut]:
    rows = await session.scalars(
        select(User)
        .join(User.role)
        .where(Role.name == "Виконавець", User.status == "active", User.grade.is_not(None))
        .order_by(User.surname, User.name, User.id)
    )
    people: list[ExecutorOut] = []
    for person in rows:
        assert person.grade is not None
        people.append(
            ExecutorOut(
                id=person.id,
                surname=person.surname,
                name=person.name,
                grade=person.grade,
                load_minutes=(await open_load_seconds(session, person.id)) / 60,
            )
        )
    return people


def work_query():
    return (
        select(RouteStep)
        .join(Batch, RouteStep.batch_id == Batch.id)
        .options(selectinload(RouteStep.batch))
        .order_by(RouteStep.appeared_at, RouteStep.position, RouteStep.id)
    )


def to_work(step: RouteStep) -> WorkOut:
    return WorkOut(
        id=step.id,
        part_name=step.batch.part_name,
        quantity=step.batch.quantity,
        operation_name=step.operation_name,
        complexity=step.complexity,
        norm_seconds=step.norm_seconds,
        appeared_at=step.appeared_at,
        finished_at=step.finished_at,
    )


@app.get("/api/executors/{user_id}/steps", response_model=list[WorkOut])
async def executor_steps(
    user_id: int,
    session: AsyncSession = Depends(get_session),
    _: User = Depends(require_route("executors.steps")),
) -> list[WorkOut]:
    await executor_or_404(session, user_id)
    rows = await session.scalars(work_query().where(RouteStep.assignee_id == user_id))
    return [to_work(step) for step in rows]


@app.get("/api/work", response_model=list[WorkOut])
async def own_work(
    session: AsyncSession = Depends(get_session),
    user: User = Depends(require_route("work.list")),
) -> list[WorkOut]:
    rows = await session.scalars(work_query().where(RouteStep.assignee_id == user.id))
    return [to_work(step) for step in rows]


@app.post("/api/work/{step_id}/finish", response_model=WorkOut)
async def finish_work(
    step_id: int,
    session: AsyncSession = Depends(get_session),
    user: User = Depends(require_route("work.finish")),
) -> WorkOut:
    step = await session.scalar(work_query().where(RouteStep.id == step_id))
    if step is None:
        raise HTTPException(status_code=404, detail="Такого рядка немає.")
    if step.assignee_id != user.id:
        raise HTTPException(status_code=403, detail="Немає доступу.")
    if step.finished_at is not None:
        raise HTTPException(status_code=422, detail="Цей рядок уже закінчено.")
    step.finished_at = datetime.now(timezone.utc)
    await session.commit()
    updated = await session.scalar(work_query().where(RouteStep.id == step_id))
    assert updated is not None
    return to_work(updated)
