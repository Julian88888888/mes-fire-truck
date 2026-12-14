import { fireEvent, render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { beforeEach, expect, test, vi } from "vitest"

import App from "@/App"

const manager = {
  id: 2,
  surname: "Менеджер",
  name: "Цеху",
  phone: "+380505550001",
  role_id: 2,
  role_name: "Менеджер",
  status: "active" as const,
}

const pages = [
  { id: "operations", path: "/operations", title: "Операції" },
  { id: "distribution", path: "/distribution", title: "Розподіл" },
]

const chain = {
  id: 1,
  part_name: "Вал",
  quantity: 5,
  appeared_at: "2026-12-11T12:00:00Z",
  steps: [
    {
      id: 4,
      operation_name: "Відрізка",
      complexity: 2,
      norm_seconds: 120,
      assignee: { id: 8, surname: "Петро", name: "Робота", grade: 2 },
      appeared_at: "2026-12-11T12:00:00Z",
      finished_at: null,
    },
  ],
}

beforeEach(() => {
  vi.restoreAllMocks()
})

test("manager launches a batch, sees the chain and opens an executor", async () => {
  const user = userEvent.setup()
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = String(input)
    if (url.endsWith("/api/auth/login")) {
      return new Response(JSON.stringify({ token: "token", user: manager, pages }))
    }
    if (url.endsWith("/api/parts")) {
      return new Response(JSON.stringify([{ id: 1, name: "Вал", operations: [] }]))
    }
    if (url.endsWith("/api/batches") && init?.method === "POST") {
      const body = JSON.parse(String(init.body))
      expect(body).toEqual({ part_id: 1, quantity: 5 })
      return new Response(JSON.stringify(chain), { status: 201 })
    }
    if (url.endsWith("/api/batches")) return new Response(JSON.stringify([]))
    if (url.endsWith("/api/executors/8/steps")) {
      return new Response(
        JSON.stringify([
          {
            id: 3,
            part_name: "Навантаження",
            quantity: 1,
            operation_name: "Навантаження",
            complexity: 1,
            norm_seconds: 1800,
            appeared_at: "2026-12-11T10:00:00Z",
            finished_at: "2026-12-11T11:00:00Z",
          },
          {
            id: 4,
            part_name: "Вал",
            quantity: 5,
            operation_name: "Відрізка",
            complexity: 2,
            norm_seconds: 120,
            appeared_at: "2026-12-11T12:00:00Z",
            finished_at: null,
          },
        ]),
      )
    }
    if (url.endsWith("/api/executors")) {
      return new Response(
        JSON.stringify([{ id: 8, surname: "Петро", name: "Робота", grade: 2, load_minutes: 10 }]),
      )
    }
    return new Response("{}", { status: 404 })
  })

  render(<App />)
  fireEvent.change(await screen.findByLabelText("Телефон"), { target: { value: "+380505550001" } })
  await user.click(screen.getByRole("button", { name: "Увійти" }))
  await user.click(await screen.findByRole("link", { name: "Розподіл" }))

  await user.click(await screen.findByLabelText("Деталь"))
  await user.click(await screen.findByRole("option", { name: "Вал" }))
  fireEvent.change(screen.getByLabelText("Кількість"), { target: { value: "5" } })
  await user.click(screen.getByRole("button", { name: "Запустити" }))

  expect(await screen.findByRole("heading", { name: "Вал, 5 шт" })).toBeInTheDocument()
  expect(screen.getByRole("cell", { name: "Відрізка" })).toBeInTheDocument()
  expect(screen.getByRole("cell", { name: "Петро" })).toBeInTheDocument()
  expect(screen.getAllByRole("cell", { name: "2" })).toHaveLength(3)
  expect(screen.getByRole("cell", { name: "120" })).toBeInTheDocument()
  expect(screen.getByRole("cell", { name: "10" })).toBeInTheDocument()
  expect(screen.queryByRole("button", { name: "Завершити" })).not.toBeInTheDocument()

  await user.click(screen.getByRole("link", { name: "Петро Робота" }))

  expect(await screen.findAllByRole("cell", { name: "Навантаження" })).toHaveLength(2)
  expect(screen.getByRole("cell", { name: "Вал" })).toBeInTheDocument()
  expect(screen.queryByRole("button", { name: "Завершити" })).not.toBeInTheDocument()
})
