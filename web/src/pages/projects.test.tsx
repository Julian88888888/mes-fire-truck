import { render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { beforeEach, expect, test, vi } from "vitest"

import { queryClient } from "@/api/query-client"
import App from "@/App"
import type { AppPage, Person } from "@/types"

import {
  buildAxis,
  closedByDay,
  duePlace,
  openOrders,
  place,
  workLeft,
  type ProjectOrder,
  type ProjectStep,
} from "./project-chart"
import { dueState, readyLabel, type Project } from "./project-state"

const boss: Person = {
  id: 1,
  surname: "Нагірний",
  name: "Іван",
  patronymic: "",
  phone: "",
  employee_code: "000001",
  role_id: 2,
  role_name: "Начальник цеху",
  status: "active",
  absence: "none",
  qualification_level: null,
  profession_id: null,
  profession_name: null,
  section_id: null,
  section_name: null,
  is_master: false,
  led_sections: [],
}
const viewPage: AppPage = {
  id: "projects",
  path: "/projects",
  title: "Проєкти",
  routes: ["projects.list", "projects.read"],
}
const editPage: AppPage = {
  ...viewPage,
  routes: [
    "orders.create",
    "parts.list",
    "projects.create",
    "projects.delete",
    "projects.list",
    "projects.read",
    "projects.update",
  ],
}

const NOW = "2026-12-30T06:16:00Z"
const project: Project = {
  id: 7,
  name: "ПМ-Л",
  due_on: "2027-01-05",
  status: "active",
  orders_total: 3,
  orders_done: 1,
  ready_at: "2027-01-06T08:20:00Z",
  finished_at: null,
  undated_orders: 0,
  approximate: false,
  late_orders: 1,
  scrap_waiting: 0,
  reserve_days: -1,
}
const empty: Project = {
  ...project,
  id: 8,
  name: "Цистерна",
  due_on: null,
  orders_total: 0,
  orders_done: 0,
  ready_at: null,
  late_orders: 0,
  reserve_days: null,
}

const step = (id: number, name: string, more: Partial<ProjectStep> = {}): ProjectStep => ({
  id,
  step_no: id,
  operation_name: name,
  status: "waiting",
  assignee_name: "Бойко Олег",
  left_minutes: 60,
  start: null,
  end: null,
  ...more,
})
const order = (id: number, more: Partial<ProjectOrder>): ProjectOrder => ({
  id,
  number: `Н-000${id}`,
  part_code: `P-${id}`,
  part_name: "Кронштейн",
  quantity: 5,
  status: "in_progress",
  hot: false,
  ready_at: null,
  finished_at: null,
  problem: null,
  approximate: false,
  steps: [],
  ...more,
})
const orders = [
  order(1, {
    status: "done",
    finished_at: "2026-12-29T08:00:00Z",
    steps: [step(1, "Різання", { status: "done", left_minutes: 0 })],
  }),
  order(2, {
    ready_at: "2026-12-30T13:00:00Z",
    steps: [step(2, "Токарна", { start: "2026-12-30T06:16:00Z", end: "2026-12-30T13:00:00Z" })],
  }),
  order(3, {
    ready_at: "2027-01-06T08:20:00Z",
    steps: [
      step(3, "Зварювання", {
        start: "2027-01-04T06:00:00Z",
        end: "2027-01-04T11:00:00Z",
        left_minutes: 90,
      }),
      step(4, "Токарна", {
        start: "2027-01-05T06:00:00Z",
        end: "2027-01-06T08:20:00Z",
        left_minutes: 100,
      }),
    ],
  }),
]

type Sent = { method: string; url: string; body: unknown }

function serve(page: AppPage, projects: Project[] = [project, empty]) {
  const sent: Sent[] = []
  sessionStorage.setItem("mes-token", "token")
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = String(input)
    const json = (value: unknown) => new Response(JSON.stringify(value))
    if (init?.method && init.method !== "GET") {
      const body: unknown = init.body ? JSON.parse(String(init.body)) : null
      sent.push({ method: init.method, url, body })
      if (init.method === "DELETE") return new Response(null, { status: 204 })
      if (url === "/api/orders") {
        return json([{ id: 9, number: "Н-0009", status: "draft", dispatch_note: "Немає токаря." }])
      }
      return json({ ...empty, ...(body as object) })
    }
    if (url.endsWith("/api/me")) return json({ ...boss, pages: [page] })
    if (url.endsWith("/api/projects")) return json(projects)
    const found = projects.find((row) => url.endsWith(`/api/projects/${row.id}`))
    if (found) return json({ project: found, now: NOW, orders: found.id === 7 ? orders : [] })
    if (url.startsWith("/api/parts?")) {
      return json({
        items: [
          {
            id: 50,
            code: "PML-01",
            name: "Кронштейн",
            route_preview: [
              { step_no: 1, operation_name: "Різання", norm_minutes: "1" },
              { step_no: 2, operation_name: "Токарна", norm_minutes: "2" },
            ],
          },
        ],
        total: 1,
        limit: 8,
        offset: 0,
      })
    }
    return json([])
  })
  render(<App />)
  return sent
}

beforeEach(() => {
  sessionStorage.clear()
  localStorage.clear()
  window.history.pushState({}, "", "/")
  queryClient.clear()
  vi.restoreAllMocks()
})

test("chart skips nights and weekends", () => {
  const axis = buildAxis(orders, NOW)
  expect(axis).toEqual({
    days: ["2026-12-30", "2026-12-31", "2027-01-01", "2027-01-04", "2027-01-05", "2027-01-06"],
    from: 480,
    to: 1020,
  })
  // Кінець п'ятниці й початок понеділка — те саме місце.
  expect(place(axis, "2027-01-01T15:00:00Z")).toBe(50)
  expect(place(axis, "2027-01-04T06:00:00Z")).toBe(50)
  expect(place(axis, "2027-01-02T10:00:00Z")).toBe(50)
  expect(duePlace(axis, "2027-01-03")).toBe(50)
  expect(duePlace(axis, "2026-12-01")).toBe(0)
  expect(duePlace(axis, "2027-01-06")).toBeNull()
  expect(closedByDay(orders, axis.days).map((row) => row.count)).toEqual([2, 2, 2, 2, 2, 3])
  expect(workLeft(orders)).toEqual([
    { name: "Токарна", left: 160 },
    { name: "Зварювання", left: 90 },
  ])
  const paused = order(4, { problem: "paused" })
  expect(openOrders([...orders, paused]).map((row) => row.id)).toEqual([4, 3, 2])
})

test("labels do not promise a date that is not known", () => {
  expect(readyLabel(project)).toBe("06.01, 10:20")
  expect(dueState(project)).toEqual({ tint: "red", text: "Запізнення 1 день" })
  const partly = { ...project, undated_orders: 1, reserve_days: 3 }
  expect(readyLabel(partly)).toBe("Не раніше 06.01, 10:20")
  expect(dueState(partly).text).toBe("Не всі дати відомі")
  expect(dueState({ ...project, reserve_days: 3 }).text).toBe("Запас 3 дні")
  expect(readyLabel({ ...project, ready_at: null, undated_orders: 2 })).toBe("Дати немає")
  expect(readyLabel(empty)).toBe("—")
})

test("viewer sees dates and opens the chain of an order", async () => {
  const user = userEvent.setup()
  serve(viewPage)
  const detail = await screen.findByRole("region", { name: "ПМ-Л" })
  expect(detail).toHaveTextContent("Запізнення 1 день. Останнім закінчується Н-0003.")
  expect(within(detail).getByText("Ланцюжок Н-0003")).toBeInTheDocument()
  expect(within(detail).getByText("1. Зварювання")).toBeInTheDocument()
  await user.click(within(detail).getByRole("button", { name: /^Н-0002/ }))
  expect(within(detail).getByText("Ланцюжок Н-0002")).toBeInTheDocument()
  expect(within(detail).queryByText("1. Зварювання")).not.toBeInTheDocument()
  expect(screen.queryByRole("button", { name: "Новий проєкт" })).not.toBeInTheDocument()
  expect(screen.queryByRole("button", { name: "Додати деталь" })).not.toBeInTheDocument()

  await user.click(screen.getByRole("cell", { name: "Цистерна" }))
  expect(await screen.findByRole("region", { name: "Цистерна" })).toHaveTextContent(
    "Нарядів ще немає",
  )
})

test("manager changes the due date and adds a part with its route", async () => {
  const user = userEvent.setup()
  const sent = serve(editPage)
  await user.click(await screen.findByRole("button", { name: "Редагувати ПМ-Л" }))
  let dialog = await screen.findByRole("dialog")
  await user.clear(within(dialog).getByLabelText("Строк"))
  await user.click(within(dialog).getByRole("button", { name: "Зберегти" }))
  await waitFor(() =>
    expect(sent).toEqual([{ method: "PATCH", url: "/api/projects/7", body: { due_on: null } }]),
  )
  await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument())

  await user.click(screen.getByRole("button", { name: "Додати деталь" }))
  dialog = await screen.findByRole("dialog")
  await user.click(within(dialog).getByRole("button", { name: "Додати" }))
  expect(await within(dialog).findByRole("alert")).toHaveTextContent("Оберіть деталь.")
  await user.type(within(dialog).getByLabelText("Деталь"), "PML")
  await user.click(await within(dialog).findByRole("button", { name: "PML-01 Кронштейн" }))
  expect(within(dialog).getByRole("list", { name: "Маршрут" })).toHaveTextContent("РізанняТокарна")
  await user.clear(within(dialog).getByLabelText("Кількість, шт"))
  await user.type(within(dialog).getByLabelText("Кількість, шт"), "12")
  await user.click(within(dialog).getByRole("button", { name: "Додати" }))
  await waitFor(() => expect(sent).toHaveLength(2))
  expect(sent[1]).toEqual({
    method: "POST",
    url: "/api/orders",
    body: { launch: true, items: [{ part_id: 50, quantity: 12, material: "", project_id: 7 }] },
  })
  expect(await screen.findByText(/додано, але не запущено. Немає токаря/)).toBeInTheDocument()
})

test("an empty project can be deleted", async () => {
  const user = userEvent.setup()
  const sent = serve(editPage, [empty])
  await user.click(await screen.findByRole("button", { name: "Видалити Цистерна" }))
  const dialog = await screen.findByRole("dialog")
  await user.click(within(dialog).getByRole("button", { name: "Видалити" }))
  await waitFor(() =>
    expect(sent).toEqual([{ method: "DELETE", url: "/api/projects/8", body: null }]),
  )
})
