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
    }
)
_PEOPLE_MANAGER = frozenset(
    {
        "roles.list",
        "users.list",
        "users.update",
    }
)


PAGES: tuple[Page, ...] = (
    Page("Адмін", "admin", "/admin", "Керування", frozenset()),
    Page("Адмін", "people", "/people", "Люди", _PEOPLE_ADMIN),
    Page("Адмін", "operations", "/operations", "Операції", _OPERATION_ROUTES),
    Page("Адмін", "assignments", "/assignments", "Призначення", _ASSIGNMENT_ROUTES),
    Page("Менеджер", "manager", "/manager", "Менеджер", frozenset()),
    Page("Менеджер", "people", "/people", "Люди", _PEOPLE_MANAGER),
    Page("Менеджер", "operations", "/operations", "Операції", _OPERATION_ROUTES),
    Page("Менеджер", "assignments", "/assignments", "Призначення", _ASSIGNMENT_ROUTES),
    Page("Технолог", "technologist", "/technologist", "Технолог", frozenset()),
    Page(
        "Виконавець",
        "executor",
        "/executor",
        "Виконавець",
        frozenset({"user_operations.mine"}),
    ),
)


def pages_for(role_name: str) -> list[Page]:
    return [page for page in PAGES if page.role == role_name]


def allows(role_name: str, route_id: str) -> bool:
    return any(route_id in page.routes for page in pages_for(role_name))
