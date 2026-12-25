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
_ORDER_ROUTES = frozenset(
    {
        "parts.list",
        "orders.list",
        "orders.create",
        "orders.read",
        "orders.update",
        "orders.delete",
        "orders.load",
        "executors.list",
        "order_steps.assign",
        "order_steps.finish",
        "order_steps.handoff",
        "order_steps.release",
        "order_steps.start",
        "order_steps.correct",
        "user_operations.read",
    }
)
_OPERATOR_ROUTES = frozenset(
    {
        "operator.executors",
        "operator.queue",
        "operator.queue.order",
        "operator.undo",
        "orders.list",
        "orders.update",
        "orders.read",
        "order_steps.start",
        "order_steps.finish",
        "order_steps.release",
        "order_steps.handoff",
        "order_steps.assign",
        "executors.list",
    }
)
_ACCOUNTING_ROUTES = frozenset(
    {
        "accounting.history",
        "orders.list",
        "orders.read",
        "orders.load",
    }
)
_OVERVIEW_ROUTES = frozenset(
    {
        "parts.list",
        "orders.list",
        "orders.load",
    }
)
_PART_ROUTES = frozenset(
    {
        "operations.list",
        "parts.list",
        "parts.create",
        "parts.update",
        "parts.delete",
        "parts.route.read",
        "parts.route.replace",
        "parts.history",
    }
)
_PART_IMPORT_ROUTES = frozenset(
    {
        "operations.list",
        "parts.import.preview",
        "parts.import",
        "parts.import.export",
        "parts.import.history",
        "parts.import.template",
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
    Page("admin", "parts", "/parts", "Деталі", _PART_ROUTES),
    Page("admin", "orders", "/orders", "Завдання", _ORDER_ROUTES),
    Page("admin", "operator", "/operator", "Оператор", _OPERATOR_ROUTES),
    Page("admin", "accounting", "/accounting", "Облік", _ACCOUNTING_ROUTES),
    Page("admin", "overview", "/overview", "Огляд", _OVERVIEW_ROUTES),
    Page("admin", "parts-import", "/parts-import", "Імпорт", _PART_IMPORT_ROUTES),
    Page("manager", "manager", "/manager", "Менеджер", frozenset()),
    Page("manager", "people", "/people", "Люди", _PEOPLE_MANAGER),
    Page("manager", "operations", "/operations", "Операції", _OPERATION_ROUTES),
    Page("manager", "assignments", "/assignments", "Виконавці", _ASSIGNMENT_ROUTES),
    Page("manager", "parts", "/parts", "Деталі", _PART_ROUTES),
    Page("manager", "orders", "/orders", "Завдання", _ORDER_ROUTES),
    Page("manager", "operator", "/operator", "Оператор", _OPERATOR_ROUTES),
    Page("manager", "accounting", "/accounting", "Облік", _ACCOUNTING_ROUTES),
    Page("manager", "overview", "/overview", "Огляд", _OVERVIEW_ROUTES),
    Page("manager", "parts-import", "/parts-import", "Імпорт", _PART_IMPORT_ROUTES),
    Page("technologist", "technologist", "/technologist", "Технолог", frozenset()),
    Page("technologist", "parts", "/parts", "Деталі", _PART_ROUTES),
    Page("technologist", "parts-import", "/parts-import", "Імпорт", _PART_IMPORT_ROUTES),
    Page(
        "executor",
        "executor",
        "/executor",
        "Виконавець",
        frozenset(
            {
                "user_operations.mine",
                "order_steps.mine",
                "order_steps.start",
                "order_steps.finish_own",
            }
        ),
    ),
)


def pages_for(role_code: str) -> list[Page]:
    return [page for page in PAGES if page.role == role_code]


def allows(role_code: str, route_id: str) -> bool:
    return any(route_id in page.routes for page in pages_for(role_code))
