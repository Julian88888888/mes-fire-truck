import { fireEvent, render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { beforeEach, expect, test, vi } from "vitest"

import { OperationsPage } from "./operations"

const me = {
  id: 2,
  surname: "Менеджер",
  name: "Цеху",
  phone: "+380503330001",
  role_id: 2,
  role_name: "Менеджер",
  status: "active" as const,
}

const page = { id: "operations", path: "/operations", title: "Операції" }

beforeEach(() => {
  vi.restoreAllMocks()
})

test("manager adds an operation and sees it in the table", async () => {
  const user = userEvent.setup()
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = String(input)
    if (url.endsWith("/api/operations") && init?.method === "POST") {
      const body = JSON.parse(String(init.body))
      expect(body).toEqual({ name: "Відрізка", complexity: 2, norm_seconds: 90 })
      return new Response(
        JSON.stringify({ id: 1, name: "Відрізка", complexity: 2, norm_seconds: 90 }),
        { status: 201 },
      )
    }
    if (url.endsWith("/api/operations")) return new Response(JSON.stringify([]))
    return new Response("{}", { status: 404 })
  })

  render(
    <OperationsPage token="token" me={me} page={page} pages={[page]} onLogout={() => undefined} />,
  )

  expect(screen.getByRole("columnheader", { name: "Назва" })).toBeInTheDocument()
  expect(screen.getByRole("columnheader", { name: "Складність" })).toBeInTheDocument()
  expect(screen.getByRole("columnheader", { name: "Норма" })).toBeInTheDocument()

  await user.type(screen.getByLabelText("Назва"), "Відрізка")
  await user.click(screen.getByLabelText("Складність"))
  await user.click(await screen.findByRole("option", { name: "2" }))
  fireEvent.change(screen.getByLabelText("Норма"), { target: { value: "90" } })
  await user.click(screen.getByRole("button", { name: "Додати" }))

  expect(await screen.findByRole("cell", { name: "Відрізка" })).toBeInTheDocument()
  expect(screen.getByRole("cell", { name: "2" })).toBeInTheDocument()
  expect(screen.getByRole("cell", { name: "90" })).toBeInTheDocument()
})

test("manager builds a part from operations and keeps their order", async () => {
  const user = userEvent.setup()
  const catalog = [
    { id: 1, name: "Відрізка", complexity: 1, norm_seconds: 60 },
    { id: 3, name: "Шліфування", complexity: 5, norm_seconds: 120 },
  ]
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = String(input)
    if (url.endsWith("/api/parts") && init?.method === "POST") {
      const body = JSON.parse(String(init.body))
      expect(body).toEqual({ name: "Вал", operation_ids: [1, 3] })
      return new Response(
        JSON.stringify({
          id: 1,
          name: "Вал",
          operations: catalog,
        }),
        { status: 201 },
      )
    }
    if (url.endsWith("/api/parts")) return new Response(JSON.stringify([]))
    if (url.endsWith("/api/operations")) return new Response(JSON.stringify(catalog))
    return new Response("{}", { status: 404 })
  })

  render(
    <OperationsPage token="token" me={me} page={page} pages={[page]} onLogout={() => undefined} />,
  )

  await user.type(screen.getByLabelText("Деталь"), "Вал")
  await user.click(screen.getByLabelText("Операція"))
  await user.click(await screen.findByRole("option", { name: "Відрізка" }))
  await user.click(screen.getByRole("button", { name: "Додати операцію" }))
  await user.click(screen.getByLabelText("Операція"))
  await user.click(await screen.findByRole("option", { name: "Шліфування" }))
  await user.click(screen.getByRole("button", { name: "Додати операцію" }))

  expect(screen.getAllByRole("listitem").map((item) => item.textContent)).toEqual([
    "Відрізка",
    "Шліфування",
  ])

  await user.click(screen.getByRole("button", { name: "Зберегти" }))

  expect(await screen.findByRole("cell", { name: "Вал" })).toBeInTheDocument()
  expect(screen.getByRole("cell", { name: "Відрізка, Шліфування" })).toBeInTheDocument()
})
