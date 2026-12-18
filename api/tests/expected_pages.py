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

ADMIN_PAGES = [
    {"id": "admin", "path": "/admin", "title": "Керування", "routes": []},
    {
        "id": "people",
        "path": "/people",
        "title": "Люди",
        "routes": [
            "roles.list",
            "users.create",
            "users.delete",
            "users.history",
            "users.list",
            "users.update",
        ],
    },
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
]

MANAGER_PAGES = [
    {"id": "manager", "path": "/manager", "title": "Менеджер", "routes": []},
    {
        "id": "people",
        "path": "/people",
        "title": "Люди",
        "routes": ["roles.list", "users.history", "users.list", "users.update"],
    },
    ADMIN_PAGES[2],
    ADMIN_PAGES[3],
    PARTS_PAGE,
]

TECHNOLOGIST_PAGE = {
    "id": "technologist",
    "path": "/technologist",
    "title": "Технолог",
    "routes": [],
}

TECHNOLOGIST_PAGES = [TECHNOLOGIST_PAGE, PARTS_PAGE]

EXECUTOR_PAGE = {
    "id": "executor",
    "path": "/executor",
    "title": "Виконавець",
    "routes": ["user_operations.mine"],
}
