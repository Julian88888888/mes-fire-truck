from dataclasses import dataclass


@dataclass(frozen=True)
class Page:
    role: str
    id: str
    path: str
    title: str
    routes: frozenset[str]


PAGES: tuple[Page, ...] = (
    Page(
        "Адмін",
        "people",
        "/people",
        "Люди",
        frozenset({"roles.list", "users.list", "users.create", "users.delete", "operations.list"}),
    ),
    Page(
        "Менеджер",
        "operations",
        "/operations",
        "Операції",
        frozenset({"operations.list", "operations.create", "parts.list", "parts.create"}),
    ),
    Page(
        "Менеджер",
        "distribution",
        "/distribution",
        "Розподіл",
        frozenset({"batches.create", "batches.list", "executors.list", "executors.steps"}),
    ),
    Page("Технолог", "technologist", "/technologist", "Технолог", frozenset()),
    Page("Виконавець", "executor", "/executor", "Виконавець", frozenset({"work.list", "work.finish"})),
)


def pages_for(role_name: str) -> list[Page]:
    return [page for page in PAGES if page.role == role_name]


def allows(role_name: str, route_id: str) -> bool:
    return any(route_id in page.routes for page in pages_for(role_name))
