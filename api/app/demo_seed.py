"""Вигаданий цех для демо-бази: `python -m app.demo_seed`.

Дані створюють ті самі маршрути API, що й у роботі, тож розподіл, час і прогноз справжні.
Годинник відводимо на кілька робочих днів назад і проживаємо їх кроками по чверть години.
"""

import asyncio
import secrets
import string
import sys
from collections.abc import Iterator
from datetime import UTC, datetime, timedelta
from decimal import Decimal

from httpx import ASGITransport, AsyncClient
from sqlalchemy import func, select, update
from sqlalchemy.engine import make_url

from app import clock, shared
from app.auth import issue_token
from app.codes import normalize_employee_code
from app.db import Session
from app.models import Operation, Order, OrderStep, Role, User
from app.settings import get_settings
from app.worktime import is_workday

TICK = timedelta(minutes=15)
WORKDAYS = 5

STAFF = [
    ("Левченко", "Андрій", "manager", "Начальник цеху"),
    ("Гончар", "Марія", "master_1", "Майстер"),
    ("Романюк", "Павло", "master_2", "Майстер"),
    ("Кравець", "Ірина", "dispatcher", "Диспетчер"),
    ("Поліщук", "Оксана", "technologist", "Технолог"),
    ("Дорошенко", "Віктор", "mechanic", "Механік"),
]
# Прізвище, ім’я, професія, дільниця, рівень, операції.
WORKERS = [
    ("Коваль", "Іван", "Токар", 0, 5, ["Токарна", "Свердлувальна"]),
    ("Мельник", "Олег", "Токар", 0, 4, ["Токарна"]),
    ("Савчук", "Петро", "Токар", 0, 3, ["Токарна", "Відрізна"]),
    ("Бондар", "Олена", "Шліфувальник", 0, 5, ["Шліфувальна", "Полірування"]),
    ("Ткаченко", "Юрій", "Фрезерувальник", 0, 4, ["Фрезерна", "Свердлувальна"]),
    ("Шевчук", "Роман", "Фрезерувальник", 0, 3, ["Фрезерна", "Відрізна"]),
    ("Олійник", "Тарас", "Зварювальник", 1, 5, ["Зварювання", "Зачищення"]),
    ("Лисенко", "Денис", "Слюсар", 1, 4, ["Слюсарна", "Зачищення", "Свердлувальна"]),
    ("Марченко", "Наталія", "Контролер", 1, 4, ["Контроль"]),
    ("Руденко", "Богдан", "Слюсар", 1, 2, ["Слюсарна", "Полірування"]),
]
# Код, назва, маршрут: операція і норма на одну деталь у хвилинах.
PARTS = [
    ("DM-101", "Вал ведучий", [("Відрізна", 3), ("Токарна", 18), ("Шліфувальна", 12), ("Контроль", 3)]),
    ("DM-102", "Фланець", [("Токарна", 11), ("Свердлувальна", 7), ("Контроль", 2)]),
    ("DM-103", "Палець", [("Відрізна", 2), ("Токарна", 9), ("Шліфувальна", 6)]),
    ("DM-104", "Кронштейн", [("Фрезерна", 16), ("Зварювання", 14), ("Зачищення", 6), ("Контроль", 3)]),
    ("DM-105", "Втулка", [("Токарна", 8), ("Полірування", 4)]),
    ("DM-106", "Корпус редуктора", [("Фрезерна", 35), ("Свердлувальна", 15), ("Слюсарна", 20)]),
    ("DM-107", "Кришка", [("Фрезерна", 12), ("Свердлувальна", 6), ("Контроль", 2)]),
    ("DM-108", "Рама", [("Відрізна", 10), ("Зварювання", 45), ("Зачищення", 15), ("Контроль", 5)]),
]
# Назва проєкту і строк у днях від сьогодні.
PROJECTS = [("Насос НД-20", 6), ("Конвеєр К-8", 14), ("Ремонт преса", 2)]
# День запуску, деталь, кількість, проєкт.
ORDERS = [
    (0, "DM-101", 12, 0),
    (0, "DM-102", 20, 0),
    (0, "DM-104", 8, 1),
    (0, "DM-105", 25, 0),
    (1, "DM-103", 24, 2),
    (1, "DM-106", 6, 0),
    (1, "DM-108", 4, 1),
    (2, "DM-107", 15, 1),
    (2, "DM-105", 30, 2),
    (3, "DM-101", 10, 2),
    (3, "DM-102", 18, 1),
    (3, "DM-104", 10, 1),
    # Останнього дня роботи більше, ніж встигнуть: у чергах має бути що показати.
    (4, "DM-106", 12, 2),
    (4, "DM-103", 60, 0),
    (4, "DM-107", 40, 1),
    (4, "DM-108", 12, 1),
    (4, "DM-101", 35, 0),
    (4, "DM-102", 50, 1),
    (4, "DM-104", 30, 1),
    (4, "DM-105", 80, 2),
    (4, "DM-106", 14, 0),
    (4, "DM-103", 45, 1),
    (4, "DM-101", 25, 2),
    (4, "DM-102", 40, 0),
    (4, "DM-108", 8, 0),
    (4, "DM-107", 30, 2),
]


def random_code() -> str:
    """Перша літера не дає коду потрапити в лічильник шестизначних номерів."""
    alphabet = string.ascii_uppercase + string.digits
    tail = "".join(secrets.choice(alphabet) for _ in range(7))
    return normalize_employee_code(secrets.choice(string.ascii_uppercase) + tail)


def require_demo_database() -> None:
    name = make_url(get_settings().database_url).database or ""
    if not name.startswith("mes_demo"):
        raise RuntimeError("Вигадані дані записуємо лише в базу, назва якої починається з mes_demo.")


def _ticks(now: datetime) -> Iterator[tuple[int, datetime]]:
    """Чверті години робочих днів: номер дня і час. Останній день — сьогодні або попередній."""
    today = now.astimezone(clock.SHOP_TZ).date()
    days = []
    while len(days) < WORKDAYS:
        if is_workday(today):
            days.append(today)
        today -= timedelta(days=1)
    for number, day in enumerate(reversed(days)):
        moment = datetime(day.year, day.month, day.day, 8, tzinfo=clock.SHOP_TZ)
        while moment.hour < 17 and moment < now:
            yield number, moment.astimezone(UTC)
            moment += TICK


class _Shop:
    def __init__(self, client: AsyncClient) -> None:
        self.client = client

    async def call(
        self, method: str, url: str, body: object = None, by: int | None = None
    ) -> object:
        """`by` — від чийого імені; без нього діє адміністратор."""
        headers = {"Authorization": f"Bearer {issue_token(by)}"} if by else {}
        response = await self.client.request(method, url, json=body, headers=headers)
        if response.status_code >= 400:
            raise RuntimeError(f"{method} {url}: {response.status_code} {response.text}")
        return response.json() if response.content else None


async def _steps(status: str) -> list[OrderStep]:
    async with Session() as session:
        rows = await session.scalars(
            select(OrderStep)
            .join(Order, Order.id == OrderStep.order_id)
            .where(OrderStep.status == status, Order.status == "in_progress")
            .order_by(Order.hot.desc(), Order.id, OrderStep.step_no)
        )
        return list(rows)


async def _work(shop: _Shop, left: dict[int, Decimal]) -> None:
    """Одна чверть години: закінчене закриваємо, вільні беруть наступне."""
    busy = set()
    for step in await _steps("in_progress"):
        if step.broken:
            continue
        left[step.id] = left.get(step.id, Decimal(0)) - 15
        if left[step.id] > 0:
            busy.add(step.assignee_id)
            continue
        # Зрідка трапляється брак: одна деталь на великій партії.
        scrap = 1 if step.id % 9 == 0 and (step.qty_in or 0) > 5 else 0
        await shop.call(
            "POST",
            f"/api/order-steps/{step.id}/finish",
            {
                "qty_good": (step.qty_in or 0) - scrap,
                "qty_scrap": scrap,
                "scrap_note": "Розмір" if scrap else "",
            },
            by=step.assignee_id,
        )
    for step in await _steps("assigned"):
        if step.assignee_id is None or step.assignee_id in busy:
            continue
        url = f"/api/order-steps/{step.id}/start"
        response = await shop.client.post(url, json={"user_id": step.assignee_id})
        if response.status_code >= 400:
            # Людина вже має роботу або відсутня: операція почекає.
            continue
        busy.add(step.assignee_id)
        pace = Decimal(80 + step.id * 7 % 45) / 100
        left[step.id] = (step.planned_minutes or step.norm_minutes) * pace


async def seed() -> str | None:
    """Заповнює порожню базу й повертає код адміна. Базу з людьми не чіпає."""
    async with Session() as session:
        if await session.scalar(select(func.count()).select_from(User)):
            return None
        roles = {role.code: role.id for role in await session.scalars(select(Role))}
        operations = {row.name: row.id for row in await session.scalars(select(Operation))}
        admin = User(
            surname="Адміністратор",
            name="Демо",
            phone="",
            employee_code=random_code(),
            role_id=roles["admin"],
            status="active",
        )
        session.add(admin)
        await session.commit()
        admin_id, admin_code = admin.id, admin.employee_code

    from app.main import app

    real_now = clock.now
    now = real_now()
    ticks = list(_ticks(now))
    # Служба підміняє годинник лише у своєму процесі, сервер запускають після неї.
    moment = ticks[0][1]
    clock.now = lambda: moment
    shared.forget()
    try:
        async with AsyncClient(
            transport=ASGITransport(app=app),
            base_url="http://demo",
            headers={"Authorization": f"Bearer {issue_token(admin_id)}"},
            timeout=60,
        ) as client:
            shop = _Shop(client)
            people = await _people(shop, roles, operations)
            parts = await _parts(shop, operations)
            today = now.astimezone(clock.SHOP_TZ).date()
            projects = [
                await shop.call(
                    "POST",
                    "/api/projects",
                    {"name": name, "due_on": str(today + timedelta(days=days))},
                )
                for name, days in PROJECTS
            ]
            left: dict[int, Decimal] = {}
            launched = -1
            for number, at in ticks:
                moment = at
                while launched < number:
                    launched += 1
                    items = [
                        {
                            "part_id": parts[code],
                            "quantity": quantity,
                            "project_id": projects[project]["id"],
                            "material": "ст 45",
                        }
                        for day, code, quantity, project in ORDERS
                        if day == launched
                    ]
                    await shop.call("POST", "/api/orders", {"items": items, "launch": True})
                await _work(shop, left)
            await _loose_ends(shop, people, parts, projects)
    finally:
        clock.now = real_now
        shared.forget()
    return admin_code


async def _people(shop: _Shop, roles: dict[str, int], operations: dict[str, int]) -> dict[str, int]:
    names = {row[3] for row in STAFF} | {row[2] for row in WORKERS}
    professions = {
        name: (await shop.call("POST", "/api/professions", {"name": name}))["id"]
        for name in sorted(names)
    }
    sections = [
        (await shop.call("POST", "/api/sections", {"name": name}))["id"]
        for name in ("Механічна дільниця", "Зварювально-складальна дільниця")
    ]
    ids: dict[str, int] = {}
    for surname, name, role, profession in STAFF:
        body = {
            "surname": surname,
            "name": name,
            "role_id": roles[role],
            "profession_id": professions[profession],
        }
        if role.startswith("master_"):
            body["led_section_ids"] = [sections[int(role[-1]) - 1]]
        ids[surname] = (await shop.call("POST", "/api/users", body))["id"]
    for surname, name, profession, section, level, skills in WORKERS:
        person = await shop.call(
            "POST",
            "/api/users",
            {
                "surname": surname,
                "name": name,
                "role_id": roles["executor"],
                "qualification_level": level,
                "profession_id": professions[profession],
                "section_id": sections[section],
            },
        )
        ids[surname] = person["id"]
        await shop.call(
            "PUT",
            f"/api/users/{person['id']}/operations",
            [{"operation_id": operations[skill]} for skill in skills],
        )
    # Звичайні коди йдуть підряд, їх легко вгадати й увійти під чужою роллю.
    async with Session() as session:
        for user_id in ids.values():
            await session.execute(
                update(User).where(User.id == user_id).values(employee_code=random_code())
            )
        await session.commit()
    return ids


async def _parts(shop: _Shop, operations: dict[str, int]) -> dict[str, int]:
    ids = {}
    for code, name, route in PARTS:
        part = await shop.call("POST", "/api/parts", {"code": code, "name": name})
        ids[code] = part["id"]
        await shop.call(
            "PUT",
            f"/api/parts/{part['id']}/route",
            [
                {
                    "step_no": number * 10,
                    "operation_id": operations[operation],
                    "norm_minutes": minutes,
                    "complexity": 1 + number % 4,
                }
                for number, (operation, minutes) in enumerate(route, start=1)
            ],
        )
    return ids


async def _loose_ends(
    shop: _Shop, people: dict[str, int], parts: dict[str, int], projects: list
) -> None:
    """Те, що варто показати: незапущене, термінове, поломка і зупинка."""
    today = clock.now().astimezone(clock.SHOP_TZ).date()
    for surname, kind, days in (("Руденко", "vacation", 6), ("Поліщук", "sick", 2)):
        await shop.call(
            "POST",
            "/api/timesheet/absences",
            {
                "user_id": people[surname],
                "kind": kind,
                "date_from": str(today),
                "date_to": str(today + timedelta(days=days)),
            },
        )
    items = [
        {"part_id": parts[code], "quantity": quantity, "project_id": projects[1]["id"]}
        for code, quantity in (("DM-102", 16), ("DM-105", 40))
    ]
    await shop.call("POST", "/api/orders", {"items": items, "launch": False})
    running = [step for step in await _steps("in_progress") if not step.broken]
    for step, reason in zip(running[1:], ("breakdown", "no_material"), strict=False):
        await shop.call("POST", f"/api/order-steps/{step.id}/stop", {"reason": reason}, by=step.assignee_id)
    waiting = [step for step in await _steps("assigned") if step.started_at is None]
    if waiting:
        await shop.call("PATCH", f"/api/orders/{waiting[-1].order_id}", {"hot": True})


async def admin_code() -> str:
    async with Session() as session:
        code = await session.scalar(
            select(User.employee_code)
            .join(Role, Role.id == User.role_id)
            .where(Role.code == "admin", User.status == "active")
            .order_by(User.id)
        )
    return code or ""


async def main() -> None:
    require_demo_database()
    if sys.argv[1:] != ["code"]:
        await seed()
    print(f"Код адміна демо-бази: {await admin_code()}")


if __name__ == "__main__":
    asyncio.run(main())
