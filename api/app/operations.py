from datetime import UTC, datetime

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import delete, or_, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.audit import audit_json, record_audit
from app.auth import get_session, require_route
from app.models import Operation, PartRouteStep, Role, User, UserOperation
from app.schemas import (
    AssignmentIn,
    AssignmentOut,
    ExecutorOut,
    OperationCreate,
    OperationOut,
    OperationUpdate,
)

router = APIRouter()

EXECUTOR_ROLE = "executor"


def to_operation(operation: Operation) -> OperationOut:
    return OperationOut(
        id=operation.id,
        code=operation.code,
        name=operation.name,
        description=operation.description,
        is_active=operation.is_active,
        created_at=operation.created_at,
        updated_at=operation.updated_at,
    )


def to_assignment(row: UserOperation) -> AssignmentOut:
    return AssignmentOut(
        operation_id=row.operation_id,
        code=row.operation.code,
        name=row.operation.name,
    )


def _clean_name(value: str) -> str:
    name = value.strip()
    if not name:
        raise HTTPException(status_code=422, detail="Вкажіть назву.")
    return name


def _like(value: str) -> str:
    escaped = value.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
    return f"%{escaped}%"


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
    statement = select(Operation)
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
    result = await session.scalars(statement.order_by(ranked, Operation.id))
    return [to_operation(operation) for operation in result]


@router.post("/api/operations", response_model=OperationOut, status_code=201)
async def create_operation(
    payload: OperationCreate,
    session: AsyncSession = Depends(get_session),
    _: User = Depends(require_route("operations.create")),
) -> OperationOut:
    name = _clean_name(payload.name)
    operation = Operation(
        code=await _next_code(session),
        name=name,
        description=payload.description.strip(),
        is_active=True,
    )
    session.add(operation)
    try:
        await session.commit()
    except IntegrityError:
        await session.rollback()
        raise HTTPException(status_code=409, detail="Такий код уже є.") from None
    created = await session.get(Operation, operation.id)
    return to_operation(created)


@router.put("/api/operations/{operation_id}", response_model=OperationOut)
async def update_operation(
    operation_id: int,
    payload: OperationUpdate,
    session: AsyncSession = Depends(get_session),
    _: User = Depends(require_route("operations.update")),
) -> OperationOut:
    operation = await _operation_or_404(session, operation_id)
    operation.name = _clean_name(payload.name)
    operation.description = payload.description.strip()
    operation.is_active = payload.is_active
    _touch(operation)
    try:
        await session.commit()
    except IntegrityError:
        await session.rollback()
        raise HTTPException(status_code=409, detail="Такий код уже є.") from None
    updated = await session.get(Operation, operation.id)
    return to_operation(updated)


@router.delete("/api/operations/{operation_id}", status_code=204)
async def delete_operation(
    operation_id: int,
    session: AsyncSession = Depends(get_session),
    _: User = Depends(require_route("operations.delete")),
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
    await session.commit()


@router.get("/api/executors", response_model=list[ExecutorOut])
async def list_executors(
    session: AsyncSession = Depends(get_session),
    _: User = Depends(require_route("executors.list")),
) -> list[ExecutorOut]:
    result = await session.scalars(
        select(User)
        .join(User.role)
        .where(Role.code == EXECUTOR_ROLE)
        .order_by(User.surname, User.name, User.id)
    )
    return [
        ExecutorOut(
            id=user.id,
            surname=user.surname,
            name=user.name,
            employee_code=user.employee_code,
            status=user.status,
            qualification_level=user.qualification_level,
        )
        for user in result
    ]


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
    for operation_id in seen:
        operation = found.get(operation_id)
        if operation is None:
            raise HTTPException(status_code=422, detail="Такої операції немає.")
        if not operation.is_active:
            raise HTTPException(status_code=422, detail="Операція вимкнена.")
    previous = await _assignments(session, user_id)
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
    await session.commit()
    return await _assignments(session, user_id)


@router.get("/api/me/operations", response_model=list[AssignmentOut])
async def my_operations(
    session: AsyncSession = Depends(get_session),
    user: User = Depends(require_route("user_operations.mine")),
) -> list[AssignmentOut]:
    return await _assignments(session, user.id)
