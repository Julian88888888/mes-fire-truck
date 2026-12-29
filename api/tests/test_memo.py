"""Редагування додаткового часу і службова записка у Word."""

import io
import zipfile
from xml.etree import ElementTree

import pytest
from tests.helpers import insert_user, role_id_of
from tests.test_orders import login
from tests.test_timesheet import MONDAY, SATURDAY, TUESDAY, absent, clock, worker

__all__ = ["clock"]
W = "{http://schemas.openxmlformats.org/wordprocessingml/2006/main}"


async def add_extra(client, headers, ids, day=MONDAY, start="17:00", end="20:00", **more):
    return await client.post(
        "/api/timesheet/extra",
        headers=headers,
        json={"user_ids": ids, "work_date": day, "start_time": start, "end_time": end, **more},
    )


async def extras(client, headers, first=MONDAY, last="2027-01-03") -> list[dict]:
    query = f"date_from={first}&date_to={last}" if first else ""
    response = await client.get(f"/api/timesheet/extra?{query}", headers=headers)
    assert response.status_code == 200, response.text
    return response.json()


async def patch(client, headers, extra_id, **body):
    return await client.patch(f"/api/timesheet/extra/{extra_id}", headers=headers, json=body)


async def master(client) -> dict[str, str]:
    insert_user(
        surname="Майстер",
        name="Тест",
        phone="+380501119001",
        role_id=role_id_of("master_1"),
        employee_code="MASTR1",
    )
    return await login(client, "MASTR1")


def document(content: bytes) -> ElementTree.Element:
    with zipfile.ZipFile(io.BytesIO(content)) as archive:
        assert archive.testzip() is None
        for name in archive.namelist():
            ElementTree.fromstring(archive.read(name))
        return ElementTree.fromstring(archive.read("word/document.xml"))


def lines(root) -> list[str]:
    return ["".join(t.text or "" for t in p.iter(f"{W}t")) for p in root.iter(f"{W}p")]


def table(root) -> list[list[str]]:
    return [
        ["".join(t.text or "" for t in cell.iter(f"{W}t")) for cell in row.iter(f"{W}tc")]
        for row in root.iter(f"{W}tr")
    ]


MEMO = {
    "memo_date": MONDAY,
    "addressee": ["Генеральному директору", "Тестовому Адресату"],
    "signer_position": "Начальник МЦ",
    "signer_name": "Тест ПІДПИС",
}


async def test_each_person_has_own_work_note(client, admin, clock) -> None:
    first = await worker(client, admin, "Авраменко", 11)
    second = await worker(client, admin, "Бойко", 12)
    saved = await add_extra(
        client,
        admin,
        [first["id"], second["id"]],
        work_note="точити втулки",
        notes={str(second["id"]): " черговий "},
    )
    assert saved.status_code == 204, saved.text
    assert {row["person"]["surname"]: row["work_note"] for row in await extras(client, admin)} == {
        "Авраменко": "точити втулки",
        "Бойко": "черговий",
    }


async def test_extra_time_can_be_edited(client, admin, clock) -> None:
    person = await worker(client, admin, "Бойко", 13)
    await add_extra(client, admin, [person["id"]])
    [row] = await extras(client, admin)
    # Власний час запису не заважає змінити його години.
    changed = await patch(client, admin, row["id"], end_time="19:00", work_note="фрезерувати")
    assert changed.status_code == 204, changed.text
    [row] = await extras(client, admin)
    assert (row["end_time"], row["minutes"], row["work_note"], row["status"]) == (
        "19:00:00",
        120,
        "фрезерувати",
        "draft",
    )
    moved = await patch(
        client, admin, row["id"], work_date=SATURDAY, start_time="08:00", end_time="17:00"
    )
    assert moved.status_code == 204, moved.text
    [row] = await extras(client, admin)
    assert (row["work_date"], row["minutes"]) == (SATURDAY, 450)


@pytest.mark.parametrize(
    ("body", "status"),
    [
        ({"start_time": "16:00"}, 422),
        ({"end_time": "17:00"}, 422),
        ({"work_date": TUESDAY}, 409),
        ({"work_date": "2026-12-30"}, 422),
        ({}, 422),
    ],
)
async def test_wrong_edit_changes_nothing(client, admin, clock, body, status) -> None:
    person = await worker(client, admin, "Бойко", 14)
    await add_extra(client, admin, [person["id"]])
    await add_extra(client, admin, [person["id"]], day=TUESDAY)
    await absent(client, admin, person["id"], "vacation", "2026-12-30", "2026-12-30")
    before = await extras(client, admin)
    row = next(item for item in before if item["work_date"] == MONDAY)
    refused = await patch(client, admin, row["id"], **body)
    assert refused.status_code == status, refused.text
    assert await extras(client, admin) == before


async def test_master_edits_drafts_only_and_approval_survives(client, admin, clock) -> None:
    person = await worker(client, admin, "Бойко", 15)
    headers = await master(client)
    await add_extra(client, headers, [person["id"]])
    [row] = await extras(client, admin)
    assert (await patch(client, headers, row["id"], end_time="19:00")).status_code == 204
    approved = await client.put(
        "/api/timesheet/extra/status",
        headers=admin,
        json={"ids": [row["id"]], "status": "approved"},
    )
    assert approved.status_code == 200, approved.text
    assert (await patch(client, headers, row["id"], end_time="20:00")).status_code == 403
    assert (await patch(client, admin, row["id"], end_time="20:00")).status_code == 204
    [row] = await extras(client, admin)
    assert (row["status"], row["end_time"]) == ("approved", "20:00:00")


async def test_all_records_without_a_period(client, admin, clock) -> None:
    person = await worker(client, admin, "Бойко", 16)
    await add_extra(client, admin, [person["id"]], day="2026-06-01")
    await add_extra(client, admin, [person["id"]])
    rows = await extras(client, admin, first=None)
    assert [row["work_date"] for row in rows] == [MONDAY, "2026-06-01"]


async def test_memo_is_a_word_file_like_the_sample(client, admin, clock) -> None:
    first = await worker(client, admin, "Авраменко", 17)
    second = await worker(client, admin, "Бойко & Ко <1>", 18)
    await add_extra(
        client,
        admin,
        [first["id"], second["id"]],
        work_note="точити втулки",
        notes={str(second["id"]): "черговий"},
    )
    ids = [row["id"] for row in await extras(client, admin)]
    response = await client.post(
        "/api/timesheet/memo", headers=admin, json={"extra_ids": ids, **MEMO}
    )
    assert response.status_code == 200, response.text
    assert response.headers["content-type"].endswith("wordprocessingml.document")
    assert "filename*=UTF-8''" in response.headers["content-disposition"]
    root = document(response.content)
    text = lines(root)
    assert text[:2] == MEMO["addressee"]
    assert "Службова записка МЦ від 28.12.2026р" in text
    assert "Прошу погодити роботу працівників МЦ 28.12.2026р з 17-00 до 20-00" in text
    assert table(root) == [
        ["№", "ПІБ", "Професія", "Вид роботи"],
        ["1", "Авраменко", "Виконавець", "точити втулки"],
        ["2", "Бойко & Ко <1>", "Виконавець", "черговий"],
    ]
    assert text[-1].startswith("Начальник МЦ") and text[-1].endswith("Тест ПІДПИС")


async def test_memo_covers_one_day_and_one_time(client, admin, clock) -> None:
    person = await worker(client, admin, "Бойко", 19)
    await add_extra(client, admin, [person["id"]])
    await add_extra(client, admin, [person["id"]], day=TUESDAY, end="19:00")
    ids = [row["id"] for row in await extras(client, admin)]
    mixed = await client.post("/api/timesheet/memo", headers=admin, json={"extra_ids": ids, **MEMO})
    assert mixed.status_code == 422
    missing = await client.post(
        "/api/timesheet/memo", headers=admin, json={"extra_ids": [99999], **MEMO}
    )
    assert missing.status_code == 404


async def test_memo_signer_is_the_shop_manager(client, admin, clock) -> None:
    insert_user(
        surname="Керівний",
        name="Тест",
        phone="+380501119002",
        role_id=role_id_of("manager"),
        employee_code="MANAG1",
    )
    response = await client.get("/api/timesheet/memo/defaults", headers=await master(client))
    assert response.status_code == 200, response.text
    assert response.json()["signer_name"] == "Тест КЕРІВНИЙ"
    assert response.json()["signer_position"] == "Начальник МЦ"


async def test_dispatcher_cannot_make_a_memo(client, admin, clock) -> None:
    insert_user(
        surname="Диспетчер",
        name="",
        phone="+380501119003",
        role_id=role_id_of("dispatcher"),
        employee_code="DISPA1",
    )
    headers = await login(client, "DISPA1")
    refused = await client.post(
        "/api/timesheet/memo", headers=headers, json={"extra_ids": [1], **MEMO}
    )
    assert refused.status_code == 403
    assert (await patch(client, headers, 1, end_time="19:00")).status_code == 403
