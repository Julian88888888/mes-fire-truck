from dataclasses import dataclass


@dataclass(frozen=True)
class Page:
    role: str
    id: str
    path: str
    title: str
    routes: frozenset[str]


_OPERATION_ROUTES = frozenset(
    {
        "operations.list",
        "operations.create",
        "operations.update",
        "operations.delete",
    }
)
_ASSIGNMENT_ROUTES = frozenset(
    {
        "executors.list",
        "user_operations.read",
        "user_operations.replace",
    }
)
_PEOPLE_ADMIN = frozenset(
    {
        "roles.list",
        "users.list",
        "users.create",
        "users.update",
        "users.delete",
        "users.history",
    }
)
_PEOPLE_MANAGER = frozenset(
    {
        "roles.list",
        "users.list",
        "users.update",
        "users.history",
    }
)


PAGES: tuple[Page, ...] = (
    Page("admin", "admin", "/admin", "Керування", frozenset()),
    Page("admin", "people", "/people", "Люди", _PEOPLE_ADMIN),
    Page("admin", "operations", "/operations", "Операції", _OPERATION_ROUTES),
    Page("admin", "assignments", "/assignments", "Виконавці", _ASSIGNMENT_ROUTES),
    Page("manager", "manager", "/manager", "Менеджер", frozenset()),
    Page("manager", "people", "/people", "Люди", _PEOPLE_MANAGER),
    Page("manager", "operations", "/operations", "Операції", _OPERATION_ROUTES),
    Page("manager", "assignments", "/assignments", "Виконавці", _ASSIGNMENT_ROUTES),
    Page("technologist", "technologist", "/technologist", "Технолог", frozenset()),
    Page(
        "executor",
        "executor",
        "/executor",
        "Виконавець",
        frozenset({"user_operations.mine"}),
    ),
)


def pages_for(role_code: str) -> list[Page]:
    return [page for page in PAGES if page.role == role_code]


def allows(role_code: str, route_id: str) -> bool:
    return any(route_id in page.routes for page in pages_for(role_code))
