import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { QueryClientProvider } from "@tanstack/react-query"
import userEvent from "@testing-library/user-event"
import { beforeEach, expect, test, vi } from "vitest"

import { queryClient } from "@/api/query-client"
import type { Person } from "@/types"

import { TimesheetPage } from "./timesheet"
import type { Absence, ExtraWork, Timesheet, TimesheetDay } from "./timesheet-api"
import { buildSections } from "./timesheet-list"
import { addDays, movePeriod, nextSaturday, periodRange, shopToday } from "./timesheet-dates"

const today = shopToday()
const everything = [
  "timesheet.read",
  "timesheet.absences",
  "timesheet.extra",
  "timesheet.approve",
  "timesheet.schedules",
]

const day = (date: string, change: Partial<TimesheetDay> = {}): TimesheetDay => ({
  date,
  employed: true,
  planned_minutes: 450,
  base_minutes: 450,
  extra_minutes: 0,
  draft_minutes: 0,
  absence: null,
  whole_day: false,
  segments: [[480, 600, "base"]],
  ...change,
})
const person = (id: number, surname: string, profession: string | null) => ({
  id,
  surname,
  name: "Іван",
  patronymic: "",
  role_name: "Виконавець",
  profession_id: profession ? id : null,
  profession_name: profession,
  section_name: profession ? "Механічна" : null,
  status: "active" as const,
})
const boyko = person(1, "Бойко", "Токар")
const roy = person(2, "Рой", null)
const missed: Absence = {
  id: 5,
  person: roy,
  kind: "no_show",
  date_from: today,
  date_to: today,
  time_from: null,
  time_to: null,
  note: "",
}
const extra: ExtraWork = {
  id: 9,
  person: boyko,
  work_date: today,
  start_time: "17:00:00",
  end_time: "20:00:00",
  minutes: 180,
  work_note: "Втулка",
  status: "draft",
  approved_by_name: null,
  approved_at: null,
}

type Sent = { method: string; path: string; body: unknown }

function open(routes = everything, moved: unknown[] = []) {
  const sent: Sent[] = []
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = new URL(String(input), "http://mes.test")
    const path = url.pathname.replace("/api/timesheet", "") + url.search
    const reply = (body: unknown) => new Response(JSON.stringify(body))
    if (init?.method && init.method !== "GET") {
      sent.push({ method: init.method, path, body: init.body && JSON.parse(String(init.body)) })
      return reply({ items: [], moved })
    }
    if (path.startsWith("/absences")) return reply([missed])
    if (path.startsWith("/memo")) {
      return reply({ addressee: ["Директору"], signer_position: "Начальник", signer_name: "Рой" })
    }
    if (path.startsWith("/extra")) return reply([extra])
    if (path.startsWith("/")) return reply([])
    const from = url.searchParams.get("date_from") ?? ""
    const to = url.searchParams.get("date_to") ?? ""
    const dates: string[] = []
    for (let date = from; date <= to; date = addDays(date, 1)) dates.push(date)
    return reply({
      today,
      people: [
        {
          ...boyko,
          days: dates.map((date) =>
            day(date, date === today ? { extra_minutes: 60, draft_minutes: 120 } : {}),
          ),
        },
        {
          ...roy,
          days: dates.map((date) =>
            date === today
              ? day(date, { base_minutes: 0, absence: "no_show", whole_day: true })
              : day(date),
          ),
        },
      ],
    } satisfies Timesheet)
  })
  render(<Page routes={routes} />)
  return sent
}

function Page({ routes }: { routes: string[] }) {
  return (
    <QueryClientProvider client={queryClient}>
      <TimesheetPage
        token="token"
        me={boyko as unknown as Person}
        page={{ id: "timesheet", path: "/timesheet", title: "Табель", routes }}
        sessionRoutes={routes}
        sessionPages={["timesheet"]}
        onLogout={() => {}}
      />
    </QueryClientProvider>
  )
}

beforeEach(() => {
  cleanup()
  queryClient.clear()
  vi.restoreAllMocks()
})

test("periods follow the calendar", () => {
  expect(periodRange({ mode: "week", date: "2027-01-03" })).toEqual({
    from: "2026-12-28",
    to: "2027-01-03",
  })
  expect(periodRange({ mode: "month", date: "2028-02-10" }).to).toBe("2028-02-29")
  // Після 31 січня має бути лютий, а не березень.
  expect(movePeriod({ mode: "month", date: "2027-01-31" }, 1).date).toBe("2027-02-01")
  expect([
    nextSaturday("2026-12-28"),
    nextSaturday("2027-01-02"),
    nextSaturday("2027-01-03"),
  ]).toEqual(["2027-01-02", "2027-01-02", "2027-01-09"])
})

test("opens on today, counts shown people and filters them", async () => {
  const user = userEvent.setup()
  open()
  expect(await screen.findByRole("row", { name: /Бойко.*8,5/ })).toBeInTheDocument()
  expect(screen.getByText("2 чекає погодження")).toBeInTheDocument()

  await user.click(screen.getByRole("button", { name: "Відсутні 1" }))
  expect(screen.queryByRole("row", { name: /Бойко/ })).not.toBeInTheDocument()
  expect(screen.getByRole("row", { name: /Рой/ })).toBeInTheDocument()

  await user.click(screen.getByRole("tab", { name: "Місяць" }))
  expect(
    await screen.findByRole("button", { name: /^Рой Іван, .*: Не прийшов$/ }),
  ).toHaveTextContent("НП")
})

test("shows who gets the work before saving an absence", async () => {
  const user = userEvent.setup()
  const sent = open(everything, [
    {
      order_number: "Н-0001",
      part_name: "Втулка",
      operation_name: "Токарна",
      started: true,
      to_name: "Рой Іван",
    },
  ])
  await user.click(await screen.findByRole("button", { name: /^Бойко Іван, / }))
  await user.click(await screen.findByRole("button", { name: "Відсутність або запізнення" }))
  const form = await screen.findByRole("dialog")
  await user.click(within(form).getByRole("combobox", { name: "Причина" }))
  await user.click(await screen.findByRole("option", { name: "Відпустка" }))
  await user.click(within(form).getByRole("button", { name: "Зберегти" }))
  expect(await within(form).findByText("Вкажіть останній день.")).toBeInTheDocument()
  expect(sent).toEqual([])
  fireEvent.change(within(form).getByLabelText("Останній день"), {
    target: { value: addDays(today, 5) },
  })
  await user.click(within(form).getByRole("button", { name: "Зберегти" }))
  expect(await screen.findByText(/уже розпочато/)).toBeInTheDocument()
  expect(sent.map((item) => item.path)).toEqual(["/absences?preview=true"])
  await user.click(screen.getByRole("button", { name: "Зберегти й передати" }))
  await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument())
  expect(sent[1]).toEqual({
    method: "POST",
    path: "/absences",
    body: {
      user_id: 1,
      kind: "vacation",
      date_from: today,
      date_to: addDays(today, 5),
      note: "",
    },
  })
})

test("a person marked as absent arrives later", async () => {
  const user = userEvent.setup()
  const sent = open()
  await screen.findByRole("row", { name: /Рой/ })
  await waitFor(async () => {
    await user.click(screen.getByRole("button", { name: /^Рой Іван, / }))
    expect(screen.getByRole("dialog")).toBeInTheDocument()
  })
  fireEvent.change(screen.getByLabelText("О котрій прийшов"), { target: { value: "14:00" } })
  await user.click(screen.getByRole("button", { name: "Прийшов" }))
  await waitFor(() =>
    expect(sent).toEqual([{ method: "POST", path: "/absences/5/return", body: { at: "14:00" } }]),
  )
})

test("extra time is approved in bulk only by those who may", async () => {
  const user = userEvent.setup()
  const sent = open()
  await user.click(screen.getByRole("tab", { name: "Додатковий час" }))
  await user.click(await screen.findByRole("button", { name: "Погодити всіх (1)" }))
  await waitFor(() =>
    expect(sent).toEqual([
      { method: "PUT", path: "/extra/status", body: { ids: [9], status: "approved" } },
    ]),
  )
  cleanup()
  open(["timesheet.read", "timesheet.absences", "timesheet.extra"])
  await user.click(screen.getByRole("tab", { name: "Додатковий час" }))
  expect(await screen.findByRole("button", { name: /^Видалити Бойко/ })).toBeInTheDocument()
  expect(screen.queryByRole("button", { name: /^Погодити/ })).not.toBeInTheDocument()
})

test("read-only roles see the timesheet without actions", async () => {
  open(["timesheet.read"])
  expect(await screen.findByRole("row", { name: /Бойко/ })).toBeInTheDocument()
  expect(screen.queryByRole("button", { name: "Записати відсутність" })).not.toBeInTheDocument()
  expect(screen.queryByRole("button", { name: /^Бойко Іван, / })).not.toBeInTheDocument()
})

test("long list shows exceptions first and folds people who work by schedule", () => {
  const people = Array.from({ length: 43 }, (_, index) => ({
    ...person(index + 1, `Людина${index + 1}`, index % 2 ? "Токар" : null),
    days: [day(today, index === 40 ? { absence: "sick", whole_day: true } : {})],
  }))
  const [first, rest] = buildSections(people, { grouping: "none", foldRegular: true })
  expect(first.people.map((row) => row.surname)).toEqual(["Людина41"])
  expect(rest).toMatchObject({ title: "За графіком 08:00–10:00 · 42 людини", startsOpen: false })
  // Для будь-якої кількості: без згортання видно всіх.
  expect(buildSections(people, { grouping: "none", foldRegular: false })[0].people).toHaveLength(43)
  expect(
    buildSections(people, { grouping: "profession", foldRegular: true }).map((row) => row.title),
  ).toEqual(["Токар · 21", "Без професії · 22, відсутніх 1"])
})

test("groups by section fold and open again", async () => {
  const user = userEvent.setup()
  open()
  await screen.findByRole("row", { name: /Бойко/ })
  await user.click(screen.getByRole("combobox", { name: "Групувати" }))
  await user.click(await screen.findByRole("option", { name: "За дільницями" }))
  const group = screen.getByRole("button", { name: "Механічна · 1" })
  await user.click(group)
  expect(group).toHaveAttribute("aria-expanded", "false")
  expect(screen.queryByRole("row", { name: /Бойко/ })).not.toBeInTheDocument()
  await user.click(group)
  expect(screen.getByRole("row", { name: /Бойко/ })).toBeInTheDocument()
})

test("extra time is edited with its own kind of work", async () => {
  const user = userEvent.setup()
  const sent = open()
  await user.click(screen.getByRole("tab", { name: "Додатковий час" }))
  expect(screen.queryByRole("tab", { name: "Тиждень" })).not.toBeInTheDocument()
  await user.click(await screen.findByRole("button", { name: /^Редагувати Бойко/ }))
  fireEvent.change(screen.getByLabelText("Кінець"), { target: { value: "19:00" } })
  await user.clear(screen.getByLabelText("Вид роботи"))
  await user.type(screen.getByLabelText("Вид роботи"), "Вал")
  await user.click(screen.getByRole("button", { name: "Записати" }))
  await waitFor(() =>
    expect(sent).toEqual([
      {
        method: "PATCH",
        path: "/extra/9",
        body: { work_date: today, start_time: "17:00", end_time: "19:00", work_note: "Вал" },
      },
    ]),
  )
})

test("memo warns about empty fields and remembers who signs", async () => {
  const user = userEvent.setup()
  URL.createObjectURL = vi.fn(() => "blob:memo")
  URL.revokeObjectURL = vi.fn()
  const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {})
  const sent = open()
  await user.click(screen.getByRole("tab", { name: "Додатковий час" }))
  await user.click(await screen.findByRole("button", { name: /^Службова у Word/ }))
  expect(await screen.findByText("Не заповнено: ім’я та по батькові")).toBeInTheDocument()
  await user.clear(screen.getByLabelText("Ім’я та прізвище"))
  await user.type(screen.getByLabelText("Ім’я та прізвище"), "Іван БОЙКО")
  await user.click(screen.getByRole("button", { name: "Завантажити" }))
  await waitFor(() => expect(click).toHaveBeenCalled())
  expect(sent[0]).toMatchObject({
    path: "/memo",
    body: { extra_ids: [9], addressee: ["Директору"], signer_name: "Іван БОЙКО" },
  })
  expect(localStorage.getItem("mes-memo")).toContain("Іван БОЙКО")
})

test("a cell opens extra time for that person and day", async () => {
  const user = userEvent.setup()
  const sent = open()
  await user.click(await screen.findByRole("button", { name: /^Бойко Іван, / }))
  expect(
    await screen.findByRole("button", { name: "Змінити додатковий час 17:00–20:00" }),
  ).toBeEnabled()
  await user.click(screen.getByRole("button", { name: "Додати додатковий час" }))
  await user.click(screen.getByRole("button", { name: "Записати" }))
  await waitFor(() => expect(sent).toHaveLength(1))
  expect(sent[0]).toMatchObject({ path: "/extra", body: { user_ids: [1], work_date: today } })
})

test("month sorts by hours and counts people at work", async () => {
  const user = userEvent.setup()
  open()
  await user.click(await screen.findByRole("tab", { name: "Місяць" }))
  const footer = await screen.findByRole("row", { name: /^Працює людей/ })
  // Одна людина сьогодні відсутня, інші дні працюють обидві.
  expect(within(footer).getAllByText("1")).toHaveLength(1)
  const names = () =>
    screen.getAllByRole("row", { name: /Бойко І|Рой І/ }).map((row) => row.textContent?.slice(0, 3))
  expect(names()).toEqual(["Бой", "Рой"])
  const total = screen.getByRole("button", { name: "Разом" })
  await user.click(total)
  expect(names()).toEqual(["Бой", "Рой"])
  await user.click(total)
  expect(names()).toEqual(["Рой", "Бой"])
  expect(screen.getByRole("columnheader", { name: "Разом" })).toHaveAttribute(
    "aria-sort",
    "ascending",
  )
})
