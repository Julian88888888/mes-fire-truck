import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { MemoryRouter } from "react-router-dom"
import { beforeEach, expect, test, vi } from "vitest"

import { Toaster } from "@/components/ui/sonner"
import type { PageProps } from "@/types"

import { OperatorPage } from "./operator"

const page = { id: "operator", path: "/operator", title: "Оператор", routes: [] }

const props: PageProps = {
  token: "token",
  me: {
    id: 1,
    surname: "Тест",
    name: "Адмін",
    phone: "+380501110000",
    employee_code: "ADMIN1",
    role_id: 1,
    role_name: "Адмін",
    status: "active",
    absence: "none",
    qualification_level: null,
    patronymic: "",
    profession_id: null,
    profession_name: null,
    section_id: null,
    section_name: null,
    is_master: false,
    led_sections: [],
  },
  page,
  sessionRoutes: [],
  sessionPages: [],
  onLogout: () => {},
}

function renderPage() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <OperatorPage {...props} />
        <Toaster />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

beforeEach(() => {
  localStorage.clear()
  vi.restoreAllMocks()
})

test("без виконавців не зависає на завантаженні", async () => {
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    const url = String(input)
    if (url.includes("/api/operator/executors")) {
      return new Response(JSON.stringify([]))
    }
    return new Response("[]")
  })

  renderPage()
  expect(await screen.findByText("Виконавців немає")).toBeInTheDocument()
  expect(screen.queryByText("Завантаження черги…")).not.toBeInTheDocument()
})

test("порожня черга показує повідомлення", async () => {
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    const url = String(input)
    if (url.includes("/api/operator/executors")) {
      return new Response(
        JSON.stringify([
          {
            id: 8,
            surname: "Бахмач",
            name: "",
            employee_code: "EXEC01",
            absence: "none",
            busy: false,
            operation_ids: [3],
          },
        ]),
      )
    }
    if (url.includes("/api/operator/queue")) {
      return new Response(
        JSON.stringify({
          executor: {
            id: 8,
            surname: "Бахмач",
            name: "",
            employee_code: "EXEC01",
            absence: "none",
            busy: false,
            operation_ids: [3],
          },
          rows: [],
          queue_count: 0,
          queue_minutes: 0,
          can_undo: false,
        }),
      )
    }
    return new Response("[]")
  })

  renderPage()
  expect(await screen.findByRole("heading", { name: "Оператор" })).toBeInTheDocument()
  expect(await screen.findByText("Для цього виконавця завдань немає")).toBeInTheDocument()
  expect(screen.getByText("У черзі: 0 · 0 хв")).toBeInTheDocument()
})

test("черга показує групи й стан рядка", async () => {
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    const url = String(input)
    if (url.includes("/api/operator/executors")) {
      return new Response(
        JSON.stringify([
          {
            id: 8,
            surname: "Бахмач",
            name: "",
            employee_code: "EXEC01",
            absence: "none",
            busy: false,
            operation_ids: [3],
          },
        ]),
      )
    }
    if (url.includes("/api/operator/queue")) {
      return new Response(
        JSON.stringify({
          executor: {
            id: 8,
            surname: "Бахмач",
            name: "",
            employee_code: "EXEC01",
            absence: "none",
            busy: false,
            operation_ids: [3],
          },
          rows: [
            {
              step_id: 11,
              order_id: 1,
              order_number: "Н-0001",
              part_name: "Вал",
              project: "2026",
              quantity: 2,
              step_no: 1,
              step_count: 2,
              hot: false,
              launched: true,
              order_status: "in_progress",
              step_status: "assigned",
              broken: false,
              taken_by_id: null,
              taken_by_name: null,
              team: [{ id: 8, surname: "Бахмач", name: "" }],
              operation_id: 3,
              norm_minutes: 10,
              planned_minutes: 20,
              spent_minutes: 0,
              clock_started_at: null,
              current_step_no: 1,
              current_who: "Бахмач",
              qty_in: 2,
              position: 0,
            },
          ],
          queue_count: 1,
          queue_minutes: 20,
          can_undo: false,
        }),
      )
    }
    return new Response("[]")
  })

  renderPage()
  expect(await screen.findByRole("button", { name: "Можна взяти: Вал" })).toBeEnabled()
  expect(screen.getByText("Вал")).toBeInTheDocument()
  expect(screen.getAllByText("Можна взяти").length).toBeGreaterThan(0)
  expect(screen.getByText("У черзі: 1 · 20 хв")).toBeInTheDocument()
})

test("кнопка «Можна взяти» передає рядок у роботу", async () => {
  const user = userEvent.setup()
  const started: string[] = []
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = String(input)
    if (url.includes("/api/operator/executors")) {
      return new Response(
        JSON.stringify([
          {
            id: 8,
            surname: "Бахмач",
            name: "",
            employee_code: "EXEC01",
            absence: "none",
            busy: false,
            operation_ids: [3],
          },
        ]),
      )
    }
    if (url.includes("/start") && init?.method === "POST") {
      started.push(url)
      return new Response(JSON.stringify({ id: 11 }))
    }
    if (url.includes("/api/operator/queue")) {
      return new Response(
        JSON.stringify({
          executor: {
            id: 8,
            surname: "Бахмач",
            name: "",
            employee_code: "EXEC01",
            absence: "none",
            busy: false,
            operation_ids: [3],
          },
          rows: [
            {
              step_id: 11,
              order_id: 1,
              order_number: "Н-0001",
              part_name: "Вал",
              project: "2026",
              quantity: 2,
              step_no: 1,
              step_count: 2,
              hot: false,
              launched: true,
              order_status: "in_progress",
              step_status: "assigned",
              broken: false,
              taken_by_id: null,
              taken_by_name: null,
              team: [{ id: 8, surname: "Бахмач", name: "" }],
              operation_id: 3,
              norm_minutes: 10,
              planned_minutes: 20,
              spent_minutes: 0,
              clock_started_at: null,
              current_step_no: 1,
              current_who: "Бахмач",
              qty_in: 2,
              position: 0,
            },
          ],
          queue_count: 1,
          queue_minutes: 20,
          can_undo: false,
        }),
      )
    }
    return new Response("[]")
  })

  renderPage()
  await user.click(await screen.findByRole("button", { name: "Можна взяти: Вал" }))
  expect(started).toEqual(["/api/order-steps/11/start"])
  expect(await screen.findByRole("status")).toHaveTextContent("Взято в роботу: Вал")
})

test("меню показує «Передати в роботу», а «Зроблено» відкриває кількості", async () => {
  const user = userEvent.setup()
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    const url = String(input)
    if (url.includes("/api/operator/executors")) {
      return new Response(
        JSON.stringify([
          {
            id: 8,
            surname: "Бахмач",
            name: "",
            employee_code: "EXEC01",
            absence: "none",
            busy: false,
            operation_ids: [3],
          },
        ]),
      )
    }
    if (url.includes("/api/operator/queue")) {
      return new Response(
        JSON.stringify({
          executor: {
            id: 8,
            surname: "Бахмач",
            name: "",
            employee_code: "EXEC01",
            absence: "none",
            busy: false,
            operation_ids: [3],
          },
          rows: [
            {
              step_id: 11,
              order_id: 1,
              order_number: "Н-0001",
              part_name: "Вал",
              project: "2026",
              quantity: 2,
              step_no: 1,
              step_count: 2,
              hot: false,
              launched: true,
              order_status: "in_progress",
              step_status: "assigned",
              broken: false,
              taken_by_id: null,
              taken_by_name: null,
              team: [{ id: 8, surname: "Бахмач", name: "" }],
              operation_id: 3,
              norm_minutes: 10,
              planned_minutes: 20,
              spent_minutes: 0,
              clock_started_at: null,
              current_step_no: 1,
              current_who: "Бахмач",
              qty_in: 2,
              position: 0,
            },
            {
              step_id: 21,
              order_id: 2,
              order_number: "Н-0002",
              part_name: "Втулка",
              project: "2026",
              quantity: 4,
              step_no: 1,
              step_count: 1,
              hot: false,
              launched: true,
              order_status: "in_progress",
              step_status: "in_progress",
              broken: false,
              taken_by_id: 8,
              taken_by_name: "Бахмач",
              team: [{ id: 8, surname: "Бахмач", name: "" }],
              operation_id: 3,
              norm_minutes: 10,
              planned_minutes: 20,
              spent_minutes: 3,
              clock_started_at: null,
              current_step_no: 1,
              current_who: "Бахмач",
              qty_in: 4,
              position: 0,
            },
          ],
          queue_count: 1,
          queue_minutes: 20,
          can_undo: false,
        }),
      )
    }
    return new Response("[]")
  })

  renderPage()
  expect(await screen.findByRole("button", { name: "Зроблено: Втулка" })).toBeInTheDocument()
  await user.click(screen.getByRole("button", { name: "Дії: Вал" }))
  expect(screen.getByRole("button", { name: "Передати в роботу" })).toBeEnabled()
  await user.click(screen.getByRole("button", { name: "Зроблено: Втулка" }))
  expect(await screen.findByRole("heading", { name: "Зроблено" })).toBeInTheDocument()
  expect(screen.getByText("Кількість операції: 4")).toBeInTheDocument()
  expect(screen.getByLabelText("Придатні")).toHaveValue("4")
})

test("на поломці меню дає «Зняти з роботи»", async () => {
  const user = userEvent.setup()
  const released: string[] = []
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = String(input)
    if (url.includes("/api/operator/executors")) {
      return new Response(
        JSON.stringify([
          {
            id: 8,
            surname: "Бахмач",
            name: "",
            employee_code: "EXEC01",
            absence: "none",
            busy: true,
            operation_ids: [3],
          },
        ]),
      )
    }
    if (url.includes("/release") && init?.method === "POST") {
      released.push(url)
      return new Response(JSON.stringify({ id: 1 }))
    }
    if (url.includes("/api/operator/queue")) {
      return new Response(
        JSON.stringify({
          executor: {
            id: 8,
            surname: "Бахмач",
            name: "",
            employee_code: "EXEC01",
            absence: "none",
            busy: true,
            operation_ids: [3],
          },
          rows: [
            {
              step_id: 11,
              order_id: 1,
              order_number: "Н-0001",
              part_name: "Вал",
              project: "2026",
              quantity: 2,
              step_no: 1,
              step_count: 1,
              hot: false,
              launched: true,
              order_status: "in_progress",
              step_status: "in_progress",
              broken: true,
              taken_by_id: 8,
              taken_by_name: "Бахмач",
              team: [{ id: 8, surname: "Бахмач", name: "" }],
              operation_id: 3,
              norm_minutes: 10,
              planned_minutes: 20,
              spent_minutes: 3,
              clock_started_at: null,
              current_step_no: 1,
              current_who: "Бахмач",
              qty_in: 2,
              position: 0,
            },
          ],
          queue_count: 0,
          queue_minutes: 0,
          can_undo: false,
        }),
      )
    }
    return new Response("[]")
  })

  renderPage()
  expect(await screen.findByRole("button", { name: "Полагоджено: Вал" })).toBeInTheDocument()
  await user.click(screen.getByRole("button", { name: "Дії: Вал" }))
  expect(screen.getByRole("button", { name: "Полагоджено" })).toBeInTheDocument()
  await user.click(screen.getByRole("button", { name: "Зняти з роботи" }))
  expect(released).toEqual(["/api/order-steps/11/release"])
})

test("«Зроблено» зберігає придатні й брак", async () => {
  const user = userEvent.setup()
  const finished: { url: string; body: unknown }[] = []
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = String(input)
    if (url.includes("/api/operator/executors")) {
      return new Response(
        JSON.stringify([
          {
            id: 8,
            surname: "Бахмач",
            name: "",
            employee_code: "EXEC01",
            absence: "none",
            busy: true,
            operation_ids: [3],
          },
        ]),
      )
    }
    if (url.includes("/finish") && init?.method === "POST") {
      finished.push({ url, body: JSON.parse(String(init.body)) })
      return new Response(JSON.stringify({ id: 21 }))
    }
    if (url.includes("/api/operator/queue")) {
      return new Response(
        JSON.stringify({
          executor: {
            id: 8,
            surname: "Бахмач",
            name: "",
            employee_code: "EXEC01",
            absence: "none",
            busy: true,
            operation_ids: [3],
          },
          rows: [
            {
              step_id: 21,
              order_id: 2,
              order_number: "Н-0002",
              part_name: "Втулка",
              project: "2026",
              quantity: 4,
              step_no: 1,
              step_count: 1,
              hot: false,
              launched: true,
              order_status: "in_progress",
              step_status: "in_progress",
              broken: false,
              taken_by_id: 8,
              taken_by_name: "Бахмач",
              team: [{ id: 8, surname: "Бахмач", name: "" }],
              operation_id: 3,
              norm_minutes: 10,
              planned_minutes: 20,
              spent_minutes: 3,
              clock_started_at: null,
              current_step_no: 1,
              current_who: "Бахмач",
              qty_in: 4,
              position: 0,
            },
          ],
          queue_count: 0,
          queue_minutes: 0,
          can_undo: false,
        }),
      )
    }
    return new Response("[]")
  })

  renderPage()
  await user.click(await screen.findByRole("button", { name: "Зроблено: Втулка" }))
  await user.clear(screen.getByLabelText("Придатні"))
  await user.type(screen.getByLabelText("Придатні"), "3")
  await user.clear(screen.getByLabelText("Брак"))
  await user.type(screen.getByLabelText("Брак"), "1")
  expect(await screen.findByLabelText("Причина браку")).toBeInTheDocument()
  await user.click(screen.getByRole("combobox", { name: "Причина браку" }))
  await user.click(await screen.findByRole("option", { name: "Інше" }))
  await user.click(screen.getByRole("button", { name: "Зберегти" }))
  expect(finished).toEqual([
    {
      url: "/api/order-steps/21/finish",
      body: { qty_good: 3, qty_scrap: 1, scrap_note: "Інше" },
    },
  ])
  expect(await screen.findByRole("status")).toHaveTextContent("Зроблено: Втулка")
})

test("стрілка вниз показує, який рядок перемістили", async () => {
  const user = userEvent.setup()
  const executor = {
    id: 8,
    surname: "Бахмач",
    name: "",
    employee_code: "EXEC01",
    absence: "none",
    busy: false,
    operation_ids: [3],
  }
  const shaft = {
    step_id: 11,
    order_id: 1,
    order_number: "Н-0001",
    part_name: "Вал",
    project: "2026",
    quantity: 2,
    step_no: 1,
    step_count: 2,
    hot: false,
    launched: true,
    order_status: "in_progress",
    step_status: "assigned",
    broken: false,
    taken_by_id: null,
    taken_by_name: null,
    team: [{ id: 8, surname: "Бахмач", name: "" }],
    operation_id: 3,
    norm_minutes: 10,
    planned_minutes: 20,
    spent_minutes: 0,
    clock_started_at: null,
    current_step_no: 1,
    current_who: "Бахмач",
    qty_in: 2,
    position: 0,
  }
  const bushing = { ...shaft, step_id: 12, order_id: 2, order_number: "Н-0002", part_name: "Втулка", quantity: 1, planned_minutes: 15, qty_in: 1, position: 1 }
  let rows = [shaft, bushing]
  const queue = () => ({
    executor,
    rows,
    queue_count: 2,
    queue_minutes: 35,
    can_undo: false,
  })
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = String(input)
    if (url.includes("/api/operator/executors")) {
      return new Response(JSON.stringify([executor]))
    }
    if (url.includes("/api/operator/queue/order") && init?.method === "PUT") {
      const body = JSON.parse(String(init.body)) as { step_ids: number[] }
      const byId = new Map(rows.map((row) => [row.step_id, row]))
      rows = body.step_ids.map((id, index) => ({ ...byId.get(id)!, position: index }))
      return new Response(JSON.stringify(queue()))
    }
    if (url.includes("/api/operator/queue")) {
      return new Response(JSON.stringify(queue()))
    }
    return new Response("[]")
  })

  renderPage()
  const grip = await screen.findByRole("button", {
    name: "Перетягнути: Вал. Стрілки вгору і вниз змінюють порядок",
  })
  grip.focus()
  await user.keyboard("{ArrowDown}")
  expect(await screen.findByRole("status")).toHaveTextContent("Вал: нижче, місце 2 у групі «Можна взяти»")
  const names = screen.getAllByText(/^(Вал|Втулка)$/).map((node) => node.textContent)
  expect(names).toEqual(["Втулка", "Вал"])
})

test("передача бере кандидатів сім’ї, а не всіх з тією самою операцією", async () => {
  const user = userEvent.setup()
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    const url = String(input)
    if (url.includes("/api/operator/executors")) {
      return new Response(
        JSON.stringify([
          {
            id: 8,
            surname: "Бахмач",
            name: "",
            employee_code: "EXEC01",
            absence: "none",
            busy: false,
            operation_ids: [3],
          },
          {
            id: 9,
            surname: "Коляда",
            name: "",
            employee_code: "EXEC02",
            absence: "none",
            busy: false,
            operation_ids: [99],
          },
        ]),
      )
    }
    if (url.includes("/candidates")) {
      return new Response(
        JSON.stringify([
          {
            id: 9,
            surname: "Коляда",
            name: "",
            employee_code: "EXEC02",
            absence: "none",
            open_minutes: "0",
            can_assign: true,
          },
        ]),
      )
    }
    if (url.includes("/api/operator/queue")) {
      return new Response(
        JSON.stringify({
          executor: {
            id: 8,
            surname: "Бахмач",
            name: "",
            employee_code: "EXEC01",
            absence: "none",
            busy: false,
            operation_ids: [3],
          },
          rows: [
            {
              step_id: 11,
              order_id: 1,
              order_number: "Н-0001",
              part_name: "Вал",
              project: "2026",
              quantity: 2,
              step_no: 1,
              step_count: 1,
              hot: false,
              launched: true,
              order_status: "in_progress",
              step_status: "assigned",
              broken: false,
              taken_by_id: null,
              taken_by_name: null,
              team: [{ id: 8, surname: "Бахмач", name: "" }],
              operation_id: 3,
              norm_minutes: 10,
              planned_minutes: 20,
              spent_minutes: 0,
              clock_started_at: null,
              current_step_no: 1,
              current_who: "Бахмач",
              qty_in: 2,
              position: 0,
            },
          ],
          queue_count: 1,
          queue_minutes: 20,
          can_undo: false,
        }),
      )
    }
    return new Response("[]")
  })

  renderPage()
  expect(await screen.findByText("Вал")).toBeInTheDocument()
  await user.click(screen.getByRole("combobox", { name: "Передати іншому: Вал" }))
  expect(await screen.findByRole("option", { name: "Коляда" })).toBeInTheDocument()
  const calls = vi.mocked(fetch).mock.calls.map((call) => String(call[0]))
  expect(calls.some((url) => url.includes("/api/order-steps/11/candidates"))).toBe(true)
})

test("передача показує завантаження кандидатів", async () => {
  const user = userEvent.setup()
  let release: (value: Response) => void = () => {}
  const pending = new Promise<Response>((resolve) => {
    release = resolve
  })
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    const url = String(input)
    if (url.includes("/api/operator/executors")) {
      return new Response(
        JSON.stringify([
          {
            id: 8,
            surname: "Бахмач",
            name: "",
            employee_code: "EXEC01",
            absence: "none",
            busy: false,
            operation_ids: [3],
          },
        ]),
      )
    }
    if (url.includes("/candidates")) {
      return pending
    }
    if (url.includes("/api/operator/queue")) {
      return new Response(
        JSON.stringify({
          executor: {
            id: 8,
            surname: "Бахмач",
            name: "",
            employee_code: "EXEC01",
            absence: "none",
            busy: false,
            operation_ids: [3],
          },
          rows: [
            {
              step_id: 11,
              order_id: 1,
              order_number: "Н-0001",
              part_name: "Вал",
              project: "2026",
              quantity: 2,
              step_no: 1,
              step_count: 1,
              hot: false,
              launched: true,
              order_status: "in_progress",
              step_status: "assigned",
              broken: false,
              taken_by_id: null,
              taken_by_name: null,
              team: [{ id: 8, surname: "Бахмач", name: "" }],
              operation_id: 3,
              norm_minutes: 10,
              planned_minutes: 20,
              spent_minutes: 0,
              clock_started_at: null,
              current_step_no: 1,
              current_who: "Бахмач",
              qty_in: 2,
              position: 0,
            },
          ],
          queue_count: 1,
          queue_minutes: 20,
          can_undo: false,
        }),
      )
    }
    return new Response("[]")
  })

  renderPage()
  expect(await screen.findByText("Вал")).toBeInTheDocument()
  await user.click(screen.getByRole("combobox", { name: "Передати іншому: Вал" }))
  expect(await screen.findByText("Завантаження…")).toBeInTheDocument()
  release(
    new Response(
      JSON.stringify([
        {
          id: 9,
          surname: "Коляда",
          name: "",
          employee_code: "EXEC02",
          absence: "none",
          open_minutes: "0",
          can_assign: true,
        },
      ]),
    ),
  )
  expect(await screen.findByRole("option", { name: "Коляда" })).toBeInTheDocument()
})

test("передача після помилки кандидатів дає повторити запит", async () => {
  const user = userEvent.setup()
  let attempts = 0
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    const url = String(input)
    if (url.includes("/api/operator/executors")) {
      return new Response(
        JSON.stringify([
          {
            id: 8,
            surname: "Бахмач",
            name: "",
            employee_code: "EXEC01",
            absence: "none",
            busy: false,
            operation_ids: [3],
          },
        ]),
      )
    }
    if (url.includes("/candidates")) {
      attempts += 1
      if (attempts === 1) {
        return new Response(JSON.stringify({ detail: "Немає доступу." }), { status: 403 })
      }
      return new Response(
        JSON.stringify([
          {
            id: 9,
            surname: "Коляда",
            name: "",
            employee_code: "EXEC02",
            absence: "none",
            open_minutes: "0",
            can_assign: true,
          },
        ]),
      )
    }
    if (url.includes("/api/operator/queue")) {
      return new Response(
        JSON.stringify({
          executor: {
            id: 8,
            surname: "Бахмач",
            name: "",
            employee_code: "EXEC01",
            absence: "none",
            busy: false,
            operation_ids: [3],
          },
          rows: [
            {
              step_id: 11,
              order_id: 1,
              order_number: "Н-0001",
              part_name: "Вал",
              project: "2026",
              quantity: 2,
              step_no: 1,
              step_count: 1,
              hot: false,
              launched: true,
              order_status: "in_progress",
              step_status: "assigned",
              broken: false,
              taken_by_id: null,
              taken_by_name: null,
              team: [{ id: 8, surname: "Бахмач", name: "" }],
              operation_id: 3,
              norm_minutes: 10,
              planned_minutes: 20,
              spent_minutes: 0,
              clock_started_at: null,
              current_step_no: 1,
              current_who: "Бахмач",
              qty_in: 2,
              position: 0,
            },
          ],
          queue_count: 1,
          queue_minutes: 20,
          can_undo: false,
        }),
      )
    }
    return new Response("[]")
  })

  renderPage()
  expect(await screen.findByText("Вал")).toBeInTheDocument()
  await user.click(screen.getByRole("combobox", { name: "Передати іншому: Вал" }))
  expect(await screen.findByText("Немає доступу.")).toBeInTheDocument()
  expect(screen.queryByText("Завантаження…")).not.toBeInTheDocument()
  await user.keyboard("{Escape}")
  await user.click(screen.getByRole("combobox", { name: "Передати іншому: Вал" }))
  expect(await screen.findByRole("option", { name: "Коляда" })).toBeInTheDocument()
  expect(attempts).toBe(2)
})

test("незапущений рядок підсвічений", async () => {
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    const url = String(input)
    if (url.includes("/api/operator/executors")) {
      return new Response(
        JSON.stringify([
          {
            id: 8,
            surname: "Бахмач",
            name: "",
            employee_code: "EXEC01",
            absence: "none",
            busy: false,
            operation_ids: [3],
          },
        ]),
      )
    }
    if (url.includes("/api/operator/queue")) {
      return new Response(
        JSON.stringify({
          executor: {
            id: 8,
            surname: "Бахмач",
            name: "",
            employee_code: "EXEC01",
            absence: "none",
            busy: false,
            operation_ids: [3],
          },
          rows: [
            {
              step_id: 31,
              order_id: 3,
              order_number: "Н-0003",
              part_name: "Фланець",
              project: "2026",
              quantity: 2,
              step_no: 1,
              step_count: 1,
              hot: false,
              launched: false,
              order_status: "draft",
              step_status: "waiting",
              broken: false,
              taken_by_id: null,
              taken_by_name: null,
              team: [],
              operation_id: 3,
              norm_minutes: 10,
              planned_minutes: 20,
              spent_minutes: 0,
              clock_started_at: null,
              current_step_no: 1,
              current_who: null,
              qty_in: null,
              position: 0,
            },
          ],
          queue_count: 1,
          queue_minutes: 20,
          can_undo: false,
        }),
      )
    }
    return new Response("[]")
  })

  renderPage()
  expect(await screen.findByText("Не запущено")).toBeInTheDocument()
  const row = screen.getByText("Фланець").closest("tr")
  expect(row).toHaveClass("operator-draft")
})
