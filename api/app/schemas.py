from datetime import datetime
from typing import Literal

from pydantic import BaseModel, Field


class RoleOut(BaseModel):
    id: int
    name: str


class UserCreate(BaseModel):
    surname: str = Field(min_length=1, max_length=200)
    name: str = Field(default="", max_length=200)
    phone: str = Field(min_length=1, max_length=32)
    role_id: int
    status: Literal["active", "disabled"] = "active"
    grade: int | None = None
    operation_ids: list[int] = []


class SkillOut(BaseModel):
    id: int
    name: str


class UserOut(BaseModel):
    id: int
    surname: str
    name: str
    phone: str
    role_id: int
    role_name: str
    status: Literal["active", "disabled"]
    grade: int | None = None
    operations: list[SkillOut] = []


class LoginIn(BaseModel):
    phone: str = Field(min_length=1, max_length=32)


class PageOut(BaseModel):
    id: str
    path: str
    title: str


class LoginOut(BaseModel):
    token: str
    user: UserOut
    pages: list[PageOut]


class MeOut(UserOut):
    pages: list[PageOut]


class OperationCreate(BaseModel):
    name: str = Field(max_length=200)
    complexity: int
    norm_seconds: int


class OperationOut(BaseModel):
    id: int
    name: str
    complexity: int
    norm_seconds: int


class PartCreate(BaseModel):
    name: str = Field(max_length=200)
    operation_ids: list[int]


class PartOut(BaseModel):
    id: int
    name: str
    operations: list[OperationOut]


class BatchCreate(BaseModel):
    part_id: int
    quantity: int


class AssigneeOut(BaseModel):
    id: int
    surname: str
    name: str
    grade: int


class StepOut(BaseModel):
    id: int
    operation_name: str
    complexity: int
    norm_seconds: int
    assignee: AssigneeOut | None
    appeared_at: datetime
    finished_at: datetime | None


class BatchOut(BaseModel):
    id: int
    part_name: str
    quantity: int
    appeared_at: datetime
    steps: list[StepOut]


class ExecutorOut(BaseModel):
    id: int
    surname: str
    name: str
    grade: int
    load_minutes: float


class WorkOut(BaseModel):
    id: int
    part_name: str
    quantity: int
    operation_name: str
    complexity: int
    norm_seconds: int
    appeared_at: datetime
    finished_at: datetime | None
