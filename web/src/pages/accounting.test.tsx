import { act, fireEvent, render, screen, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, beforeEach, expect, test, vi } from "vitest"

import { queryClient } from "@/api/query-client"

import App from "../App"

const admin = {
  id: 1,
  surname: "Тест",
  name: "Адмін",
  phone: "+380501110000",
  employee_code: "ADMIN1",
  role_id: 1,
  role_name: "Адмін",
  status: "active" as const,
  absence: "none" as const,
  qualification_level: null as number | null,
}

const accountingPage = {
  id: "accounting",
  path: "/accounting",
  title: "Облік",
  routes: ["accounting.history", "orders.list", "orders.load", "orders.read"],
}

const adminPages = [{ id: "admin", path: "/admin", title: "Керування", routes: [] }, accountingPage]

const closedStep = {
  id: 11,
  order_id: 1,
  order_number: "Н-0001",
  part_code: "FPN-01",
  part_name: "Фланець",
  step_no: 1,
  operation_id: 2,
  operation_code: "083",
  operation_name: "Токарна",
  norm_minutes: "10",
  qty_in: 6,
  qty_good: 3,
  qty_scrap: 3,
  scrap_note: "Розмір",
  planned_minutes: "60",
  assignee_id: 8,
  assignee_name: "Горбань",
  status: "done" as const,
  assigned_at: "2026-12-22T12:00:00+00:00",
  started_at: "2026-12-22T12:10:00+00:00",
  clock_started_at: null,
  finished_at: "2026-12-22T12:40:00+00:00",
  broken: false,
  spent_minutes: 30,
}

const openStep = {
  id: 21,
  order_id: 2,
  order_number: "Н-0002",
  part_code: "FPN-01",
  part_name: "Фланець",
  step_no: 1,
  operation_id: 2,
  operation_code: "083",
  operation_name: "Токарна",
  norm_minutes: "10",
  qty_in: 6,
  qty_good: null,
  qty_scrap: null,
  scrap_note: "",
  planned_minutes: "60",
  assignee_id: 8,
  assignee_name: "Горбань",
  status: "in_progress" as const,
  assigned_at: "2026-12-22T13:00:00+00:00",
  started_at: "2026-12-22T13:10:00+00:00",
  clock_started_at: "2026-12-22T13:10:00+00:00",
  finished_at: null,
  broken: false,
  spent_minutes: 0,
}

const orders = [
  {
    id: 1,
    number: "Н-0001",
    part_id: 4,
    part_code: "FPN-01",
    part_name: "Фланець",
    quantity: 6,
    planned_on: "2026-12-22",
    status: "done" as const,
    hot: true,
    project: "2026 442R",
    material: "ст 45",
    qty_current: 3,
    qty_scrap: 3,
    qty_finished: 3,
    current_step_no: null,
    current_operation: null,
    current_assignee: null,
    last_handoff_step_no: null,
    last_handoff_from: null,
    last_handoff_to: null,
    created_at: "2026-12-22T12:00:00+00:00",
    steps: [closedStep],
  },
  {
    id: 2,
    number: "Н-0002",
    part_id: 4,
    part_code: "FPN-01",
    part_name: "Фланець",
    quantity: 6,
    planned_on: "2026-12-22",
    status: "in_progress" as const,
    hot: false,
    project: "2026 442R",
    material: "ст 45",
    qty_current: 6,
    qty_scrap: 0,
    qty_finished: null,
    current_step_no: 1,
    current_operation: "083 Токарна",
    current_assignee: "Горбань",
    last_handoff_step_no: null,
    last_handoff_from: null,
    last_handoff_to: null,
    created_at: "2026-12-22T13:00:00+00:00",
    steps: [openStep],
  },
]

beforeEach(() => {
  sessionStorage.clear()
  localStorage.clear()
  window.history.pushState({}, "", "/")
  queryClient.clear()
  vi.restoreAllMocks()
})

afterEach(() => {
  vi.useRealTimers()
})

async function enterAsAdmin(user: ReturnType<typeof userEvent.setup>) {
  fireEvent.change(await screen.findByLabelText("Код"), { target: { value: "ADMIN1" } })
  await user.click(screen.getByRole("button", { name: "Увійти" }))
}

function mockAccounting() {
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    const url = String(input)
    if (url.endsWith("/api/auth/login")) {
      return new Response(JSON.stringify({ token: "token", user: admin, pages: adminPages }))
    }
    if (url.includes("/api/orders/load")) {
      return new Response(
        JSON.stringify([
          {
            id: 8,
            surname: "Горбань",
            name: "",
            employee_code: "000023",
            absence: "none",
            open_minutes: "60",
            capacity_minutes: 960,
            open_steps: 1,
          },
        ]),
      )
    }
    if (url.includes("/api/accounting/history")) {
      return new Response(
        JSON.stringify([
          {
            id: "finish-11",
            created_at: "2026-12-22T12:40:00+00:00",
            kind: "step",
            action: "scrap",
            title: "Брак",
            detail: "Н-0001 · операція 1 · Токарна · Горбань · 3 шт · Розмір",
            actor_name: "Горбань",
            order_id: 1,
            order_number: "Н-0001",
            part_id: 4,
            part_code: "FPN-01",
            part_name: "Фланець",
            user_id: 8,
            user_name: "Горбань",
            operation_id: null,
          },
        ]),
      )
    }
    if (url.includes("/api/orders")) {
      return new Response(
        JSON.stringify({ items: orders, total: orders.length, limit: 200, offset: 0 }),
      )
    }
    return new Response("[]")
  })
}

function manyOpenOrders() {
  return Array.from({ length: 13 }, (_, index) => {
    const id = index + 10
    const number = `Н-${String(id).padStart(4, "0")}`
    return {
      ...orders[1],
      id,
      number,
      steps: [
        {
          ...openStep,
          id: 100 + index,
          order_id: id,
          order_number: number,
          status: "assigned" as const,
          started_at: null,
          clock_started_at: null,
        },
      ],
    }
  })
}

test("accounting tabs open full order part person and project cards", async () => {
  const user = userEvent.setup()
  mockAccounting()
  render(<App />)
  await enterAsAdmin(user)
  await user.click(screen.getAllByRole("link", { name: "Облік" })[0])

  expect(await screen.findByText("Готовність відкритих")).toBeInTheDocument()
  expect(screen.getByText("Стан нарядів")).toBeInTheDocument()
  expect(screen.getAllByText("У роботі").length).toBeGreaterThan(0)
  expect(screen.getAllByText("Закрито").length).toBeGreaterThan(0)
  expect(screen.getByText("Скасовано")).toBeInTheDocument()
  expect(screen.getByRole("button", { name: "У роботі: 1" })).toBeInTheDocument()
  expect(screen.getByRole("button", { name: "Закрито: 1" })).toBeInTheDocument()
  expect(screen.getByRole("button", { name: "Скасовано: 0" })).toBeInTheDocument()
  expect(screen.getByRole("button", { name: "0%: 1 наряд, 100,0%" })).toBeInTheDocument()
  expect(screen.getByText("Потребує уваги")).toBeInTheDocument()
  expect(screen.queryByText("Н-0002 · FPN-01")).not.toBeInTheDocument()
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument()
  expect(screen.queryByText("Натисніть наряд, щоб побачити всі дані.")).not.toBeInTheDocument()
  await user.click(screen.getByRole("button", { name: "2026 442R: 1/2, 50,0%" }))
  expect(screen.getByText("Наряди проєкту")).toBeInTheDocument()
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument()
  await user.click(screen.getByRole("button", { name: "2026 442R: 1/2, 50,0%" }))
  expect(screen.queryByText("Наряди проєкту")).not.toBeInTheDocument()

  await user.click(screen.getByRole("tab", { name: "Наряди" }))
  await user.click(await screen.findByText("Н-0001"))
  const orderSheet = await screen.findByRole("dialog")
  expect(orderSheet).toHaveTextContent("Н-0001 · Фланець")
  expect(orderSheet).toHaveTextContent("ст 45")
  expect(orderSheet).toHaveTextContent("Розмір")
  expect(orderSheet).toHaveTextContent("терміново")
  await user.click(screen.getByRole("button", { name: "Закрити" }))

  await user.click(screen.getByRole("tab", { name: "Деталі" }))
  await user.click(await screen.findByRole("button", { name: /^Фланець/ }))
  const partSheet = await screen.findByRole("dialog")
  expect(partSheet).toHaveTextContent("Наряди деталі")
  expect(partSheet).toHaveTextContent("Н-0002")
  await user.click(screen.getByRole("button", { name: "Закрити" }))

  await user.click(screen.getByRole("tab", { name: "Виконавці" }))
  await user.click(await screen.findByText("Горбань"))
  const personSheet = await screen.findByRole("dialog")
  expect(personSheet).toHaveTextContent("Закрито")
  expect(personSheet).toHaveTextContent("Робить зараз")
  await user.click(screen.getByRole("button", { name: "Закрити" }))

  await user.click(screen.getByRole("tab", { name: "Проєкти" }))
  await user.click(screen.getAllByText("2026 442R")[0])
  const projectSheet = await screen.findByRole("dialog")
  expect(projectSheet).toHaveTextContent("Наряди проєкту")
  expect(projectSheet).toHaveTextContent("Н-0001")
})

test("accounting history click opens a part that has no orders", async () => {
  const user = userEvent.setup()
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    const url = String(input)
    if (url.endsWith("/api/auth/login")) {
      return new Response(JSON.stringify({ token: "token", user: admin, pages: adminPages }))
    }
    if (url.includes("/api/orders/load")) return new Response("[]")
    if (url.includes("/api/accounting/history")) {
      return new Response(
        JSON.stringify([
          {
            id: "audit-90",
            created_at: "2026-12-22T12:40:00+00:00",
            kind: "part",
            action: "part_created",
            title: "Деталь додано",
            detail: "NEW-99 · Кришка",
            actor_name: "Тест Адмін",
            order_id: null,
            order_number: null,
            part_id: 99,
            part_code: "NEW-99",
            part_name: "Кришка",
            user_id: null,
            user_name: null,
            operation_id: null,
          },
        ]),
      )
    }
    if (url.includes("/api/orders")) {
      return new Response(
        JSON.stringify({ items: orders, total: orders.length, limit: 200, offset: 0 }),
      )
    }
    return new Response("[]")
  })
  render(<App />)
  await enterAsAdmin(user)
  await user.click(screen.getAllByRole("link", { name: "Облік" })[0])
  await user.click(await screen.findByRole("tab", { name: "Історія" }))
  await user.click(await screen.findByText("Деталь додано"))
  const sheet = await screen.findByRole("dialog")
  expect(sheet).toHaveTextContent("Кришка")
  expect(sheet).toHaveTextContent("NEW-99")
  expect(sheet).toHaveTextContent("Нарядів немає.")
})

test("accounting history click explains a row without a card", async () => {
  const user = userEvent.setup()
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    const url = String(input)
    if (url.endsWith("/api/auth/login")) {
      return new Response(JSON.stringify({ token: "token", user: admin, pages: adminPages }))
    }
    if (url.includes("/api/orders/load")) return new Response("[]")
    if (url.includes("/api/accounting/history")) {
      return new Response(
        JSON.stringify([
          {
            id: "import-1",
            created_at: "2026-12-22T12:40:00+00:00",
            kind: "import",
            action: "imported",
            title: "Імпорт довідника",
            detail: "catalog.xlsx · нових 1 · оновлених 0 · операцій 0",
            actor_name: "Тест Адмін",
            order_id: null,
            order_number: null,
            part_id: null,
            part_code: null,
            part_name: null,
            user_id: null,
            user_name: null,
            operation_id: null,
          },
        ]),
      )
    }
    if (url.includes("/api/orders")) {
      return new Response(
        JSON.stringify({ items: orders, total: orders.length, limit: 200, offset: 0 }),
      )
    }
    return new Response("[]")
  })
  render(<App />)
  await enterAsAdmin(user)
  await user.click(screen.getAllByRole("link", { name: "Облік" })[0])
  await user.click(await screen.findByRole("tab", { name: "Історія" }))
  await user.click(await screen.findByText("Імпорт довідника"))
  const sheet = await screen.findByRole("dialog")
  expect(sheet).toHaveTextContent("Для цього рядка картки немає.")
})

test("accounting history click opens the related order card", async () => {
  const user = userEvent.setup()
  mockAccounting()
  render(<App />)
  await enterAsAdmin(user)
  await user.click(screen.getAllByRole("link", { name: "Облік" })[0])
  await user.click(await screen.findByRole("tab", { name: "Історія" }))
  expect(await screen.findByText("Журнал за два дні")).toBeInTheDocument()
  const historyRow = screen.getByText("Брак").closest("button")
  expect(historyRow).toHaveAttribute("data-slot", "button")
  await user.click(screen.getByText("Брак"))
  const sheet = await screen.findByRole("dialog")
  expect(sheet).toHaveTextContent("Н-0001 · Фланець")
  expect(sheet).toHaveTextContent("Розмір")
  await user.click(screen.getByRole("button", { name: "Закрити" }))
  expect(screen.getByRole("tab", { name: "Історія", selected: true })).toBeInTheDocument()
})

test("many open orders show readiness buckets instead of a long bar list", async () => {
  const user = userEvent.setup()
  const items = manyOpenOrders()
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    const url = String(input)
    if (url.endsWith("/api/auth/login")) {
      return new Response(JSON.stringify({ token: "token", user: admin, pages: adminPages }))
    }
    if (url.includes("/api/orders/load")) return new Response("[]")
    if (url.includes("/api/accounting/history")) return new Response("[]")
    if (url.includes("/api/orders")) {
      return new Response(JSON.stringify({ items, total: items.length, limit: 200, offset: 0 }))
    }
    return new Response("[]")
  })
  render(<App />)
  await enterAsAdmin(user)
  await user.click(screen.getAllByRole("link", { name: "Облік" })[0])
  expect(await screen.findByRole("button", { name: "0%: 13 нарядів, 100,0%" })).toBeInTheDocument()
  expect(screen.queryByText("Н-0010 · FPN-01")).not.toBeInTheDocument()
  await user.click(screen.getByRole("button", { name: "0%: 13 нарядів, 100,0%" }))
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument()
  const pick = screen.getByLabelText("Наряди готовності 0%")
  expect(within(pick).getByRole("button", { name: /Н-0010/ })).toBeInTheDocument()
  await user.click(screen.getByRole("button", { name: "0%: 13 нарядів, 100,0%" }))
  expect(screen.queryByLabelText("Наряди готовності 0%")).not.toBeInTheDocument()
  await user.click(screen.getByRole("button", { name: "0%: 13 нарядів, 100,0%" }))
  await user.click(
    within(screen.getByLabelText("Наряди готовності 0%")).getByRole("button", { name: /Н-0010/ }),
  )
  expect(await screen.findByRole("dialog")).toHaveTextContent("Н-0010 · Фланець")
})

test("accounting ticks waiting minutes when no operation clock is running", async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true })
  vi.setSystemTime(new Date("2026-12-22T13:28:00+00:00"))
  const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
  const waiting = {
    ...orders[1],
    steps: [
      {
        ...openStep,
        status: "assigned" as const,
        started_at: null,
        clock_started_at: null,
      },
    ],
  }
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    const url = String(input)
    if (url.endsWith("/api/auth/login")) {
      return new Response(JSON.stringify({ token: "token", user: admin, pages: adminPages }))
    }
    if (url.includes("/api/orders/load")) return new Response("[]")
    if (url.includes("/api/accounting/history")) return new Response("[]")
    if (url.includes("/api/orders")) {
      return new Response(JSON.stringify({ items: [waiting], total: 1, limit: 200, offset: 0 }))
    }
    return new Response("[]")
  })
  render(<App />)
  await enterAsAdmin(user)
  await user.click(screen.getAllByRole("link", { name: "Облік" })[0])
  expect(await screen.findByText("Потребує уваги")).toBeInTheDocument()
  expect(screen.queryByText(/призначено, не взято/)).not.toBeInTheDocument()
  await user.click(screen.getByRole("tab", { name: "Наряди" }))
  await user.click(await screen.findByText("Н-0002"))
  const sheet = await screen.findByRole("dialog")
  expect(sheet).toHaveTextContent("28 хв")
  await act(async () => {
    await vi.advanceTimersByTimeAsync(120_000)
  })
  expect(sheet).toHaveTextContent("30 хв")
  await user.click(screen.getByRole("button", { name: "Закрити" }))
  await user.click(screen.getByRole("tab", { name: "Зведення" }))
  expect(await screen.findByText(/призначено, не взято 30 хв/)).toBeInTheDocument()
})

test("accounting order card ticks live work minutes", async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true })
  vi.setSystemTime(new Date("2026-12-22T13:15:00+00:00"))
  const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
  mockAccounting()
  render(<App />)
  await enterAsAdmin(user)
  await user.click(screen.getAllByRole("link", { name: "Облік" })[0])
  await user.click(await screen.findByRole("tab", { name: "Наряди" }))
  await user.click(await screen.findByText("Н-0002"))
  const sheet = await screen.findByRole("dialog")
  expect(sheet).toHaveTextContent("5 хв з 1 год")
  await act(async () => {
    await vi.advanceTimersByTimeAsync(120_000)
  })
  expect(sheet).toHaveTextContent("7 хв з 1 год")
})

const total = {
  work_minutes: 30,
  queue_minutes: 90,
  idle_minutes: 20,
  break_minutes: 0,
  off_minutes: 0,
  total_minutes: 140,
  idle_reasons: { no_tool: 20 },
}

const report = {
  operations: [
    { id: 2, name: "Токарна", count: 3, norm_minutes: "60", ...total },
    {
      id: 3,
      name: "Фрезерна",
      count: 1,
      norm_minutes: "0",
      ...total,
      idle_minutes: 0,
      idle_reasons: {},
    },
  ],
  people: [{ id: 8, name: "Горбань", count: 4, norm_minutes: "20", ...total }],
}

function mockWithTime() {
  mockAccounting()
  const base = vi.mocked(globalThis.fetch).getMockImplementation()!
  vi.mocked(globalThis.fetch).mockImplementation(async (input, init) => {
    const url = String(input)
    if (url.includes("/api/accounting/time")) return new Response(JSON.stringify(report))
    if (url.endsWith("/api/orders/1/time")) {
      return new Response(
        JSON.stringify({
          order_id: 1,
          total,
          segments: [],
          steps: [{ step_id: 11, step_no: 1, operation_name: "Токарна", total }],
        }),
      )
    }
    return base(input, init)
  })
}

test("a person's card leads to the order and back, then focus returns to the row", async () => {
  const user = userEvent.setup()
  mockWithTime()
  render(<App />)
  await enterAsAdmin(user)
  await user.click(screen.getAllByRole("link", { name: "Облік" })[0])
  await user.click(await screen.findByRole("tab", { name: "Виконавці" }))
  await user.click(await screen.findByRole("button", { name: /Горбань/ }))
  const sheet = await screen.findByRole("dialog", { name: "Горбань" })
  expect(within(sheet).queryByRole("button", { name: "Назад" })).not.toBeInTheDocument()

  await user.click(within(sheet).getByRole("button", { name: /Н-0001/ }))
  expect(await screen.findByRole("dialog", { name: "Н-0001 · Фланець" })).toBeInTheDocument()
  const step = (await screen.findByText("черга 1 год 30 хв")).closest("li")
  expect(step).toHaveTextContent("Токарна")
  expect(step).toHaveTextContent("30 хв з 1 год")
  expect(step).toHaveTextContent("Немає інструмента 20 хв")
  expect(step).toHaveTextContent("брак 3 шт · Розмір")

  await user.click(screen.getByRole("button", { name: "Назад" }))
  expect(screen.getByRole("dialog", { name: "Горбань" })).toBeInTheDocument()
  await user.keyboard("{Escape}")
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument()
  expect(screen.getByRole("button", { name: /Горбань/ })).toHaveFocus()
})

test("the time tab compares work with the norm and opens the reasons", async () => {
  const user = userEvent.setup()
  mockWithTime()
  render(<App />)
  await enterAsAdmin(user)
  await user.click(screen.getAllByRole("link", { name: "Облік" })[0])
  await user.click(await screen.findByRole("tab", { name: "Час" }))
  const row = await screen.findByRole("button", { name: /^Токарна/ })
  expect(row).toHaveTextContent("30 хв менше норми")
  expect(row).toHaveTextContent("Операцій 3 · робота 30 хв · черга 1 год 30 хв · простій 20 хв")
  expect(screen.getByRole("button", { name: /^Фрезерна/ })).toHaveTextContent("норми немає")
  expect(screen.getByRole("button", { name: /Горбань/ })).toHaveTextContent("10 хв понад норму")
  // Фрезерна без норми в різницю не входить.
  expect(screen.getByText("Менше норми").parentElement).toHaveTextContent("30 хв")

  expect(screen.getByRole("button", { name: "30 днів" })).toHaveAttribute("aria-pressed", "true")
  await user.click(screen.getByRole("button", { name: "Сьогодні" }))
  expect(screen.getByRole("button", { name: "Сьогодні" })).toHaveAttribute("aria-pressed", "true")
  const asked = vi
    .mocked(globalThis.fetch)
    .mock.calls.map(([url]) => String(url))
    .filter((url) => url.includes("accounting/time"))
    .at(-1)!
  const params = new URL(asked, "http://localhost").searchParams
  expect(params.get("date_from")).toBe(params.get("date_to"))

  await user.click(await screen.findByRole("button", { name: /^Токарна/ }))
  const sheet = await screen.findByRole("dialog", { name: "Токарна" })
  expect(sheet).toHaveTextContent("Чому стояло")
  expect(sheet).toHaveTextContent("Немає інструмента 20 хв")
})

test("empty accounting charts say there is no data", async () => {
  const user = userEvent.setup()
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    const url = String(input)
    if (url.endsWith("/api/auth/login")) {
      return new Response(JSON.stringify({ token: "token", user: admin, pages: adminPages }))
    }
    if (url.includes("/api/orders/load")) return new Response("[]")
    if (url.includes("/api/accounting/history")) return new Response("[]")
    if (url.includes("/api/orders")) {
      return new Response(JSON.stringify({ items: [], total: 0, limit: 200, offset: 0 }))
    }
    return new Response("[]")
  })
  render(<App />)
  await enterAsAdmin(user)
  await user.click(screen.getAllByRole("link", { name: "Облік" })[0])
  expect(await screen.findAllByText("Даних немає")).not.toHaveLength(0)
})
