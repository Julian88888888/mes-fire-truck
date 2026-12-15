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


class UserPatch(BaseModel):
    status: Literal["active", "disabled"] | None = None
    absence: Literal["none", "vacation", "sick"] | None = None
    role_id: int | None = None
    surname: str | None = Field(default=None, max_length=200)
    name: str | None = Field(default=None, max_length=200)
    phone: str | None = Field(default=None, max_length=32)


class LoginIn(BaseModel):
    employee_code: str = Field(min_length=1, max_length=32)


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
