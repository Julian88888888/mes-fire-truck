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
    role_id: int
    role_name: str
    status: Literal["active", "disabled"]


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
