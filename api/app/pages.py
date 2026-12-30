from dataclasses import dataclass

ADMIN_ROLE = "admin"
# Майстер керує однією або кількома дільницями, решта людей працює на одній.
MASTER_ROLES = frozenset({"master_1", "master_2", "master_3"})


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
_PROFESSION_ROUTES = frozenset(
    {
        "professions.list",
        "professions.create",
        "professions.update",
        "professions.delete",
    }
)
_SECTION_ROUTES = frozenset(
    {
        "sections.list",
        "sections.create",
        "sections.update",
        "sections.delete",
        "summary.read",
        "users.list",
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
_PROJECT_READ = frozenset({"projects.list", "projects.read"})
# Нову деталь у проєкт додають тими самими маршрутами, що й завдання.
_PROJECT_MANAGER = _PROJECT_READ | {
    "projects.create",
    "projects.update",
    "projects.delete",
    "orders.create",
    "parts.list",
}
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
        "accounting.time",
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
        "summary.read",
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
_STOP_ROUTES = frozenset({"stops.list", "stops.fix", "scraps.list"})
# Що робити з браком, вирішує лише майстер.
_STOP_MASTER = _STOP_ROUTES | {"scraps.decide"}
_TIMESHEET_READ = frozenset({"timesheet.read"})
_TIMESHEET_MASTER = _TIMESHEET_READ | {"timesheet.absences", "timesheet.extra"}
_TIMESHEET_MANAGER = _TIMESHEET_MASTER | {"timesheet.approve", "timesheet.schedules"}
# users.admins — не маршрут, а право: надавати роль адміна, змінювати адмінів і бачити їхні коди.
# users.codes — теж право: бачити коди входу й телефони людей. Без нього сервер їх не віддає.
_PEOPLE_ADMIN = frozenset(
    {
        "roles.list",
        "users.list",
        "users.admins",
        "users.codes",
        "users.create",
        "users.update",
        "users.delete",
        "users.history",
        "professions.list",
        "sections.list",
    }
)
_PEOPLE_MANAGER = frozenset(
    {
        "roles.list",
        "users.list",
        "users.codes",
        "users.update",
        "users.history",
        "professions.list",
        "sections.list",
    }
)




def _guide_page(role: str) -> Page:
    """Гід працює на вигаданих даних у браузері, тому маршрутів не має."""
    return Page(role, "guide", "/guide", "Як користуватися", frozenset())


def _shop_manager_pages(role: str, title: str) -> tuple[Page, ...]:
    """Начальник цеху і заступник мають однаковий доступ."""
    return (
        Page(role, "manager", "/manager", title, frozenset()),
        Page(role, "people", "/people", "Люди", _PEOPLE_MANAGER),
        Page(role, "professions", "/professions", "Професії", _PROFESSION_ROUTES),
        Page(role, "sections", "/sections", "Дільниці", _SECTION_ROUTES),
        Page(role, "operations", "/operations", "Операції", _OPERATION_ROUTES),
        Page(role, "assignments", "/assignments", "Виконавці", _ASSIGNMENT_ROUTES),
        Page(role, "parts", "/parts", "Деталі", _PART_ROUTES),
        Page(role, "orders", "/orders", "Завдання", _ORDER_ROUTES),
        Page(role, "projects", "/projects", "Проєкти", _PROJECT_MANAGER),
        Page(role, "operator", "/operator", "Оператор", _OPERATOR_ROUTES),
        Page(role, "stops", "/stops", "Брак і зупинки", _STOP_ROUTES),
        Page(role, "accounting", "/accounting", "Облік", _ACCOUNTING_ROUTES),
        Page(role, "overview", "/overview", "Огляд", _OVERVIEW_ROUTES),
        Page(role, "timesheet", "/timesheet", "Табель", _TIMESHEET_MANAGER),
        Page(role, "parts-import", "/parts-import", "Імпорт", _PART_IMPORT_ROUTES),
        _guide_page(role),
    )


def _shift_pages(
    role: str, timesheet: frozenset[str], stops: frozenset[str] = _STOP_ROUTES
) -> tuple[Page, ...]:
    """Стартовий доступ майстрів, розподілювача і диспетчера; далі ролі можуть розійтися."""
    return (
        Page(role, "orders", "/orders", "Завдання", _ORDER_ROUTES),
        Page(role, "projects", "/projects", "Проєкти", _PROJECT_READ),
        Page(role, "operator", "/operator", "Оператор", _OPERATOR_ROUTES),
        Page(role, "stops", "/stops", "Брак і зупинки", stops),
        Page(role, "accounting", "/accounting", "Облік", _ACCOUNTING_ROUTES),
        Page(role, "overview", "/overview", "Огляд", _OVERVIEW_ROUTES),
        Page(role, "timesheet", "/timesheet", "Табель", timesheet),
    )


def _demo_pages(role: str) -> tuple[Page, ...]:
    """Показ застосунку: довідники лише видно, завдання можна вести, видаляти не можна нічого."""
    return (
        _guide_page(role),
        Page(
            role,
            "people",
            "/people",
            "Люди",
            frozenset({"roles.list", "users.list", "professions.list", "sections.list"}),
        ),
        Page(role, "professions", "/professions", "Професії", frozenset({"professions.list"})),
        Page(
            role,
            "sections",
            "/sections",
            "Дільниці",
            frozenset({"sections.list", "summary.read", "users.list"}),
        ),
        Page(role, "operations", "/operations", "Операції", frozenset({"operations.list"})),
        Page(
            role,
            "assignments",
            "/assignments",
            "Виконавці",
            frozenset({"executors.list", "user_operations.read"}),
        ),
        Page(
            role,
            "parts",
            "/parts",
            "Деталі",
            frozenset({"operations.list", "parts.list", "parts.route.read", "parts.history"}),
        ),
        Page(role, "orders", "/orders", "Завдання", _ORDER_ROUTES - {"orders.delete"}),
        Page(role, "projects", "/projects", "Проєкти", _PROJECT_MANAGER - {"projects.delete"}),
        Page(role, "operator", "/operator", "Оператор", _OPERATOR_ROUTES),
        Page(role, "stops", "/stops", "Брак і зупинки", _STOP_ROUTES),
        Page(role, "accounting", "/accounting", "Облік", _ACCOUNTING_ROUTES),
        Page(role, "overview", "/overview", "Огляд", _OVERVIEW_ROUTES),
        Page(role, "timesheet", "/timesheet", "Табель", _TIMESHEET_READ),
    )


PAGES: tuple[Page, ...] = (
    Page("admin", "admin", "/admin", "Керування", frozenset()),
    Page("admin", "people", "/people", "Люди", _PEOPLE_ADMIN),
    Page("admin", "professions", "/professions", "Професії", _PROFESSION_ROUTES),
    Page("admin", "sections", "/sections", "Дільниці", _SECTION_ROUTES),
    Page("admin", "operations", "/operations", "Операції", _OPERATION_ROUTES),
    Page("admin", "assignments", "/assignments", "Виконавці", _ASSIGNMENT_ROUTES),
    Page("admin", "parts", "/parts", "Деталі", _PART_ROUTES),
    Page("admin", "orders", "/orders", "Завдання", _ORDER_ROUTES),
    Page("admin", "projects", "/projects", "Проєкти", _PROJECT_MANAGER),
    Page("admin", "operator", "/operator", "Оператор", _OPERATOR_ROUTES),
    Page("admin", "stops", "/stops", "Брак і зупинки", _STOP_ROUTES),
    Page("admin", "accounting", "/accounting", "Облік", _ACCOUNTING_ROUTES),
    Page("admin", "overview", "/overview", "Огляд", _OVERVIEW_ROUTES),
    Page("admin", "timesheet", "/timesheet", "Табель", _TIMESHEET_MANAGER),
    Page("admin", "parts-import", "/parts-import", "Імпорт", _PART_IMPORT_ROUTES),
    _guide_page("admin"),
    *_shop_manager_pages("manager", "Начальник цеху"),
    *_shop_manager_pages("deputy_manager", "Заступник начальника цеху"),
    *_shift_pages("master_1", _TIMESHEET_MASTER, _STOP_MASTER),
    *_shift_pages("master_2", _TIMESHEET_MASTER, _STOP_MASTER),
    *_shift_pages("master_3", _TIMESHEET_MASTER, _STOP_MASTER),
    *_shift_pages("work_distributor", _TIMESHEET_READ),
    *_shift_pages("dispatcher", _TIMESHEET_READ),
    *_demo_pages("demo"),
    Page("mechanic", "mechanic", "/mechanic", "Механік", _STOP_ROUTES),
    Page("storekeeper_1", "storekeeper", "/storekeeper", "Комірник 1", frozenset()),
    Page("storekeeper_2", "storekeeper", "/storekeeper", "Комірник 2", frozenset()),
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
                "order_steps.stop_own",
                "order_steps.scrap_own",
                "timesheet.extra_own",
            }
        ),
    ),
)


def pages_for(role_code: str) -> list[Page]:
    return [page for page in PAGES if page.role == role_code]


def allows(role_code: str, route_id: str) -> bool:
    return any(route_id in page.routes for page in pages_for(role_code))
