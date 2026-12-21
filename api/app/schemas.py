from datetime import datetime
from decimal import Decimal
from typing import Literal

from pydantic import BaseModel, Field


class RoleOut(BaseModel):
    id: int
    code: str
    name: str


class UserCreate(BaseModel):
    surname: str = Field(min_length=1, max_length=200)
    name: str = Field(default="", max_length=200)
    phone: str = Field(min_length=1, max_length=32)
    role_id: int
    status: Literal["active", "disabled"] = "active"
    qualification_level: int | None = None


class UserOut(BaseModel):
    id: int
    surname: str
    name: str
    phone: str
    employee_code: str
    role_id: int
    role_name: str
    status: Literal["active", "disabled"]
    absence: Literal["none", "vacation", "sick"]
    qualification_level: int | None


class UserPatch(BaseModel):
    status: Literal["active", "disabled"] | None = None
    absence: Literal["none", "vacation", "sick"] | None = None
    role_id: int | None = None
    surname: str | None = Field(default=None, max_length=200)
    name: str | None = Field(default=None, max_length=200)
    phone: str | None = Field(default=None, max_length=32)
    qualification_level: int | None = None


class LoginIn(BaseModel):
    employee_code: str = Field(min_length=1, max_length=32)


class PageOut(BaseModel):
    id: str
    path: str
    title: str
    routes: list[str]


class OperationCreate(BaseModel):
    name: str = Field(min_length=1, max_length=200)
    description: str = Field(default="", max_length=2000)


class OperationUpdate(BaseModel):
    name: str = Field(min_length=1, max_length=200)
    description: str = Field(default="", max_length=2000)
    is_active: bool


class OperationOut(BaseModel):
    id: int
    code: str
    name: str
    description: str
    is_active: bool
    created_at: datetime
    updated_at: datetime


class AssignmentOut(BaseModel):
    operation_id: int
    code: str
    name: str
    is_active: bool


class ExecutorOut(BaseModel):
    id: int
    surname: str
    name: str
    employee_code: str
    status: Literal["active", "disabled"]
    qualification_level: int | None
    operations: list[AssignmentOut] = []


class ExecutorListOut(BaseModel):
    items: list[ExecutorOut]
    total: int
    limit: int
    offset: int


class AssignmentIn(BaseModel):
    operation_id: int


class PartCreate(BaseModel):
    code: str = Field(min_length=1, max_length=64)
    name: str = Field(min_length=1, max_length=200)
    description: str = Field(default="", max_length=2000)


class PartUpdate(BaseModel):
    code: str = Field(min_length=1, max_length=64)
    name: str = Field(min_length=1, max_length=200)
    description: str = Field(default="", max_length=2000)
    is_active: bool


class PartOut(BaseModel):
    id: int
    code: str
    name: str
    description: str
    is_active: bool
    route_step_count: int = 0
    max_complexity: int | None = None
    created_at: datetime
    updated_at: datetime


class PartListOut(BaseModel):
    items: list[PartOut]
    total: int
    limit: int
    offset: int


class PartRouteStepIn(BaseModel):
    step_no: int = Field(gt=0)
    operation_id: int
    norm_minutes: Decimal = Field(ge=0, max_digits=12, decimal_places=4)
    complexity: int | None = Field(default=None, ge=1, le=5)


class PartRouteStepOut(BaseModel):
    id: int
    step_no: int
    operation_id: int
    operation_code: str
    operation_name: str
    norm_minutes: Decimal
    complexity: int | None


class LoginOut(BaseModel):
    token: str
    user: UserOut
    pages: list[PageOut]


class MeOut(UserOut):
    pages: list[PageOut]


class AuditEventOut(BaseModel):
    id: int
    created_at: datetime
    actor_id: int | None
    actor_name: str | None
    entity_type: str
    entity_id: int
    action: str
    field: str
    old_value: str | None
    new_value: str | None
