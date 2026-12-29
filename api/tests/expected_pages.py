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
        "users.list",
    ],
}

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
        "id": "accounting",
        "path": "/accounting",
        "title": "Облік",
        "routes": [
            "accounting.history",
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
        ],
    },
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

SHIFT_PAGES = [
    page
    for page in ADMIN_PAGES
    if page["id"] in {"orders", "operator", "accounting", "overview"}
]

TECHNOLOGIST_PAGE = {
    "id": "technologist",
    "path": "/technologist",
    "title": "Технолог",
    "routes": [],
}

TECHNOLOGIST_PAGES = [TECHNOLOGIST_PAGE, PARTS_PAGE, ADMIN_PAGES[-1]]

EXECUTOR_PAGE = {
    "id": "executor",
    "path": "/executor",
    "title": "Виконавець",
    "routes": [
        "order_steps.finish_own",
        "order_steps.mine",
        "order_steps.start",
        "user_operations.mine",
    ],
}
