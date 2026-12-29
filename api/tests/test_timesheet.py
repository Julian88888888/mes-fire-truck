from datetime import datetime

import psycopg
import pytest
from app.db import Session
from app.orders import SHOP_TZ
from app.presence import sync_presence
from tests.helpers import _db_url, insert_user, role_id_of
from tests.test_orders import login, make_executor, make_part, take_step

MONDAY = "2026-12-28"
TUESDAY = "2026-12-29"
SATURDAY = "2027-01-02"


@pytest.fixture
def clock(monkeypatch):
    """Годинник цеху: понеділок 28 грудня 2026, 10:30."""
    now = {"value": datetime(2026, 12, 28, 10, 30, tzinfo=SHOP_TZ)}

    def read() -> datetime:
        return now["value"]

    monkeypatch.setattr("app.presence.shop_now", read)
    monkeypatch.setattr("app.timesheet.shop_now", read)

    async def move(day: int, hour: int, minute: int = 0, month: int = 12, year: int = 2026):
        now["value"] = datetime(year, month, day, hour, minute, tzinfo=SHOP_TZ)
        async with Session() as session:
            changed = await sync_presence(session)
            await session.commit()
        return changed

    return move


async def worker(client, admin, surname: str, number: int, operations=("Балансування",)) -> dict:
    return await make_executor(
        client,
        admin,
        surname=surname,
        code=f"EXEC{number}",
        phone=f"+3805011100{number}",
        operations=list(operations),
    )


async def launch(client, admin, code: str = "TS-01") -> dict:
    part = await make_part(client, admin, code, "Болт", [("Балансування", "10")])
    created = await client.post(
        "/api/orders", headers=admin, json={"items": [{"part_id": part["id"], "quantity": 2}]}
    )
    assert created.status_code == 201, created.text
    return created.json()[0]


async def step_of(client, admin, order: dict) -> dict:
    response = await client.get(f"/api/orders/{order['id']}", headers=admin)
    return response.json()["steps"][0]


async def absent(client, headers, user_id: int, kind: str, first: str, last=None, **extra):
    query = "?preview=true" if extra.pop("preview", False) else ""
    return await client.post(
        f"/api/timesheet/absences{query}",
        headers=headers,
        json={"user_id": user_id, "kind": kind, "date_from": first, "date_to": last, **extra},
    )


async def state(client, admin, user_id: int) -> dict:
    people = (await client.get("/api/users", headers=admin)).json()
    return next(row for row in people if row["id"] == user_id)


async def sheet(client, headers, first: str, last: str, user_id: int) -> list[dict]:
    response = await client.get(
        f"/api/timesheet?date_from={first}&date_to={last}", headers=headers
    )
    assert response.status_code == 200, response.text
    return next(row for row in response.json()["people"] if row["id"] == user_id)["days"]


async def test_week_shows_hours_absence_and_days_off(client, admin, clock) -> None:
    person = await worker(client, admin, "Бойко", 41)
    saved = await absent(client, admin, person["id"], "vacation", TUESDAY, "2026-12-30")
    assert saved.status_code == 200, saved.text
    days = await sheet(client, admin, MONDAY, "2027-01-03", person["id"])
    assert [row["base_minutes"] for row in days] == [450, 0, 0, 450, 450, 0, 0]
    assert [row["absence"] for row in days] == [None, "vacation", "vacation", None, None, None, None]
    too_long = await client.get(
        "/api/timesheet?date_from=2026-12-01&date_to=2027-01-01", headers=admin
    )
    assert too_long.status_code == 422


async def test_preview_names_the_work_and_changes_nothing(client, admin, clock) -> None:
    first = await worker(client, admin, "Авраменко", 42)
    second = await worker(client, admin, "Бойко", 43)
    order = await launch(client, admin)
    await take_step(client, admin, order["steps"][0]["id"])

    preview = await absent(client, admin, first["id"], "sick", MONDAY, preview=True)
    assert preview.status_code == 200, preview.text
    [moved] = preview.json()["moved"]
    assert (moved["order_number"], moved["started"], moved["to_name"]) == (
        order["number"],
        True,
        "Бойко",
    )
    assert (await step_of(client, admin, order))["assignee_id"] == first["id"]
    assert (await state(client, admin, first["id"]))["absence"] == "none"

    saved = await absent(client, admin, first["id"], "sick", MONDAY)
    assert saved.json()["moved"] == preview.json()["moved"]
    assert (await step_of(client, admin, order))["assignee_id"] == second["id"]
    person = await state(client, admin, first["id"])
    assert (person["absence"], person["absence_until"]) == ("sick", None)


@pytest.mark.parametrize("kind", ["vacation", "unpaid"])
async def test_absence_starts_and_ends_by_itself(client, admin, clock, kind) -> None:
    first = await worker(client, admin, "Авраменко", 44)
    second = await worker(client, admin, "Бойко", 45)
    order = await launch(client, admin)
    planned = await absent(client, admin, first["id"], kind, TUESDAY, "2026-12-30")
    assert planned.json()["moved"] == []
    assert (await step_of(client, admin, order))["assignee_id"] == first["id"]

    assert await clock(29, 0, 1)
    assert (await step_of(client, admin, order))["assignee_id"] == second["id"]
    person = await state(client, admin, first["id"])
    assert (person["absence"], person["absence_until"]) == (kind, "2026-12-30")
    assert not await clock(30, 23, 59)
    assert await clock(31, 0, 1)
    assert (await state(client, admin, first["id"]))["absence"] == "none"
    # Передане назад не забирається.
    assert (await step_of(client, admin, order))["assignee_id"] == second["id"]


async def test_late_arrival_keeps_work_but_cannot_start_it(client, admin, clock) -> None:
    first = await worker(client, admin, "Авраменко", 46)
    await worker(client, admin, "Бойко", 47)
    order = await launch(client, admin)
    step_id = order["steps"][0]["id"]
    saved = await absent(
        client, admin, first["id"], "unpaid", MONDAY, MONDAY, work_from="14:00", work_to="17:00"
    )
    assert saved.status_code == 200, saved.text
    assert saved.json()["moved"] == []
    assert (await step_of(client, admin, order))["assignee_id"] == first["id"]
    person = await state(client, admin, first["id"])
    assert (person["absence"], person["absence_time"]) == ("coming", "14:00:00")
    early = await client.post(f"/api/order-steps/{step_id}/start", headers=admin)
    assert (early.status_code, early.json()["detail"]) == (422, "Людина ще не прийшла.")
    [today] = await sheet(client, admin, MONDAY, MONDAY, first["id"])
    assert (today["base_minutes"], today["absence"], today["whole_day"]) == (165, "unpaid", False)

    await clock(28, 14)
    await take_step(client, admin, step_id)


async def test_leaving_early_stops_the_clock_until_next_shift(client, admin, clock) -> None:
    first = await worker(client, admin, "Авраменко", 48)
    second = await worker(client, admin, "Бойко", 49)
    order = await launch(client, admin)
    await take_step(client, admin, order["steps"][0]["id"])
    await absent(
        client, admin, first["id"], "unpaid", MONDAY, MONDAY, work_from="08:00", work_to="12:00"
    )
    assert (await step_of(client, admin, order))["clock_started_at"] is not None

    await clock(28, 12)
    step = await step_of(client, admin, order)
    assert (step["status"], step["assignee_id"]) == ("in_progress", first["id"])
    assert step["clock_started_at"] is None
    other = await launch(client, admin, "TS-02")
    assert other["steps"][0]["assignee_id"] == second["id"]

    assert not await clock(29, 7, 59)
    await clock(29, 8)
    assert (await step_of(client, admin, order))["clock_started_at"] is not None


async def test_no_show_turns_into_a_late_arrival(client, admin, clock) -> None:
    first = await worker(client, admin, "Авраменко", 50)
    second = await worker(client, admin, "Бойко", 51)
    order = await launch(client, admin)
    saved = (await absent(client, admin, first["id"], "no_show", MONDAY, MONDAY)).json()
    assert len(saved["moved"]) == 1
    await clock(28, 14)
    back = await client.post(
        f"/api/timesheet/absences/{saved['items'][0]['id']}/return", headers=admin, json={}
    )
    assert back.status_code == 200, back.text
    [row] = back.json()["items"]
    assert (row["kind"], row["time_from"], row["time_to"]) == ("late", None, "14:00:00")
    assert (await state(client, admin, first["id"]))["absence"] == "none"
    assert (await step_of(client, admin, order))["assignee_id"] == second["id"]
    [today] = await sheet(client, admin, MONDAY, MONDAY, first["id"])
    assert (today["base_minutes"], today["absence"]) == (165, "late")


async def test_open_sick_leave_is_closed_on_return(client, admin, clock) -> None:
    person = await worker(client, admin, "Бойко", 52)
    saved = (await absent(client, admin, person["id"], "sick", MONDAY)).json()
    await clock(30, 9)
    back = await client.post(
        f"/api/timesheet/absences/{saved['items'][0]['id']}/return", headers=admin, json={}
    )
    assert back.json()["items"][0]["date_to"] == TUESDAY
    days = await sheet(client, admin, MONDAY, "2026-12-30", person["id"])
    assert [row["base_minutes"] for row in days] == [0, 0, 450]


@pytest.mark.parametrize(
    ("body", "detail"),
    [
        ({"kind": "vacation", "date_from": MONDAY}, "Вкажіть останній день."),
        (
            {"kind": "vacation", "date_from": TUESDAY, "date_to": MONDAY},
            "Останній день раніше за перший.",
        ),
        (
            {"kind": "no_show", "date_from": TUESDAY, "date_to": TUESDAY},
            "«Не прийшов» не можна записати наперед.",
        ),
        (
            {"kind": "late", "date_from": MONDAY, "date_to": MONDAY},
            "Для запізнення вкажіть, з котрої людина працює.",
        ),
        (
            {
                "kind": "late",
                "date_from": SATURDAY,
                "date_to": SATURDAY,
                "work_from": "10:00",
                "work_to": "17:00",
            },
            "За графіком цього дня вихідний.",
        ),
        (
            {
                "kind": "late",
                "date_from": MONDAY,
                "date_to": MONDAY,
                "work_from": "08:00",
                "work_to": "17:00",
            },
            "Це повний робочий день.",
        ),
    ],
)
async def test_wrong_absence_is_refused(client, admin, clock, body, detail) -> None:
    person = await worker(client, admin, "Бойко", 53)
    response = await client.post(
        "/api/timesheet/absences", headers=admin, json={"user_id": person["id"], **body}
    )
    assert (response.status_code, response.json()["detail"]) == (422, detail)


async def test_absences_do_not_overlap_and_can_be_corrected(client, admin, clock) -> None:
    person = await worker(client, admin, "Бойко", 54)
    saved = (await absent(client, admin, person["id"], "no_show", MONDAY, MONDAY)).json()
    clash = await absent(client, admin, person["id"], "sick", "2026-12-20")
    assert clash.status_code == 409
    assert "Не прийшов, 28.12.2026" in clash.json()["detail"]
    url = f"/api/timesheet/absences/{saved['items'][0]['id']}"
    fixed = await client.patch(url, headers=admin, json={"kind": "sick", "date_to": None})
    assert fixed.status_code == 200, fixed.text
    assert (await state(client, admin, person["id"]))["absence"] == "sick"
    assert (await client.delete(url, headers=admin)).status_code == 204
    assert (await state(client, admin, person["id"]))["absence"] == "none"
    history = (await client.get(f"/api/users/{person['id']}/history", headers=admin)).json()
    changes = [(row["old_value"], row["new_value"]) for row in history if row["field"] == "absence"]
    assert changes == [
        ("Лікарняний з 28.12.2026, ще не закрито", None),
        ("Не прийшов, 28.12.2026", "Лікарняний з 28.12.2026, ще не закрито"),
        (None, "Не прийшов, 28.12.2026"),
    ]


async def test_card_state_keeps_a_planned_vacation(client, admin, clock) -> None:
    person = await worker(client, admin, "Бойко", 55)
    await absent(client, admin, person["id"], "vacation", "2027-01-11", "2027-01-15")
    url = f"/api/users/{person['id']}"
    assert (await client.patch(url, headers=admin, json={"absence": "sick"})).status_code == 200
    rows = (
        await client.get(
            "/api/timesheet/absences?date_from=2026-12-28&date_to=2027-01-31", headers=admin
        )
    ).json()
    assert [(row["kind"], row["date_from"], row["date_to"]) for row in rows] == [
        ("vacation", "2027-01-11", "2027-01-15"),
        ("sick", MONDAY, "2027-01-10"),
    ]
    disabled = await client.patch(url, headers=admin, json={"status": "disabled"})
    assert disabled.json()["absence"] == "none"
    enabled = await client.patch(url, headers=admin, json={"status": "active"})
    assert enabled.json()["absence"] == "sick"


async def test_extra_time_counts_after_approval(client, admin, clock) -> None:
    insert_user(
        surname="Майстер", name="", phone="", role_id=role_id_of("master_1"), employee_code="MASTR9"
    )
    master = await login(client, "MASTR9")
    person = await worker(client, admin, "Бойко", 56)
    body = {"user_ids": [person["id"]], "work_note": "Втулка"}
    evening = {**body, "work_date": MONDAY, "start_time": "17:00", "end_time": "20:00"}
    assert (await client.post("/api/timesheet/extra", headers=master, json=evening)).status_code == 204
    saturday = {**body, "work_date": SATURDAY, "start_time": "08:00", "end_time": "17:00"}
    assert (await client.post("/api/timesheet/extra", headers=master, json=saturday)).status_code == 204
    again = await client.post("/api/timesheet/extra", headers=master, json=evening)
    assert again.status_code == 409
    inside = await client.post(
        "/api/timesheet/extra", headers=master, json={**evening, "start_time": "16:00"}
    )
    assert inside.json()["detail"] == "Бойко: час перетинається з графіком."

    days = await sheet(client, admin, MONDAY, SATURDAY, person["id"])
    assert (days[0]["extra_minutes"], days[0]["draft_minutes"]) == (0, 180)
    rows = (
        await client.get(
            f"/api/timesheet/extra?date_from={MONDAY}&date_to={SATURDAY}", headers=master
        )
    ).json()
    assert [row["minutes"] for row in rows] == [450, 180]
    approve = {"ids": [row["id"] for row in rows], "status": "approved"}
    url = "/api/timesheet/extra/status"
    assert (await client.put(url, headers=master, json=approve)).status_code == 403
    assert (await client.put(url, headers=admin, json=approve)).status_code == 200
    days = await sheet(client, admin, MONDAY, SATURDAY, person["id"])
    assert (days[0]["extra_minutes"], days[5]["extra_minutes"]) == (180, 450)
    denied = await client.delete(f"/api/timesheet/extra/{rows[0]['id']}", headers=master)
    assert denied.status_code == 403


async def schedules(client, admin) -> dict[str, dict]:
    rows = (await client.get("/api/timesheet/schedules", headers=admin)).json()
    return {row["name"]: row for row in rows}


async def test_new_schedule_time_leaves_past_days_alone(client, admin, clock) -> None:
    person = await worker(client, admin, "Бойко", 57)
    main = (await schedules(client, admin))["Основний"]
    assert main["current"]["minutes"] == 450
    body = {
        "name": "Основний",
        "start_time": "09:00",
        "end_time": "17:00",
        "breaks": [{"start_time": "12:00", "end_time": "13:00"}],
    }
    url = f"/api/timesheet/schedules/{main['id']}"
    past = await client.put(url, headers=admin, json={**body, "valid_from": "2026-12-01"})
    assert past.status_code == 422
    saved = await client.put(url, headers=admin, json={**body, "valid_from": TUESDAY})
    assert saved.status_code == 200, saved.text
    assert saved.json()["current"]["minutes"] == 450
    assert saved.json()["upcoming"][0]["minutes"] == 420
    days = await sheet(client, admin, MONDAY, TUESDAY, person["id"])
    assert [row["base_minutes"] for row in days] == [450, 420]
    off = await client.put(f"{url}/status", headers=admin, json={"is_active": False})
    assert off.status_code == 422


async def test_second_shift_applies_only_on_chosen_days(client, admin, clock) -> None:
    person = await worker(client, admin, "Бойко", 58)
    evening = (await schedules(client, admin))["Друга зміна"]
    body = {
        "user_ids": [person["id"]],
        "schedule_id": evening["id"],
        "date_from": TUESDAY,
        "date_to": TUESDAY,
    }
    url = "/api/timesheet/assignments"
    assert (await client.post(url, headers=admin, json=body)).status_code == 204
    assert (await client.post(url, headers=admin, json=body)).status_code == 409
    days = await sheet(client, admin, MONDAY, "2026-12-30", person["id"])
    assert [row["base_minutes"] for row in days] == [450, 180, 450]
    [row] = (await client.get(url, headers=admin)).json()
    assert (await client.delete(f"{url}/{row['id']}", headers=admin)).status_code == 204


@pytest.mark.parametrize(
    ("role", "expected"),
    [("dispatcher", [200, 403, 403, 403]), ("master_1", [200, 422, 422, 403]), ("executor", [403] * 4)],
)
async def test_rights_by_role(client, admin, clock, role, expected) -> None:
    insert_user(
        surname="Зміна",
        name="",
        phone="",
        role_id=role_id_of(role),
        employee_code="SHIFT1",
        qualification_level=3,
    )
    headers = await login(client, "SHIFT1")
    answers = [
        await client.get(f"/api/timesheet?date_from={MONDAY}&date_to={MONDAY}", headers=headers),
        await client.post("/api/timesheet/absences", headers=headers, json={}),
        await client.post("/api/timesheet/extra", headers=headers, json={}),
        await client.put("/api/timesheet/schedules/1/status", headers=headers, json={"is_active": True}),
    ]
    assert [row.status_code for row in answers] == expected


async def test_master_cannot_mark_an_admin(client, admin, clock) -> None:
    insert_user(
        surname="Майстер", name="", phone="", role_id=role_id_of("master_1"), employee_code="MASTR9"
    )
    master = await login(client, "MASTR9")
    denied = await absent(client, master, 1, "sick", MONDAY)
    assert denied.status_code == 403


async def test_days_before_hiring_and_after_leaving_are_empty(client, admin, clock) -> None:
    person = await worker(client, admin, "Бойко", 59)
    with psycopg.connect(_db_url(), autocommit=True) as connection:
        connection.execute(
            """
            INSERT INTO audit_events
                (created_at, entity_type, entity_id, action, field, old_value, new_value)
            VALUES
                ('2026-12-15 09:00+02', 'user', %(id)s, 'created', '', NULL, NULL),
                ('2026-12-17 16:00+02', 'user', %(id)s, 'updated', 'status', 'active', 'disabled')
            """,
            {"id": person["id"]},
        )
        connection.execute("UPDATE users SET status = 'disabled' WHERE id = %s", (person["id"],))
    days = await sheet(client, admin, "2026-12-14", "2026-12-18", person["id"])
    assert [row["employed"] for row in days] == [False, True, True, True, False]
    assert [row["base_minutes"] for row in days] == [0, 450, 450, 450, 0]
