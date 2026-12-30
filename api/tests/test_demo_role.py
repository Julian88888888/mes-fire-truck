"""Роль «Демо» показує застосунок: веде завдання, але нічого не видаляє й кодів не бачить."""

import json

import pytest
from app.main import app
from app.pages import ADMIN_ROLE, PAGES, pages_for
from tests.helpers import insert_user, role_id_of

DEMO_WRITES = {
    "operator.queue.order",
    "operator.undo",
    "order_steps.assign",
    "order_steps.correct",
    "order_steps.finish",
    "order_steps.handoff",
    "order_steps.release",
    "order_steps.start",
    "orders.create",
    "orders.update",
    "projects.create",
    "projects.update",
    "stops.fix",
}
DEMO_READS = {
    "accounting.history",
    "accounting.time",
    "executors.list",
    "operations.list",
    "operator.executors",
    "operator.queue",
    "orders.list",
    "orders.load",
    "orders.read",
    "parts.history",
    "parts.list",
    "parts.route.read",
    "professions.list",
    "projects.list",
    "projects.read",
    "roles.list",
    "scraps.list",
    "sections.list",
    "stops.list",
    "summary.read",
    "timesheet.read",
    "user_operations.read",
    "users.list",
}


async def enter(client, code: str = "DEMO01") -> dict[str, str]:
    insert_user(
        surname="Гість", name="", phone="", role_id=role_id_of("demo"), employee_code=code
    )
    body = (await client.post("/api/auth/login", json={"employee_code": code})).json()
    assert body["pages"][0]["id"] == "guide"
    return {"Authorization": f"Bearer {body['token']}"}


def test_demo_has_exactly_these_rights() -> None:
    routes = {route for page in pages_for("demo") for route in page.routes}
    assert routes == DEMO_WRITES | DEMO_READS


def test_guide_opens_for_demo_and_managers() -> None:
    assert {page.role for page in PAGES if page.id == "guide"} == {
        ADMIN_ROLE,
        "manager",
        "deputy_manager",
        "demo",
    }


@pytest.mark.asyncio
async def test_demo_cannot_delete_anything(client) -> None:
    headers = await enter(client)
    paths = [
        path for path, methods in app.openapi()["paths"].items() if "delete" in methods
    ]
    assert len(paths) >= 8
    for path in paths:
        url = "/".join("1" if part.startswith("{") else part for part in path.split("/"))
        denied = await client.delete(url, headers=headers)
        assert denied.status_code == 403, path
        assert denied.json()["detail"] == "Немає доступу."


@pytest.mark.asyncio
async def test_demo_cannot_change_people_or_directories(client) -> None:
    headers = await enter(client)
    for method, url, body in (
        ("POST", "/api/users", {"surname": "Рой", "role_id": 1}),
        ("PATCH", "/api/users/1", {"role_id": 1}),
        ("GET", "/api/users/1/history", None),
        ("PUT", "/api/users/1/operations", {"operation_ids": []}),
        ("POST", "/api/professions", {"name": "Токар"}),
        ("POST", "/api/sections", {"name": "Токарна"}),
        ("POST", "/api/operations", {"name": "Токарна"}),
        ("POST", "/api/parts", {"code": "A", "name": "Вал"}),
    ):
        denied = await client.request(method, url, headers=headers, json=body)
        assert denied.status_code == 403, (method, url)


@pytest.mark.asyncio
async def test_demo_never_sees_codes_or_phones(client, admin) -> None:
    created = await client.post(
        "/api/users",
        headers=admin,
        json={
            "surname": "Коваль",
            "role_id": 4,
            "qualification_level": 3,
            "phone": "+380501112233",
        },
    )
    person = created.json()
    code = person["employee_code"]
    headers = await enter(client)
    for url in (
        "/api/users",
        "/api/executors",
        "/api/operator/executors",
        f"/api/operator/queue?executor_id={person['id']}",
        "/api/orders/load",
        "/api/sections",
        "/api/professions",
    ):
        response = await client.get(url, headers=headers)
        assert response.status_code == 200, url
        text = json.dumps(response.json())
        assert code not in text, url
        assert "ADMIN1" not in text, url
        assert "501112233" not in text, url
    # Прихований код не підібрати й пошуком.
    found = await client.get("/api/executors", headers=headers, params={"q": code})
    assert found.json()["total"] == 0
    found = await client.get("/api/executors", headers=admin, params={"q": code})
    assert found.json()["total"] == 1
