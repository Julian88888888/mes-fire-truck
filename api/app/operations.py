from datetime import UTC, datetime

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import Select, delete, exists, func, or_, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.audit import audit_json, record_audit
from app.auth import get_session, require_route, visible_code
from app.models import Operation, PartRouteStep, Role, User, UserOperation
from app.operation_groups import OPERATION_GROUPS, group_for
from app.orders import redispatch
from app.pages import allows
from app.schemas import (
    AssignmentIn,
    AssignmentOut,
    ExecutorListOut,
    ExecutorOut,
    OperationCreate,
    OperationOut,
    OperationUpdate,
)

router = APIRouter()

EXECUTOR_ROLE = "executor"


def _like(value: str) -> str:
    escaped = value.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
    return f"%{escaped}%"


def _with_counts() -> Select[tuple[Operation, int, int]]:
    routes = (
        select(func.count(PartRouteStep.part_id.distinct()))
        .where(PartRouteStep.operation_id == Operation.id)
        .scalar_subquery()
    )
    people = (
        select(func.count(UserOperation.user_id))
        .join(User, User.id == UserOperation.user_id)
        .join(Role, Role.id == User.role_id)
        .where(
            UserOperation.operation_id == Operation.id,
            Role.code == EXECUTOR_ROLE,
            User.status == "active",
        )
        .scalar_subquery()
    )
    return select(Operation, routes, people)


async def _saved(session: AsyncSession, operation_id: int) -> OperationOut:
    row = (await session.execute(_with_counts().where(Operation.id == operation_id))).one()
    return to_operation(*row)


def to_operation(operation: Operation, routes_count: int, people_count: int) -> OperationOut:
    return OperationOut(
        id=operation.id,
        code=operation.code,
        name=operation.name,
        description=operation.description,
        is_active=operation.is_active,
        group_code=operation.group_code,  # type: ignore[arg-type]
        routes_count=routes_count,
        people_count=people_count,
        created_at=operation.created_at,
        updated_at=operation.updated_at,
    )


def to_assignment(row: UserOperation) -> AssignmentOut:
    return AssignmentOut(
        operation_id=row.operation_id,
        code=row.operation.code,
        name=row.operation.name,
        is_active=row.operation.is_active,
        group_code=row.operation.group_code,  # type: ignore[arg-type]
    )


def _clean_name(value: str) -> str:
    name = value.strip()
    if not name:
        raise HTTPException(status_code=422, detail="Вкажіть назву.")
    return name


async def _next_code(session: AsyncSession) -> str:
    codes = list(await session.scalars(select(Operation.code)))
    highest = 0
    for code in codes:
        if code.isdigit():
            highest = max(highest, int(code))
    number = highest + 1
    if number > 999_999_999:
        raise HTTPException(status_code=409, detail="Такий код уже є.")
    if number < 1000:
        return f"{number:03d}"
    return str(number)


async def _operation_or_404(session: AsyncSession, operation_id: int) -> Operation:
    operation = await session.get(Operation, operation_id)
    if operation is None:
        raise HTTPException(status_code=404, detail="Такої операції немає.")
    return operation


async def _executor_or_error(session: AsyncSession, user_id: int) -> User:
    user = await session.scalar(
        select(User).options(selectinload(User.role)).where(User.id == user_id)
    )
    if user is None:
        raise HTTPException(status_code=404, detail="Такої людини немає.")
    if user.role.code != EXECUTOR_ROLE:
        raise HTTPException(status_code=422, detail="Призначати можна лише виконавцю.")
    return user


def _touch(operation: Operation) -> None:
    operation.updated_at = datetime.now(UTC)


@router.get("/api/operations", response_model=list[OperationOut])
async def list_operations(
    q: str = "",
    active: str = "true",
    sort: str = "code",
    order: str = "asc",
    session: AsyncSession = Depends(get_session),
    _: User = Depends(require_route("operations.list")),
) -> list[OperationOut]:
    if active not in {"true", "false", "all"}:
        raise HTTPException(status_code=422, detail="Оберіть фільтр стану.")
    columns = {
        "code": Operation.code,
        "name": Operation.name,
    }
    column = columns.get(sort)
    if column is None or order not in {"asc", "desc"}:
        raise HTTPException(status_code=422, detail="Оберіть сортування.")
    statement = _with_counts()
    if active == "true":
        statement = statement.where(Operation.is_active.is_(True))
    elif active == "false":
        statement = statement.where(Operation.is_active.is_(False))
    needle = q.strip()
    if needle:
        pattern = _like(needle)
        statement = statement.where(
            or_(
                Operation.code.ilike(pattern, escape="\\"),
                Operation.name.ilike(pattern, escape="\\"),
            )
        )
    ranked = column.desc() if order == "desc" else column.asc()
    result = await session.execute(statement.order_by(ranked, Operation.id))
    return [to_operation(*row) for row in result]


@router.post("/api/operations", response_model=OperationOut, status_code=201)
async def create_operation(
    payload: OperationCreate,
    session: AsyncSession = Depends(get_session),
    current: User = Depends(require_route("operations.create")),
) -> OperationOut:
    name = _clean_name(payload.name)
    operation = Operation(
        code=await _next_code(session),
        name=name,
        description=payload.description.strip(),
        is_active=True,
        group_code=payload.group_code or group_for(name),
    )
    session.add(operation)
    try:
        await session.flush()
        record_audit(
            session,
            actor_id=current.id,
            entity_type="operation",
            entity_id=operation.id,
            action="created",
            new_value=operation.name,
        )
        await session.commit()
    except IntegrityError:
        await session.rollback()
        raise HTTPException(status_code=409, detail="Такий код уже є.") from None
    return await _saved(session, operation.id)


@router.put("/api/operations/{operation_id}", response_model=OperationOut)
async def update_operation(
    operation_id: int,
    payload: OperationUpdate,
    session: AsyncSession = Depends(get_session),
    current: User = Depends(require_route("operations.update")),
) -> OperationOut:
    operation = await _operation_or_404(session, operation_id)
    next_name = _clean_name(payload.name)
    next_description = payload.description.strip()
    if operation.name != next_name:
        record_audit(
            session,
            actor_id=current.id,
            entity_type="operation",
            entity_id=operation.id,
            action="updated",
            field="name",
            old_value=operation.name,
            new_value=next_name,
        )
        operation.name = next_name
    if operation.description != next_description:
        record_audit(
            session,
            actor_id=current.id,
            entity_type="operation",
            entity_id=operation.id,
            action="updated",
            field="description",
            old_value=operation.description,
            new_value=next_description,
        )
        operation.description = next_description
    if payload.group_code is not None and operation.group_code != payload.group_code:
        record_audit(
            session,
            actor_id=current.id,
            entity_type="operation",
            entity_id=operation.id,
            action="updated",
            field="group",
            old_value=OPERATION_GROUPS[operation.group_code],
            new_value=OPERATION_GROUPS[payload.group_code],
        )
        operation.group_code = payload.group_code
    if operation.is_active != payload.is_active:
        record_audit(
            session,
            actor_id=current.id,
            entity_type="operation",
            entity_id=operation.id,
            action="updated",
            field="status",
            old_value="активна" if operation.is_active else "вимкнена",
            new_value="активна" if payload.is_active else "вимкнена",
        )
        operation.is_active = payload.is_active
    _touch(operation)
    try:
        await session.commit()
    except IntegrityError:
        await session.rollback()
        raise HTTPException(status_code=409, detail="Такий код уже є.") from None
    return await _saved(session, operation.id)


@router.delete("/api/operations/{operation_id}", status_code=204)
async def delete_operation(
    operation_id: int,
    session: AsyncSession = Depends(get_session),
    current: User = Depends(require_route("operations.delete")),
) -> None:
    operation = await _operation_or_404(session, operation_id)
    if not operation.is_active:
        raise HTTPException(status_code=422, detail="Операцію вже вимкнено.")
    in_route = await session.scalar(
        select(PartRouteStep.id).where(PartRouteStep.operation_id == operation_id).limit(1)
    )
    if in_route is not None:
        raise HTTPException(
            status_code=409,
            detail="Операцію не можна вимкнути: вона є в маршруті деталі.",
        )
    operation.is_active = False
    _touch(operation)
    record_audit(
        session,
        actor_id=current.id,
        entity_type="operation",
        entity_id=operation.id,
        action="updated",
        field="status",
        old_value="активна",
        new_value="вимкнена",
    )
    await session.commit()


@router.get("/api/executors", response_model=ExecutorListOut)
async def list_executors(
    status: str = "all",
    q: str = "",
    qualification: str = "all",
    operations: str = "all",
    operation_id: int | None = None,
    limit: int = 50,
    offset: int = 0,
    session: AsyncSession = Depends(get_session),
    viewer: User = Depends(require_route("executors.list")),
) -> ExecutorListOut:
    if status not in {"all", "active", "disabled"}:
        raise HTTPException(status_code=422, detail="Оберіть фільтр стану.")
    if qualification not in {"all", "1", "2", "3", "4", "5"}:
        raise HTTPException(status_code=422, detail="Оберіть рівень кваліфікації.")
    if operations not in {"all", "assigned", "none"}:
        raise HTTPException(status_code=422, detail="Оберіть фільтр операцій.")
    if limit < 1 or limit > 200:
        raise HTTPException(status_code=422, detail="Ліміт має бути від 1 до 200.")
    if offset < 0:
        raise HTTPException(status_code=422, detail="Зсув не може бути від’ємним.")
    statement = select(User).join(User.role).where(Role.code == EXECUTOR_ROLE)
    if status != "all":
        statement = statement.where(User.status == status)
    if qualification != "all":
        statement = statement.where(User.qualification_level == int(qualification))
    assigned_exists = exists().where(UserOperation.user_id == User.id)
    if operations == "assigned":
        statement = statement.where(assigned_exists)
    elif operations == "none":
        statement = statement.where(~assigned_exists)
    if operation_id is not None:
        statement = statement.where(
            exists().where(
                UserOperation.user_id == User.id,
                UserOperation.operation_id == operation_id,
            )
        )
    needle = q.strip()
    if needle:
        pattern = _like(needle)
        # Інакше прихований код можна було б підібрати пошуком.
        sees_codes = allows(viewer.role.code, "users.codes")
        by_code = [User.employee_code.ilike(pattern, escape="\\")] if sees_codes else []
        statement = statement.where(
            or_(
                User.surname.ilike(pattern, escape="\\"),
                User.name.ilike(pattern, escape="\\"),
                *by_code,
                exists().where(
                    UserOperation.user_id == User.id,
                    UserOperation.operation_id == Operation.id,
                    or_(
                        Operation.code.ilike(pattern, escape="\\"),
                        Operation.name.ilike(pattern, escape="\\"),
                    ),
                ),
            )
        )
    total = int(await session.scalar(select(func.count()).select_from(statement.subquery())) or 0)
    users = list(
        await session.scalars(
            statement.order_by(User.surname, User.name, User.id).limit(limit).offset(offset)
        )
    )
    operations_by_user: dict[int, list[AssignmentOut]] = {user.id: [] for user in users}
    if users:
        assigned = await session.scalars(
            select(UserOperation)
            .options(selectinload(UserOperation.operation))
            .where(UserOperation.user_id.in_([user.id for user in users]))
            .join(UserOperation.operation)
            .order_by(Operation.code, Operation.id)
        )
        for row in assigned:
            operations_by_user[row.user_id].append(to_assignment(row))
    return ExecutorListOut(
        items=[
            ExecutorOut(
                id=user.id,
                surname=user.surname,
                name=user.name,
                employee_code=visible_code(viewer, user),
                status=user.status,
                absence=user.absence,  # type: ignore[arg-type]
                qualification_level=user.qualification_level,
                operations=operations_by_user[user.id],
            )
            for user in users
        ],
        total=total,
        limit=limit,
        offset=offset,
    )


async def _assignments(session: AsyncSession, user_id: int) -> list[AssignmentOut]:
    result = await session.scalars(
        select(UserOperation)
        .options(selectinload(UserOperation.operation))
        .where(UserOperation.user_id == user_id)
        .join(UserOperation.operation)
        .order_by(Operation.code, Operation.id)
    )
    return [to_assignment(row) for row in result]


@router.get("/api/users/{user_id}/operations", response_model=list[AssignmentOut])
async def list_user_operations(
    user_id: int,
    session: AsyncSession = Depends(get_session),
    _: User = Depends(require_route("user_operations.read")),
) -> list[AssignmentOut]:
    await _executor_or_error(session, user_id)
    return await _assignments(session, user_id)


@router.put("/api/users/{user_id}/operations", response_model=list[AssignmentOut])
async def replace_user_operations(
    user_id: int,
    payload: list[AssignmentIn],
    session: AsyncSession = Depends(get_session),
    current: User = Depends(require_route("user_operations.replace")),
) -> list[AssignmentOut]:
    await _executor_or_error(session, user_id)
    seen: set[int] = set()
    for item in payload:
        if item.operation_id in seen:
            raise HTTPException(status_code=422, detail="Операція вже є в списку.")
        seen.add(item.operation_id)
    operations = []
    if seen:
        operations = list(
            await session.scalars(select(Operation).where(Operation.id.in_(seen)))
        )
    found = {operation.id: operation for operation in operations}
    previous = await _assignments(session, user_id)
    already = {row.operation_id for row in previous}
    for operation_id in seen:
        operation = found.get(operation_id)
        if operation is None:
            raise HTTPException(status_code=422, detail="Такої операції немає.")
        if not operation.is_active and operation_id not in already:
            raise HTTPException(status_code=422, detail="Операція вимкнена.")
    old_codes = sorted(row.code for row in previous)
    new_codes = sorted(found[item.operation_id].code for item in payload)
    await session.execute(delete(UserOperation).where(UserOperation.user_id == user_id))
    for item in payload:
        session.add(
            UserOperation(
                user_id=user_id,
                operation_id=item.operation_id,
            )
        )
    if old_codes != new_codes:
        record_audit(
            session,
            actor_id=current.id,
            entity_type="user",
            entity_id=user_id,
            action="updated",
            field="operations",
            old_value=audit_json(old_codes),
            new_value=audit_json(new_codes),
        )
    await session.flush()
    await redispatch(session)
    await session.commit()
    return await _assignments(session, user_id)


@router.get("/api/me/operations", response_model=list[AssignmentOut])
async def my_operations(
    session: AsyncSession = Depends(get_session),
    user: User = Depends(require_route("user_operations.mine")),
) -> list[AssignmentOut]:
    return await _assignments(session, user.id)
