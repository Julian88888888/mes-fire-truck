import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { act, render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { MemoryRouter } from "react-router-dom"
import { beforeEach, expect, test, vi } from "vitest"

import { Toaster } from "@/components/ui/sonner"
import { TooltipProvider } from "@/components/ui/tooltip"
import type { PageProps } from "@/types"

import { OrdersPage } from "./orders"

const page = { id: "orders", path: "/orders", title: "Завдання", routes: ["orders.delete"] }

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

function step(partial: Record<string, unknown>) {
  return {
    id: 1,
    order_id: 1,
    order_number: "Н-0001",
    part_code: "Д-002",
    part_name: "Шайба",
    step_no: 1,
    operation_id: 1,
    operation_code: "001",
    operation_name: "Балансування",
    norm_minutes: "8",
    qty_in: 4,
    qty_good: null,
    qty_scrap: null,
    scrap_note: "",
    planned_minutes: "32",
    assignee_id: 8,
    assignee_name: "Бахмач",
    assignees: [{ id: 8, surname: "Бахмач", name: "" }],
    status: "assigned",
    assigned_at: "2026-12-22T10:00:00Z",
    started_at: null,
    clock_started_at: null,
    finished_at: null,
    broken: false,
    spent_minutes: 0,
    ...partial,
  }
}

async function takeCurrentStep(
  user: ReturnType<typeof userEvent.setup>,
  card: HTMLElement,
) {
  await user.click(within(card).getByRole("button", { name: /Операція 1/ }))
}

function order(partial: Record<string, unknown>) {
  const quantity = typeof partial.quantity === "number" ? partial.quantity : 4
  return {
    id: 1,
    number: "Н-0001",
    part_id: 2,
    part_code: "Д-002",
    part_name: "Шайба",
    quantity,
    planned_on: "2026-12-22",
    status: "in_progress",
    hot: false,
    project: "2026 442R",
    material: "ст 45",
    qty_current: quantity,
    qty_scrap: 0,
    qty_finished: null as number | null,
    current_step_no: 1,
    current_operation: "001 Балансування",
    current_assignee: "Бахмач",
    last_handoff_step_no: null,
    last_handoff_from: null,
    last_handoff_to: null,
    created_at: "2026-12-22T10:00:00Z",
    steps: [step({})],
    ...partial,
  }
}

const catalog = {
  items: [
    {
      id: 11,
      code: "В-10",
      name: "Втулка В-10",
      description: "",
      is_active: true,
      route_step_count: 2,
      max_complexity: null,
      created_at: "2026-12-22T10:00:00Z",
      updated_at: "2026-12-22T10:00:00Z",
    },
    {
      id: 12,
      code: "К-22",
      name: "Кільце К-22",
      description: "",
      is_active: true,
      route_step_count: 2,
      max_complexity: null,
      created_at: "2026-12-22T10:00:00Z",
      updated_at: "2026-12-22T10:00:00Z",
    },
    {
      id: 13,
      code: "FST1-10-04",
      name: "Труба",
      description: "",
      is_active: true,
      route_step_count: 1,
      max_complexity: null,
      created_at: "2026-12-22T10:00:00Z",
      updated_at: "2026-12-22T10:00:00Z",
    },
  ],
  total: 3,
  limit: 200,
  offset: 0,
}

let orders: ReturnType<typeof order>[] = [
  order({
    id: 1,
    part_code: "FPN30-146-06",
    part_name: "Патрубок",
    quantity: 6,
    hot: true,
    steps: [
      step({ id: 11, order_id: 1, part_code: "FPN30-146-06", part_name: "Патрубок", qty_in: 6 }),
    ],
  }),
  order({ id: 2 }),
  order({
    id: 3,
    part_code: "Д-003",
    part_name: "Фланець",
    quantity: 2,
    status: "draft",
    current_assignee: null,
    steps: [
      step({
        id: 31,
        order_id: 3,
        part_code: "Д-003",
        part_name: "Фланець",
        status: "waiting",
        assignee_id: null,
        assignee_name: null,
        assignees: [],
        qty_in: null,
      }),
    ],
  }),
]

beforeEach(() => {
  vi.restoreAllMocks()
  orders = [
    order({
      id: 1,
      part_code: "FPN30-146-06",
      part_name: "Патрубок",
      quantity: 6,
      hot: true,
      steps: [
        step({ id: 11, order_id: 1, part_code: "FPN30-146-06", part_name: "Патрубок", qty_in: 6 }),
      ],
    }),
    order({ id: 2 }),
    order({
      id: 3,
      part_code: "Д-003",
      part_name: "Фланець",
      quantity: 2,
      status: "draft",
      current_assignee: null,
      steps: [
        step({
          id: 31,
          order_id: 3,
          part_code: "Д-003",
          part_name: "Фланець",
          status: "waiting",
          assignee_id: null,
          assignee_name: null,
          assignees: [],
          qty_in: null,
        }),
      ],
    }),
  ]
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = String(input)
    const method = (init?.method ?? "GET").toUpperCase()
    if (url.includes("/api/parts")) return new Response(JSON.stringify(catalog))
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
          {
            id: 10,
            surname: "Гнатюк",
            name: "",
            employee_code: "EXEC03",
            absence: "sick",
            open_minutes: "0",
            can_assign: false,
          },
        ]),
      )
    }
    if (url.includes("/api/executors")) {
      return new Response(
        JSON.stringify({
          items: [
            {
              id: 8,
              surname: "Бахмач",
              name: "",
              employee_code: "EXEC01",
              status: "active",
              absence: "none",
              qualification_level: 3,
              operations: [],
            },
            {
              id: 9,
              surname: "Коляда",
              name: "",
              employee_code: "EXEC02",
              status: "active",
              absence: "none",
              qualification_level: 3,
              operations: [],
            },
            {
              id: 10,
              surname: "Гнатюк",
              name: "",
              employee_code: "EXEC03",
              status: "active",
              absence: "sick",
              qualification_level: 3,
              operations: [],
            },
          ],
          total: 2,
          limit: 200,
          offset: 0,
        }),
      )
    }
    if (url.includes("/release") && method === "POST") {
      orders = orders.map((row) =>
        row.steps.some((item) => item.id === 1)
          ? {
              ...row,
              steps: row.steps.map((item) =>
                item.id === 1
                  ? {
                      ...item,
                      status: "assigned",
                      started_at: null,
                      clock_started_at: null,
                    }
                  : item,
              ),
            }
          : row,
      )
      const updated = orders.find((row) => row.steps.some((item) => item.id === 1))
      return new Response(JSON.stringify(updated))
    }
    if (url.includes("/handoff") && method === "POST") {
      const body = JSON.parse(String(init?.body ?? "{}")) as {
        from_user_id: number
        to_user_id: number
      }
      orders = orders.map((row) =>
        row.steps.some((item) => item.id === 1)
          ? {
              ...row,
              steps: row.steps.map((item) =>
                item.id === 1
                  ? {
                      ...item,
                      assignees: (item.assignees ?? []).filter(
                        (person) => person.id !== body.from_user_id,
                      ),
                    }
                  : item,
              ),
            }
          : row,
      )
      const updated = orders.find((row) => row.steps.some((item) => item.id === 1))
      return new Response(JSON.stringify(updated))
    }
    if (url.includes("/api/orders/launch") && method === "POST") {
      const body = JSON.parse(String(init?.body ?? "{}")) as { ids: number[] }
      orders = orders.map((row) =>
        body.ids.includes(row.id as number)
          ? {
              ...row,
              status: "in_progress",
              qty_current: row.quantity,
              steps: row.steps.map((item, index) =>
                index === 0
                  ? {
                      ...item,
                      status: "assigned",
                      assignee_id: 8,
                      assignee_name: "Бахмач",
                      assignees: [{ id: 8, surname: "Бахмач", name: "" }],
                      qty_in: row.quantity,
                    }
                  : item,
              ),
            }
          : row,
      )
      return new Response(
        JSON.stringify(orders.filter((row) => body.ids.includes(row.id as number))),
      )
    }
    if (url.endsWith("/api/orders") && method === "POST") {
      const created = [
        order({
          id: 20,
          part_code: "В-10",
          part_name: "Втулка В-10",
          quantity: 12,
          status: "draft",
          project: "2026 451R",
          material: "ст 45",
          steps: [
            step({
              id: 201,
              order_id: 20,
              status: "waiting",
              assignee_id: null,
              assignee_name: null,
              assignees: [],
              qty_in: null,
            }),
          ],
        }),
        order({
          id: 21,
          part_code: "К-22",
          part_name: "Кільце К-22",
          quantity: 4,
          status: "draft",
          hot: true,
          project: "2026 451R",
          material: "ст 40Х",
          steps: [
            step({
              id: 211,
              order_id: 21,
              status: "waiting",
              assignee_id: null,
              assignee_name: null,
              assignees: [],
              qty_in: null,
            }),
          ],
        }),
      ]
      orders = [...orders, ...created]
      return new Response(JSON.stringify(created), { status: 201 })
    }
    if (url.includes("/start") && method === "POST") {
      const body = JSON.parse(String(init?.body ?? "{}")) as { user_id?: number }
      const worker =
        body.user_id === 9
          ? { assignee_id: 9, assignee_name: "Коляда" }
          : { assignee_id: 8, assignee_name: "Бахмач" }
      orders = orders.map((row) =>
        row.id === 2
          ? {
              ...row,
              steps: [
                step({
                  id: 1,
                  status: "in_progress",
                  started_at: "2026-12-22T10:00:00Z",
                  clock_started_at: "2026-12-22T10:00:00Z",
                  ...worker,
                }),
              ],
            }
          : row,
      )
      return new Response(JSON.stringify(step({ status: "in_progress", ...worker })))
    }
    if (url.includes("/finish") && method === "POST") {
      const body = JSON.parse(String(init?.body ?? "{}")) as {
        qty_good: number
        qty_scrap: number
        scrap_note: string
      }
      orders = orders.map((row) =>
        row.id === 2
          ? {
              ...row,
              status: "done",
              qty_current: body.qty_good,
              qty_scrap: body.qty_scrap,
              qty_finished: body.qty_good,
              steps: [
                step({
                  id: 1,
                  status: "done",
                  qty_good: body.qty_good,
                  qty_scrap: body.qty_scrap,
                  scrap_note: body.scrap_note,
                  started_at: "2026-12-22T10:00:00Z",
                  finished_at: "2026-12-22T10:05:00Z",
                  spent_minutes: 5,
                }),
              ],
            }
          : row,
      )
      return new Response(JSON.stringify(orders.find((row) => row.id === 2)))
    }
    if (/\/api\/orders\/\d+$/.test(url) && method === "PATCH") {
      const id = Number(url.split("/").pop())
      const body = JSON.parse(String(init?.body ?? "{}")) as { status?: string; hot?: boolean }
      orders = orders.map((row) =>
        row.id === id
          ? {
              ...row,
              status: body.status ?? row.status,
              hot: body.hot ?? row.hot,
            }
          : row,
      )
      return new Response(JSON.stringify(orders.find((row) => row.id === id)))
    }
    if (url.includes("/quantities") && method === "PATCH") {
      const body = JSON.parse(String(init?.body ?? "{}")) as {
        qty_good: number
        qty_scrap: number
        scrap_note: string
      }
      orders = orders.map((row) =>
        row.id === 2
          ? {
              ...row,
              status: "done",
              qty_current: body.qty_good,
              qty_scrap: body.qty_scrap,
              qty_finished: body.qty_good,
              steps: [
                step({
                  id: 1,
                  status: "done",
                  qty_in: 4,
                  qty_good: body.qty_good,
                  qty_scrap: body.qty_scrap,
                  scrap_note: body.scrap_note,
                  started_at: "2026-12-22T10:00:00Z",
                  finished_at: "2026-12-22T10:05:00Z",
                  spent_minutes: 5,
                }),
              ],
            }
          : row,
      )
      return new Response(JSON.stringify(orders.find((row) => row.id === 2)))
    }
    if (method === "DELETE") {
      const id = Number(url.split("/").pop())
      if (orders.find((row) => row.id === id && "parent_id" in row)) {
        return new Response(JSON.stringify({ detail: "Партію не видаляють." }), { status: 422 })
      }
      orders = orders.filter((row) => row.id !== id)
      return new Response(null, { status: 204 })
    }
    if (url.includes("/api/orders")) {
      return new Response(
        JSON.stringify({ items: orders, total: orders.length, limit: 200, offset: 0 }),
      )
    }
    return new Response("[]")
  })
})

function renderPage(path = "/orders") {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const view = render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[path]}>
        <TooltipProvider>
          <OrdersPage {...props} />
        </TooltipProvider>
        <Toaster />
      </MemoryRouter>
    </QueryClientProvider>,
  )
  return { ...view, client }
}

test("tasks page shows cards, filters and urgent parts first", async () => {
  renderPage()
  expect(await screen.findByRole("heading", { name: "Завдання" })).toBeInTheDocument()
  expect(
    screen.getByRole("heading", { name: "Завдання" }).closest("[data-slot=tasks-toolbar]"),
  ).toHaveClass("sticky")
  expect(await screen.findByRole("button", { name: "Усі 3" })).toBeInTheDocument()
  expect(screen.getByRole("button", { name: "Не запущені 1" })).toBeInTheDocument()
  expect(screen.getByRole("button", { name: "Жодна операція не зроблена 3" })).toBeInTheDocument()
  expect(screen.getByRole("button", { name: "Терміново 1" })).toBeInTheDocument()
  const cards = screen.getAllByRole("article")
  expect(cards[0]).toHaveClass("min-w-0")
  expect(cards[0]).toHaveTextContent("FPN30-146-06 Патрубок")
  expect(screen.getByText("Д-003 Фланець · 2 шт")).toBeInTheDocument()
  expect(screen.getByRole("button", { name: "Додати деталі" }).querySelector("svg")).toBeTruthy()
  expect(screen.getAllByRole("button", { name: "Запустити" })[0]?.querySelector("svg")).toBeTruthy()
  expect(screen.getAllByRole("button", { name: "Видалити" })[0]?.querySelector("svg")).toBeTruthy()
})

test("add parts table stays outside the sticky toolbar and can shrink", async () => {
  const user = userEvent.setup()
  renderPage()
  expect(await screen.findByRole("button", { name: "Усі 3" })).toBeInTheDocument()
  const toolbar = screen.getByRole("heading", { name: "Завдання" }).closest("[data-slot=tasks-toolbar]")
  expect(toolbar).toHaveClass("sticky")
  expect(toolbar).toHaveClass("min-w-0")
  await user.click(screen.getByRole("button", { name: "Додати деталі" }))
  const table = await screen.findByRole("table")
  expect(toolbar).not.toContainElement(table)
  expect(table.closest("[data-slot=order-draft-table]")).toHaveClass("min-w-0")
  expect(table.closest("[data-slot=order-draft-table]")).toHaveClass("max-w-full")
})

test("no-step-done filter keeps orders without a closed step", async () => {
  const user = userEvent.setup()
  orders = [
    order({
      id: 1,
      part_code: "FPN30-146-06",
      part_name: "Патрубок",
      quantity: 6,
      steps: [
        step({
          id: 11,
          order_id: 1,
          part_code: "FPN30-146-06",
          part_name: "Патрубок",
          qty_in: 6,
          status: "in_progress",
        }),
      ],
    }),
    order({
      id: 2,
      steps: [
        step({
          id: 21,
          status: "done",
          qty_good: 4,
          finished_at: "2026-12-22T11:00:00Z",
        }),
        step({ id: 22, step_no: 2, status: "assigned" }),
      ],
    }),
    order({
      id: 3,
      part_code: "Д-003",
      part_name: "Фланець",
      quantity: 2,
      status: "draft",
      current_assignee: null,
      steps: [
        step({
          id: 31,
          order_id: 3,
          part_code: "Д-003",
          part_name: "Фланець",
          status: "waiting",
          assignee_id: null,
          assignee_name: null,
          assignees: [],
          qty_in: null,
        }),
      ],
    }),
    order({
      id: 4,
      part_code: "Д-004",
      part_name: "Вісь",
      status: "cancelled",
      steps: [
        step({ id: 41, order_id: 4, part_code: "Д-004", part_name: "Вісь", status: "waiting" }),
      ],
    }),
  ]
  renderPage()
  await user.click(await screen.findByRole("button", { name: "Жодна операція не зроблена 2" }))
  expect(screen.getByText("FPN30-146-06 Патрубок · 6 шт")).toBeInTheDocument()
  expect(screen.getByText("Д-003 Фланець · 2 шт")).toBeInTheDocument()
  expect(screen.queryByText("Д-002 Шайба · 4 шт")).not.toBeInTheDocument()
  expect(screen.queryByText("Д-004 Вісь · 4 шт")).not.toBeInTheDocument()
})

test("checked card checkbox paints the card bright yellow", async () => {
  const user = userEvent.setup()
  renderPage()
  const card = (await screen.findByText("Д-002 Шайба · 4 шт")).closest("article")
  expect(card).toBeTruthy()
  expect(card).not.toHaveClass("bg-state-sel")
  await user.click(within(card!).getByRole("checkbox", { name: "Вибрати Д-002 Шайба" }))
  expect(card).toHaveClass("bg-state-sel")
})

test("unlaunched card is painted so it needs attention", async () => {
  renderPage()
  const draft = (await screen.findByText("Д-003 Фланець · 2 шт")).closest("article")
  const launched = (await screen.findByText("Д-002 Шайба · 4 шт")).closest("article")
  expect(draft).toBeTruthy()
  expect(launched).toBeTruthy()
  expect(draft).toHaveClass("bg-state-break")
  expect(launched).not.toHaveClass("bg-state-break")
  expect(launched).not.toHaveClass("bg-state-bad")
})

test("checked unlaunched card stays bright yellow", async () => {
  const user = userEvent.setup()
  renderPage()
  const card = (await screen.findByText("Д-003 Фланець · 2 шт")).closest("article")
  expect(card).toBeTruthy()
  expect(card).toHaveClass("bg-state-break")
  await user.click(within(card!).getByRole("checkbox", { name: "Вибрати Д-003 Фланець" }))
  expect(card).toHaveClass("bg-state-sel")
})

test("unlaunched part cannot be taken into work", async () => {
  const user = userEvent.setup()
  renderPage()
  const card = (await screen.findByText("Д-003 Фланець · 2 шт")).closest("article")
  expect(card).toBeTruthy()
  await user.click(within(card!).getByRole("button", { name: /Операція 1/ }))
  expect(await screen.findByText("Незапущену деталь не можна взяти в роботу.")).toBeInTheDocument()
})

test("consecutive operations of the same executor appear once in the chain", async () => {
  orders = [
    order({
      id: 2,
      people_chain: ["Прийма"],
      steps: [
        step({
          id: 21,
          step_no: 1,
          assignee_id: 8,
          assignee_name: "Прийма",
          assignees: [{ id: 8, surname: "Прийма", name: "" }],
          status: "done",
          started_at: "2026-12-22T10:00:00Z",
          finished_at: "2026-12-22T10:20:00Z",
          spent_minutes: 20,
        }),
        step({
          id: 22,
          step_no: 2,
          assignee_id: 8,
          assignee_name: "Прийма",
          assignees: [{ id: 8, surname: "Прийма", name: "" }],
          status: "assigned",
        }),
      ],
    }),
  ]
  renderPage()
  const card = (await screen.findByText("Д-002 Шайба · 4 шт")).closest("article")
  expect(card).toBeTruthy()
  expect(within(card!).getAllByRole("button", { name: /Прийма/ })).toHaveLength(1)
  expect(within(card!).queryByRole("button", { name: "Операція 2: Прийма" })).not.toBeInTheDocument()
})

test("launched current step is taken into work", async () => {
  const user = userEvent.setup()
  const { client } = renderPage()
  const invalidate = vi.spyOn(client, "invalidateQueries")
  const card = (await screen.findByText("Д-002 Шайба · 4 шт")).closest("article")
  expect(card).toBeTruthy()
  expect(within(card!).getByText("взяти")).toBeInTheDocument()
  expect(within(card!).getByText("Бахмач")).toBeInTheDocument()
  expect(within(card!).queryByText("Бахмач, Коляда")).not.toBeInTheDocument()
  await user.click(within(card!).getByRole("button", { name: /Операція 1/ }))
  expect(within(card!).queryByRole("combobox", { name: "Хто бере" })).not.toBeInTheDocument()
  expect(await within(card!).findByText(/хв/)).toBeInTheDocument()
  const startCall = vi
    .mocked(fetch)
    .mock.calls.find((call) => String(call[0]).includes("/start") && call[1]?.method === "POST")
  expect(startCall).toBeTruthy()
  expect(startCall?.[1]?.body).toBeUndefined()
  expect(invalidate).toHaveBeenCalledWith({ queryKey: ["accounting-all"] })
  expect(invalidate).toHaveBeenCalledWith({ queryKey: ["accounting"] })
  expect(invalidate).toHaveBeenCalledWith({ queryKey: ["accounting-history"] })
  expect(invalidate).toHaveBeenCalledWith({ queryKey: ["operator-queue"] })
})

test("second click on the running step finishes it without a close form", async () => {
  const user = userEvent.setup()
  renderPage()
  const card = (await screen.findByText("Д-002 Шайба · 4 шт")).closest("article")
  expect(card).toBeTruthy()
  await takeCurrentStep(user, card!)
  expect(await within(card!).findByText(/хв/)).toBeInTheDocument()
  await user.click(within(card!).getByRole("button", { name: /Операція 1/ }))
  expect(await within(card!).findByText("Готово")).toBeInTheDocument()
  expect(within(card!).queryByText("Закрити операцію")).not.toBeInTheDocument()
  expect(within(card!).queryByLabelText("Придатні")).not.toBeInTheDocument()
})

test("scrap button opens quantity and reason without closing as a separate form", async () => {
  const user = userEvent.setup()
  renderPage()
  const card = (await screen.findByText("Д-002 Шайба · 4 шт")).closest("article")
  await takeCurrentStep(user, card!)
  expect(await within(card!).findByRole("button", { name: "Брак" })).toBeInTheDocument()
  await user.click(within(card!).getByRole("button", { name: "Брак" }))
  expect(within(card!).getByText("Брак від Бахмач")).toBeInTheDocument()
  expect(within(card!).getByLabelText("Кількість браку")).toBeInTheDocument()
  expect(within(card!).queryByText("Закрити операцію")).not.toBeInTheDocument()
  expect(within(card!).queryByLabelText("Придатні")).not.toBeInTheDocument()
})

test("scrap closes the step and the card shows remaining quantity", async () => {
  const user = userEvent.setup()
  renderPage()
  const card = (await screen.findByText("Д-002 Шайба · 4 шт")).closest("article")
  await takeCurrentStep(user, card!)
  expect(await within(card!).findByRole("button", { name: "Брак" })).toBeInTheDocument()
  await user.click(within(card!).getByRole("button", { name: "Брак" }))
  await user.clear(within(card!).getByLabelText("Кількість браку"))
  await user.type(within(card!).getByLabelText("Кількість браку"), "1")
  await user.click(within(card!).getByRole("button", { name: "Записати" }))
  expect(await screen.findByText("Д-002 Шайба · 3 з 4 шт")).toBeInTheDocument()
  expect(screen.getByText("Брак 1 шт: Бахмач (Розмір)")).toBeInTheDocument()
})

test("closed step can correct scrap while the next step is free", async () => {
  const user = userEvent.setup()
  renderPage()
  const card = (await screen.findByText("Д-002 Шайба · 4 шт")).closest("article")
  await takeCurrentStep(user, card!)
  expect(await within(card!).findByText(/хв/)).toBeInTheDocument()
  await user.click(within(card!).getByRole("button", { name: /Операція 1/ }))
  expect(await within(card!).findByText("Готово")).toBeInTheDocument()
  await user.click(within(card!).getByRole("button", { name: /Операція 1/ }))
  expect(await within(card!).findByRole("button", { name: "Виправити брак" })).toBeInTheDocument()
  await user.click(within(card!).getByRole("button", { name: "Виправити брак" }))
  await user.clear(within(card!).getByLabelText("Кількість браку"))
  await user.type(within(card!).getByLabelText("Кількість браку"), "1")
  await user.click(within(card!).getByLabelText("Причина браку"))
  await user.click(await screen.findByRole("option", { name: "Поверхня" }))
  await user.click(within(card!).getByRole("button", { name: "Зберегти" }))
  expect(await screen.findByText("Д-002 Шайба · 3 з 4 шт")).toBeInTheDocument()
  expect(screen.getByText("Брак 1 шт: Бахмач (Поверхня)")).toBeInTheDocument()
})

test("paste preview adds valid catalog rows and launch starts the selection", async () => {
  const user = userEvent.setup()
  renderPage()
  await screen.findByRole("button", { name: "Усі 3" })
  await user.click(screen.getByRole("button", { name: "Додати деталі" }))
  await user.click(screen.getByRole("button", { name: "Приклад" }))
  expect(await screen.findByDisplayValue("Втулка В-10")).toBeInTheDocument()
  await user.click(screen.getByRole("button", { name: /Додати 2 дет/ }))
  expect(await screen.findByText("В-10 Втулка В-10 · 12 шт")).toBeInTheDocument()
  await user.click(screen.getByRole("button", { name: "Запустити (2)" }))
  const card = screen.getByText("В-10 Втулка В-10 · 12 шт").closest("article")
  expect(within(card!).queryByRole("button", { name: "Запустити" })).not.toBeInTheDocument()
})

test("paste box fills the editable table with shop rows and project", async () => {
  const user = userEvent.setup()
  renderPage()
  await screen.findByRole("button", { name: "Усі 3" })
  await user.click(screen.getByRole("button", { name: "Додати деталі" }))
  await user.click(screen.getByLabelText("Рядки з Excel"))
  await user.paste("FST1-10-04_Труба {X}\t1\t2026 FST1- НРК Терміт\nFST1-10-04_Труба\t3\t")
  expect(await screen.findByDisplayValue("FST1-10-04_Труба {X}")).toBeInTheDocument()
  expect(screen.getByDisplayValue("FST1-10-04_Труба")).toBeInTheDocument()
  expect(screen.getByDisplayValue("1")).toBeInTheDocument()
  expect(screen.getByDisplayValue("3")).toBeInTheDocument()
  expect(screen.getByDisplayValue("2026 FST1- НРК Терміт")).toBeInTheDocument()
  expect(screen.getAllByText("ок")).toHaveLength(2)
  await user.clear(screen.getByLabelText("Кількість рядка 1"))
  await user.type(screen.getByLabelText("Кількість рядка 1"), "4")
  expect(screen.getByDisplayValue("4")).toBeInTheDocument()
})

test("draft table accepts typed rows and shop excel labels", async () => {
  const user = userEvent.setup()
  renderPage()
  await screen.findByRole("button", { name: "Усі 3" })
  await user.click(screen.getByRole("button", { name: "Додати деталі" }))
  await user.click(screen.getByLabelText("Назва рядка 1"))
  await user.paste("FST1-10-04_Труба {X}")
  await user.type(screen.getByLabelText("Кількість рядка 1"), "3")
  expect(await screen.findByText("ок")).toBeInTheDocument()
  await user.click(screen.getByLabelText("Терміново рядок 1"))
  expect(screen.getByLabelText("Терміново рядок 1").closest("tr")).toHaveClass(
    "bg-state-sel",
  )
  await user.click(screen.getByRole("button", { name: "Додати рядок" }))
  expect(screen.getByLabelText("Назва рядка 2")).toBeInTheDocument()
  await user.click(screen.getByLabelText("Назва рядка 1"))
  await user.paste("ГМ-80-01_Головка {X}\t1\nFST1-10-04_Труба\t2")
  expect(await screen.findByDisplayValue("ГМ-80-01_Головка {X}")).toBeInTheDocument()
  expect(screen.getByDisplayValue("FST1-10-04_Труба")).toBeInTheDocument()
  expect(screen.getByText("немає в довіднику")).toBeInTheDocument()
})

test("orders page has no clear-all button", async () => {
  renderPage()
  expect(await screen.findByRole("button", { name: "Усі 3" })).toBeInTheDocument()
  expect(screen.queryByRole("button", { name: "Очистити все" })).not.toBeInTheDocument()
  expect(screen.getAllByRole("button", { name: "Видалити" }).length).toBeGreaterThan(0)
})

test("url filter keeps only in-progress orders", async () => {
  renderPage("/orders?status=in_progress")
  expect(await screen.findByRole("button", { name: "Усі 3" })).toBeInTheDocument()
  expect(screen.getByText("FPN30-146-06 Патрубок · 6 шт")).toBeInTheDocument()
  expect(screen.getByText("Д-002 Шайба · 4 шт")).toBeInTheDocument()
  expect(screen.queryByText("Д-003 Фланець · 2 шт")).not.toBeInTheDocument()
})

test("url filter keeps orders waiting for a person", async () => {
  orders[0] = {
    ...orders[0]!,
    steps: [
      step({
        id: 11,
        order_id: 1,
        part_code: "FPN30-146-06",
        part_name: "Патрубок",
        qty_in: 6,
        status: "queued",
        assignee_id: null,
        assignee_name: null,
        assignees: [],
      }),
    ],
  }
  orders[1] = {
    ...orders[1]!,
    steps: [
      step({ id: 1, status: "in_progress", started_at: "2026-12-22T10:00:00Z" }),
      step({
        id: 2,
        step_no: 2,
        status: "waiting",
        assignee_id: null,
        assignee_name: null,
        assignees: [],
        operation_name: "Зачистка",
      }),
    ],
  }
  renderPage("/orders?unassigned=true")
  expect(await screen.findByRole("button", { name: "Усі 3" })).toBeInTheDocument()
  expect(screen.getByText("FPN30-146-06 Патрубок · 6 шт")).toBeInTheDocument()
  expect(screen.getByText("Д-002 Шайба · 4 шт")).toBeInTheDocument()
  expect(screen.queryByText("Д-003 Фланець · 2 шт")).not.toBeInTheDocument()
})

test("catalog error is shown in the add block", async () => {
  const user = userEvent.setup()
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    const url = String(input)
    if (url.includes("/api/parts")) {
      return new Response(JSON.stringify({ detail: "Не вдалося завантажити довідник деталей." }), {
        status: 500,
      })
    }
    if (url.includes("/api/orders")) {
      return new Response(
        JSON.stringify({ items: orders, total: orders.length, limit: 200, offset: 0 }),
      )
    }
    return new Response("[]")
  })
  renderPage()
  await screen.findByRole("button", { name: "Усі 3" })
  await user.click(screen.getByRole("button", { name: "Додати деталі" }))
  await user.click(screen.getByLabelText("Рядки з Excel"))
  await user.paste("FST1-10-04_Труба {X}\t1\t2026 FST1- НРК Терміт")
  expect(await screen.findByText("Не вдалося завантажити довідник деталей.")).toBeInTheDocument()
  expect(screen.queryByText("немає в довіднику")).not.toBeInTheDocument()
})

test("transfer lists family candidates and posts handoff", async () => {
  const user = userEvent.setup()
  renderPage()
  const card = (await screen.findByText("Д-002 Шайба · 4 шт")).closest("article")
  expect(card).toBeTruthy()
  await user.click(within(card!).getByRole("button", { name: "Передати" }))
  expect(await within(card!).findByRole("combobox", { name: "Кому передати" })).toBeInTheDocument()
  await user.click(within(card!).getByRole("combobox", { name: "Кому передати" }))
  expect(await screen.findByRole("option", { name: "Коляда" })).toBeInTheDocument()
  expect(screen.queryByRole("option", { name: "Бахмач" })).not.toBeInTheDocument()
  expect(screen.queryByRole("option", { name: "Гнатюк" })).not.toBeInTheDocument()
  await user.keyboard("{Escape}")
  await user.click(within(card!).getByRole("combobox", { name: "Від кого передати" }))
  expect(await screen.findByRole("option", { name: "Бахмач" })).toBeInTheDocument()
  expect(screen.queryByRole("option", { name: "Коляда" })).not.toBeInTheDocument()
  await user.keyboard("{Escape}")
  await user.click(within(card!).getByRole("combobox", { name: "Кому передати" }))
  await user.click(await screen.findByRole("option", { name: "Коляда" }))
  const transferButtons = within(card!).getAllByRole("button", { name: "Передати" })
  await user.click(transferButtons[transferButtons.length - 1]!)
  expect(await screen.findByText("Передано. Новий виконавець має натиснути «взяти».")).toBeInTheDocument()
  const calls = vi.mocked(fetch).mock.calls.map((call) => String(call[0]))
  expect(calls.some((url) => url.includes("/api/order-steps/1/candidates"))).toBe(true)
  expect(calls.some((url) => url.includes("/handoff"))).toBe(true)
})

test("taken step is released before transfer", async () => {
  const user = userEvent.setup()
  orders = orders.map((row) =>
    row.id === 2
      ? {
          ...row,
          steps: [
            step({
              id: 1,
              status: "in_progress",
              started_at: "2026-12-22T10:00:00Z",
              clock_started_at: "2026-12-22T10:00:00Z",
            }),
          ],
        }
      : row,
  )
  renderPage()
  const card = (await screen.findByText("Д-002 Шайба · 4 шт")).closest("article")
  expect(card).toBeTruthy()
  expect(within(card!).queryByRole("button", { name: "Передати" })).not.toBeInTheDocument()
  await user.click(within(card!).getByRole("button", { name: "Зняти" }))
  expect(await within(card!).findByRole("button", { name: "Передати" })).toBeInTheDocument()
  await user.click(within(card!).getByRole("button", { name: "Передати" }))
  expect(await within(card!).findByRole("combobox", { name: "Кому передати" })).toBeInTheDocument()
  await user.click(within(card!).getByRole("combobox", { name: "Кому передати" }))
  await user.click(await screen.findByRole("option", { name: "Коляда" }))
  const transferButtons = within(card!).getAllByRole("button", { name: "Передати" })
  await user.click(transferButtons[transferButtons.length - 1]!)
  expect(
    (await screen.findAllByText("Передано. Новий виконавець має натиснути «взяти».")).length,
  ).toBeGreaterThan(0)
  const calls = vi.mocked(fetch).mock.calls.map((call) => String(call[0]))
  expect(calls.some((url) => url.includes("/release"))).toBe(true)
  expect(calls.some((url) => url.includes("/handoff"))).toBe(true)
  expect(calls.some((url) => url.includes("/assign"))).toBe(false)
})

test("failed launch keeps the draft and shows the dispatch note", async () => {
  const user = userEvent.setup()
  let failed = false
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = String(input)
    const method = (init?.method ?? "GET").toUpperCase()
    if (url.includes("/api/parts")) return new Response(JSON.stringify(catalog))
    if (url.includes("/api/orders/launch") && method === "POST") {
      failed = true
      const draft = {
        ...orders[2],
        status: "draft",
        dispatch_note: "Немає виконавця на Балансування.",
      }
      return new Response(JSON.stringify([draft]))
    }
    if (url.includes("/api/orders")) {
      const items = failed
        ? orders.map((row) =>
            row.id === 3 ? { ...row, dispatch_note: "Немає виконавця на Балансування." } : row,
          )
        : orders
      return new Response(
        JSON.stringify({ items, total: items.length, limit: 200, offset: 0 }),
      )
    }
    return new Response("[]")
  })
  renderPage()
  const card = (await screen.findByText("Д-003 Фланець · 2 шт")).closest("article")
  expect(card).toBeTruthy()
  expect(card).toHaveClass("bg-state-break")
  await user.click(within(card!).getByRole("button", { name: "Запустити" }))
  expect(
    (await screen.findAllByText("Немає виконавця на Балансування.")).length,
  ).toBeGreaterThan(0)
  const failedCard = (await screen.findByText("Д-003 Фланець · 2 шт")).closest("article")
  expect(failedCard).toBeTruthy()
  expect(within(failedCard!).getByRole("button", { name: "Запустити" })).toBeInTheDocument()
  expect(failedCard).toHaveClass("bg-state-bad")
})

test("in-progress card can pause resume and cancel", async () => {
  const user = userEvent.setup()
  renderPage()
  const card = (await screen.findByText("Д-002 Шайба · 4 шт")).closest("article")
  expect(card).toBeTruthy()
  await user.click(within(card!).getByRole("button", { name: "Призупинити" }))
  expect(await within(card!).findByText("Призупинено")).toBeInTheDocument()
  expect(within(card!).getByRole("button", { name: "Відновити" })).toBeInTheDocument()
  await user.click(within(card!).getByRole("button", { name: "Відновити" }))
  expect(await within(card!).findByRole("button", { name: "Призупинити" })).toBeInTheDocument()
  await user.click(within(card!).getByRole("button", { name: "Скасувати" }))
  expect(within(card!).getByRole("button", { name: "Точно скасувати?" })).toBeInTheDocument()
  await user.click(within(card!).getByRole("button", { name: "Точно скасувати?" }))
  expect(await screen.findByText("Скасовано")).toBeInTheDocument()
})

test("without the right there is nothing to delete with", async () => {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter initialEntries={["/orders"]}>
        <TooltipProvider>
          <OrdersPage {...props} page={{ ...page, routes: ["orders.create", "orders.update"] }} />
        </TooltipProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  )
  expect((await screen.findAllByRole("button", { name: "Скасувати" })).length).toBeGreaterThan(0)
  expect(screen.queryByRole("button", { name: /видалити/i })).not.toBeInTheDocument()
})

test("delete asks for a second click", async () => {
  const user = userEvent.setup()
  renderPage()
  const card = (await screen.findByText("Д-003 Фланець · 2 шт")).closest("article")
  await user.click(within(card!).getByRole("button", { name: "Видалити" }))
  expect(within(card!).getByRole("button", { name: "Точно видалити?" })).toBeInTheDocument()
  await user.click(within(card!).getByRole("button", { name: "Точно видалити?" }))
  expect(await screen.findByRole("button", { name: "Усі 2" })).toBeInTheDocument()
  expect(screen.queryByText("Д-003 Фланець · 2 шт")).not.toBeInTheDocument()
})

test("a batch that was not launched is cancelled, not deleted", async () => {
  orders = [
    order({
      id: 5,
      number: "Н-0002/П1",
      status: "draft",
      parent_id: 2,
      batch_kind: "rework",
      dispatch_note: "[Нерозподілено: Балансування]",
      steps: [step({ id: 51, order_id: 5, status: "waiting", assignee_id: null })],
    }),
  ]
  renderPage()
  const card = (await screen.findByText("Переробка Н-0002/П1")).closest("article")!
  expect(within(card).getByRole("button", { name: "Скасувати" })).toBeInTheDocument()
  expect(within(card).queryByRole("button", { name: "Видалити" })).not.toBeInTheDocument()
})

test("correcting scrap with several reasons does not invent one", async () => {
  const user = userEvent.setup()
  orders = [
    order({
      id: 2,
      status: "done",
      steps: [
        step({
          id: 21,
          order_id: 2,
          status: "done",
          qty_in: 4,
          qty_good: 1,
          qty_scrap: 3,
          scrap_note: "Розмір, Матеріал",
        }),
      ],
    }),
  ]
  renderPage()
  const card = (await screen.findByText(/Д-002 Шайба/)).closest("article")!
  await user.click(within(card).getByRole("button", { name: /Операція 1/ }))
  await user.click(await within(card).findByRole("button", { name: "Виправити брак" }))
  expect(within(card).getByLabelText("Причина браку")).toHaveTextContent("причина")
})

test("a batch does not stop the bulk delete", async () => {
  const user = userEvent.setup()
  orders = [
    order({ id: 5, number: "Н-0002/П1", part_code: "Д-005", parent_id: 2, batch_kind: "rework" }),
    order({ id: 6, part_code: "Д-006" }),
  ]
  renderPage()
  await screen.findByText("Д-005 Шайба · 4 шт")
  await user.click(screen.getByRole("checkbox", { name: "Вибрати Д-005 Шайба" }))
  await user.click(screen.getByRole("checkbox", { name: "Вибрати Д-006 Шайба" }))
  await user.click(screen.getByRole("button", { name: "Видалити (2)" }))
  await user.click(screen.getByRole("button", { name: "Точно видалити 2?" }))
  expect(await screen.findByText("Видалено 1 з 2. Партію не видаляють.")).toBeInTheDocument()
  await waitFor(() => expect(screen.queryByText("Д-006 Шайба · 4 шт")).not.toBeInTheDocument())
  expect(screen.getByText("Д-005 Шайба · 4 шт")).toBeInTheDocument()
})

/** Наряд, у якому першу операцію закрив хтось інший, а другу вже взяли. */
function movedOn(first: "in_progress" | "done") {
  return order({
    id: 2,
    steps: [
      step({ id: 21, order_id: 2, status: first, qty_in: 4, ...(first === "done" ? { qty_good: 4 } : {}) }),
      step({
        id: 22,
        order_id: 2,
        step_no: 2,
        status: first === "done" ? "in_progress" : "waiting",
        assignee_id: 8,
        assignee_name: "Другий",
        qty_in: first === "done" ? 4 : null,
      }),
    ],
  })
}

test("a scrap form does not touch the next operation when the order has moved on", async () => {
  const user = userEvent.setup()
  orders = [movedOn("in_progress")]
  const { client } = renderPage()
  const card = (await screen.findByText(/Д-002 Шайба/)).closest("article")!
  await user.click(within(card).getByRole("button", { name: "Брак" }))
  expect(within(card).getByText(/Брак від/)).toBeInTheDocument()
  orders = [movedOn("done")]
  await act(() => client.invalidateQueries({ queryKey: ["orders"] }))
  await user.click(within(card).getByRole("button", { name: "Записати" }))
  expect(await screen.findByText(/Цю операцію вже закрили/)).toBeInTheDocument()
  expect(vi.mocked(fetch).mock.calls.filter(([url]) => String(url).endsWith("/finish"))).toEqual([])
})

test("a click meant to take the work does not close what someone has just taken", async () => {
  const user = userEvent.setup()
  const taken = (status: "assigned" | "in_progress") =>
    order({ id: 2, steps: [step({ id: 21, order_id: 2, status, qty_in: 4 })] })
  orders = [taken("assigned")]
  const { client } = renderPage()
  const card = (await screen.findByText(/Д-002 Шайба/)).closest("article")!
  orders = [taken("in_progress")]
  await act(() => client.invalidateQueries({ queryKey: ["orders"] }))
  const finished = () =>
    vi.mocked(fetch).mock.calls.filter(([url]) => String(url).endsWith("/finish")).length
  await user.click(within(card).getByRole("button", { name: /Операція 1/ }))
  expect(await screen.findByText(/Операцію щойно взяли в роботу/)).toBeInTheDocument()
  expect(finished()).toBe(0)
  await user.click(within(card).getByRole("button", { name: /Операція 1/ }))
  await waitFor(() => expect(finished()).toBe(1))
})

test("a failed background refresh keeps the cards on the screen", async () => {
  const { client } = renderPage()
  await screen.findByText(/Д-002 Шайба/)
  vi.mocked(fetch).mockImplementation(async () => new Response("{}", { status: 502 }))
  await act(() => client.invalidateQueries({ queryKey: ["orders", "cards"] }))
  await waitFor(() => expect(client.getQueryState(["orders", "cards"])?.status).toBe("error"))
  expect(screen.getByText(/Д-002 Шайба/)).toBeInTheDocument()
})

test("a refused take does not turn the next click into closing", async () => {
  const user = userEvent.setup()
  const row = (status: "assigned" | "in_progress") =>
    order({ id: 2, steps: [step({ id: 21, order_id: 2, status, qty_in: 4 })] })
  orders = [row("assigned")]
  const { client } = renderPage()
  const card = (await screen.findByText(/Д-002 Шайба/)).closest("article")!
  vi.mocked(fetch).mockImplementationOnce(
    async () => new Response(JSON.stringify({ detail: "Уже взяли." }), { status: 422 }),
  )
  await user.click(within(card).getByRole("button", { name: /Операція 1/ }))
  expect(await screen.findByText("Уже взяли.")).toBeInTheDocument()
  orders = [row("in_progress")]
  await act(() => client.invalidateQueries({ queryKey: ["orders"] }))
  await user.click(within(card).getByRole("button", { name: /Операція 1/ }))
  expect((await screen.findAllByText(/Операцію щойно взяли в роботу/)).length).toBeGreaterThan(0)
  expect(vi.mocked(fetch).mock.calls.some(([url]) => String(url).endsWith("/finish"))).toBe(false)
})
