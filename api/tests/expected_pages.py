PARTS_PAGE = {
    "id": "parts",
    "path": "/parts",
    "title": "Деталі",
    "routes": [
        "operations.list",
        "parts.create",
        "parts.delete",
        "parts.history",
        "parts.list",
        "parts.route.read",
        "parts.route.replace",
        "parts.update",
    ],
}

TIMESHEET_PAGE = {
    "id": "timesheet",
    "path": "/timesheet",
    "title": "Табель",
    "routes": [
        "timesheet.absences",
        "timesheet.approve",
        "timesheet.extra",
        "timesheet.read",
        "timesheet.schedules",
    ],
}

PROJECTS_PAGE = {
    "id": "projects",
    "path": "/projects",
    "title": "Проєкти",
    "routes": [
        "orders.create",
        "parts.list",
        "projects.create",
        "projects.delete",
        "projects.list",
        "projects.read",
        "projects.update",
    ],
}

PROFESSIONS_PAGE = {
    "id": "professions",
    "path": "/professions",
    "title": "Професії",
    "routes": [
        "professions.create",
        "professions.delete",
        "professions.list",
        "professions.update",
    ],
}

SECTIONS_PAGE = {
    "id": "sections",
    "path": "/sections",
    "title": "Дільниці",
    "routes": [
        "sections.create",
        "sections.delete",
        "sections.list",
        "sections.update",
        "summary.read",
        "users.list",
    ],
}

GUIDE_PAGE = {"id": "guide", "path": "/guide", "title": "Як користуватися", "routes": []}

ADMIN_PAGES = [
    {"id": "admin", "path": "/admin", "title": "Керування", "routes": []},
    {
        "id": "people",
        "path": "/people",
        "title": "Люди",
        "routes": [
            "professions.list",
            "roles.list",
            "sections.list",
            "users.admins",
            "users.codes",
            "users.create",
            "users.delete",
            "users.history",
            "users.list",
            "users.update",
        ],
    },
    PROFESSIONS_PAGE,
    SECTIONS_PAGE,
    {
        "id": "operations",
        "path": "/operations",
        "title": "Операції",
        "routes": [
            "operations.create",
            "operations.delete",
            "operations.list",
            "operations.update",
        ],
    },
    {
        "id": "assignments",
        "path": "/assignments",
        "title": "Виконавці",
        "routes": [
            "executors.list",
            "user_operations.read",
            "user_operations.replace",
        ],
    },
    PARTS_PAGE,
    {
        "id": "orders",
        "path": "/orders",
        "title": "Завдання",
        "routes": [
            "executors.list",
            "order_steps.assign",
            "order_steps.correct",
            "order_steps.finish",
            "order_steps.handoff",
            "order_steps.release",
            "order_steps.start",
            "orders.create",
            "orders.delete",
            "orders.list",
            "orders.load",
            "orders.read",
            "orders.update",
            "parts.list",
            "user_operations.read",
        ],
    },
    PROJECTS_PAGE,
    {
        "id": "operator",
        "path": "/operator",
        "title": "Оператор",
        "routes": [
            "executors.list",
            "operator.executors",
            "operator.queue",
            "operator.queue.order",
            "operator.undo",
            "order_steps.assign",
            "order_steps.finish",
            "order_steps.handoff",
            "order_steps.release",
            "order_steps.start",
            "orders.list",
            "orders.read",
            "orders.update",
        ],
    },
    {
        "id": "stops",
        "path": "/stops",
        "title": "Брак і зупинки",
        "routes": ["scraps.list", "stops.fix", "stops.list"],
    },
    {
        "id": "accounting",
        "path": "/accounting",
        "title": "Облік",
        "routes": [
            "accounting.history",
            "accounting.time",
            "orders.list",
            "orders.load",
            "orders.read",
        ],
    },
    {
        "id": "overview",
        "path": "/overview",
        "title": "Огляд",
        "routes": [
            "orders.list",
            "orders.load",
            "parts.list",
            "summary.read",
        ],
    },
    TIMESHEET_PAGE,
    {
        "id": "parts-import",
        "path": "/parts-import",
        "title": "Імпорт",
        "routes": [
            "operations.list",
            "parts.import",
            "parts.import.export",
            "parts.import.history",
            "parts.import.preview",
            "parts.import.template",
        ],
    },
    GUIDE_PAGE,
]

MANAGER_PAGES = [
    {"id": "manager", "path": "/manager", "title": "Начальник цеху", "routes": []},
    {
        "id": "people",
        "path": "/people",
        "title": "Люди",
        "routes": [
            "professions.list",
            "roles.list",
            "sections.list",
            "users.codes",
            "users.history",
            "users.list",
            "users.update",
        ],
    },
    *ADMIN_PAGES[2:],
]

DEPUTY_PAGES = [
    {"id": "manager", "path": "/manager", "title": "Заступник начальника цеху", "routes": []},
    *MANAGER_PAGES[1:],
]

_SHIFT_COMMON = [
    {**page, "routes": ["projects.list", "projects.read"]} if page["id"] == "projects" else page
    for page in ADMIN_PAGES
    if page["id"] in {"orders", "projects", "operator", "stops", "accounting", "overview"}
]
SHIFT_PAGES = [*_SHIFT_COMMON, {**TIMESHEET_PAGE, "routes": ["timesheet.read"]}]
MASTER_PAGES = [
    *(
        {**page, "routes": ["scraps.decide", *page["routes"]]} if page["id"] == "stops" else page
        for page in _SHIFT_COMMON
    ),
    {**TIMESHEET_PAGE, "routes": ["timesheet.absences", "timesheet.extra", "timesheet.read"]},
]

TECHNOLOGIST_PAGE = {
    "id": "technologist",
    "path": "/technologist",
    "title": "Технолог",
    "routes": [],
}

TECHNOLOGIST_PAGES = [TECHNOLOGIST_PAGE, PARTS_PAGE, ADMIN_PAGES[-2]]

EXECUTOR_PAGE = {
    "id": "executor",
    "path": "/executor",
    "title": "Виконавець",
    "routes": [
        "order_steps.finish_own",
        "order_steps.mine",
        "order_steps.scrap_own",
        "order_steps.start",
        "order_steps.stop_own",
        "timesheet.extra_own",
        "user_operations.mine",
    ],
}
