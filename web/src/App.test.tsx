import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { beforeEach, expect, test, vi } from "vitest"

import { queryClient } from "@/api/query-client"
import { formatWhen } from "./pages/order-time"

import App from "./App"

const roles = [
  { id: 1, code: "admin", name: "Адмін" },
  { id: 2, code: "manager", name: "Начальник цеху" },
  { id: 3, code: "technologist", name: "Технолог" },
  { id: 4, code: "executor", name: "Виконавець" },
]

const peoplePage = {
  id: "people",
  path: "/people",
  title: "Люди",
  routes: [
    "roles.list",
    "users.list",
    "users.codes",
    "users.create",
    "users.update",
    "users.delete",
    "users.history",
    "users.admins",
  ],
}

const operationRoutes = [
  "operations.list",
  "operations.create",
  "operations.update",
  "operations.delete",
]

const assignmentRoutes = ["executors.list", "user_operations.read", "user_operations.replace"]

const partsRoutes = [
  "operations.list",
  "parts.list",
  "parts.create",
  "parts.update",
  "parts.delete",
  "parts.route.read",
  "parts.route.replace",
  "parts.history",
]

const partsPage = { id: "parts", path: "/parts", title: "Деталі", routes: partsRoutes }

const ordersRoutes = [
  "executors.list",
  "order_steps.assign",
  "order_steps.correct",
  "order_steps.finish",
  "order_steps.handoff",
  "order_steps.release",
  "order_steps.start",
  "orders.create",
  "orders.delete",
  "orders.list",
  "orders.load",
  "orders.read",
  "orders.update",
  "parts.list",
  "user_operations.read",
]

const ordersPage = { id: "orders", path: "/orders", title: "Завдання", routes: ordersRoutes }

const operatorRoutes = [
  "executors.list",
  "operator.executors",
  "operator.queue",
  "operator.queue.order",
  "operator.undo",
  "order_steps.assign",
  "order_steps.finish",
  "order_steps.handoff",
  "order_steps.release",
  "order_steps.start",
  "orders.list",
  "orders.read",
  "orders.update",
]

const operatorPage = {
  id: "operator",
  path: "/operator",
  title: "Оператор",
  routes: operatorRoutes,
}

const accountingPage = {
  id: "accounting",
  path: "/accounting",
  title: "Облік",
  routes: ["accounting.history", "orders.list", "orders.load", "orders.read"],
}

const overviewPage = {
  id: "overview",
  path: "/overview",
  title: "Огляд",
  routes: ["orders.list", "orders.load", "parts.list"],
}

const importPage = {
  id: "parts-import",
  path: "/parts-import",
  title: "Імпорт",
  routes: [
    "operations.list",
    "parts.import",
    "parts.import.export",
    "parts.import.history",
    "parts.import.preview",
    "parts.import.template",
  ],
}

const adminPages = [
  { id: "admin", path: "/admin", title: "Керування", routes: [] },
  peoplePage,
  { id: "operations", path: "/operations", title: "Операції", routes: operationRoutes },
  { id: "assignments", path: "/assignments", title: "Виконавці", routes: assignmentRoutes },
  partsPage,
  ordersPage,
  operatorPage,
  accountingPage,
  overviewPage,
  importPage,
]

const managerPeople = {
  id: "people",
  path: "/people",
  title: "Люди",
  routes: ["roles.list", "users.list", "users.codes", "users.update", "users.history"],
}

const managerPages = [
  { id: "manager", path: "/manager", title: "Начальник цеху", routes: [] },
  managerPeople,
  { id: "operations", path: "/operations", title: "Операції", routes: operationRoutes },
  { id: "assignments", path: "/assignments", title: "Виконавці", routes: assignmentRoutes },
  partsPage,
  ordersPage,
  operatorPage,
  accountingPage,
  overviewPage,
  importPage,
]

const sampleOperation = {
  id: 2,
  code: "002",
  name: "Балансування",
  description: "",
  is_active: true,
}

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

beforeEach(() => {
  sessionStorage.clear()
  localStorage.clear()
  window.history.pushState({}, "", "/")
  queryClient.clear()
  vi.restoreAllMocks()
})

async function enterAsAdmin(user: ReturnType<typeof userEvent.setup>) {
  fireEvent.change(await screen.findByLabelText("Код"), { target: { value: "ADMIN1" } })
  await user.click(screen.getByRole("button", { name: "Увійти" }))
}

test("opens on login with a code field", async () => {
  render(<App />)

  expect(await screen.findByRole("heading", { name: "Вхід" })).toBeInTheDocument()
  expect(screen.getByLabelText("Код")).toHaveValue("")
  expect(screen.queryByLabelText("Телефон")).not.toBeInTheDocument()
  expect(screen.getByRole("button", { name: "Увійти" })).toBeInTheDocument()
  expect(screen.queryByLabelText("Прізвище")).not.toBeInTheDocument()
})

test("rejects a code that is not in the list", async () => {
  const user = userEvent.setup()
  vi.spyOn(globalThis, "fetch").mockResolvedValue(
    new Response(JSON.stringify({ detail: "Такого коду немає." }), { status: 401 }),
  )

  render(<App />)
  fireEvent.change(await screen.findByLabelText("Код"), { target: { value: "ZZZZZZ" } })
  await user.click(screen.getByRole("button", { name: "Увійти" }))

  expect(await screen.findByRole("alert")).toHaveTextContent("Такого коду немає.")
})

test("admin registers a person and the row appears", async () => {
  const user = userEvent.setup()
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = String(input)
    if (url.endsWith("/api/auth/login")) {
      return new Response(JSON.stringify({ token: "token", user: admin, pages: [peoplePage] }))
    }
    if (url.endsWith("/api/roles")) return new Response(JSON.stringify(roles))
    if (url.endsWith("/api/users") && init?.method === "POST") {
      const body = JSON.parse(String(init.body))
      expect(body.employee_code).toBeUndefined()
      expect(body.phone).toBe("+380501112233")
      expect(body.qualification_level).toBe(3)
      return new Response(
        JSON.stringify({
          id: 2,
          surname: "Коваленко",
          name: "Іван",
          phone: "+380501112233",
          employee_code: "000001",
          role_id: 4,
          role_name: "Виконавець",
          status: "active",
          absence: "none",
        }),
        { status: 201 },
      )
    }
    if (url.endsWith("/api/users")) {
      return new Response(JSON.stringify([admin]))
    }
    return new Response("{}", { status: 404 })
  })

  render(<App />)
  await enterAsAdmin(user)

  expect(await screen.findByRole("row", { name: /Тест/ })).toBeInTheDocument()
  expect(screen.queryByLabelText("Прізвище")).not.toBeInTheDocument()
  await user.click(await screen.findByRole("button", { name: "Додати людину" }))
  await user.type(screen.getByLabelText("Прізвище"), "Коваленко")
  await user.type(screen.getByLabelText("Ім’я"), "Іван")
  fireEvent.change(screen.getByLabelText("Телефон"), { target: { value: "+380501112233" } })
  expect(screen.queryByLabelText("Код")).not.toBeInTheDocument()
  expect(screen.queryByRole("combobox", { name: "Операції" })).not.toBeInTheDocument()
  await user.click(screen.getByRole("combobox", { name: "Рівень кваліфікації" }))
  await user.click(await screen.findByRole("option", { name: "3" }))
  await user.click(screen.getByRole("button", { name: "Зареєструвати" }))

  const row = await screen.findByRole("row", { name: /Коваленко Іван/ })
  expect(within(row).getByText("+380 50 111 22 33")).toBeInTheDocument()
  expect(within(row).getByText(/000001/)).toBeInTheDocument()
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument()
  expect(screen.getByText("+380 50 111 00 00")).toBeInTheDocument()
})

test("registration surname hints existing people with the same surname", async () => {
  const user = userEvent.setup()
  const existing = {
    id: 2,
    surname: "Коваленко",
    name: "Іван",
    phone: "+380501112233",
    employee_code: "000002",
    role_id: 4,
    role_name: "Виконавець",
    status: "active" as const,
    absence: "none" as const,
    qualification_level: 3,
  }
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    const url = String(input)
    if (url.endsWith("/api/auth/login")) {
      return new Response(JSON.stringify({ token: "token", user: admin, pages: [peoplePage] }))
    }
    if (url.endsWith("/api/roles")) return new Response(JSON.stringify(roles))
    if (url.endsWith("/api/users")) return new Response(JSON.stringify([existing, admin]))
    return new Response("[]")
  })

  render(<App />)
  await enterAsAdmin(user)
  await user.click(await screen.findByRole("button", { name: "Додати людину" }))
  await user.type(await screen.findByLabelText("Прізвище"), "Ковал")
  expect(await screen.findByText("Уже є з таким прізвищем:")).toBeInTheDocument()
  expect(screen.getByText("Коваленко Іван · 000002 · Виконавець · Активний")).toBeInTheDocument()
  await user.clear(screen.getByLabelText("Прізвище"))
  await user.type(screen.getByLabelText("Прізвище"), "Петренко")
  expect(screen.queryByText("Уже є з таким прізвищем:")).not.toBeInTheDocument()
})

test("registration surname hints stay in a short scrollable list", async () => {
  const user = userEvent.setup()
  const matches = Array.from({ length: 12 }, (_, index) => ({
    id: index + 2,
    surname: "Коваленко",
    name: `Ім’я ${index + 1}`,
    phone: "+380501112233",
    employee_code: String(index + 2).padStart(6, "0"),
    role_id: 4,
    role_name: "Виконавець",
    status: "active" as const,
    absence: "none" as const,
    qualification_level: 3,
  }))
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    const url = String(input)
    if (url.endsWith("/api/auth/login")) {
      return new Response(JSON.stringify({ token: "token", user: admin, pages: [peoplePage] }))
    }
    if (url.endsWith("/api/roles")) return new Response(JSON.stringify(roles))
    if (url.endsWith("/api/users")) return new Response(JSON.stringify([...matches, admin]))
    return new Response("[]")
  })

  render(<App />)
  await enterAsAdmin(user)
  await user.click(await screen.findByRole("button", { name: "Додати людину" }))
  await user.type(await screen.findByLabelText("Прізвище"), "Ковал")
  const hint = (await screen.findByText("Уже є з таким прізвищем:")).parentElement
  expect(hint?.querySelector("ul")).toHaveClass("max-h-32", "overflow-y-auto")
  expect(screen.getByText("Коваленко Ім’я 1 · 000002 · Виконавець · Активний")).toBeInTheDocument()
  expect(screen.getByText("Коваленко Ім’я 12 · 000013 · Виконавець · Активний")).toBeInTheDocument()
})

test("admin can register a person without a name", async () => {
  const user = userEvent.setup()
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = String(input)
    if (url.endsWith("/api/auth/login")) {
      return new Response(JSON.stringify({ token: "token", user: admin, pages: [peoplePage] }))
    }
    if (url.endsWith("/api/roles")) return new Response(JSON.stringify(roles))
    if (url.endsWith("/api/users") && init?.method === "POST") {
      const body = JSON.parse(String(init.body))
      expect(body.name).toBe("")
      expect(body.phone).toBe("+380501112233")
      expect(body.employee_code).toBeUndefined()
      expect(body.qualification_level).toBe(2)
      return new Response(
        JSON.stringify({
          id: 2,
          surname: "Коваленко",
          name: "",
          phone: "+380501112233",
          employee_code: "000002",
          role_id: 4,
          role_name: "Виконавець",
          status: "active",
          absence: "none",
        }),
        { status: 201 },
      )
    }
    return new Response(JSON.stringify([admin]))
  })

  render(<App />)
  await enterAsAdmin(user)
  await user.click(await screen.findByRole("button", { name: "Додати людину" }))
  await user.type(await screen.findByLabelText("Прізвище"), "Коваленко")
  fireEvent.change(screen.getByLabelText("Телефон"), { target: { value: "+380501112233" } })
  expect(screen.queryByRole("combobox", { name: "Операції" })).not.toBeInTheDocument()
  await user.click(screen.getByRole("combobox", { name: "Рівень кваліфікації" }))
  await user.click(await screen.findByRole("option", { name: "2" }))
  await user.click(screen.getByRole("button", { name: "Зареєструвати" }))

  const row = await screen.findByRole("row", { name: /Коваленко/ })
  expect(within(row).getByText("немає імені")).toBeInTheDocument()
  expect(screen.queryByText("Вкажіть ім’я.")).not.toBeInTheDocument()
})

test("admin changes the status of an existing person and the row stays", async () => {
  const user = userEvent.setup()
  let current = {
    id: 2,
    surname: "Коваленко",
    name: "Іван",
    phone: "+380501112233",
    employee_code: "000001",
    role_id: 4,
    role_name: "Виконавець",
    status: "active" as "active" | "disabled",
    absence: "none" as const,
    qualification_level: 2,
  }
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = String(input)
    if (url.endsWith("/api/auth/login")) {
      return new Response(JSON.stringify({ token: "token", user: admin, pages: [peoplePage] }))
    }
    if (url.endsWith("/api/roles")) return new Response(JSON.stringify(roles))
    if (init?.method === "PATCH") {
      const body = JSON.parse(String(init.body)) as { status: "active" | "disabled" }
      current = {
        ...current,
        status: body.status,
        absence: body.status === "disabled" ? "none" : current.absence,
      }
      return new Response(JSON.stringify(current))
    }
    return new Response(JSON.stringify([current, admin]))
  })

  render(<App />)
  await enterAsAdmin(user)
  const choose = async (field: string, option: string) => {
    await user.click(await screen.findByRole("row", { name: /Коваленко/ }))
    const card = await screen.findByRole("dialog")
    await user.click(within(card).getByRole("combobox", { name: field }))
    await user.click(await screen.findByRole("option", { name: option }))
    await user.click(within(card).getByRole("button", { name: "Зберегти" }))
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument())
  }
  await choose("Стан", "Вимкнений")

  const row = () => screen.getByRole("row", { name: /Коваленко/ })
  expect(within(row()).getByText("Вимкнений")).toBeInTheDocument()
  expect(within(row()).getByText("Виконавець")).toBeInTheDocument()
  expect(screen.getByRole("row", { name: /Тест/ })).toBeInTheDocument()

  await choose("Стан", "Активний")
  expect(within(row()).getByText("На роботі")).toBeInTheDocument()
})

test("admin corrects a typed name and phone", async () => {
  const user = userEvent.setup()
  const other = {
    id: 2,
    surname: "Коваленко",
    name: "Іван",
    phone: "+380501112233",
    employee_code: "000001",
    role_id: 4,
    role_name: "Виконавець",
    status: "active" as const,
    absence: "none" as const,
    qualification_level: 2,
  }
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = String(input)
    if (url.endsWith("/api/auth/login")) {
      return new Response(JSON.stringify({ token: "token", user: admin, pages: [peoplePage] }))
    }
    if (url.endsWith("/api/roles")) return new Response(JSON.stringify(roles))
    if (init?.method === "PATCH") {
      const body = JSON.parse(String(init.body)) as {
        surname: string
        name: string
        phone: string
      }
      expect(body.phone).toBe("+380509998877")
      expect(body).not.toHaveProperty("qualification_level")
      return new Response(JSON.stringify({ ...other, ...body }))
    }
    return new Response(JSON.stringify([other, admin]))
  })

  render(<App />)
  await enterAsAdmin(user)
  await user.click(await screen.findByRole("button", { name: "Редагувати Коваленко Іван" }))
  const dialog = await screen.findByRole("dialog")
  await user.clear(within(dialog).getByLabelText("Прізвище"))
  await user.type(within(dialog).getByLabelText("Прізвище"), "Петренко")
  fireEvent.change(within(dialog).getByLabelText("Телефон"), { target: { value: "+380509998877" } })
  await user.click(within(dialog).getByRole("button", { name: "Зберегти" }))

  const row = await screen.findByRole("row", { name: /Петренко Іван/ })
  expect(within(row).getByText(/000001/)).toBeInTheDocument()
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument()
})

test("admin deletes an accidental person", async () => {
  const user = userEvent.setup()
  const other = {
    id: 2,
    surname: "Коваленко",
    name: "Іван",
    phone: "+380501112233",
    employee_code: "000001",
    role_id: 4,
    role_name: "Виконавець",
    status: "active" as const,
    absence: "none" as const,
  }
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = String(input)
    if (url.endsWith("/api/auth/login")) {
      return new Response(JSON.stringify({ token: "token", user: admin, pages: [peoplePage] }))
    }
    if (url.endsWith("/api/roles")) return new Response(JSON.stringify(roles))
    if (init?.method === "DELETE") return new Response(null, { status: 204 })
    return new Response(JSON.stringify([other, admin]))
  })

  render(<App />)
  await enterAsAdmin(user)
  await user.click(await screen.findByRole("button", { name: "Видалити Коваленко Іван" }))
  const dialog = await screen.findByRole("dialog")
  await user.click(within(dialog).getByRole("button", { name: "Видалити" }))

  await waitFor(() =>
    expect(screen.queryByRole("row", { name: /Коваленко/ })).not.toBeInTheDocument(),
  )
  expect(screen.getByRole("row", { name: /Тест/ })).toBeInTheDocument()
  expect(screen.queryByRole("button", { name: /^Видалити Тест/ })).not.toBeInTheDocument()
})

test("admin changes the role of an active person", async () => {
  const user = userEvent.setup()
  const sent: unknown[] = []
  let current = {
    id: 2,
    surname: "Коваленко",
    name: "Іван",
    phone: "+380501112233",
    employee_code: "EXEC03",
    role_id: 4,
    role_name: "Виконавець",
    status: "active" as const,
    absence: "vacation" as const,
    absence_until: "2027-01-10",
  }
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = String(input)
    if (url.endsWith("/api/auth/login")) {
      return new Response(JSON.stringify({ token: "token", user: admin, pages: [peoplePage] }))
    }
    if (url.endsWith("/api/roles")) return new Response(JSON.stringify(roles))
    if (init?.method === "PATCH") {
      const body = JSON.parse(String(init.body)) as { role_id?: number }
      sent.push(body)
      if (body.role_id) {
        const role = roles.find((item) => item.id === body.role_id)
        current = { ...current, role_id: body.role_id, role_name: role?.name ?? current.role_name }
      }
      return new Response(JSON.stringify(current))
    }
    return new Response(JSON.stringify([current, admin]))
  })

  render(<App />)
  await enterAsAdmin(user)
  await user.click(await screen.findByRole("row", { name: /Коваленко/ }))
  const card = await screen.findByRole("dialog")
  await user.click(within(card).getByRole("combobox", { name: "Роль" }))
  await user.click(await screen.findByRole("option", { name: "Технолог" }))
  expect(sent).toEqual([])
  await user.click(within(card).getByRole("button", { name: "Зберегти" }))

  await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument())
  const row = screen.getByRole("row", { name: /Коваленко/ })
  expect(within(row).getByText("Відпустка до 10.01.2027")).toBeInTheDocument()
  expect(within(row).getByText("Технолог")).toBeInTheDocument()
  expect(sent).toEqual([{ role_id: 3 }])
})

const executorPerson = {
  id: 2,
  surname: "Коваленко",
  name: "Іван",
  phone: "+380501112233",
  employee_code: "000001",
  role_id: 4,
  role_name: "Виконавець",
  status: "active" as const,
  absence: "none" as const,
  qualification_level: 2,
}

test("admin registers an executor together with an operation", async () => {
  const user = userEvent.setup()
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = String(input)
    if (url.endsWith("/api/auth/login")) {
      return new Response(JSON.stringify({ token: "token", user: admin, pages: adminPages }))
    }
    if (url.endsWith("/api/roles")) return new Response(JSON.stringify(roles))
    if (url.includes("/api/operations")) return new Response(JSON.stringify([sampleOperation]))
    if (url.endsWith("/api/users") && init?.method === "POST") {
      const body = JSON.parse(String(init.body))
      expect(body.role_id).toBe(4)
      expect(body.qualification_level).toBe(3)
      return new Response(
        JSON.stringify({ ...executorPerson, surname: body.surname, name: body.name }),
        {
          status: 201,
        },
      )
    }
    if (url.endsWith("/api/users/2/operations") && init?.method === "PUT") {
      expect(JSON.parse(String(init.body))).toEqual([{ operation_id: 2 }])
      return new Response("[]")
    }
    if (url.endsWith("/api/users")) return new Response(JSON.stringify([admin]))
    return new Response("[]")
  })

  render(<App />)
  await enterAsAdmin(user)
  await user.click((await screen.findAllByRole("link", { name: "Люди" }))[0])
  await user.click(await screen.findByRole("button", { name: "Додати людину" }))
  await user.type(await screen.findByLabelText("Прізвище"), "Коваленко")
  await user.type(screen.getByLabelText("Ім’я"), "Іван")
  fireEvent.change(screen.getByLabelText("Телефон"), { target: { value: "+380501112233" } })
  await user.click(screen.getByRole("combobox", { name: "Рівень кваліфікації" }))
  await user.click(await screen.findByRole("option", { name: "3" }))
  await user.click(await screen.findByRole("combobox", { name: "Операції" }))
  await user.click(await screen.findByRole("option", { name: /Балансування/ }))
  await user.click(screen.getByRole("button", { name: "Додати вибрані" }))
  expect(await screen.findByRole("button", { name: "Прибрати Балансування" })).toBeInTheDocument()
  expect(screen.queryByRole("combobox", { name: "Рівень Балансування" })).not.toBeInTheDocument()
  const invalidate = vi.spyOn(queryClient, "invalidateQueries")
  await user.click(screen.getByRole("button", { name: "Зареєструвати" }))

  expect(await screen.findByText(/^000001/)).toBeInTheDocument()
  expect(invalidate).toHaveBeenCalledWith({ queryKey: ["accounting-history"] })
})

test("operation search chips can be removed and empty query shows a message", async () => {
  const user = userEvent.setup()
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    const url = String(input)
    if (url.endsWith("/api/auth/login")) {
      return new Response(JSON.stringify({ token: "token", user: admin, pages: adminPages }))
    }
    if (url.endsWith("/api/roles")) return new Response(JSON.stringify(roles))
    if (url.includes("/api/operations")) return new Response(JSON.stringify([sampleOperation]))
    if (url.endsWith("/api/users")) return new Response(JSON.stringify([admin]))
    return new Response("[]")
  })

  render(<App />)
  await enterAsAdmin(user)
  await user.click((await screen.findAllByRole("link", { name: "Люди" }))[0])
  await user.click(await screen.findByRole("button", { name: "Додати людину" }))
  await user.click(await screen.findByRole("combobox", { name: "Операції" }))
  await user.click(await screen.findByRole("option", { name: /Балансування/ }))
  await user.click(screen.getByRole("button", { name: "Додати вибрані" }))
  expect(await screen.findByRole("button", { name: "Прибрати Балансування" })).toBeInTheDocument()
  expect(await screen.findByText("Усі операції додано.")).toBeInTheDocument()
  await user.click(screen.getByRole("button", { name: "Прибрати Балансування" }))
  expect(screen.queryByRole("button", { name: "Прибрати Балансування" })).not.toBeInTheDocument()

  await user.click(screen.getByRole("combobox", { name: "Операції" }))
  const search = await screen.findByLabelText("Пошук операції")
  await user.clear(search)
  await user.type(search, "Балансування")
  await user.keyboard("{Enter}")
  await user.click(screen.getByRole("button", { name: "Додати вибрані" }))
  expect(await screen.findByRole("button", { name: "Прибрати Балансування" })).toBeInTheDocument()

  await user.click(screen.getByRole("button", { name: "Прибрати Балансування" }))
  await user.click(screen.getByRole("combobox", { name: "Операції" }))
  await user.type(await screen.findByLabelText("Пошук операції"), "немає-такої")
  expect(await screen.findByText("Нічого не знайдено.")).toBeInTheDocument()
})

test("admin registration hides operations unless the role is executor", async () => {
  const user = userEvent.setup()
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = String(input)
    if (url.endsWith("/api/auth/login")) {
      return new Response(JSON.stringify({ token: "token", user: admin, pages: adminPages }))
    }
    if (url.endsWith("/api/roles")) return new Response(JSON.stringify(roles))
    if (url.includes("/api/operations")) return new Response(JSON.stringify([sampleOperation]))
    if (url.endsWith("/api/users") && init?.method === "POST") {
      const body = JSON.parse(String(init.body))
      expect(body.role_id).toBe(1)
      expect(body.qualification_level).toBeUndefined()
      return new Response(JSON.stringify({ ...executorPerson, role_id: 1, role_name: "Адмін" }), {
        status: 201,
      })
    }
    if (init?.method === "PUT") throw new Error("операції не записують")
    if (url.endsWith("/api/users")) return new Response(JSON.stringify([admin]))
    return new Response("[]")
  })

  render(<App />)
  await enterAsAdmin(user)
  await user.click((await screen.findAllByRole("link", { name: "Люди" }))[0])
  await user.click(await screen.findByRole("button", { name: "Додати людину" }))
  expect(await screen.findByRole("combobox", { name: "Операції" })).toBeInTheDocument()
  expect(screen.getByRole("combobox", { name: "Рівень кваліфікації" })).toBeInTheDocument()
  await user.click(screen.getByRole("combobox", { name: "Роль" }))
  await user.click(await screen.findByRole("option", { name: "Адмін" }))
  expect(screen.queryByRole("combobox", { name: "Операції" })).not.toBeInTheDocument()
  expect(screen.queryByRole("combobox", { name: "Рівень кваліфікації" })).not.toBeInTheDocument()
  await user.type(screen.getByLabelText("Прізвище"), "Коваленко")
  fireEvent.change(screen.getByLabelText("Телефон"), { target: { value: "+380501112233" } })
  await user.click(screen.getByRole("button", { name: "Зареєструвати" }))
  expect(await screen.findByRole("row", { name: /Коваленко/ })).toBeInTheDocument()
})

test("admin replaces an executor's operations from the person form", async () => {
  const user = userEvent.setup()
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = String(input)
    if (url.endsWith("/api/auth/login")) {
      return new Response(JSON.stringify({ token: "token", user: admin, pages: adminPages }))
    }
    if (url.endsWith("/api/roles")) return new Response(JSON.stringify(roles))
    if (url.includes("/api/operations") && !url.includes("/users/")) {
      return new Response(JSON.stringify([sampleOperation]))
    }
    if (url.endsWith("/api/users/2/operations") && init?.method === "PUT") {
      expect(JSON.parse(String(init.body))).toEqual([{ operation_id: 2 }])
      return new Response("[]")
    }
    if (url.endsWith("/api/users/2/operations")) {
      return new Response(JSON.stringify([{ operation_id: 2, code: "002", name: "Балансування" }]))
    }
    if (init?.method === "PATCH") {
      const body = JSON.parse(String(init.body))
      expect(body.qualification_level).toBe(4)
      return new Response(JSON.stringify({ ...executorPerson, qualification_level: 4 }))
    }
    if (url.endsWith("/api/users")) return new Response(JSON.stringify([executorPerson, admin]))
    return new Response("[]")
  })

  render(<App />)
  await enterAsAdmin(user)
  await user.click((await screen.findAllByRole("link", { name: "Люди" }))[0])
  await user.click(await screen.findByRole("button", { name: "Редагувати Коваленко Іван" }))
  const dialog = await screen.findByRole("dialog")
  expect(
    await within(dialog).findByRole("button", { name: "Прибрати Балансування" }),
  ).toBeInTheDocument()
  expect(
    within(dialog).queryByRole("combobox", { name: "Рівень Балансування" }),
  ).not.toBeInTheDocument()
  await user.click(within(dialog).getByRole("combobox", { name: "Рівень кваліфікації" }))
  await user.click(await screen.findByRole("option", { name: "4" }))
  await user.click(within(dialog).getByRole("button", { name: "Зберегти" }))
  expect(
    await screen.findByRole("button", { name: "Редагувати Коваленко Іван" }),
  ).toBeInTheDocument()
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument()
})

test("manager edits executor operations and cannot register a person", async () => {
  const user = userEvent.setup()
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = String(input)
    if (url.endsWith("/api/auth/login")) {
      return new Response(
        JSON.stringify({
          token: "token",
          user: { ...admin, role_name: "Начальник цеху" },
          pages: managerPages,
        }),
      )
    }
    if (url.endsWith("/api/roles")) return new Response(JSON.stringify(roles))
    if (url.includes("/api/operations") && !url.includes("/users/")) {
      return new Response(JSON.stringify([sampleOperation]))
    }
    if (url.endsWith("/api/users/2/operations") && init?.method === "PUT") {
      expect(JSON.parse(String(init.body))).toEqual([{ operation_id: 2 }])
      return new Response("[]")
    }
    if (url.endsWith("/api/users/2/operations")) {
      return new Response(JSON.stringify([{ operation_id: 2, code: "002", name: "Балансування" }]))
    }
    if (init?.method === "PATCH") {
      const body = JSON.parse(String(init.body))
      expect(body.qualification_level).toBe(2)
      return new Response(JSON.stringify(executorPerson))
    }
    if (url.endsWith("/api/users")) return new Response(JSON.stringify([executorPerson]))
    return new Response("[]")
  })

  render(<App />)
  await enterAsAdmin(user)
  await user.click((await screen.findAllByRole("link", { name: "Люди" }))[0])
  expect(screen.queryByRole("button", { name: "Додати людину" })).not.toBeInTheDocument()
  await user.click(await screen.findByRole("button", { name: "Редагувати Коваленко Іван" }))
  const dialog = await screen.findByRole("dialog")
  expect(
    await within(dialog).findByRole("button", { name: "Прибрати Балансування" }),
  ).toBeInTheDocument()
  await user.click(within(dialog).getByRole("button", { name: "Зберегти" }))
  await waitFor(() => {
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument()
  })
})

test("manager sees an assigned disabled operation when editing a person", async () => {
  const user = userEvent.setup()
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = String(input)
    if (url.endsWith("/api/auth/login")) {
      return new Response(
        JSON.stringify({
          token: "token",
          user: { ...admin, role_name: "Начальник цеху" },
          pages: managerPages,
        }),
      )
    }
    if (url.endsWith("/api/roles")) return new Response(JSON.stringify(roles))
    if (url.includes("/api/operations") && !url.includes("/users/")) {
      return new Response(JSON.stringify([sampleOperation]))
    }
    if (url.endsWith("/api/users/2/operations") && init?.method === "PUT") {
      expect(JSON.parse(String(init.body))).toEqual([{ operation_id: 9 }])
      return new Response(JSON.stringify([{ operation_id: 9, code: "039", name: "Крышка" }]))
    }
    if (url.endsWith("/api/users/2/operations")) {
      return new Response(JSON.stringify([{ operation_id: 9, code: "039", name: "Крышка" }]))
    }
    if (init?.method === "PATCH") {
      return new Response(JSON.stringify(executorPerson))
    }
    if (url.endsWith("/api/users")) return new Response(JSON.stringify([executorPerson]))
    return new Response("[]")
  })

  render(<App />)
  await enterAsAdmin(user)
  await user.click((await screen.findAllByRole("link", { name: "Люди" }))[0])
  await user.click(await screen.findByRole("button", { name: "Редагувати Коваленко Іван" }))
  const dialog = await screen.findByRole("dialog")
  expect(await within(dialog).findByRole("button", { name: "Прибрати Крышка" })).toBeInTheDocument()
  expect(within(dialog).getByText("039 Крышка · вимкнена")).toBeInTheDocument()
  await user.click(within(dialog).getByRole("button", { name: "Зберегти" }))
  await waitFor(() => {
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument()
  })
})

test("editing a person shows an error when the operations catalog fails", async () => {
  const user = userEvent.setup()
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    const url = String(input)
    if (url.endsWith("/api/auth/login")) {
      return new Response(JSON.stringify({ token: "token", user: admin, pages: adminPages }))
    }
    if (url.endsWith("/api/roles")) return new Response(JSON.stringify(roles))
    if (url.includes("/api/operations") && !url.includes("/users/")) {
      return new Response(JSON.stringify({ detail: "Немає доступу." }), { status: 403 })
    }
    if (url.endsWith("/api/users/2/operations")) {
      return new Response(
        JSON.stringify([{ operation_id: 2, code: "002", name: "Балансування", is_active: true }]),
      )
    }
    if (url.endsWith("/api/users")) return new Response(JSON.stringify([executorPerson]))
    return new Response("[]")
  })

  render(<App />)
  await enterAsAdmin(user)
  await user.click((await screen.findAllByRole("link", { name: "Люди" }))[0])
  await user.click(await screen.findByRole("button", { name: "Редагувати Коваленко Іван" }))
  const dialog = await screen.findByRole("dialog")
  expect(await within(dialog).findByRole("alert")).toHaveTextContent("Немає доступу.")
  expect(
    within(dialog).queryByRole("button", { name: "Прибрати Балансування" }),
  ).not.toBeInTheDocument()
  expect(within(dialog).queryByText(/вимкнена/)).not.toBeInTheDocument()
})

test("changing an executor to another role keeps operations in place", async () => {
  const user = userEvent.setup()
  const calls: string[] = []
  let current = { ...executorPerson }
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = String(input)
    if (url.endsWith("/api/auth/login")) {
      return new Response(JSON.stringify({ token: "token", user: admin, pages: adminPages }))
    }
    if (url.endsWith("/api/roles")) return new Response(JSON.stringify(roles))
    if (url.includes("/api/operations") && !url.includes("/users/")) {
      return new Response(JSON.stringify([sampleOperation]))
    }
    if (url.endsWith("/api/users/2/operations") && init?.method === "PUT") {
      throw new Error("операції не очищають при зміні ролі")
    }
    if (init?.method === "PATCH") {
      calls.push("patch")
      const body = JSON.parse(String(init.body)) as { role_id?: number }
      const role = roles.find((item) => item.id === body.role_id)
      current = {
        ...current,
        role_id: body.role_id ?? current.role_id,
        role_name: role?.name ?? current.role_name,
        qualification_level: current.qualification_level,
      }
      return new Response(JSON.stringify(current))
    }
    if (url.endsWith("/api/users")) return new Response(JSON.stringify([current, admin]))
    return new Response("[]")
  })

  render(<App />)
  await enterAsAdmin(user)
  await user.click((await screen.findAllByRole("link", { name: "Люди" }))[0])
  await user.click(await screen.findByRole("row", { name: /Коваленко/ }))
  const card = await screen.findByRole("dialog")
  await user.click(within(card).getByRole("combobox", { name: "Роль" }))
  await user.click(await screen.findByRole("option", { name: "Технолог" }))

  await user.click(within(card).getByRole("button", { name: "Зберегти" }))

  await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument())
  expect(
    within(screen.getByRole("row", { name: /Коваленко/ })).getByText("Технолог"),
  ).toBeInTheDocument()
  expect(calls).toEqual(["patch"])
})

test("admin opens person history dialog", async () => {
  const user = userEvent.setup()
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    const url = String(input)
    if (url.endsWith("/api/auth/login")) {
      return new Response(JSON.stringify({ token: "token", user: admin, pages: adminPages }))
    }
    if (url.endsWith("/api/roles")) return new Response(JSON.stringify(roles))
    if (url.endsWith("/api/users/2/history")) {
      return new Response(
        JSON.stringify([
          {
            id: 3,
            created_at: "2026-12-17T12:00:00+00:00",
            actor_id: 1,
            actor_name: "Тест Адмін",
            entity_type: "user",
            entity_id: 2,
            action: "updated",
            field: "role_id",
            old_value: "executor",
            new_value: "manager",
          },
          {
            id: 1,
            created_at: "2026-12-17T10:00:00+00:00",
            actor_id: 1,
            actor_name: "Тест Адмін",
            entity_type: "user",
            entity_id: 2,
            action: "created",
            field: "",
            old_value: null,
            new_value: null,
          },
        ]),
      )
    }
    if (url.endsWith("/api/users")) return new Response(JSON.stringify([executorPerson, admin]))
    return new Response("[]")
  })

  render(<App />)
  await enterAsAdmin(user)
  await user.click((await screen.findAllByRole("link", { name: "Люди" }))[0])
  await user.click(await screen.findByRole("button", { name: "Історія Коваленко Іван" }))

  const dialog = await screen.findByRole("dialog")
  expect(within(dialog).getByRole("heading", { name: "Коваленко Іван" })).toBeInTheDocument()
  expect(await within(dialog).findByText("Роль: Виконавець → Начальник цеху")).toBeInTheDocument()
  expect(within(dialog).getByText("Створено")).toBeInTheDocument()
  expect(within(dialog).getAllByText(/Тест Адмін/).length).toBeGreaterThan(0)
})

test("history dialog keeps the later person's response", async () => {
  const user = userEvent.setup()
  const other = {
    ...admin,
    id: 3,
    surname: "Петренко",
    name: "Олег",
    employee_code: "000003",
  }
  let releaseFirst: (() => void) | undefined
  const firstHistory = new Promise<void>((resolve) => {
    releaseFirst = resolve
  })
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = String(input)
    if (url.endsWith("/api/auth/login")) {
      return new Response(JSON.stringify({ token: "token", user: admin, pages: adminPages }))
    }
    if (url.endsWith("/api/roles")) return new Response(JSON.stringify(roles))
    if (url.endsWith("/api/users/2/history")) {
      await firstHistory
      if (init?.signal?.aborted) throw new DOMException("Aborted", "AbortError")
      return new Response(
        JSON.stringify([
          {
            id: 10,
            created_at: "2026-12-17T12:00:00+00:00",
            actor_id: 1,
            actor_name: "Тест Адмін",
            entity_type: "user",
            entity_id: 2,
            action: "updated",
            field: "status",
            old_value: "active",
            new_value: "disabled",
          },
        ]),
      )
    }
    if (url.endsWith("/api/users/3/history")) {
      return new Response(
        JSON.stringify([
          {
            id: 11,
            created_at: "2026-12-17T13:00:00+00:00",
            actor_id: 1,
            actor_name: "Тест Адмін",
            entity_type: "user",
            entity_id: 3,
            action: "created",
            field: "",
            old_value: null,
            new_value: null,
          },
        ]),
      )
    }
    if (url.endsWith("/api/users"))
      return new Response(JSON.stringify([executorPerson, other, admin]))
    return new Response("[]")
  })

  render(<App />)
  await enterAsAdmin(user)
  await user.click((await screen.findAllByRole("link", { name: "Люди" }))[0])
  await user.click(await screen.findByRole("button", { name: "Історія Коваленко Іван" }))
  expect(await screen.findByText("Завантаження…")).toBeInTheDocument()
  await user.keyboard("{Escape}")
  await waitFor(() => {
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument()
  })
  await user.click(await screen.findByRole("button", { name: "Історія Петренко Олег" }))

  const dialog = await screen.findByRole("dialog")
  expect(within(dialog).getByRole("heading", { name: "Петренко Олег" })).toBeInTheDocument()
  expect(await within(dialog).findByText("Створено")).toBeInTheDocument()
  releaseFirst?.()
  await waitFor(() => {
    expect(within(dialog).queryByText("Стан: Активний → Вимкнений")).not.toBeInTheDocument()
  })
  expect(within(dialog).getByRole("heading", { name: "Петренко Олег" })).toBeInTheDocument()
  expect(within(dialog).getByText("Створено")).toBeInTheDocument()
})

test("manager home links to people and keeps later modules closed", async () => {
  const user = userEvent.setup()
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    const url = String(input)
    if (url.endsWith("/api/auth/login")) {
      return new Response(
        JSON.stringify({
          token: "token",
          user: { ...admin, role_name: "Начальник цеху" },
          pages: managerPages,
        }),
      )
    }
    if (url.endsWith("/api/roles")) return new Response(JSON.stringify(roles))
    if (url.endsWith("/api/users")) {
      return new Response(
        JSON.stringify([
          {
            id: 4,
            surname: "Коваленко",
            name: "Іван",
            phone: "+380501112233",
            employee_code: "000001",
            role_id: 4,
            role_name: "Виконавець",
            status: "active",
            absence: "none",
          },
        ]),
      )
    }
    return new Response("[]")
  })

  render(<App />)
  await enterAsAdmin(user)

  expect(await screen.findByRole("heading", { name: "Начальник цеху" })).toBeInTheDocument()
  expect(screen.getByText("Звіти")).toBeInTheDocument()
  expect(screen.getAllByRole("link", { name: "Завдання" }).length).toBeGreaterThan(0)
  expect(screen.getAllByText("Ще не підключено.").length).toBeGreaterThan(0)

  await user.click(screen.getAllByRole("link", { name: "Люди" })[0])

  expect(
    await screen.findByRole("button", { name: "Редагувати Коваленко Іван" }),
  ).toBeInTheDocument()
  expect(screen.queryByRole("button", { name: "Додати людину" })).not.toBeInTheDocument()
  expect(screen.queryByRole("button", { name: "Видалити Коваленко Іван" })).not.toBeInTheDocument()
})

test("technologist sees parts link and process placeholder", async () => {
  const user = userEvent.setup()
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    const url = String(input)
    if (url.endsWith("/api/auth/login")) {
      return new Response(
        JSON.stringify({
          token: "token",
          user: { ...admin, role_name: "Технолог" },
          pages: [
            { id: "technologist", path: "/technologist", title: "Технолог", routes: [] },
            partsPage,
            importPage,
          ],
        }),
      )
    }
    if (url.includes("/api/parts")) {
      return new Response(JSON.stringify({ items: [], total: 0, limit: 50, offset: 0 }))
    }
    if (url.includes("/api/operations")) return new Response("[]")
    return new Response("[]")
  })

  render(<App />)
  await enterAsAdmin(user)

  expect(await screen.findByRole("heading", { name: "Технолог" })).toBeInTheDocument()
  expect(screen.getAllByRole("link", { name: "Деталі" }).length).toBeGreaterThan(0)
  expect(screen.queryByRole("link", { name: "Огляд" })).not.toBeInTheDocument()
  expect(screen.getByText("Техпроцеси")).toBeInTheDocument()
  expect(screen.getAllByText("Ще не підключено.")).toHaveLength(1)
  expect(screen.queryByRole("button", { name: "Зареєструвати" })).not.toBeInTheDocument()

  await user.click(screen.getAllByRole("link", { name: "Деталі" })[0])
  expect(await screen.findByRole("heading", { name: "Деталі" })).toBeInTheDocument()
  expect(screen.getByRole("button", { name: "Додати" })).toBeInTheDocument()
})

test("executor sees only the work and no catalog buttons", async () => {
  const user = userEvent.setup()
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    const url = String(input)
    if (url.endsWith("/api/auth/login")) {
      return new Response(
        JSON.stringify({
          token: "token",
          user: { ...admin, role_name: "Виконавець", qualification_level: 3 },
          pages: [
            {
              id: "executor",
              path: "/executor",
              title: "Виконавець",
              routes: [
                "user_operations.mine",
                "order_steps.mine",
                "order_steps.start",
                "order_steps.finish_own",
              ],
            },
          ],
        }),
      )
    }
    if (url.endsWith("/api/me/operations")) {
      return new Response(
        JSON.stringify([{ operation_id: 2, code: "002", name: "Балансування", is_active: true }]),
      )
    }
    if (url.endsWith("/api/me/queue")) return new Response(JSON.stringify(performerQueue([])))
    return new Response("[]")
  })

  render(<App />)
  await enterAsAdmin(user)

  expect(await screen.findByRole("heading", { name: "Виконавець" })).toBeInTheDocument()
  // Що людина вміє й рівень кваліфікації на її сторінці не показуємо.
  expect(screen.queryByText("Мої операції")).not.toBeInTheDocument()
  expect(screen.queryByText(/Рівень кваліфікації/)).not.toBeInTheDocument()
  expect(screen.getByText("Мої завдання")).toBeInTheDocument()
  expect(await screen.findByText("Завдань немає.")).toBeInTheDocument()
  expect(screen.queryByText("Сканування")).not.toBeInTheDocument()
  expect(screen.queryByRole("button", { name: "Додати" })).not.toBeInTheDocument()
  expect(screen.queryByRole("button", { name: "Редагувати" })).not.toBeInTheDocument()
  expect(screen.queryByRole("button", { name: "Видалити" })).not.toBeInTheDocument()
})

test("admin creates a part and opens history", async () => {
  const user = userEvent.setup()
  let parts: Array<{
    id: number
    code: string
    name: string
    description: string
    is_active: boolean
    route_step_count: number
    max_complexity: number | null
    created_at: string
    updated_at: string
  }> = []
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = String(input)
    if (url.endsWith("/api/auth/login")) {
      return new Response(JSON.stringify({ token: "token", user: admin, pages: adminPages }))
    }
    if (url.includes("/api/parts") && init?.method === "POST") {
      const body = JSON.parse(String(init.body)) as {
        code: string
        name: string
        description?: string
      }
      const created = {
        id: 1,
        code: body.code,
        name: body.name,
        description: body.description ?? "",
        is_active: true,
        route_step_count: 0,
        max_complexity: null,
        created_at: "2026-03-18T10:00:00Z",
        updated_at: "2026-03-18T10:00:00Z",
      }
      parts = [created]
      return new Response(JSON.stringify(created), { status: 201 })
    }
    if (url.match(/\/api\/parts\/\d+\/history/)) {
      return new Response(
        JSON.stringify([
          {
            id: 1,
            created_at: "2026-03-18T10:00:00Z",
            actor_id: 1,
            actor_name: "Тест Адмін",
            entity_type: "part",
            entity_id: 1,
            action: "created",
            field: "",
            old_value: null,
            new_value: null,
          },
        ]),
      )
    }
    if (url.match(/\/api\/parts\/\d+\/route/)) return new Response("[]")
    if (url.includes("/api/parts")) {
      return new Response(
        JSON.stringify({ items: parts, total: parts.length, limit: 50, offset: 0 }),
      )
    }
    if (url.includes("/api/operations")) return new Response(JSON.stringify([sampleOperation]))
    return new Response("[]")
  })

  render(<App />)
  await enterAsAdmin(user)
  await user.click(screen.getAllByRole("link", { name: "Деталі" })[0])
  expect(await screen.findByRole("heading", { name: "Деталі" })).toBeInTheDocument()
  await user.click(screen.getByRole("button", { name: "Додати" }))
  expect(await screen.findByRole("heading", { name: "Нова деталь" })).toBeInTheDocument()
  expect(screen.getByRole("img", { name: "Схема деталі без назви" })).toBeInTheDocument()
  await user.type(screen.getByLabelText("Код"), "164-00-00-04")
  await user.type(screen.getByLabelText("Назва"), "Болт")
  expect(screen.getByRole("img", { name: "Схема деталі Болт" })).toBeInTheDocument()
  await user.click(screen.getByRole("button", { name: "Зберегти" }))
  expect(await screen.findByRole("heading", { name: "Маршрут деталі" })).toBeInTheDocument()
  expect(screen.getByText("164-00-00-04 — Болт")).toBeInTheDocument()
  expect(screen.getAllByText(/Операцій: 0/).length).toBeGreaterThan(0)
  expect(screen.getByText(/Складність: не вказано/)).toBeInTheDocument()
  await user.click(screen.getByRole("button", { name: "Закрити" }))
  expect(screen.queryByRole("heading", { name: "Маршрут деталі" })).not.toBeInTheDocument()

  await user.click(screen.getByRole("button", { name: "Дії 164-00-00-04" }))
  await user.click(screen.getByRole("menuitem", { name: "Історія" }))
  expect(await screen.findByText("Історія 164-00-00-04")).toBeInTheDocument()
  expect(screen.getByText("Створено")).toBeInTheDocument()
})

test("admin opens a part route as labeled step cards", async () => {
  const user = userEvent.setup()
  const part = {
    id: 7,
    code: "164-00-03-01",
    name: "Вал",
    description: "",
    is_active: true,
    route_step_count: 2,
    max_complexity: 2,
    created_at: "2026-03-18T10:00:00Z",
    updated_at: "2026-03-18T10:00:00Z",
  }
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    const url = String(input)
    if (url.endsWith("/api/auth/login")) {
      return new Response(JSON.stringify({ token: "token", user: admin, pages: adminPages }))
    }
    if (url.match(/\/api\/parts\/7\/route/)) {
      return new Response(
        JSON.stringify([
          {
            id: 1,
            step_no: 1,
            operation_id: 2,
            operation_code: "002",
            operation_name: "Балансування",
            norm_minutes: "0.5000",
            complexity: null,
          },
          {
            id: 2,
            step_no: 2,
            operation_id: 2,
            operation_code: "002",
            operation_name: "Балансування",
            norm_minutes: "5.3000",
            complexity: 2,
          },
        ]),
      )
    }
    if (url.includes("/api/parts")) {
      return new Response(JSON.stringify({ items: [part], total: 1, limit: 50, offset: 0 }))
    }
    if (url.includes("/api/operations")) return new Response(JSON.stringify([sampleOperation]))
    return new Response("[]")
  })

  render(<App />)
  await enterAsAdmin(user)
  await user.click(screen.getAllByRole("link", { name: "Деталі" })[0])
  expect(await screen.findByRole("heading", { name: "Деталі" })).toBeInTheDocument()
  expect(await screen.findByRole("cell", { name: "164-00-03-01" })).toBeInTheDocument()
  const row = screen.getByRole("cell", { name: "164-00-03-01" }).closest("tr")
  expect(row).not.toBeNull()
  row!.focus()
  await user.keyboard("{Enter}")
  expect(await screen.findByRole("heading", { name: "Маршрут деталі" })).toBeInTheDocument()
  expect(screen.getByText("164-00-03-01 — Вал")).toBeInTheDocument()
  expect(screen.getByRole("img", { name: "Схема деталі Вал" })).toBeInTheDocument()
  expect(screen.getAllByText("Балансування")).toHaveLength(2)
  expect(screen.getByText("Норма: 0.5 хв")).toBeInTheDocument()
  expect(screen.getByText("Норма: 5.3 хв")).toBeInTheDocument()
  expect(screen.getByText("Складність: 2")).toBeInTheDocument()
  expect(screen.queryByRole("button", { name: "Прибрати" })).not.toBeInTheDocument()
  expect(screen.queryByRole("button", { name: "Зберегти маршрут" })).not.toBeInTheDocument()
  await user.click(screen.getByRole("button", { name: "Редагувати маршрут" }))
  expect(screen.getByLabelText("Операція 1")).toBeInTheDocument()
  expect(screen.getByLabelText("Операція 2")).toBeInTheDocument()
  expect(screen.getByLabelText("Норма операції 1")).toHaveValue("0.5")
  expect(screen.getByLabelText("Норма операції 2")).toHaveValue("5.3")
  expect(screen.getByLabelText("Складність операції 2")).toBeInTheDocument()
  expect(screen.getAllByRole("button", { name: "Прибрати" })).toHaveLength(2)
  expect(screen.getByRole("button", { name: "Зберегти маршрут" })).toBeInTheDocument()
  await user.click(screen.getByRole("button", { name: "Скасувати" }))
  expect(screen.queryByRole("button", { name: "Прибрати" })).not.toBeInTheDocument()
  expect(screen.getByRole("button", { name: "Редагувати маршрут" })).toBeInTheDocument()
})

test("admin sees a route load error instead of an empty route", async () => {
  const user = userEvent.setup()
  const part = {
    id: 7,
    code: "164-00-03-01",
    name: "Вал",
    description: "",
    is_active: true,
    route_step_count: 2,
    max_complexity: 2,
    created_at: "2026-03-18T10:00:00Z",
    updated_at: "2026-03-18T10:00:00Z",
  }
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    const url = String(input)
    if (url.endsWith("/api/auth/login")) {
      return new Response(JSON.stringify({ token: "token", user: admin, pages: adminPages }))
    }
    if (url.match(/\/api\/parts\/7\/route/)) {
      return new Response(JSON.stringify({ detail: "Немає доступу." }), { status: 403 })
    }
    if (url.includes("/api/parts")) {
      return new Response(JSON.stringify({ items: [part], total: 1, limit: 50, offset: 0 }))
    }
    if (url.includes("/api/operations")) return new Response(JSON.stringify([sampleOperation]))
    return new Response("[]")
  })

  render(<App />)
  await enterAsAdmin(user)
  await user.click(screen.getAllByRole("link", { name: "Деталі" })[0])
  expect(await screen.findByRole("cell", { name: "164-00-03-01" })).toBeInTheDocument()
  const row = screen.getByRole("cell", { name: "164-00-03-01" }).closest("tr")
  expect(row).not.toBeNull()
  await user.click(row!)
  expect(await screen.findByRole("heading", { name: "Маршрут деталі" })).toBeInTheDocument()
  expect(await screen.findByText("Немає доступу.")).toBeInTheDocument()
  expect(screen.queryByText("Операцій ще немає.")).not.toBeInTheDocument()
  expect(screen.queryByRole("button", { name: "Редагувати маршрут" })).not.toBeInTheDocument()
})

test("admin sees a readable route history instead of clipped JSON", async () => {
  const user = userEvent.setup()
  const part = {
    id: 7,
    code: "164-00-03-01",
    name: "Вал",
    description: "",
    is_active: true,
    route_step_count: 2,
    max_complexity: 2,
    created_at: "2026-03-18T10:00:00Z",
    updated_at: "2026-03-18T10:00:00Z",
  }
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    const url = String(input)
    if (url.endsWith("/api/auth/login")) {
      return new Response(JSON.stringify({ token: "token", user: admin, pages: adminPages }))
    }
    if (url.match(/\/api\/parts\/7\/history/)) {
      return new Response(
        JSON.stringify([
          {
            id: 2,
            created_at: "2026-03-18T11:00:00Z",
            actor_id: 1,
            actor_name: "Тест Адмін",
            entity_type: "part",
            entity_id: 7,
            action: "updated",
            field: "route",
            old_value: "[]",
            new_value:
              '[{"step_no":1,"operation_code":"002","norm_minutes":"0.5","complexity":null},{"step_no":2',
          },
          {
            id: 3,
            created_at: "2026-03-18T10:30:00Z",
            actor_id: 1,
            actor_name: "Тест Адмін",
            entity_type: "part",
            entity_id: 7,
            action: "updated",
            field: "route",
            old_value: "[]",
            new_value:
              '[{"step_no":1,"operation_code":"002","norm_minutes":"0.5","complexity":null},{"step_no":2,"operation_code":"002","norm_minutes":"5.3","complexity":2}]',
          },
          {
            id: 1,
            created_at: "2026-03-18T10:00:00Z",
            actor_id: 1,
            actor_name: "Тест Адмін",
            entity_type: "part",
            entity_id: 7,
            action: "created",
            field: "",
            old_value: null,
            new_value: null,
          },
        ]),
      )
    }
    if (url.includes("/api/parts")) {
      return new Response(JSON.stringify({ items: [part], total: 1, limit: 50, offset: 0 }))
    }
    if (url.includes("/api/operations")) return new Response(JSON.stringify([sampleOperation]))
    return new Response("[]")
  })

  render(<App />)
  await enterAsAdmin(user)
  await user.click(screen.getAllByRole("link", { name: "Деталі" })[0])
  await user.click(await screen.findByRole("button", { name: "Дії 164-00-03-01" }))
  await user.click(screen.getByRole("menuitem", { name: "Історія" }))
  expect(await screen.findByText("Історія 164-00-03-01")).toBeInTheDocument()
  expect(screen.getByText("Маршрут: немає операцій → Маршрут змінено")).toBeInTheDocument()
  expect(
    screen.getByText("Маршрут: немає операцій → 1. 002 · 0.5 хв; 2. 002 · 5.3 хв, скл. 2"),
  ).toBeInTheDocument()
  expect(screen.queryByText(/\{"step_no"/)).not.toBeInTheDocument()
})

test("admin sees a history load error instead of an empty journal", async () => {
  const user = userEvent.setup()
  const part = {
    id: 7,
    code: "164-00-03-01",
    name: "Вал",
    description: "",
    is_active: true,
    route_step_count: 2,
    max_complexity: 2,
    created_at: "2026-03-18T10:00:00Z",
    updated_at: "2026-03-18T10:00:00Z",
  }
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    const url = String(input)
    if (url.endsWith("/api/auth/login")) {
      return new Response(JSON.stringify({ token: "token", user: admin, pages: adminPages }))
    }
    if (url.match(/\/api\/parts\/7\/history/)) {
      return new Response(JSON.stringify({ detail: "Немає доступу." }), { status: 403 })
    }
    if (url.includes("/api/parts")) {
      return new Response(JSON.stringify({ items: [part], total: 1, limit: 50, offset: 0 }))
    }
    if (url.includes("/api/operations")) return new Response(JSON.stringify([sampleOperation]))
    return new Response("[]")
  })

  render(<App />)
  await enterAsAdmin(user)
  await user.click(screen.getAllByRole("link", { name: "Деталі" })[0])
  await user.click(await screen.findByRole("button", { name: "Дії 164-00-03-01" }))
  await user.click(screen.getByRole("menuitem", { name: "Історія" }))
  expect(await screen.findByText("Історія 164-00-03-01")).toBeInTheDocument()
  expect(await screen.findByText("Немає доступу.", {}, { timeout: 4000 })).toBeInTheDocument()
  expect(screen.queryByText("Подій ще немає.")).not.toBeInTheDocument()
})

test("admin adds an operation from the catalog", async () => {
  const user = userEvent.setup()
  let operations = [sampleOperation]
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = String(input)
    if (url.endsWith("/api/auth/login")) {
      return new Response(JSON.stringify({ token: "token", user: admin, pages: adminPages }))
    }
    if (url.includes("/api/operations") && init?.method === "POST") {
      const body = JSON.parse(String(init.body))
      expect(body.name).toBe("Маркування")
      expect(body.code).toBeUndefined()
      expect(body.complexity).toBeUndefined()
      const created = {
        ...sampleOperation,
        id: 40,
        code: "115",
        name: "Маркування",
      }
      operations = [...operations, created]
      return new Response(JSON.stringify(created), { status: 201 })
    }
    if (url.includes("/api/operations")) return new Response(JSON.stringify(operations))
    return new Response("[]")
  })

  render(<App />)
  await enterAsAdmin(user)
  expect(await screen.findByText("Верстати")).toBeInTheDocument()
  expect(screen.getAllByRole("link", { name: "Деталі" }).length).toBeGreaterThan(0)

  await user.click(screen.getAllByRole("link", { name: "Операції" })[0])
  expect(await screen.findByText("Балансування")).toBeInTheDocument()
  await user.click(screen.getByRole("button", { name: "Додати" }))
  await user.type(screen.getByLabelText("Назва"), "Маркування")
  expect(screen.queryByLabelText("Код")).not.toBeInTheDocument()
  expect(screen.queryByLabelText("Складність")).not.toBeInTheDocument()
  const invalidate = vi.spyOn(queryClient, "invalidateQueries")
  await user.click(screen.getByRole("button", { name: "Зберегти" }))

  expect(await screen.findByText("Маркування")).toBeInTheDocument()
  expect(screen.getByText("115")).toBeInTheDocument()
  expect(invalidate).toHaveBeenCalledWith({ queryKey: ["accounting-history"] })
})

test("admin turns an operation off", async () => {
  const user = userEvent.setup()
  let operations = [sampleOperation]
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = String(input)
    if (url.endsWith("/api/auth/login")) {
      return new Response(JSON.stringify({ token: "token", user: admin, pages: adminPages }))
    }
    if (url.includes("/api/operations/2") && init?.method === "DELETE") {
      operations = []
      return new Response(null, { status: 204 })
    }
    if (url.includes("/api/operations")) return new Response(JSON.stringify(operations))
    return new Response("[]")
  })

  render(<App />)
  await enterAsAdmin(user)
  await user.click(
    await screen.findAllByRole("link", { name: "Операції" }).then((links) => links[0]),
  )
  await user.click(await screen.findByRole("button", { name: "Видалити Балансування" }))
  await user.click(screen.getByRole("button", { name: "Видалити" }))

  await waitFor(() => {
    expect(screen.queryByText("Балансування")).not.toBeInTheDocument()
  })
})

function executorList(
  items: Array<{
    id: number
    surname: string
    name: string
    employee_code: string
    status: "active" | "disabled"
    qualification_level: number | null
    operations: Array<{ operation_id: number; code: string; name: string; is_active?: boolean }>
  }>,
  extras: { total?: number; limit?: number; offset?: number } = {},
) {
  return {
    items,
    total: extras.total ?? items.length,
    limit: extras.limit ?? 20,
    offset: extras.offset ?? 0,
  }
}

test("admin assigns an operation", async () => {
  const user = userEvent.setup()
  let assigned: Array<{ operation_id: number; code: string; name: string }> = []
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = String(input)
    if (url.endsWith("/api/auth/login")) {
      return new Response(JSON.stringify({ token: "token", user: admin, pages: adminPages }))
    }
    if (url.includes("/api/executors")) {
      return new Response(
        JSON.stringify(
          executorList([
            {
              id: 4,
              surname: "Коваленко",
              name: "Іван",
              employee_code: "000001",
              status: "active",
              qualification_level: 4,
              operations: assigned,
            },
          ]),
        ),
      )
    }
    if (url.includes("/api/users/4/operations") && init?.method === "PUT") {
      const body = JSON.parse(String(init.body))
      expect(body).toEqual([{ operation_id: 2 }])
      assigned = [{ operation_id: 2, code: "002", name: "Балансування" }]
      return new Response(JSON.stringify(assigned))
    }
    if (url.includes("/api/users/4/operations")) return new Response(JSON.stringify(assigned))
    if (url.includes("/api/operations")) return new Response(JSON.stringify([sampleOperation]))
    return new Response("[]")
  })

  render(<App />)
  await enterAsAdmin(user)
  await user.click(
    await screen.findAllByRole("link", { name: "Виконавці" }).then((links) => links[0]),
  )
  expect(
    await screen.findByRole("columnheader", { name: "Рівень кваліфікації" }),
  ).toBeInTheDocument()
  expect(screen.getByRole("cell", { name: "4" })).toBeInTheDocument()
  expect(screen.getByText("Операцій немає.")).toBeInTheDocument()
  expect(screen.getByRole("tab", { name: "Усі" })).toBeInTheDocument()
  await user.click(await screen.findByRole("cell", { name: "Коваленко" }))
  const panel = await screen.findByRole("dialog")
  expect(within(panel).getByRole("heading", { name: "Операції виконавця" })).toBeInTheDocument()
  expect(await within(panel).findByText("Рівень кваліфікації: 4")).toBeInTheDocument()
  expect(
    within(panel).queryByRole("combobox", { name: "Рівень Балансування" }),
  ).not.toBeInTheDocument()
  await user.click(await within(panel).findByRole("combobox", { name: "Операції" }))
  await user.click(await screen.findByRole("option", { name: /Балансування/ }))
  await user.click(screen.getByRole("button", { name: "Додати вибрані" }))
  expect(
    await within(panel).findByRole("button", { name: "Прибрати Балансування" }),
  ).toBeInTheDocument()
  await user.click(within(panel).getByRole("button", { name: "Зберегти" }))

  expect(await screen.findByText("Призначення збережено.")).toBeInTheDocument()
  expect(within(panel).getByRole("button", { name: "Прибрати Балансування" })).toBeInTheDocument()
  await user.click(within(panel).getByRole("button", { name: "Закрити" }))
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument()
  expect(await screen.findByText("002 Балансування")).toBeInTheDocument()
  expect(await screen.findByRole("button", { name: "Дії Коваленко" })).toBeInTheDocument()
})

test("admin adds several operations to an executor at once", async () => {
  const user = userEvent.setup()
  const catalog = [
    sampleOperation,
    { id: 3, code: "025", name: "Зачищення", description: "", is_active: true },
    { id: 4, code: "060", name: "Розмітка", description: "", is_active: true },
  ]
  let assigned: Array<{ operation_id: number; code: string; name: string }> = []
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = String(input)
    if (url.endsWith("/api/auth/login")) {
      return new Response(JSON.stringify({ token: "token", user: admin, pages: adminPages }))
    }
    if (url.includes("/api/executors")) {
      return new Response(
        JSON.stringify(
          executorList([
            {
              id: 4,
              surname: "Коваленко",
              name: "Іван",
              employee_code: "000001",
              status: "active",
              qualification_level: 4,
              operations: assigned,
            },
          ]),
        ),
      )
    }
    if (url.includes("/api/users/4/operations") && init?.method === "PUT") {
      const body = JSON.parse(String(init.body))
      expect(body).toEqual([{ operation_id: 3 }, { operation_id: 4 }])
      assigned = [
        { operation_id: 3, code: "025", name: "Зачищення" },
        { operation_id: 4, code: "060", name: "Розмітка" },
      ]
      return new Response(JSON.stringify(assigned))
    }
    if (url.includes("/api/users/4/operations")) return new Response(JSON.stringify(assigned))
    if (url.includes("/api/operations")) return new Response(JSON.stringify(catalog))
    return new Response("[]")
  })

  render(<App />)
  await enterAsAdmin(user)
  await user.click(
    await screen.findAllByRole("link", { name: "Виконавці" }).then((links) => links[0]),
  )
  await user.click(await screen.findByRole("cell", { name: "Коваленко" }))
  const panel = await screen.findByRole("dialog")
  await user.click(await within(panel).findByRole("combobox", { name: "Операції" }))
  await user.click(await screen.findByRole("option", { name: /Зачищення/ }))
  await user.click(screen.getByRole("option", { name: /Розмітка/ }))
  expect(
    within(panel).queryByRole("button", { name: "Прибрати Зачищення" }),
  ).not.toBeInTheDocument()
  await user.click(screen.getByRole("button", { name: "Додати вибрані" }))
  expect(
    await within(panel).findByRole("button", { name: "Прибрати Зачищення" }),
  ).toBeInTheDocument()
  expect(within(panel).getByRole("button", { name: "Прибрати Розмітка" })).toBeInTheDocument()
  await user.click(within(panel).getByRole("button", { name: "Зберегти" }))
  expect((await screen.findAllByText("Призначення збережено.")).length).toBeGreaterThan(0)
  await user.click(within(panel).getByRole("button", { name: "Закрити" }))
  expect(await screen.findByText("025 Зачищення")).toBeInTheDocument()
  expect(screen.getByText("060 Розмітка")).toBeInTheDocument()
})

test("admin pastes an operation list and adds the ones that exist", async () => {
  const user = userEvent.setup()
  const catalog = [
    sampleOperation,
    { id: 3, code: "025", name: "Зачищення", description: "", is_active: true },
    { id: 4, code: "060", name: "Розмітка", description: "", is_active: true },
  ]
  let assigned: Array<{ operation_id: number; code: string; name: string }> = []
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = String(input)
    if (url.endsWith("/api/auth/login")) {
      return new Response(JSON.stringify({ token: "token", user: admin, pages: adminPages }))
    }
    if (url.includes("/api/executors")) {
      return new Response(
        JSON.stringify(
          executorList([
            {
              id: 4,
              surname: "Коваленко",
              name: "Іван",
              employee_code: "000001",
              status: "active",
              qualification_level: 4,
              operations: assigned,
            },
          ]),
        ),
      )
    }
    if (url.includes("/api/users/4/operations") && init?.method === "PUT") {
      const body = JSON.parse(String(init.body))
      expect(body).toEqual([{ operation_id: 3 }, { operation_id: 4 }])
      assigned = [
        { operation_id: 3, code: "025", name: "Зачищення" },
        { operation_id: 4, code: "060", name: "Розмітка" },
      ]
      return new Response(JSON.stringify(assigned))
    }
    if (url.includes("/api/users/4/operations")) return new Response(JSON.stringify(assigned))
    if (url.includes("/api/operations")) return new Response(JSON.stringify(catalog))
    return new Response("[]")
  })

  render(<App />)
  await enterAsAdmin(user)
  await user.click(
    await screen.findAllByRole("link", { name: "Виконавці" }).then((links) => links[0]),
  )
  await user.click(await screen.findByRole("cell", { name: "Коваленко" }))
  const panel = await screen.findByRole("dialog")
  fireEvent.change(await within(panel).findByLabelText("Список операцій"), {
    target: { value: "Зачищення, Розмітка, різьбонарізування" },
  })
  await user.click(within(panel).getByRole("button", { name: "Додати зі списку" }))
  expect(
    await within(panel).findByRole("button", { name: "Прибрати Зачищення" }),
  ).toBeInTheDocument()
  expect(within(panel).getByRole("button", { name: "Прибрати Розмітка" })).toBeInTheDocument()
  expect(within(panel).getByText("Додано 2. Не знайдено: різьбонарізування.")).toBeInTheDocument()
  await user.click(within(panel).getByRole("button", { name: "Зберегти" }))
  expect((await screen.findAllByText("Призначення збережено.")).length).toBeGreaterThan(0)
})

test("admin searches and filters executors", async () => {
  const user = userEvent.setup()
  const requests: string[] = []
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    const url = String(input)
    if (url.endsWith("/api/auth/login")) {
      return new Response(JSON.stringify({ token: "token", user: admin, pages: adminPages }))
    }
    if (url.includes("/api/operations")) return new Response(JSON.stringify([sampleOperation]))
    if (url.includes("/api/executors")) {
      requests.push(url)
      const parsed = new URL(url, "http://local.test")
      const query = parsed.searchParams.get("q") ?? ""
      const qualification = parsed.searchParams.get("qualification") ?? "all"
      const items =
        query.includes("Бойко") || qualification === "4"
          ? [
              {
                id: 5,
                surname: "Бойко",
                name: "Іван",
                employee_code: "000005",
                status: "active" as const,
                qualification_level: 4,
                operations: [],
              },
            ]
          : [
              {
                id: 4,
                surname: "Коваленко",
                name: "Іван",
                employee_code: "000004",
                status: "active" as const,
                qualification_level: 2,
                operations: [],
              },
            ]
      return new Response(JSON.stringify(executorList(items)))
    }
    return new Response("[]")
  })

  render(<App />)
  await enterAsAdmin(user)
  await user.click(
    await screen.findAllByRole("link", { name: "Виконавці" }).then((links) => links[0]),
  )
  expect(await screen.findByText("Коваленко")).toBeInTheDocument()
  await user.type(screen.getByLabelText("Пошук виконавців"), "Бойко")
  expect(await screen.findByText("Бойко")).toBeInTheDocument()
  expect(screen.queryByText("Коваленко")).not.toBeInTheDocument()
  expect(
    requests.some(
      (url) => url.includes("q=%D0%91%D0%BE%D0%B9%D0%BA%D0%BE") || url.includes("q=Бойко"),
    ),
  ).toBe(true)
  await user.clear(screen.getByLabelText("Пошук виконавців"))
  await user.click(screen.getByRole("combobox", { name: "Фільтр за рівнем кваліфікації" }))
  await user.click(await screen.findByRole("option", { name: "4" }))
  expect(await screen.findByText("Бойко")).toBeInTheDocument()
  expect(requests.some((url) => url.includes("qualification=4"))).toBe(true)
})

test("admin selects all visible operations in the combobox", async () => {
  const user = userEvent.setup()
  const catalog = [
    sampleOperation,
    { id: 3, code: "025", name: "Зачищення", description: "", is_active: true },
    { id: 4, code: "060", name: "Розмітка", description: "", is_active: true },
  ]
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    const url = String(input)
    if (url.endsWith("/api/auth/login")) {
      return new Response(JSON.stringify({ token: "token", user: admin, pages: adminPages }))
    }
    if (url.includes("/api/executors")) {
      return new Response(
        JSON.stringify(
          executorList([
            {
              id: 4,
              surname: "Коваленко",
              name: "Іван",
              employee_code: "000001",
              status: "active",
              qualification_level: 4,
              operations: [],
            },
          ]),
        ),
      )
    }
    if (url.includes("/api/users/4/operations")) return new Response(JSON.stringify([]))
    if (url.includes("/api/operations")) return new Response(JSON.stringify(catalog))
    return new Response("[]")
  })

  render(<App />)
  await enterAsAdmin(user)
  await user.click(
    await screen.findAllByRole("link", { name: "Виконавці" }).then((links) => links[0]),
  )
  await user.click(await screen.findByRole("cell", { name: "Коваленко" }))
  const panel = await screen.findByRole("dialog")
  await user.click(await within(panel).findByRole("combobox", { name: "Операції" }))
  await user.click(screen.getByRole("button", { name: "Вибрати всі" }))
  await user.click(screen.getByRole("button", { name: "Додати вибрані" }))
  expect(
    await within(panel).findByRole("button", { name: "Прибрати Балансування" }),
  ).toBeInTheDocument()
  expect(within(panel).getByRole("button", { name: "Прибрати Зачищення" })).toBeInTheDocument()
  expect(within(panel).getByRole("button", { name: "Прибрати Розмітка" })).toBeInTheDocument()
})

test("admin pages through many executors", async () => {
  const user = userEvent.setup()
  const people = Array.from({ length: 21 }, (_, index) => ({
    id: index + 1,
    surname: `Виконавець ${String(index + 1).padStart(2, "0")}`,
    name: "",
    employee_code: String(index + 1).padStart(6, "0"),
    status: "active" as const,
    qualification_level: 1,
    operations: [] as Array<{ operation_id: number; code: string; name: string }>,
  }))
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    const url = String(input)
    if (url.endsWith("/api/auth/login")) {
      return new Response(JSON.stringify({ token: "token", user: admin, pages: adminPages }))
    }
    if (url.includes("/api/executors")) {
      const parsed = new URL(url, "http://local.test")
      const offset = Number(parsed.searchParams.get("offset") ?? "0")
      const limit = Number(parsed.searchParams.get("limit") ?? "20")
      return new Response(
        JSON.stringify(
          executorList(people.slice(offset, offset + limit), {
            total: people.length,
            limit,
            offset,
          }),
        ),
      )
    }
    return new Response("[]")
  })

  render(<App />)
  await enterAsAdmin(user)
  await user.click(
    await screen.findAllByRole("link", { name: "Виконавці" }).then((links) => links[0]),
  )
  expect(await screen.findByText("Виконавець 01")).toBeInTheDocument()
  expect(screen.queryByText("Виконавець 21")).not.toBeInTheDocument()
  expect(screen.getByText("Сторінка 1 з 2")).toBeInTheDocument()
  await user.click(screen.getByRole("link", { name: "На наступну сторінку" }))
  expect(await screen.findByText("Виконавець 21")).toBeInTheDocument()
  expect(screen.queryByText("Виконавець 01")).not.toBeInTheDocument()
  expect(screen.getByText("Сторінка 2 з 2")).toBeInTheDocument()
})

test("admin assignments without operations returns to the previous page after saving the last row", async () => {
  const user = userEvent.setup({ delay: null })
  let people = Array.from({ length: 21 }, (_, index) => ({
    id: index + 1,
    surname: `Виконавець ${String(index + 1).padStart(2, "0")}`,
    name: "",
    employee_code: String(index + 1).padStart(6, "0"),
    status: "active" as const,
    qualification_level: 1,
    operations: [] as Array<{ operation_id: number; code: string; name: string }>,
  }))
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = String(input)
    if (url.endsWith("/api/auth/login")) {
      return new Response(JSON.stringify({ token: "token", user: admin, pages: adminPages }))
    }
    if (url.includes("/api/users/21/operations") && init?.method === "PUT") {
      people = people.map((person) =>
        person.id === 21
          ? {
              ...person,
              operations: [{ operation_id: 2, code: "002", name: "Балансування" }],
            }
          : person,
      )
      return new Response(
        JSON.stringify(people.find((person) => person.id === 21)?.operations ?? []),
      )
    }
    if (url.includes("/api/users/21/operations")) {
      return new Response(
        JSON.stringify(people.find((person) => person.id === 21)?.operations ?? []),
      )
    }
    if (url.includes("/api/executors")) {
      const parsed = new URL(url, "http://local.test")
      const offset = Number(parsed.searchParams.get("offset") ?? "0")
      const limit = Number(parsed.searchParams.get("limit") ?? "20")
      const operations = parsed.searchParams.get("operations") ?? "all"
      const visible =
        operations === "none" ? people.filter((person) => person.operations.length === 0) : people
      return new Response(
        JSON.stringify(
          executorList(visible.slice(offset, offset + limit), {
            total: visible.length,
            limit,
            offset,
          }),
        ),
      )
    }
    if (url.includes("/api/operations")) return new Response(JSON.stringify([sampleOperation]))
    return new Response("[]")
  })

  render(<App />)
  await enterAsAdmin(user)
  await user.click(
    await screen.findAllByRole("link", { name: "Виконавці" }).then((links) => links[0]),
  )
  await user.click(await screen.findByRole("tab", { name: "Без операцій" }))
  expect(await screen.findByText("Виконавець 01")).toBeInTheDocument()
  expect(screen.getByText("Сторінка 1 з 2")).toBeInTheDocument()
  await user.click(screen.getByRole("link", { name: "На наступну сторінку" }))
  expect(await screen.findByText("Виконавець 21")).toBeInTheDocument()
  expect(screen.getByText("Сторінка 2 з 2")).toBeInTheDocument()

  await user.click(screen.getByRole("cell", { name: "Виконавець 21" }))
  const panel = await screen.findByRole("dialog")
  await user.click(await within(panel).findByRole("combobox", { name: "Операції" }))
  await user.click(await screen.findByRole("option", { name: /Балансування/ }))
  await user.click(screen.getByRole("button", { name: "Додати вибрані" }))
  await user.click(within(panel).getByRole("button", { name: "Зберегти" }))
  expect((await screen.findAllByText("Призначення збережено.")).length).toBeGreaterThan(0)
  await user.click(within(panel).getByRole("button", { name: "Закрити" }))
  expect(await screen.findByText("Виконавець 01")).toBeInTheDocument()
  expect(screen.queryByText("Виконавець 21")).not.toBeInTheDocument()
  expect(screen.queryByText("Сторінка 2 з 2")).not.toBeInTheDocument()
})

test("admin paste of already assigned operations says nothing new was added", async () => {
  const user = userEvent.setup()
  const catalog = [
    sampleOperation,
    { id: 3, code: "025", name: "Зачищення", description: "", is_active: true },
  ]
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    const url = String(input)
    if (url.endsWith("/api/auth/login")) {
      return new Response(JSON.stringify({ token: "token", user: admin, pages: adminPages }))
    }
    if (url.includes("/api/executors")) {
      return new Response(
        JSON.stringify(
          executorList([
            {
              id: 4,
              surname: "Коваленко",
              name: "Іван",
              employee_code: "000001",
              status: "active",
              qualification_level: 4,
              operations: [{ operation_id: 3, code: "025", name: "Зачищення" }],
            },
          ]),
        ),
      )
    }
    if (url.includes("/api/users/4/operations")) {
      return new Response(JSON.stringify([{ operation_id: 3, code: "025", name: "Зачищення" }]))
    }
    if (url.includes("/api/operations")) return new Response(JSON.stringify(catalog))
    return new Response("[]")
  })

  render(<App />)
  await enterAsAdmin(user)
  await user.click(
    await screen.findAllByRole("link", { name: "Виконавці" }).then((links) => links[0]),
  )
  await user.click(await screen.findByRole("cell", { name: "Коваленко" }))
  const panel = await screen.findByRole("dialog")
  fireEvent.change(await within(panel).findByLabelText("Список операцій"), {
    target: { value: "Зачищення" },
  })
  await user.click(within(panel).getByRole("button", { name: "Додати зі списку" }))
  expect(await within(panel).findByText("Нових операцій немає.")).toBeInTheDocument()
})

test("admin keeps or removes an assigned disabled operation", async () => {
  const user = userEvent.setup()
  let assigned = [{ operation_id: 9, code: "039", name: "Крышка", is_active: false }]
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = String(input)
    if (url.endsWith("/api/auth/login")) {
      return new Response(JSON.stringify({ token: "token", user: admin, pages: adminPages }))
    }
    if (url.includes("/api/executors")) {
      return new Response(
        JSON.stringify(
          executorList([
            {
              id: 4,
              surname: "Коваленко",
              name: "Іван",
              employee_code: "000001",
              status: "active",
              qualification_level: 4,
              operations: assigned,
            },
          ]),
        ),
      )
    }
    if (url.includes("/api/users/4/operations") && init?.method === "PUT") {
      const body = JSON.parse(String(init.body)) as Array<{ operation_id: number }>
      assigned = body.map((item) =>
        item.operation_id === 9
          ? { operation_id: 9, code: "039", name: "Крышка", is_active: false }
          : { operation_id: 2, code: "002", name: "Балансування", is_active: true },
      )
      return new Response(JSON.stringify(assigned))
    }
    if (url.includes("/api/users/4/operations")) return new Response(JSON.stringify(assigned))
    if (url.includes("/api/operations")) return new Response(JSON.stringify([sampleOperation]))
    return new Response("[]")
  })

  render(<App />)
  await enterAsAdmin(user)
  await user.click(
    await screen.findAllByRole("link", { name: "Виконавці" }).then((links) => links[0]),
  )
  expect(await screen.findByText("039 Крышка · вимкнена")).toBeInTheDocument()
  await user.click(await screen.findByRole("cell", { name: "Коваленко" }))
  const panel = await screen.findByRole("dialog")
  expect(await within(panel).findByRole("button", { name: "Прибрати Крышка" })).toBeInTheDocument()
  expect(within(panel).getByText("039 Крышка · вимкнена")).toBeInTheDocument()
  await user.click(within(panel).getByRole("combobox", { name: "Операції" }))
  expect(screen.queryByRole("option", { name: /Крышка/ })).not.toBeInTheDocument()
  await user.keyboard("{Escape}")
  await user.click(within(panel).getByRole("button", { name: "Зберегти" }))
  expect((await screen.findAllByText("Призначення збережено.")).length).toBeGreaterThan(0)
  expect(within(panel).getByRole("button", { name: "Прибрати Крышка" })).toBeInTheDocument()
  await user.click(within(panel).getByRole("button", { name: "Прибрати Крышка" }))
  await user.click(within(panel).getByRole("button", { name: "Зберегти" }))
  expect(within(panel).queryByRole("button", { name: "Прибрати Крышка" })).not.toBeInTheDocument()
})

test("admin sees an error when the operations catalog for the filter fails", async () => {
  const user = userEvent.setup()
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    const url = String(input)
    if (url.endsWith("/api/auth/login")) {
      return new Response(JSON.stringify({ token: "token", user: admin, pages: adminPages }))
    }
    if (url.includes("/api/operations") && !url.includes("/users/")) {
      return new Response(JSON.stringify({ detail: "Немає доступу." }), { status: 403 })
    }
    if (url.includes("/api/executors")) {
      return new Response(
        JSON.stringify(
          executorList([
            {
              id: 4,
              surname: "Коваленко",
              name: "Іван",
              employee_code: "000001",
              status: "active",
              qualification_level: 4,
              operations: [],
            },
          ]),
        ),
      )
    }
    return new Response("[]")
  })

  render(<App />)
  await enterAsAdmin(user)
  await user.click(
    await screen.findAllByRole("link", { name: "Виконавці" }).then((links) => links[0]),
  )
  expect(await screen.findByText("Коваленко")).toBeInTheDocument()
  // Запит повторюється через секунду, а стандартне очікування теж секунда.
  expect(
    await screen.findByText("Немає доступу.", undefined, { timeout: 3000 }),
  ).toBeInTheDocument()
})

test("executor operations row is clickable and the main row stays in tab order", async () => {
  const user = userEvent.setup()
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    const url = String(input)
    if (url.endsWith("/api/auth/login")) {
      return new Response(JSON.stringify({ token: "token", user: admin, pages: adminPages }))
    }
    if (url.includes("/api/executors")) {
      return new Response(
        JSON.stringify(
          executorList([
            {
              id: 4,
              surname: "Коваленко",
              name: "Іван",
              employee_code: "000001",
              status: "active",
              qualification_level: 4,
              operations: [],
            },
          ]),
        ),
      )
    }
    if (url.includes("/api/users/4/operations")) return new Response(JSON.stringify([]))
    if (url.includes("/api/operations")) return new Response(JSON.stringify([sampleOperation]))
    return new Response("[]")
  })

  render(<App />)
  await enterAsAdmin(user)
  await user.click(
    await screen.findAllByRole("link", { name: "Виконавці" }).then((links) => links[0]),
  )
  const extra = (await screen.findByText("Операцій немає.")).closest("tr")
  const main = screen.getByRole("cell", { name: "Коваленко" }).closest("tr")
  expect(main).toHaveAttribute("tabindex", "0")
  expect(extra).not.toHaveAttribute("tabindex")
  await user.click(screen.getByText("Операцій немає."))
  expect(await screen.findByRole("dialog")).toBeInTheDocument()
})

test("shows a left sidebar with pages and opens a page from it", async () => {
  const user = userEvent.setup()
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    const url = String(input)
    if (url.endsWith("/api/auth/login")) {
      return new Response(JSON.stringify({ token: "token", user: admin, pages: adminPages }))
    }
    if (url.endsWith("/api/roles")) return new Response(JSON.stringify(roles))
    if (url.endsWith("/api/users")) return new Response(JSON.stringify([admin]))
    if (url.includes("/api/operations")) return new Response(JSON.stringify([sampleOperation]))
    return new Response("[]")
  })

  render(<App />)
  await enterAsAdmin(user)

  const nav = await screen.findByLabelText("Меню")
  expect(nav).toBeInTheDocument()
  for (const title of ["Керування", "Люди", "Операції", "Виконавці"]) {
    expect(within(nav).getByRole("link", { name: title })).toBeInTheDocument()
  }

  await user.click(within(nav).getByRole("link", { name: "Операції" }))
  expect(await screen.findByRole("heading", { name: "Операції" })).toBeInTheDocument()
  expect(await screen.findByText("Балансування")).toBeInTheDocument()
})

test("restores the people page from the saved token", async () => {
  sessionStorage.setItem("mes-token", "token")
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    const url = String(input)
    if (url.endsWith("/api/me")) {
      return new Response(JSON.stringify({ ...admin, pages: [peoplePage] }))
    }
    if (url.endsWith("/api/roles")) return new Response(JSON.stringify(roles))
    if (url.endsWith("/api/users")) return new Response(JSON.stringify([admin]))
    return new Response("{}", { status: 404 })
  })

  render(<App />)

  expect(await screen.findByRole("button", { name: "Додати людину" })).toBeInTheDocument()
})

test("admin parts list returns to the previous page after disabling the last row", async () => {
  const user = userEvent.setup()
  let parts = Array.from({ length: 51 }, (_, index) => ({
    id: index + 1,
    code: `P-${String(index + 1).padStart(3, "0")}`,
    name: `Деталь ${index + 1}`,
    description: "",
    is_active: true,
    route_step_count: 0,
    max_complexity: null as number | null,
    created_at: "2026-03-18T10:00:00Z",
    updated_at: "2026-03-18T10:00:00Z",
  }))
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = String(input)
    if (url.endsWith("/api/auth/login")) {
      return new Response(JSON.stringify({ token: "token", user: admin, pages: adminPages }))
    }
    const disabled = url.match(/\/api\/parts\/(\d+)$/)
    if (disabled && init?.method === "DELETE") {
      const id = Number(disabled[1])
      parts = parts.filter((part) => part.id !== id)
      return new Response(null, { status: 204 })
    }
    if (url.includes("/api/parts")) {
      const parsed = new URL(url, "http://localhost")
      const offset = Number(parsed.searchParams.get("offset") ?? "0")
      const limit = Number(parsed.searchParams.get("limit") ?? "50")
      return new Response(
        JSON.stringify({
          items: parts.slice(offset, offset + limit),
          total: parts.length,
          limit,
          offset,
        }),
      )
    }
    if (url.includes("/api/operations")) return new Response(JSON.stringify([sampleOperation]))
    return new Response("[]")
  })

  render(<App />)
  await enterAsAdmin(user)
  await user.click(screen.getAllByRole("link", { name: "Деталі" })[0])
  expect(await screen.findByRole("heading", { name: "Деталі" })).toBeInTheDocument()
  expect(await screen.findByRole("cell", { name: "P-001" })).toBeInTheDocument()
  expect(screen.getByRole("navigation", { name: "Пагінація" })).toBeInTheDocument()
  expect(screen.getByRole("link", { name: "На наступну сторінку" })).toBeInTheDocument()
  await user.click(screen.getByRole("link", { name: "На наступну сторінку" }))
  expect(await screen.findByRole("cell", { name: "P-051" })).toBeInTheDocument()
  expect(screen.getByText("Сторінка 2 з 2")).toBeInTheDocument()

  await user.click(screen.getByRole("button", { name: "Дії P-051" }))
  await user.click(screen.getByRole("menuitem", { name: "Вимкнути" }))
  expect(await screen.findByRole("cell", { name: "P-001" })).toBeInTheDocument()
  expect(screen.queryByRole("cell", { name: "P-051" })).not.toBeInTheDocument()
  expect(screen.queryByText("Сторінка 2 з 2")).not.toBeInTheDocument()
  expect(screen.getByText("Показано 1–50 з 50")).toBeInTheDocument()
}, 15000)

test("admin parts without route returns to the previous page after saving the last row", async () => {
  const user = userEvent.setup({ delay: null })
  let parts = Array.from({ length: 51 }, (_, index) => ({
    id: index + 1,
    code: `N-${String(index + 1).padStart(3, "0")}`,
    name: `Без маршруту ${index + 1}`,
    description: "",
    is_active: true,
    route_step_count: 0,
    max_complexity: null as number | null,
    created_at: "2026-03-18T10:00:00Z",
    updated_at: "2026-03-18T10:00:00Z",
  }))
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = String(input)
    if (url.endsWith("/api/auth/login")) {
      return new Response(JSON.stringify({ token: "token", user: admin, pages: adminPages }))
    }
    if (url.match(/\/api\/parts\/\d+\/route/) && init?.method === "PUT") {
      parts = parts.filter((part) => part.id !== 51)
      return new Response(
        JSON.stringify([
          {
            id: 1,
            step_no: 10,
            operation_id: 2,
            operation_code: "002",
            operation_name: "Балансування",
            norm_minutes: "1",
            complexity: null,
          },
        ]),
      )
    }
    if (url.match(/\/api\/parts\/\d+\/route/)) {
      return new Response("[]")
    }
    if (url.includes("/api/parts")) {
      const parsed = new URL(url, "http://localhost")
      const offset = Number(parsed.searchParams.get("offset") ?? "0")
      const limit = Number(parsed.searchParams.get("limit") ?? "50")
      const hasRoute = parsed.searchParams.get("has_route")
      const visible =
        hasRoute === "false" ? parts.filter((part) => part.route_step_count === 0) : parts
      return new Response(
        JSON.stringify({
          items: visible.slice(offset, offset + limit),
          total: visible.length,
          limit,
          offset,
        }),
      )
    }
    if (url.includes("/api/operations")) return new Response(JSON.stringify([sampleOperation]))
    return new Response("[]")
  })

  render(<App />)
  await enterAsAdmin(user)
  await user.click(screen.getAllByRole("link", { name: "Деталі" })[0])
  expect(await screen.findByRole("heading", { name: "Деталі" })).toBeInTheDocument()
  await user.click(screen.getByRole("tab", { name: "Без маршруту" }))
  expect(await screen.findByRole("cell", { name: "N-001" })).toBeInTheDocument()
  await user.click(screen.getByRole("link", { name: "На наступну сторінку" }))
  expect(await screen.findByRole("cell", { name: "N-051" })).toBeInTheDocument()

  const row = screen.getByRole("cell", { name: "N-051" }).closest("tr")
  expect(row).not.toBeNull()
  await user.click(row!)
  expect(await screen.findByRole("heading", { name: "Маршрут деталі" })).toBeInTheDocument()
  await user.click(screen.getByRole("button", { name: "Редагувати маршрут" }))
  await user.click(screen.getByRole("button", { name: "Додати операцію" }))
  await user.click(screen.getByLabelText("Операція 1"))
  await user.click(await screen.findByRole("option", { name: "002 Балансування" }))
  await user.click(screen.getByRole("button", { name: "Зберегти маршрут" }))
  expect(await screen.findByText("Маршрут збережено.")).toBeInTheDocument()
  await user.click(screen.getByRole("button", { name: "Закрити" }))

  expect(await screen.findByRole("cell", { name: "N-001" })).toBeInTheDocument()
  expect(screen.queryByRole("cell", { name: "N-051" })).not.toBeInTheDocument()
  expect(screen.getByText("Показано 1–50 з 50")).toBeInTheDocument()
}, 15000)

test("a saved session without pages shows that none exist", async () => {
  sessionStorage.setItem("mes-token", "token")
  vi.spyOn(globalThis, "fetch").mockResolvedValue(
    new Response(JSON.stringify({ ...admin, surname: "Нова", name: "Роль" })),
  )

  render(<App />)

  expect(await screen.findByRole("heading", { name: "Нова Роль" })).toBeInTheDocument()
  expect(screen.getByText("Для цієї ролі сторінки ще немає.")).toBeInTheDocument()
})

test("a role without a page sees that none exists", async () => {
  const user = userEvent.setup()
  const person = { ...admin, surname: "Нова", name: "Роль", role_name: "Спостерігач" }
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    if (String(input).endsWith("/api/auth/login")) {
      return new Response(JSON.stringify({ token: "token", user: person, pages: [] }))
    }
    return new Response("{}", { status: 404 })
  })

  render(<App />)
  await enterAsAdmin(user)

  expect(await screen.findByRole("heading", { name: "Нова Роль" })).toBeInTheDocument()
  expect(screen.getByText("Для цієї ролі сторінки ще немає.")).toBeInTheDocument()
  expect(screen.queryByRole("button", { name: "Зареєструвати" })).not.toBeInTheDocument()
})

test("admin opens tasks with part cards and filters", async () => {
  const user = userEvent.setup()
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    const url = String(input)
    if (url.endsWith("/api/auth/login")) {
      return new Response(JSON.stringify({ token: "token", user: admin, pages: adminPages }))
    }
    if (url.includes("/api/orders")) {
      return new Response(
        JSON.stringify({
          items: [
            {
              id: 1,
              number: "Н-0001",
              part_id: 2,
              part_code: "FPN30-146-06",
              part_name: "Патрубок",
              quantity: 6,
              planned_on: "2026-12-22",
              status: "draft",
              hot: true,
              project: "2026 442R",
              material: "ст 45",
              qty_current: 6,
              qty_scrap: 0,
              qty_finished: null,
              current_step_no: null,
              current_operation: null,
              current_assignee: null,
              last_handoff_step_no: null,
              last_handoff_from: null,
              last_handoff_to: null,
              created_at: "2026-12-22T10:00:00Z",
              steps: [
                {
                  id: 11,
                  order_id: 1,
                  order_number: "Н-0001",
                  part_code: "FPN30-146-06",
                  part_name: "Патрубок",
                  step_no: 1,
                  operation_id: 1,
                  operation_code: "001",
                  operation_name: "Балансування",
                  norm_minutes: "8",
                  qty_in: null,
                  qty_good: null,
                  qty_scrap: null,
                  scrap_note: "",
                  planned_minutes: null,
                  assignee_id: null,
                  assignee_name: null,
                  status: "waiting",
                  assigned_at: null,
                  started_at: null,
                  clock_started_at: null,
                  finished_at: null,
                  broken: false,
                  spent_minutes: 0,
                },
              ],
            },
          ],
          total: 1,
          limit: 200,
          offset: 0,
        }),
      )
    }
    return new Response("[]")
  })

  render(<App />)
  await enterAsAdmin(user)
  await user.click(screen.getAllByRole("link", { name: "Завдання" })[0])

  expect(await screen.findByRole("heading", { name: "Завдання" })).toBeInTheDocument()
  expect(await screen.findByText("FPN30-146-06 Патрубок · 6 шт")).toBeInTheDocument()
  expect(screen.getByRole("button", { name: "Додати деталі" })).toBeInTheDocument()
  expect(screen.getByRole("button", { name: "Не запущені 1" })).toBeInTheDocument()
  expect(document.querySelector("header")).toHaveClass("sticky")
  expect(
    screen.getByRole("heading", { name: "Завдання" }).closest("[data-slot=tasks-toolbar]"),
  ).toHaveClass("sticky")
  expect(document.querySelector("[data-slot=sidebar-inset]")).toHaveClass("min-w-0")
})

/** Відповідь `/api/me/queue` з простого переліку операцій. */
function performerQueue(
  tasks: { id: number; status: string; broken?: boolean; started_at: string | null }[],
) {
  const rows = tasks.map((task) => ({
    ...task,
    step_id: task.id,
    project: "",
    hot: false,
    spent_minutes: 0,
    clock_started_at: task.started_at,
    started: task.started_at !== null,
    broken: task.broken ?? false,
    blocked: task.broken ? "Поломка" : null,
  }))
  const ready = rows.filter((row) => row.status === "assigned")
  return {
    now: rows.find((row) => row.status === "in_progress" && !row.broken) ?? null,
    next: ready[0] ?? null,
    later: ready.slice(1),
    blocked: rows.filter((row) => row.broken),
    hint: "",
    time_kind: "work",
    time_until: null,
  }
}

test("executor takes a step, then closes it after the work", async () => {
  const user = userEvent.setup()
  let tasks: Array<{
    id: number
    order_id: number
    order_number: string
    part_code: string
    part_name: string
    step_no: number
    operation_id: number
    operation_code: string
    operation_name: string
    norm_minutes: string
    qty_in: number
    qty_good: number | null
    qty_scrap: number | null
    scrap_note: string
    planned_minutes: string
    assignee_id: number
    assignee_name: string
    status: string
    assigned_at: string
    started_at: string | null
    finished_at: string | null
  }> = [
    {
      id: 11,
      order_id: 1,
      order_number: "Н-0001",
      part_code: "164-00-00-04",
      part_name: "Болт",
      step_no: 1,
      operation_id: 2,
      operation_code: "002",
      operation_name: "Балансування",
      norm_minutes: "10",
      qty_in: 4,
      qty_good: null,
      qty_scrap: null,
      scrap_note: "",
      planned_minutes: "40",
      assignee_id: 8,
      assignee_name: "Бахмач",
      status: "assigned",
      assigned_at: "2026-12-21T10:00:00+00:00",
      started_at: null,
      finished_at: null,
    },
  ]
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = String(input)
    if (url.endsWith("/api/auth/login")) {
      return new Response(
        JSON.stringify({
          token: "token",
          user: { ...admin, role_name: "Виконавець", qualification_level: 3 },
          pages: [
            {
              id: "executor",
              path: "/executor",
              title: "Виконавець",
              routes: [
                "user_operations.mine",
                "order_steps.mine",
                "order_steps.start",
                "order_steps.finish_own",
              ],
            },
          ],
        }),
      )
    }
    if (url.endsWith("/api/me/operations")) {
      return new Response(
        JSON.stringify([{ operation_id: 2, code: "002", name: "Балансування", is_active: true }]),
      )
    }
    if (url.endsWith("/api/me/queue")) {
      return new Response(JSON.stringify(performerQueue(tasks)))
    }
    if (url.endsWith("/api/order-steps/11/start") && init?.method === "POST") {
      tasks = [{ ...tasks[0], status: "in_progress", started_at: "2026-12-21T10:05:00+00:00" }]
      return new Response(JSON.stringify(tasks[0]))
    }
    if (url.endsWith("/api/order-steps/11/finish") && init?.method === "POST") {
      const body = JSON.parse(String(init.body))
      expect(body.qty_good).toBe(4)
      expect(body.qty_scrap).toBe(0)
      tasks = []
      return new Response(JSON.stringify({ id: 1, status: "done", steps: [] }))
    }
    return new Response("[]")
  })

  render(<App />)
  await enterAsAdmin(user)

  expect(await screen.findByText("Н-0001 · 164-00-00-04 Болт")).toBeInTheDocument()
  expect(screen.getByRole("button", { name: "Взяв" })).toHaveClass("min-h-12")
  expect(screen.getByRole("button", { name: "Взяв" })).toHaveClass("max-[481px]:h-[76px]")
  expect(screen.queryByRole("button", { name: "Зробив" })).not.toBeInTheDocument()
  const invalidate = vi.spyOn(queryClient, "invalidateQueries")
  await user.click(screen.getByRole("button", { name: "Взяв" }))
  expect(await screen.findByText("У роботі")).toBeInTheDocument()
  expect(invalidate).toHaveBeenCalledWith({ queryKey: ["accounting-all"] })
  expect(invalidate).toHaveBeenCalledWith({ queryKey: ["accounting"] })
  expect(invalidate).toHaveBeenCalledWith({ queryKey: ["accounting-history"] })
  expect(document.querySelector("p.text-\\[40px\\]")).toHaveTextContent("хв")
  expect(screen.getByRole("button", { name: "Зробив" })).toHaveClass("max-[481px]:h-[76px]")
  expect(screen.queryByRole("button", { name: "Взяв" })).not.toBeInTheDocument()
  await user.click(screen.getByRole("button", { name: "Зробив" }))
  expect(await screen.findByRole("heading", { name: "Зробив" })).toBeInTheDocument()
  await user.click(screen.getByRole("button", { name: "Зберегти" }))
  expect(await screen.findByText("Завдань немає.")).toBeInTheDocument()
})

test("executor scrap needs the same reason list as the cards", async () => {
  const user = userEvent.setup()
  let finished: { qty_good: number; qty_scrap: number; scrap_note: string } | null = null
  const task = {
    id: 11,
    order_id: 1,
    order_number: "Н-0001",
    part_code: "164-00-00-04",
    part_name: "Болт",
    step_no: 1,
    operation_id: 2,
    operation_code: "002",
    operation_name: "Балансування",
    norm_minutes: "10",
    qty_in: 4,
    qty_good: null,
    qty_scrap: null,
    scrap_note: "",
    planned_minutes: "40",
    assignee_id: 8,
    assignee_name: "Бахмач",
    status: "in_progress",
    assigned_at: "2026-12-21T10:00:00+00:00",
    started_at: "2026-12-21T10:05:00+00:00",
    finished_at: null,
  }
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = String(input)
    if (url.endsWith("/api/auth/login")) {
      return new Response(
        JSON.stringify({
          token: "token",
          user: { ...admin, role_name: "Виконавець", qualification_level: 3 },
          pages: [
            {
              id: "executor",
              path: "/executor",
              title: "Виконавець",
              routes: [
                "user_operations.mine",
                "order_steps.mine",
                "order_steps.start",
                "order_steps.finish_own",
              ],
            },
          ],
        }),
      )
    }
    if (url.endsWith("/api/me/operations")) return new Response(JSON.stringify([]))
    if (url.endsWith("/api/me/queue")) {
      return new Response(JSON.stringify(performerQueue(finished ? [] : [task])))
    }
    if (url.endsWith("/api/order-steps/11/finish") && init?.method === "POST") {
      finished = JSON.parse(String(init.body)) as {
        qty_good: number
        qty_scrap: number
        scrap_note: string
      }
      return new Response(JSON.stringify({ id: 1, status: "done", steps: [] }))
    }
    return new Response("[]")
  })

  render(<App />)
  await enterAsAdmin(user)
  await user.click(await screen.findByRole("button", { name: "Зробив" }))
  expect(await screen.findByRole("heading", { name: "Зробив" })).toBeInTheDocument()
  await user.clear(screen.getByLabelText("Придатні"))
  await user.type(screen.getByLabelText("Придатні"), "3")
  await user.clear(screen.getByLabelText("Брак"))
  await user.type(screen.getByLabelText("Брак"), "1")
  await user.click(screen.getByRole("button", { name: "Зберегти" }))
  expect(await screen.findByText("Вкажіть причину браку.")).toBeInTheDocument()
  expect(finished).toBeNull()
  await user.click(screen.getByLabelText("Причина браку"))
  await user.click(await screen.findByRole("option", { name: "Розмір" }))
  await user.click(screen.getByRole("button", { name: "Зберегти" }))
  expect(await screen.findByText("Завдань немає.")).toBeInTheDocument()
  expect(finished).toEqual({ qty_good: 3, qty_scrap: 1, scrap_note: "Розмір" })
})

test("executor cannot take a second step while one is in progress", async () => {
  const user = userEvent.setup()
  const tasks = [
    {
      id: 11,
      order_id: 1,
      order_number: "Н-0001",
      part_code: "164-00-00-04",
      part_name: "Болт",
      step_no: 1,
      operation_id: 2,
      operation_code: "002",
      operation_name: "Балансування",
      norm_minutes: "10",
      qty_in: 4,
      qty_good: null,
      qty_scrap: null,
      scrap_note: "",
      planned_minutes: "40",
      assignee_id: 8,
      assignee_name: "Прийма",
      status: "in_progress",
      assigned_at: "2026-12-21T10:00:00+00:00",
      started_at: "2026-12-21T10:05:00+00:00",
      finished_at: null,
    },
    {
      id: 12,
      order_id: 2,
      order_number: "Н-0002",
      part_code: "164-00-00-04",
      part_name: "Болт",
      step_no: 1,
      operation_id: 2,
      operation_code: "002",
      operation_name: "Балансування",
      norm_minutes: "10",
      qty_in: 3,
      qty_good: null,
      qty_scrap: null,
      scrap_note: "",
      planned_minutes: "30",
      assignee_id: 8,
      assignee_name: "Прийма",
      status: "assigned",
      assigned_at: "2026-12-21T10:00:00+00:00",
      started_at: null,
      finished_at: null,
    },
  ]
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    const url = String(input)
    if (url.endsWith("/api/auth/login")) {
      return new Response(
        JSON.stringify({
          token: "token",
          user: { ...admin, role_name: "Виконавець", qualification_level: 3 },
          pages: [
            {
              id: "executor",
              path: "/executor",
              title: "Виконавець",
              routes: [
                "user_operations.mine",
                "order_steps.mine",
                "order_steps.start",
                "order_steps.finish_own",
              ],
            },
          ],
        }),
      )
    }
    if (url.endsWith("/api/me/operations")) {
      return new Response(
        JSON.stringify([{ operation_id: 2, code: "002", name: "Балансування", is_active: true }]),
      )
    }
    if (url.endsWith("/api/me/queue")) {
      return new Response(JSON.stringify(performerQueue(tasks)))
    }
    return new Response("[]")
  })

  render(<App />)
  await enterAsAdmin(user)

  expect(await screen.findByText("Н-0001 · 164-00-00-04 Болт")).toBeInTheDocument()
  expect(screen.getByText("Н-0002 · 164-00-00-04 Болт")).toBeInTheDocument()
  expect(screen.getByRole("button", { name: "Зробив" })).toBeInTheDocument()
  expect(screen.queryByRole("button", { name: "Взяв" })).not.toBeInTheDocument()
})

test("executor sees a breakdown and cannot finish the step", async () => {
  const user = userEvent.setup()
  const task = {
    id: 11,
    order_id: 1,
    order_number: "Н-0001",
    part_code: "164-00-00-04",
    part_name: "Болт",
    step_no: 1,
    operation_id: 2,
    operation_code: "002",
    operation_name: "Балансування",
    norm_minutes: "10",
    qty_in: 4,
    qty_good: null,
    qty_scrap: null,
    scrap_note: "",
    planned_minutes: "40",
    assignee_id: 8,
    assignee_name: "Бахмач",
    status: "in_progress",
    assigned_at: "2026-12-21T10:00:00+00:00",
    started_at: "2026-12-21T10:05:00+00:00",
    finished_at: null,
    broken: true,
  }
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    const url = String(input)
    if (url.endsWith("/api/auth/login")) {
      return new Response(
        JSON.stringify({
          token: "token",
          user: { ...admin, role_name: "Виконавець", qualification_level: 3 },
          pages: [
            {
              id: "executor",
              path: "/executor",
              title: "Виконавець",
              routes: [
                "user_operations.mine",
                "order_steps.mine",
                "order_steps.start",
                "order_steps.finish_own",
              ],
            },
          ],
        }),
      )
    }
    if (url.endsWith("/api/me/operations")) {
      return new Response(
        JSON.stringify([{ operation_id: 2, code: "002", name: "Балансування", is_active: true }]),
      )
    }
    if (url.endsWith("/api/me/queue")) {
      return new Response(JSON.stringify(performerQueue([task])))
    }
    return new Response("[]")
  })

  render(<App />)
  await enterAsAdmin(user)

  expect(await screen.findByText("Н-0001 · 164-00-00-04 Болт")).toBeInTheDocument()
  expect(screen.getByText("Поломка")).toBeInTheDocument()
  expect(screen.getByRole("heading", { name: "Зупинено" })).toBeInTheDocument()
  expect(screen.queryByRole("button", { name: "Зробив" })).not.toBeInTheDocument()
})

test("admin opens accounting with filters and page controls", async () => {
  const user = userEvent.setup()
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
            surname: "Бахмач",
            name: "",
            employee_code: "000023",
            absence: "none",
            open_minutes: "0",
            capacity_minutes: 960,
            open_steps: 0,
          },
        ]),
      )
    }
    if (url.includes("/api/accounting/history")) {
      return new Response(JSON.stringify([]))
    }
    if (url.includes("/api/orders")) {
      const parsed = new URL(url, "http://local")
      const status = parsed.searchParams.get("status")
      const assignee = parsed.searchParams.get("assignee_id")
      const items =
        status === "done" || assignee === "8"
          ? []
          : [
              {
                id: 1,
                number: "Н-0001",
                part_id: 4,
                part_code: "164-00-00-04",
                part_name: "Болт",
                quantity: 40,
                planned_on: "2026-12-21",
                status: "done",
                hot: false,
                project: "Цех",
                material: "ст 45",
                qty_current: 38,
                qty_scrap: 2,
                qty_finished: 38,
                current_step_no: null,
                current_operation: null,
                current_assignee: null,
                last_handoff_step_no: null,
                last_handoff_from: null,
                last_handoff_to: null,
                created_at: "2026-12-21T08:00:00+00:00",
                steps: [
                  {
                    id: 11,
                    order_id: 1,
                    order_number: "Н-0001",
                    part_code: "164-00-00-04",
                    part_name: "Болт",
                    step_no: 1,
                    operation_id: 2,
                    operation_code: "002",
                    operation_name: "Балансування",
                    norm_minutes: "10",
                    qty_in: 40,
                    qty_good: 38,
                    qty_scrap: 2,
                    scrap_note: "Розмір",
                    planned_minutes: "400",
                    assignee_id: 8,
                    assignee_name: "Бахмач",
                    status: "done",
                    assigned_at: "2026-12-21T08:00:00+00:00",
                    started_at: "2026-12-21T08:10:00+00:00",
                    clock_started_at: null,
                    finished_at: "2026-12-21T09:10:00+00:00",
                    broken: false,
                    spent_minutes: 60,
                  },
                ],
              },
              {
                id: 2,
                number: "Н-0002",
                part_id: 4,
                part_code: "164-00-00-04",
                part_name: "Болт",
                quantity: 12,
                planned_on: "2026-12-21",
                status: "in_progress",
                hot: false,
                project: "Цех",
                material: "",
                qty_current: 12,
                qty_scrap: 0,
                qty_finished: null,
                current_step_no: 1,
                current_operation: "002 Балансування",
                current_assignee: "Бахмач",
                last_handoff_step_no: null,
                last_handoff_from: null,
                last_handoff_to: null,
                created_at: "2026-12-21T09:00:00+00:00",
                steps: [
                  {
                    id: 21,
                    order_id: 2,
                    order_number: "Н-0002",
                    part_code: "164-00-00-04",
                    part_name: "Болт",
                    step_no: 1,
                    operation_id: 2,
                    operation_code: "002",
                    operation_name: "Балансування",
                    norm_minutes: "10",
                    qty_in: 12,
                    qty_good: null,
                    qty_scrap: null,
                    scrap_note: "",
                    planned_minutes: "120",
                    assignee_id: 8,
                    assignee_name: "Бахмач",
                    status: "assigned",
                    assigned_at: "2026-12-21T09:00:00+00:00",
                    started_at: null,
                    clock_started_at: null,
                    finished_at: null,
                    broken: false,
                    spent_minutes: 0,
                  },
                ],
              },
            ]
      return new Response(
        JSON.stringify({ items, total: items.length ? 51 : 0, limit: 50, offset: 0 }),
      )
    }
    return new Response("[]")
  })

  render(<App />)
  await enterAsAdmin(user)
  await user.click(screen.getAllByRole("link", { name: "Облік" })[0])

  expect(await screen.findByRole("heading", { name: "Облік" })).toBeInTheDocument()
  expect(await screen.findByRole("tab", { name: "Зведення" })).toBeInTheDocument()
  expect(screen.getByRole("tab", { name: "Наряди" })).toBeInTheDocument()
  expect(screen.getByRole("tab", { name: "Деталі" })).toBeInTheDocument()
  expect(screen.getByRole("tab", { name: "Виконавці" })).toBeInTheDocument()
  expect(screen.getByRole("tab", { name: "Проєкти" })).toBeInTheDocument()
  expect(screen.getByRole("tab", { name: "Історія" })).toBeInTheDocument()
  expect(await screen.findByText("Готовність відкритих")).toBeInTheDocument()
  expect(screen.getAllByText("0%").length).toBeGreaterThan(0)

  await user.click(screen.getByRole("tab", { name: "Наряди" }))
  expect(await screen.findByText("Н-0001")).toBeInTheDocument()
  expect(screen.getByText("Н-0002")).toBeInTheDocument()
  const first = screen.getByText("Н-0001").closest("button")
  expect(first).toHaveTextContent("Болт")
  expect(first).toHaveTextContent("164-00-00-04")
  expect(first).toHaveTextContent("придатні 38")
  expect(first).toHaveTextContent("брак 2 шт")
  const second = screen.getByText("Н-0002").closest("button")
  expect(second).toHaveTextContent("придатні 12")
  expect(second).not.toHaveTextContent("брак")
  await user.click(screen.getByText("Н-0001"))
  const orderSheet = await screen.findByRole("dialog")
  expect(orderSheet).toHaveTextContent("Н-0001")
  expect(orderSheet).toHaveTextContent("Балансування")
  expect(orderSheet).toHaveTextContent(/1 год з .*, у нормі/)
  await user.click(screen.getByRole("button", { name: "Закрити" }))
  expect(screen.getByRole("link", { name: "На наступну сторінку" })).toBeInTheDocument()

  await user.click(screen.getByRole("combobox", { name: "Фільтр стану" }))
  await user.click(await screen.findByRole("option", { name: "Закриті" }))
  expect(await screen.findByText("Нарядів немає.")).toBeInTheDocument()
})

test("admin opens compact overview with load bars", async () => {
  const user = userEvent.setup()
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    const url = String(input)
    if (url.endsWith("/api/auth/login")) {
      return new Response(JSON.stringify({ token: "token", user: admin, pages: adminPages }))
    }
    if (url.includes("/api/parts")) {
      const parsed = new URL(url, "http://local")
      const hasRoute = parsed.searchParams.get("has_route")
      const total = hasRoute === "true" ? 8 : hasRoute === "false" ? 2 : 10
      return new Response(JSON.stringify({ items: [], total, limit: 1, offset: 0 }))
    }
    if (url.includes("/api/orders/load")) {
      return new Response(
        JSON.stringify([
          {
            id: 8,
            surname: "Бахмач",
            name: "",
            employee_code: "000023",
            absence: "none",
            open_minutes: "120",
            capacity_minutes: 960,
            open_steps: 1,
          },
          {
            id: 9,
            surname: "Коваль",
            name: "",
            employee_code: "000024",
            absence: "vacation",
            open_minutes: "0",
            capacity_minutes: 960,
            open_steps: 0,
          },
          {
            id: 10,
            surname: "Прийма",
            name: "",
            employee_code: "000003",
            absence: "none",
            open_minutes: "1100",
            capacity_minutes: 960,
            open_steps: 4,
          },
          {
            id: 11,
            surname: "Шевченко",
            name: "",
            employee_code: "000025",
            absence: "none",
            open_minutes: "0",
            capacity_minutes: 960,
            open_steps: 0,
          },
        ]),
      )
    }
    if (url.includes("/api/orders")) {
      const parsed = new URL(url, "http://local")
      const status = parsed.searchParams.get("status")
      const unassigned = parsed.searchParams.get("unassigned")
      const total =
        unassigned === "true" ? 3 : status === "paused" ? 1 : status === "in_progress" ? 5 : 6
      return new Response(JSON.stringify({ items: [], total, limit: 1, offset: 0 }))
    }
    return new Response("[]")
  })

  render(<App />)
  await enterAsAdmin(user)
  await user.click(screen.getAllByRole("link", { name: "Огляд" })[0])

  expect(await screen.findByRole("heading", { name: "Огляд" })).toBeInTheDocument()
  expect(await screen.findByRole("link", { name: "З маршрутом: 8" })).toBeInTheDocument()
  expect(screen.getByRole("link", { name: "Без маршруту: 2" })).toBeInTheDocument()
  expect(screen.getByRole("link", { name: "Деталі: 10" })).toBeInTheDocument()
  expect(screen.getByRole("link", { name: "У роботі: 5" })).toBeInTheDocument()
  expect(screen.getByRole("link", { name: "На паузі: 1" })).toBeInTheDocument()
  expect(screen.getByRole("link", { name: "Без виконавця: 3" })).toBeInTheDocument()
  expect(await screen.findByText("Вільні")).toBeInTheDocument()
  expect(screen.getByText("Вільні").closest("[data-slot=card]")).toHaveTextContent("1")
  expect(screen.getByText("Понад 960")).toBeInTheDocument()
  expect(screen.getByText("Понад 960").closest("[data-slot=card]")).toHaveTextContent("1")
  expect(screen.getByText("Цех зараз")).toBeInTheDocument()
  expect(screen.queryByText("Маршрути довідника")).not.toBeInTheDocument()
  expect(
    screen.queryByRole("img", { name: "Маршрути довідника: 8 з маршрутом, 2 без маршруту" }),
  ).not.toBeInTheDocument()
  expect(
    await screen.findByRole("img", { name: "Бахмач: 120 хв, 1 операція, 12,5%" }),
  ).toBeInTheDocument()
  expect(
    screen.getByRole("img", { name: "Прийма: 1100 хв, 4 операції, 114,6%" }),
  ).toBeInTheDocument()
  expect(screen.getByText("Відпустка")).toBeInTheDocument()
  expect(screen.getByText("Понад ліміт")).toBeInTheDocument()

  await user.click(screen.getByRole("link", { name: "Без маршруту: 2" }))
  expect(await screen.findByRole("heading", { name: "Деталі" })).toBeInTheDocument()
  expect(screen.getByRole("tab", { name: "Без маршруту" })).toHaveAttribute("aria-selected", "true")
})

test("overview counters refresh after a catalog route is saved", async () => {
  const user = userEvent.setup()
  let withRoute = 8
  let withoutRoute = 2
  const part = {
    id: 7,
    code: "P-007",
    name: "Вал",
    description: "",
    is_active: true,
    route_step_count: 0,
    max_complexity: null as number | null,
    created_at: "2026-03-18T10:00:00Z",
    updated_at: "2026-03-18T10:00:00Z",
  }
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = String(input)
    if (url.endsWith("/api/auth/login")) {
      return new Response(JSON.stringify({ token: "token", user: admin, pages: adminPages }))
    }
    if (url.match(/\/api\/parts\/7\/route/) && init?.method === "PUT") {
      withRoute = 9
      withoutRoute = 1
      part.route_step_count = 1
      return new Response(
        JSON.stringify([
          {
            id: 1,
            step_no: 1,
            operation_id: 2,
            operation_code: "002",
            operation_name: "Балансування",
            norm_minutes: "1",
            complexity: null,
          },
        ]),
      )
    }
    if (url.match(/\/api\/parts\/7\/route/)) return new Response("[]")
    if (url.includes("/api/parts")) {
      const parsed = new URL(url, "http://local")
      const hasRoute = parsed.searchParams.get("has_route")
      if (parsed.searchParams.get("limit") === "1") {
        const total = hasRoute === "true" ? withRoute : hasRoute === "false" ? withoutRoute : 10
        return new Response(JSON.stringify({ items: [], total, limit: 1, offset: 0 }))
      }
      return new Response(JSON.stringify({ items: [part], total: 1, limit: 50, offset: 0 }))
    }
    if (url.includes("/api/operations")) return new Response(JSON.stringify([sampleOperation]))
    if (url.includes("/api/orders/load")) return new Response("[]")
    if (url.includes("/api/orders")) {
      return new Response(JSON.stringify({ items: [], total: 0, limit: 1, offset: 0 }))
    }
    return new Response("[]")
  })

  render(<App />)
  await enterAsAdmin(user)
  await user.click(screen.getAllByRole("link", { name: "Огляд" })[0])
  expect(await screen.findByRole("link", { name: "З маршрутом: 8" })).toBeInTheDocument()
  expect(screen.getByRole("link", { name: "Без маршруту: 2" })).toBeInTheDocument()

  await user.click(screen.getAllByRole("link", { name: "Деталі" })[0])
  expect(await screen.findByRole("cell", { name: "P-007" })).toBeInTheDocument()
  await user.click(screen.getByRole("cell", { name: "P-007" }).closest("tr")!)
  await user.click(screen.getByRole("button", { name: "Редагувати маршрут" }))
  await user.click(screen.getByRole("button", { name: "Додати операцію" }))
  await user.click(screen.getByLabelText("Операція 1"))
  await user.click(await screen.findByRole("option", { name: "002 Балансування" }))
  const invalidate = vi.spyOn(queryClient, "invalidateQueries")
  await user.click(screen.getByRole("button", { name: "Зберегти маршрут" }))
  expect((await screen.findAllByText("Маршрут збережено.")).length).toBeGreaterThan(0)
  expect(invalidate).toHaveBeenCalledWith({ queryKey: ["accounting-history"] })
  await user.click(screen.getByRole("button", { name: "Закрити" }))

  await user.click(screen.getAllByRole("link", { name: "Огляд" })[0])
  expect(await screen.findByRole("link", { name: "З маршрутом: 9" })).toBeInTheDocument()
  expect(screen.getByRole("link", { name: "Без маршруту: 1" })).toBeInTheDocument()
})

test("parts route select shows operations created by import", async () => {
  const user = userEvent.setup()
  const part = {
    id: 7,
    code: "P-007",
    name: "Вал",
    description: "",
    is_active: true,
    route_step_count: 0,
    max_complexity: null as number | null,
    created_at: "2026-03-18T10:00:00Z",
    updated_at: "2026-03-18T10:00:00Z",
  }
  const preview = {
    rows: 1,
    parts: 1,
    operations: 1,
    steps: 1,
    collapsed_routes: 0,
    new_parts: 0,
    updated_parts: 1,
    unchanged_parts: 0,
    renamed_parts: 0,
    absent_parts: 0,
    new_operations: 1,
    errors: [],
    inserted: 0,
    updated: 0,
    complexity_null: 0,
    norm_zero: 0,
    new_part_items: [],
    updated_part_items: [],
    renamed_part_items: [],
    absent_part_items: [],
    warning_items: [],
    error_items: [],
    preview_token: "preview-token",
  }
  let operations = [sampleOperation]
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = String(input)
    if (url.endsWith("/api/auth/login")) {
      return new Response(JSON.stringify({ token: "token", user: admin, pages: adminPages }))
    }
    if (url.endsWith("/api/parts/import/preview") && init?.method === "POST") {
      return new Response(JSON.stringify(preview))
    }
    if (url.endsWith("/api/parts/import") && init?.method === "POST") {
      operations = [
        sampleOperation,
        { id: 9, code: "009", name: "Нова операція", description: "", is_active: true },
      ]
      return new Response(JSON.stringify({ ...preview, inserted: 0, updated: 1 }))
    }
    if (url.match(/\/api\/parts\/7\/route/)) return new Response("[]")
    if (url.includes("/api/parts")) {
      return new Response(JSON.stringify({ items: [part], total: 1, limit: 50, offset: 0 }))
    }
    if (url.includes("/api/operations")) return new Response(JSON.stringify(operations))
    return new Response("[]")
  })

  render(<App />)
  await enterAsAdmin(user)
  await user.click(screen.getAllByRole("link", { name: "Деталі" })[0])
  expect(await screen.findByRole("cell", { name: "P-007" })).toBeInTheDocument()
  await user.click(screen.getByRole("cell", { name: "P-007" }).closest("tr")!)
  await user.click(screen.getByRole("button", { name: "Редагувати маршрут" }))
  await user.click(screen.getByRole("button", { name: "Додати операцію" }))
  await user.click(screen.getByLabelText("Операція 1"))
  expect(await screen.findByRole("option", { name: "002 Балансування" })).toBeInTheDocument()
  expect(screen.queryByRole("option", { name: "009 Нова операція" })).not.toBeInTheDocument()
  await user.keyboard("{Escape}")
  await user.click(screen.getByRole("button", { name: "Закрити" }))

  await user.click(screen.getAllByRole("link", { name: "Імпорт" })[0])
  const file = new File(["xlsx"], "catalog.xlsx", {
    type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  })
  await user.upload(screen.getByLabelText("Файл Excel"), file)
  await user.click(screen.getByRole("button", { name: "Переглянути" }))
  await user.click(await screen.findByRole("button", { name: /Оновити довідник/ }))
  await user.click(await screen.findByRole("button", { name: "Так, оновити" }))
  expect(await screen.findByText("Довідник оновлено: нових 0, змінених 1.")).toBeInTheDocument()

  await user.click(screen.getAllByRole("link", { name: "Деталі" })[0])
  expect(await screen.findByRole("cell", { name: "P-007" })).toBeInTheDocument()
  await user.click(screen.getByRole("cell", { name: "P-007" }).closest("tr")!)
  await user.click(screen.getByRole("button", { name: "Редагувати маршрут" }))
  await user.click(screen.getByRole("button", { name: "Додати операцію" }))
  await user.click(screen.getByLabelText("Операція 1"))
  expect(await screen.findByRole("option", { name: "009 Нова операція" })).toBeInTheDocument()
})

test("assignments operation filter shows operations created by import", async () => {
  const user = userEvent.setup()
  const preview = {
    rows: 1,
    parts: 1,
    operations: 1,
    steps: 1,
    collapsed_routes: 0,
    new_parts: 0,
    updated_parts: 1,
    unchanged_parts: 0,
    renamed_parts: 0,
    absent_parts: 0,
    new_operations: 1,
    errors: [],
    inserted: 0,
    updated: 0,
    complexity_null: 0,
    norm_zero: 0,
    new_part_items: [],
    updated_part_items: [],
    renamed_part_items: [],
    absent_part_items: [],
    warning_items: [],
    error_items: [],
    preview_token: "preview-token",
  }
  let operations = [sampleOperation]
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = String(input)
    if (url.endsWith("/api/auth/login")) {
      return new Response(JSON.stringify({ token: "token", user: admin, pages: adminPages }))
    }
    if (url.endsWith("/api/parts/import/preview") && init?.method === "POST") {
      return new Response(JSON.stringify(preview))
    }
    if (url.endsWith("/api/parts/import") && init?.method === "POST") {
      operations = [
        sampleOperation,
        { id: 9, code: "009", name: "Нова операція", description: "", is_active: true },
      ]
      return new Response(JSON.stringify({ ...preview, inserted: 0, updated: 1 }))
    }
    if (url.includes("/api/operations")) return new Response(JSON.stringify(operations))
    if (url.includes("/api/executors")) {
      return new Response(JSON.stringify(executorList([])))
    }
    return new Response("[]")
  })

  render(<App />)
  await enterAsAdmin(user)
  await user.click(
    await screen.findAllByRole("link", { name: "Виконавці" }).then((links) => links[0]),
  )
  expect(await screen.findByRole("heading", { name: "Виконавці" })).toBeInTheDocument()
  await user.click(screen.getByRole("combobox", { name: "Фільтр за операцією" }))
  expect(await screen.findByRole("option", { name: "002 — Балансування" })).toBeInTheDocument()
  expect(screen.queryByRole("option", { name: "009 — Нова операція" })).not.toBeInTheDocument()
  await user.keyboard("{Escape}")

  await user.click(screen.getAllByRole("link", { name: "Імпорт" })[0])
  const file = new File(["xlsx"], "catalog.xlsx", {
    type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  })
  await user.upload(screen.getByLabelText("Файл Excel"), file)
  await user.click(screen.getByRole("button", { name: "Переглянути" }))
  await user.click(await screen.findByRole("button", { name: /Оновити довідник/ }))
  await user.click(await screen.findByRole("button", { name: "Так, оновити" }))
  expect(
    (await screen.findAllByText("Довідник оновлено: нових 0, змінених 1.")).length,
  ).toBeGreaterThan(0)

  await user.click(
    await screen.findAllByRole("link", { name: "Виконавці" }).then((links) => links[0]),
  )
  expect(await screen.findByRole("heading", { name: "Виконавці" })).toBeInTheDocument()
  await user.click(screen.getByRole("combobox", { name: "Фільтр за операцією" }))
  expect(await screen.findByRole("option", { name: "009 — Нова операція" })).toBeInTheDocument()
})

test("admin previews a catalog file and updates routes", async () => {
  const user = userEvent.setup()
  const preview = {
    rows: 2,
    parts: 2,
    operations: 2,
    steps: 2,
    collapsed_routes: 1,
    new_parts: 1,
    updated_parts: 1,
    unchanged_parts: 0,
    renamed_parts: 1,
    absent_parts: 3,
    new_operations: 0,
    errors: [],
    inserted: 0,
    updated: 0,
    complexity_null: 1,
    norm_zero: 1,
    new_part_items: [
      {
        code: "NEW-01",
        name: "Кронштейн",
        part_id: null,
        note: "нова деталь",
        route_diff: {
          summary: "Було 0 операцій, стане 1 операція.",
          steps: [
            {
              kind: "added",
              step_no: 1,
              operation_name: "Відрізна",
              norm_before: null,
              norm_after: "2",
              complexity_before: null,
              complexity_after: 1,
            },
          ],
        },
      },
    ],
    updated_part_items: [
      {
        code: "P-007",
        name: "Вал",
        part_id: 7,
        note: "оновлення",
        route_diff: {
          summary: "Було 1 операція, стане 1 операція.",
          steps: [
            {
              kind: "changed",
              step_no: 1,
              operation_name: "Балансування",
              norm_before: "1",
              norm_after: "9",
              complexity_before: 2,
              complexity_after: 2,
            },
          ],
        },
      },
    ],
    renamed_part_items: [
      {
        code: "VAR-01·Шайба",
        name: "Шайба",
        part_id: 8,
        note: "було VAR-01#2",
        route_diff: { summary: "Було 1 операція, стане 1 операція.", steps: [] },
      },
    ],
    absent_part_items: [
      { code: "OLD-01", name: "Кришка", part_id: 9, note: "немає у файлі", route_diff: null },
    ],
    warning_items: [
      {
        code: "WRN-01",
        name: "Ребро",
        part_id: 10,
        note: "нульова норма",
        route_diff: { summary: "Було 1 операція, стане 1 операція.", steps: [] },
      },
    ],
    error_items: [],
    preview_token: "preview-token",
  }
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = String(input)
    if (url.endsWith("/api/auth/login")) {
      return new Response(JSON.stringify({ token: "token", user: admin, pages: adminPages }))
    }
    if (url.endsWith("/api/parts/import/preview") && init?.method === "POST") {
      expect(init.body).toBeInstanceOf(FormData)
      return new Response(JSON.stringify(preview))
    }
    if (url.endsWith("/api/parts/import") && init?.method === "POST") {
      return new Response(JSON.stringify({ ...preview, inserted: 1, updated: 1 }))
    }
    if (url.endsWith("/api/roles")) return new Response(JSON.stringify(roles))
    if (url.endsWith("/api/users")) return new Response(JSON.stringify([admin]))
    return new Response("[]")
  })

  render(<App />)
  await enterAsAdmin(user)
  await user.click(screen.getAllByRole("link", { name: "Імпорт" })[0])

  expect(await screen.findByRole("heading", { name: "Імпорт" })).toBeInTheDocument()
  expect(screen.getByRole("button", { name: "Вивантажити довідник" })).toBeInTheDocument()
  expect(screen.getByRole("button", { name: "Завантажити шаблон" })).toBeInTheDocument()
  expect(screen.getByText("Журнал імпорту")).toBeInTheDocument()
  expect(await screen.findByText("Ще не було успішного застосування.")).toBeInTheDocument()
  expect(
    screen.getByText("Перетягніть файл .xlsx до 10 МБ або оберіть його нижче."),
  ).toBeInTheDocument()
  const file = new File(["xlsx"], "catalog.xlsx", {
    type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  })
  await user.upload(screen.getByLabelText("Файл Excel"), file)
  await user.click(screen.getByRole("button", { name: "Переглянути" }))

  expect(await screen.findByText("Нових деталей")).toBeInTheDocument()
  expect(screen.getByText("Нових деталей").closest("div")).toHaveTextContent("1")
  expect(screen.getByText("Перейменованих кодів").closest("div")).toHaveTextContent("1")
  expect(screen.getByText("Рядків у файлі").closest("div")).toHaveTextContent("2")
  expect(screen.getByText("Операцій").closest("div")).toHaveTextContent("2")
  expect(screen.getByText("Операцій маршрутів").closest("div")).toHaveTextContent("2")
  expect(
    screen.getByText(
      "Відкриті завдання мають скопійований маршрут. Оновлення довідника їх не змінить.",
    ),
  ).toBeInTheDocument()
  expect(screen.getByRole("tab", { name: "Змінені · 1" })).toBeInTheDocument()
  expect(screen.getByText("1 → 9")).toBeInTheDocument()
  await user.click(screen.getByRole("tab", { name: "Нові · 1" }))
  expect(await screen.findByText("NEW-01")).toBeInTheDocument()
  expect(screen.getByLabelText("Режим оновлення")).toBeInTheDocument()
  expect(screen.getByLabelText("Увімкнути вимкнені деталі й операції")).toBeInTheDocument()
  const invalidate = vi.spyOn(queryClient, "invalidateQueries")
  await user.click(screen.getByRole("button", { name: /Оновити довідник/ }))
  expect(await screen.findByRole("heading", { name: "Оновити довідник?" })).toBeInTheDocument()
  await user.click(screen.getByRole("button", { name: "Так, оновити" }))
  expect(await screen.findByText("Довідник оновлено: нових 1, змінених 1.")).toBeInTheDocument()
  expect(invalidate).toHaveBeenCalledWith({ queryKey: ["accounting-all"] })
  expect(invalidate).toHaveBeenCalledWith({ queryKey: ["accounting"] })
  expect(invalidate).toHaveBeenCalledWith({ queryKey: ["accounting-history"] })
})

test("import accepts a catalog file up to 10 MB and rejects a larger one", async () => {
  const user = userEvent.setup()
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    const url = String(input)
    if (url.endsWith("/api/auth/login")) {
      return new Response(JSON.stringify({ token: "token", user: admin, pages: adminPages }))
    }
    if (url.includes("/api/operations")) return new Response(JSON.stringify([sampleOperation]))
    if (url.endsWith("/api/parts/import/history")) return new Response("[]")
    return new Response("[]")
  })

  render(<App />)
  await enterAsAdmin(user)
  await user.click(screen.getAllByRole("link", { name: "Імпорт" })[0])
  expect(
    await screen.findByText("Перетягніть файл .xlsx до 10 МБ або оберіть його нижче."),
  ).toBeInTheDocument()

  const allowed = new File(["xlsx"], "six.xlsx", {
    type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  })
  Object.defineProperty(allowed, "size", { value: 6 * 1024 * 1024 })
  await user.upload(screen.getByLabelText("Файл Excel"), allowed)
  expect(await screen.findByText("six.xlsx")).toBeInTheDocument()

  const tooBig = new File(["xlsx"], "eleven.xlsx", {
    type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  })
  Object.defineProperty(tooBig, "size", { value: 10 * 1024 * 1024 + 1 })
  await user.upload(screen.getByLabelText("Файл Excel"), tooBig)
  expect(await screen.findByText("Файл завеликий.")).toBeInTheDocument()
  expect(screen.getByText("six.xlsx")).toBeInTheDocument()
  expect(screen.queryByText("eleven.xlsx")).not.toBeInTheDocument()
})

test("import preview can select and clear all visible codes", async () => {
  const user = userEvent.setup()
  const preview = {
    rows: 2,
    parts: 2,
    operations: 1,
    steps: 2,
    collapsed_routes: 0,
    new_parts: 2,
    updated_parts: 0,
    unchanged_parts: 0,
    renamed_parts: 0,
    absent_parts: 0,
    new_operations: 1,
    errors: [],
    inserted: 0,
    updated: 0,
    complexity_null: 2,
    norm_zero: 0,
    new_part_items: [
      {
        code: "WASHER-01",
        name: "Шайба",
        part_id: null,
        note: "нова деталь",
        source: "WASHER-01_Шайба",
        steps: [],
        route_diff: { summary: "Було 0 операцій, стане 1 операція.", steps: [] },
      },
      {
        code: "BOLT-01",
        name: "Болт",
        part_id: null,
        note: "нова деталь",
        source: "BOLT-01_Болт",
        steps: [],
        route_diff: { summary: "Було 0 операцій, стане 1 операція.", steps: [] },
      },
    ],
    updated_part_items: [],
    renamed_part_items: [],
    absent_part_items: [],
    warning_items: [],
    error_items: [],
    preview_token: "preview-token",
  }
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = String(input)
    if (url.endsWith("/api/auth/login")) {
      return new Response(JSON.stringify({ token: "token", user: admin, pages: adminPages }))
    }
    if (url.includes("/api/operations")) {
      return new Response(JSON.stringify([sampleOperation]))
    }
    if (url.endsWith("/api/parts/import/preview") && init?.method === "POST") {
      return new Response(JSON.stringify(preview))
    }
    if (url.endsWith("/api/parts/import/history")) return new Response("[]")
    return new Response("[]")
  })

  render(<App />)
  await enterAsAdmin(user)
  await user.click(screen.getAllByRole("link", { name: "Імпорт" })[0])
  const file = new File(["xlsx"], "as01.xlsx", {
    type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  })
  await user.upload(screen.getByLabelText("Файл Excel"), file)
  await user.click(screen.getByRole("button", { name: "Переглянути" }))
  await user.click(await screen.findByRole("tab", { name: "Нові · 2" }))
  expect(screen.getByLabelText("Вибрати WASHER-01")).toBeChecked()
  expect(screen.getByLabelText("Вибрати BOLT-01")).toBeChecked()
  await user.click(screen.getByRole("button", { name: "Зняти всі" }))
  expect(screen.getByLabelText("Вибрати WASHER-01")).not.toBeChecked()
  expect(screen.getByLabelText("Вибрати BOLT-01")).not.toBeChecked()
  await user.click(screen.getByRole("button", { name: "Вибрати всі" }))
  expect(screen.getByLabelText("Вибрати WASHER-01")).toBeChecked()
  expect(screen.getByLabelText("Вибрати BOLT-01")).toBeChecked()
})

test("import preview paginates and searches a long part list", async () => {
  const user = userEvent.setup()
  const newParts = Array.from({ length: 21 }, (_, index) => {
    const code = `PART-${String(index + 1).padStart(2, "0")}`
    return {
      code,
      name: index === 20 ? "Остання шайба" : "Втулка",
      part_id: null,
      note: "нова деталь",
      source: `${code}_Втулка`,
      steps: [],
      route_diff: { summary: "Було 0 операцій, стане 1 операція.", steps: [] },
    }
  })
  const preview = {
    rows: 21,
    parts: 21,
    operations: 1,
    steps: 21,
    collapsed_routes: 0,
    new_parts: 21,
    updated_parts: 0,
    unchanged_parts: 0,
    renamed_parts: 0,
    absent_parts: 0,
    new_operations: 0,
    errors: [],
    inserted: 0,
    updated: 0,
    complexity_null: 21,
    norm_zero: 0,
    new_part_items: newParts,
    updated_part_items: [],
    renamed_part_items: [],
    absent_part_items: [],
    warning_items: [],
    error_items: [],
    preview_token: "preview-token",
  }
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = String(input)
    if (url.endsWith("/api/auth/login")) {
      return new Response(JSON.stringify({ token: "token", user: admin, pages: adminPages }))
    }
    if (url.includes("/api/operations")) {
      return new Response(JSON.stringify([sampleOperation]))
    }
    if (url.endsWith("/api/parts/import/preview") && init?.method === "POST") {
      return new Response(JSON.stringify(preview))
    }
    if (url.endsWith("/api/parts/import/history")) return new Response("[]")
    return new Response("[]")
  })

  render(<App />)
  await enterAsAdmin(user)
  await user.click(screen.getAllByRole("link", { name: "Імпорт" })[0])
  const file = new File(["xlsx"], "as01.xlsx", {
    type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  })
  await user.upload(screen.getByLabelText("Файл Excel"), file)
  await user.click(screen.getByRole("button", { name: "Переглянути" }))
  await user.click(await screen.findByRole("tab", { name: "Нові · 21" }))
  expect(screen.getByLabelText("Пошук позицій")).toBeInTheDocument()
  expect(screen.getByText("PART-01")).toBeInTheDocument()
  expect(screen.queryByText("PART-21")).not.toBeInTheDocument()
  expect(screen.getByText("1–20 з 21")).toBeInTheDocument()
  await user.click(screen.getByRole("link", { name: "На наступну сторінку" }))
  expect(await screen.findByText("PART-21")).toBeInTheDocument()
  expect(screen.queryByText("PART-01")).not.toBeInTheDocument()
  await user.type(screen.getByLabelText("Пошук позицій"), "Остання")
  expect(await screen.findByText("PART-21")).toBeInTheDocument()
  expect(screen.queryByText("PART-20")).not.toBeInTheDocument()
  expect(screen.getByText("1–1 з 1")).toBeInTheDocument()
})

test("import selected mode keeps the file code after a code edit", async () => {
  const user = userEvent.setup()
  const preview = {
    rows: 1,
    parts: 1,
    operations: 1,
    steps: 1,
    collapsed_routes: 0,
    new_parts: 1,
    updated_parts: 0,
    unchanged_parts: 0,
    renamed_parts: 0,
    absent_parts: 0,
    new_operations: 0,
    errors: [],
    inserted: 0,
    updated: 0,
    complexity_null: 1,
    norm_zero: 0,
    new_part_items: [
      {
        code: "WASHER-01",
        file_code: "WASHER-01",
        name: "Шайба",
        part_id: null,
        note: "нова деталь",
        source: "WASHER-01_Шайба",
        steps: [
          {
            step_no: 1,
            operation_name: "Балансування",
            norm_minutes: "1",
            complexity: null,
          },
        ],
        route_diff: { summary: "Було 0 операцій, стане 1 операція.", steps: [] },
      },
    ],
    updated_part_items: [],
    renamed_part_items: [],
    absent_part_items: [],
    warning_items: [],
    error_items: [],
    preview_token: "preview-token",
  }
  const edited = {
    ...preview,
    new_part_items: [
      {
        ...preview.new_part_items[0],
        code: "WASHER-99",
        file_code: "WASHER-01",
      },
    ],
    preview_token: "preview-token-2",
  }
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = String(input)
    if (url.endsWith("/api/auth/login")) {
      return new Response(JSON.stringify({ token: "token", user: admin, pages: adminPages }))
    }
    if (url.includes("/api/operations")) {
      return new Response(JSON.stringify([sampleOperation]))
    }
    if (url.endsWith("/api/parts/import/preview") && init?.method === "POST") {
      const body = init.body
      if (body instanceof FormData) {
        const overrides = JSON.parse(String(body.get("overrides") ?? "[]")) as unknown[]
        return new Response(JSON.stringify(overrides.length ? edited : preview))
      }
      return new Response(JSON.stringify(preview))
    }
    if (url.endsWith("/api/parts/import/history")) return new Response("[]")
    return new Response("[]")
  })

  render(<App />)
  await enterAsAdmin(user)
  await user.click(screen.getAllByRole("link", { name: "Імпорт" })[0])
  const file = new File(["xlsx"], "as01.xlsx", {
    type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  })
  await user.upload(screen.getByLabelText("Файл Excel"), file)
  await user.click(screen.getByRole("button", { name: "Переглянути" }))
  await user.click(await screen.findByRole("tab", { name: "Нові · 1" }))
  expect(screen.getByLabelText("Вибрати WASHER-01")).toBeChecked()
  await user.clear(screen.getByLabelText("Код позиції"))
  await user.type(screen.getByLabelText("Код позиції"), "WASHER-99")
  await user.click(screen.getByRole("button", { name: "Зберегти правку" }))
  expect(await screen.findByText("WASHER-99")).toBeInTheDocument()
  expect(screen.getByLabelText("Вибрати WASHER-01")).toBeChecked()
})

test("import preview shows operations loading and error", async () => {
  const user = userEvent.setup()
  const preview = {
    rows: 1,
    parts: 1,
    operations: 1,
    steps: 1,
    collapsed_routes: 0,
    new_parts: 1,
    updated_parts: 0,
    unchanged_parts: 0,
    renamed_parts: 0,
    absent_parts: 0,
    new_operations: 0,
    errors: [],
    inserted: 0,
    updated: 0,
    complexity_null: 1,
    norm_zero: 0,
    new_part_items: [
      {
        code: "NEW-01",
        file_code: "NEW-01",
        name: "Втулка",
        part_id: null,
        note: "нова деталь",
        source: "NEW-01_Втулка",
        steps: [],
        route_diff: { summary: "Було 0 операцій, стане 0 операцій.", steps: [] },
      },
    ],
    updated_part_items: [],
    renamed_part_items: [],
    absent_part_items: [],
    warning_items: [],
    error_items: [],
    preview_token: "preview-token",
  }
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = String(input)
    if (url.endsWith("/api/auth/login")) {
      return new Response(JSON.stringify({ token: "token", user: admin, pages: adminPages }))
    }
    if (url.includes("/api/operations")) {
      return new Response(JSON.stringify({ detail: "Немає доступу." }), { status: 403 })
    }
    if (url.endsWith("/api/parts/import/preview") && init?.method === "POST") {
      return new Response(JSON.stringify(preview))
    }
    if (url.endsWith("/api/parts/import/history")) return new Response("[]")
    return new Response("[]")
  })

  render(<App />)
  await enterAsAdmin(user)
  await user.click(screen.getAllByRole("link", { name: "Імпорт" })[0])
  const file = new File(["xlsx"], "as01.xlsx", {
    type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  })
  await user.upload(screen.getByLabelText("Файл Excel"), file)
  await user.click(screen.getByRole("button", { name: "Переглянути" }))
  await user.click(await screen.findByRole("tab", { name: "Нові · 1" }))
  expect(await screen.findByText("Немає доступу.")).toBeInTheDocument()
})

test("import preview shows skill mismatch and CNC counts", async () => {
  const user = userEvent.setup()
  const preview = {
    rows: 2,
    parts: 1,
    operations: 2,
    steps: 2,
    collapsed_routes: 0,
    new_parts: 1,
    updated_parts: 0,
    unchanged_parts: 0,
    renamed_parts: 0,
    absent_parts: 0,
    new_operations: 0,
    unmatched_operations: 1,
    cnc_operations: 1,
    errors: [],
    inserted: 0,
    updated: 0,
    complexity_null: 2,
    norm_zero: 0,
    new_part_items: [
      {
        code: "BOLT-01",
        name: "Болт",
        part_id: null,
        note: "немає в спеціалізаціях: Токарна з ЧПК. ЧПК: Токарна з ЧПК",
        source: "BOLT-01_Болт",
        steps: [],
        route_diff: { summary: "Було 0 операцій, стане 2 операції.", steps: [] },
      },
    ],
    updated_part_items: [],
    renamed_part_items: [],
    absent_part_items: [],
    warning_items: [
      {
        code: "BOLT-01",
        name: "Болт",
        part_id: null,
        note: "немає в спеціалізаціях: Токарна з ЧПК. ЧПК: Токарна з ЧПК",
        source: "BOLT-01_Болт",
        steps: [],
        route_diff: { summary: "Було 0 операцій, стане 2 операції.", steps: [] },
      },
    ],
    error_items: [],
    preview_token: "preview-token",
  }
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = String(input)
    if (url.endsWith("/api/auth/login")) {
      return new Response(JSON.stringify({ token: "token", user: admin, pages: adminPages }))
    }
    if (url.includes("/api/operations")) {
      return new Response(JSON.stringify([sampleOperation]))
    }
    if (url.endsWith("/api/parts/import/preview") && init?.method === "POST") {
      return new Response(JSON.stringify(preview))
    }
    if (url.endsWith("/api/parts/import/history")) return new Response("[]")
    return new Response("[]")
  })

  render(<App />)
  await enterAsAdmin(user)
  await user.click(screen.getAllByRole("link", { name: "Імпорт" })[0])
  const file = new File(["xlsx"], "as01.xlsx", {
    type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  })
  await user.upload(screen.getByLabelText("Файл Excel"), file)
  await user.click(screen.getByRole("button", { name: "Переглянути" }))
  expect(await screen.findByText("Немає в спеціалізаціях")).toBeInTheDocument()
  expect(screen.getByText("Операцій з ЧПК")).toBeInTheDocument()
  expect(screen.getByText("Немає в спеціалізаціях").closest("div")).toHaveTextContent("1")
  expect(screen.getByText("Операцій з ЧПК").closest("div")).toHaveTextContent("1")
  await user.click(screen.getByRole("tab", { name: "Попередження · 1" }))
  expect(
    screen.getByText("немає в спеціалізаціях: Токарна з ЧПК. ЧПК: Токарна з ЧПК"),
  ).toBeInTheDocument()
})

test("import preview edits a new or changed part before apply", async () => {
  const user = userEvent.setup()
  const preview = {
    rows: 1,
    parts: 1,
    operations: 1,
    steps: 1,
    collapsed_routes: 0,
    new_parts: 1,
    updated_parts: 0,
    unchanged_parts: 0,
    renamed_parts: 0,
    absent_parts: 0,
    new_operations: 1,
    errors: [],
    inserted: 0,
    updated: 0,
    complexity_null: 1,
    norm_zero: 0,
    new_part_items: [
      {
        code: "WASHER-01",
        name: "Шайба",
        part_id: null,
        note: "нова деталь",
        source: "WASHER-01_Шайба",
        steps: [
          {
            step_no: 1,
            operation_name: "Пило-відрізна",
            norm_minutes: "0.5",
            complexity: null,
          },
        ],
        route_diff: {
          summary: "Було 0 операцій, стане 1 операція.",
          steps: [
            {
              kind: "added",
              step_no: 1,
              operation_name: "Пило-відрізна",
              norm_before: null,
              norm_after: "0.5",
              complexity_before: null,
              complexity_after: null,
            },
          ],
        },
      },
    ],
    updated_part_items: [],
    renamed_part_items: [],
    absent_part_items: [],
    warning_items: [],
    error_items: [],
    preview_token: "preview-token",
  }
  let savedOverrides = ""
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = String(input)
    if (url.endsWith("/api/auth/login")) {
      return new Response(JSON.stringify({ token: "token", user: admin, pages: adminPages }))
    }
    if (url.includes("/api/operations")) {
      return new Response(JSON.stringify([sampleOperation]))
    }
    if (url.endsWith("/api/parts/import/preview") && init?.method === "POST") {
      const body = init.body as FormData
      savedOverrides = String(body.get("overrides") ?? "[]")
      if (savedOverrides.includes("Шайба цехова")) {
        return new Response(
          JSON.stringify({
            ...preview,
            new_part_items: [{ ...preview.new_part_items[0], name: "Шайба цехова" }],
          }),
        )
      }
      return new Response(JSON.stringify(preview))
    }
    if (url.endsWith("/api/parts/import") && init?.method === "POST") {
      const body = init.body as FormData
      savedOverrides = String(body.get("overrides") ?? "[]")
      return new Response(JSON.stringify({ ...preview, inserted: 1, updated: 0 }))
    }
    if (url.endsWith("/api/parts/import/history")) return new Response("[]")
    return new Response("[]")
  })

  render(<App />)
  await enterAsAdmin(user)
  await user.click(screen.getAllByRole("link", { name: "Імпорт" })[0])
  const file = new File(["xlsx"], "as01.xlsx", {
    type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  })
  await user.upload(screen.getByLabelText("Файл Excel"), file)
  await user.click(screen.getByRole("button", { name: "Переглянути" }))
  await user.click(await screen.findByRole("tab", { name: "Нові · 1" }))
  expect(await screen.findByLabelText("Код позиції")).toHaveValue("WASHER-01")
  expect(screen.getByLabelText("Назва позиції")).toHaveValue("Шайба")
  await user.clear(screen.getByLabelText("Назва позиції"))
  await user.type(screen.getByLabelText("Назва позиції"), "Шайба цехова")
  await user.click(screen.getByRole("button", { name: "Зберегти правку" }))
  expect(await screen.findByDisplayValue("Шайба цехова")).toBeInTheDocument()
  await user.click(screen.getByRole("button", { name: /Оновити довідник/ }))
  await user.click(screen.getByRole("button", { name: "Так, оновити" }))
  expect(await screen.findByText("Довідник оновлено: нових 1, змінених 0.")).toBeInTheDocument()
  expect(savedOverrides).toContain("Шайба цехова")
  expect(savedOverrides).toContain("WASHER-01_Шайба")
})

test("import preview asks to review again after a stale token", async () => {
  const user = userEvent.setup()
  const preview = {
    rows: 1,
    parts: 1,
    operations: 1,
    steps: 1,
    collapsed_routes: 0,
    new_parts: 1,
    updated_parts: 0,
    unchanged_parts: 0,
    renamed_parts: 0,
    absent_parts: 0,
    new_operations: 0,
    errors: [],
    inserted: 0,
    updated: 0,
    complexity_null: 0,
    norm_zero: 0,
    new_part_items: [],
    updated_part_items: [],
    renamed_part_items: [],
    absent_part_items: [],
    warning_items: [],
    error_items: [],
    preview_token: "preview-token",
  }
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = String(input)
    if (url.endsWith("/api/auth/login")) {
      return new Response(JSON.stringify({ token: "token", user: admin, pages: adminPages }))
    }
    if (url.endsWith("/api/parts/import/preview") && init?.method === "POST") {
      return new Response(JSON.stringify(preview))
    }
    if (url.endsWith("/api/parts/import") && init?.method === "POST") {
      return new Response(
        JSON.stringify({ detail: "Файл або довідник змінився. Перегляньте файл ще раз." }),
        { status: 409 },
      )
    }
    if (url.endsWith("/api/roles")) return new Response(JSON.stringify(roles))
    if (url.endsWith("/api/users")) return new Response(JSON.stringify([admin]))
    return new Response("[]")
  })

  render(<App />)
  await enterAsAdmin(user)
  await user.click(screen.getAllByRole("link", { name: "Імпорт" })[0])
  const file = new File(["xlsx"], "catalog.xlsx", {
    type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  })
  await user.upload(screen.getByLabelText("Файл Excel"), file)
  await user.click(screen.getByRole("button", { name: "Переглянути" }))
  await user.click(await screen.findByRole("button", { name: /Оновити довідник/ }))
  await user.click(await screen.findByRole("button", { name: "Так, оновити" }))
  expect(
    await screen.findByText("Файл або довідник змінився. Перегляньте файл ще раз."),
  ).toBeInTheDocument()
  expect(screen.queryByRole("button", { name: /Оновити довідник/ })).toBeDisabled()
})

test("import occupied code offers opening the holding part", async () => {
  const user = userEvent.setup()
  const preview = {
    rows: 1,
    parts: 1,
    operations: 1,
    steps: 1,
    collapsed_routes: 0,
    new_parts: 0,
    updated_parts: 0,
    unchanged_parts: 0,
    renamed_parts: 0,
    absent_parts: 0,
    new_operations: 0,
    errors: ["Код HOLD-01 уже є."],
    inserted: 0,
    updated: 0,
    complexity_null: 0,
    norm_zero: 0,
    new_part_items: [],
    updated_part_items: [],
    renamed_part_items: [],
    absent_part_items: [],
    warning_items: [],
    error_items: [
      {
        message: "Код HOLD-01 уже є.",
        kind: "occupied_code",
        code: "HOLD-01",
        holder_part_id: 11,
        holder_code: "HOLD-01",
        holder_name: "Чужа",
      },
    ],
    preview_token: "preview-token",
  }
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = String(input)
    if (url.endsWith("/api/auth/login")) {
      return new Response(JSON.stringify({ token: "token", user: admin, pages: adminPages }))
    }
    if (url.endsWith("/api/parts/import/preview") && init?.method === "POST") {
      return new Response(JSON.stringify(preview))
    }
    if (url.endsWith("/api/roles")) return new Response(JSON.stringify(roles))
    if (url.endsWith("/api/users")) return new Response(JSON.stringify([admin]))
    return new Response("[]")
  })

  render(<App />)
  await enterAsAdmin(user)
  await user.click(screen.getAllByRole("link", { name: "Імпорт" })[0])
  const file = new File(["xlsx"], "catalog.xlsx", {
    type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  })
  await user.upload(screen.getByLabelText("Файл Excel"), file)
  await user.click(screen.getByRole("button", { name: "Переглянути" }))
  expect(
    await screen.findByText("Код HOLD-01 уже тримає деталь HOLD-01 · Чужа."),
  ).toBeInTheDocument()
  expect(screen.getByRole("link", { name: "Відкрити деталь" })).toHaveAttribute(
    "href",
    "/parts?part=11&q=HOLD-01",
  )
})

test("parts catalog shows route chips and loads drawing variants", async () => {
  const user = userEvent.setup()
  const routed = {
    id: 7,
    code: "164-00-03-01",
    name: "Стакан",
    description: "",
    is_active: true,
    route_step_count: 2,
    max_complexity: 1,
    route_preview: [
      { step_no: 1, operation_name: "ТокарнаВ", norm_minutes: "7" },
      { step_no: 2, operation_name: "Свердлувальна", norm_minutes: "8.5" },
    ],
    created_at: "2026-03-18T10:00:00Z",
    updated_at: "2026-03-18T10:00:00Z",
  }
  const variant = {
    id: 8,
    code: "131-11-00-02·Ізолятор",
    name: "Ізолятор",
    description: "",
    is_active: true,
    route_step_count: 1,
    max_complexity: null as number | null,
    route_preview: [{ step_no: 1, operation_name: "Токарна", norm_minutes: "4.2" }],
    created_at: "2026-03-18T10:00:00Z",
    updated_at: "2026-03-18T10:00:00Z",
  }
  const seenDupes: string[] = []
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    const url = String(input)
    if (url.endsWith("/api/auth/login")) {
      return new Response(JSON.stringify({ token: "token", user: admin, pages: adminPages }))
    }
    if (url.includes("/api/parts")) {
      const parsed = new URL(url, "http://localhost")
      const dupes = parsed.searchParams.get("dupes") ?? "false"
      seenDupes.push(dupes)
      const items = dupes === "true" ? [variant] : [routed, variant]
      return new Response(JSON.stringify({ items, total: items.length, limit: 50, offset: 0 }))
    }
    if (url.includes("/api/operations")) return new Response(JSON.stringify([sampleOperation]))
    return new Response("[]")
  })

  render(<App />)
  await enterAsAdmin(user)
  await user.click(screen.getAllByRole("link", { name: "Деталі" })[0])
  expect(await screen.findByRole("cell", { name: "164-00-03-01" })).toBeInTheDocument()
  expect(screen.getByText("ТокарнаВ 7")).toBeInTheDocument()
  expect(screen.getByText("Свердлувальна 8.5")).toBeInTheDocument()

  await user.click(screen.getByRole("tab", { name: "Дублікати" }))
  expect(await screen.findByRole("cell", { name: "131-11-00-02·Ізолятор" })).toBeInTheDocument()
  expect(screen.queryByRole("cell", { name: "164-00-03-01" })).not.toBeInTheDocument()
  expect(seenDupes).toContain("true")
})

test("parts catalog can leave the with-route filter from overview", async () => {
  const user = userEvent.setup()
  const withRoute = {
    id: 7,
    code: "P-007",
    name: "Вал",
    description: "",
    is_active: true,
    route_step_count: 1,
    max_complexity: null as number | null,
    route_preview: [{ step_no: 1, operation_name: "Балансування", norm_minutes: "1" }],
    created_at: "2026-03-18T10:00:00Z",
    updated_at: "2026-03-18T10:00:00Z",
  }
  const withoutRoute = {
    ...withRoute,
    id: 8,
    code: "P-008",
    name: "Втулка",
    route_step_count: 0,
    route_preview: [],
  }
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    const url = String(input)
    if (url.endsWith("/api/auth/login")) {
      return new Response(JSON.stringify({ token: "token", user: admin, pages: adminPages }))
    }
    if (url.includes("/api/parts")) {
      const parsed = new URL(url, "http://localhost")
      const hasRoute = parsed.searchParams.get("has_route")
      const items =
        hasRoute === "true"
          ? [withRoute]
          : hasRoute === "false"
            ? [withoutRoute]
            : [withRoute, withoutRoute]
      return new Response(JSON.stringify({ items, total: items.length, limit: 50, offset: 0 }))
    }
    if (url.includes("/api/operations")) return new Response(JSON.stringify([sampleOperation]))
    return new Response("[]")
  })

  render(<App />)
  await enterAsAdmin(user)
  await user.click(screen.getAllByRole("link", { name: "Деталі" })[0])
  expect(await screen.findByRole("heading", { name: "Деталі" })).toBeInTheDocument()
  await act(async () => {
    window.history.pushState({}, "", "/parts?has_route=true")
    window.dispatchEvent(new PopStateEvent("popstate"))
  })
  expect(await screen.findByText("Показано лише деталі з маршрутом.")).toBeInTheDocument()
  expect(await screen.findByRole("cell", { name: "P-007" })).toBeInTheDocument()
  expect(screen.queryByRole("cell", { name: "P-008" })).not.toBeInTheDocument()
  await user.click(screen.getByRole("button", { name: "Показати весь каталог" }))
  expect(await screen.findByRole("cell", { name: "P-008" })).toBeInTheDocument()
  expect(screen.queryByText("Показано лише деталі з маршрутом.")).not.toBeInTheDocument()
})

test("parts without-route tab clears the operation filter", async () => {
  const user = userEvent.setup()
  const requests: string[] = []
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    const url = String(input)
    requests.push(url)
    if (url.endsWith("/api/auth/login")) {
      return new Response(JSON.stringify({ token: "token", user: admin, pages: adminPages }))
    }
    if (url.includes("/api/parts")) {
      return new Response(JSON.stringify({ items: [], total: 0, limit: 50, offset: 0 }))
    }
    if (url.includes("/api/operations")) return new Response(JSON.stringify([sampleOperation]))
    return new Response("[]")
  })

  render(<App />)
  await enterAsAdmin(user)
  await user.click(screen.getAllByRole("link", { name: "Деталі" })[0])
  expect(await screen.findByRole("heading", { name: "Деталі" })).toBeInTheDocument()
  await user.click(screen.getByRole("combobox", { name: "Фільтр за операцією" }))
  await user.click(await screen.findByRole("option", { name: "002 Балансування" }))
  await waitFor(() => {
    expect(requests.some((url) => url.includes("operation_id=2"))).toBe(true)
  })
  await user.click(screen.getByRole("tab", { name: "Без маршруту" }))
  await waitFor(() => {
    const partsCalls = requests.filter(
      (url) =>
        url.includes("/api/parts?") && url.includes("has_route=false") && url.includes("limit=50"),
    )
    expect(partsCalls.length).toBeGreaterThan(0)
    expect(partsCalls.at(-1)).not.toContain("operation_id=")
  })
  const countCalls = requests.filter(
    (url) =>
      url.includes("has_route=false") && url.includes("limit=1") && !url.includes("limit=50"),
  )
  expect(countCalls.length).toBeGreaterThan(0)
  expect(countCalls.some((url) => url.includes("operation_id="))).toBe(false)
  expect(screen.getByRole("combobox", { name: "Фільтр за операцією" })).toBeDisabled()
})

test("parts list marks disabled parts", async () => {
  const user = userEvent.setup()
  const part = (id: number, code: string, is_active: boolean) => ({
    id,
    code,
    name: "Вал",
    description: "",
    is_active,
    route_step_count: 0,
    max_complexity: null,
    route_preview: [],
    created_at: "2026-03-18T10:00:00Z",
    updated_at: "2026-03-18T10:00:00Z",
  })
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    const url = String(input)
    if (url.endsWith("/api/auth/login")) {
      return new Response(JSON.stringify({ token: "token", user: admin, pages: adminPages }))
    }
    if (url.includes("/api/parts")) {
      const items = [part(1, "ON-1", true), part(2, "OFF-2", false)]
      return new Response(JSON.stringify({ items, total: 2, limit: 50, offset: 0 }))
    }
    return new Response("[]")
  })

  render(<App />)
  await enterAsAdmin(user)
  await user.click(screen.getAllByRole("link", { name: "Деталі" })[0])
  const disabledRow = (await screen.findByRole("cell", { name: "OFF-2" })).closest("tr")!
  const activeRow = screen.getByRole("cell", { name: "ON-1" }).closest("tr")!
  expect(within(disabledRow).getByText("Вимкнена")).toBeInTheDocument()
  expect(within(activeRow).queryByText("Вимкнена")).not.toBeInTheDocument()
})

test("parts orders and accounting follow a changed url filter", async () => {
  const user = userEvent.setup()
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    const url = String(input)
    if (url.endsWith("/api/auth/login")) {
      return new Response(JSON.stringify({ token: "token", user: admin, pages: adminPages }))
    }
    if (url.includes("/api/parts")) {
      return new Response(JSON.stringify({ items: [], total: 0, limit: 50, offset: 0 }))
    }
    if (url.includes("/api/operations")) return new Response("[]")
    if (url.includes("/api/orders/load")) return new Response("[]")
    if (url.includes("/api/orders")) {
      return new Response(
        JSON.stringify({
          items: [
            {
              id: 3,
              number: "Н-0003",
              part_id: 4,
              part_code: "Д-003",
              part_name: "Фланець",
              quantity: 2,
              planned_on: "2026-12-22",
              status: "draft",
              hot: false,
              project: "",
              material: "",
              qty_current: 2,
              qty_scrap: 0,
              qty_finished: null,
              current_step_no: null,
              current_operation: null,
              current_assignee: null,
              last_handoff_step_no: null,
              last_handoff_from: null,
              last_handoff_to: null,
              created_at: "2026-12-22T10:00:00Z",
              steps: [],
            },
            {
              id: 2,
              number: "Н-0002",
              part_id: 5,
              part_code: "Д-002",
              part_name: "Шайба",
              quantity: 4,
              planned_on: "2026-12-22",
              status: "in_progress",
              hot: false,
              project: "",
              material: "",
              qty_current: 4,
              qty_scrap: 0,
              qty_finished: null,
              current_step_no: 1,
              current_operation: "001 Балансування",
              current_assignee: "Бахмач",
              last_handoff_step_no: null,
              last_handoff_from: null,
              last_handoff_to: null,
              created_at: "2026-12-22T10:00:00Z",
              steps: [],
            },
          ],
          total: 2,
          limit: 200,
          offset: 0,
        }),
      )
    }
    return new Response("[]")
  })

  render(<App />)
  await enterAsAdmin(user)
  await user.click(screen.getAllByRole("link", { name: "Деталі" })[0])
  expect(await screen.findByRole("heading", { name: "Деталі" })).toBeInTheDocument()
  expect(screen.getByRole("tab", { name: "Каталог" })).toHaveAttribute("aria-selected", "true")
  await act(async () => {
    window.history.pushState({}, "", "/parts?has_route=false")
    window.dispatchEvent(new PopStateEvent("popstate"))
  })
  expect(await screen.findByRole("tab", { name: "Без маршруту" })).toHaveAttribute(
    "aria-selected",
    "true",
  )

  await user.click(screen.getAllByRole("link", { name: "Завдання" })[0])
  expect(await screen.findByRole("heading", { name: "Завдання" })).toBeInTheDocument()
  expect(await screen.findByRole("button", { name: "Усі 2" })).toBeInTheDocument()
  await user.click(screen.getByRole("button", { name: "Не запущені 1" }))
  expect(screen.getByText("Д-003 Фланець · 2 шт")).toBeInTheDocument()
  expect(screen.queryByText("Д-002 Шайба · 4 шт")).not.toBeInTheDocument()

  await user.click(screen.getAllByRole("link", { name: "Облік" })[0])
  expect(await screen.findByRole("heading", { name: "Облік" })).toBeInTheDocument()
  await user.click(await screen.findByRole("tab", { name: "Наряди" }))
  expect(screen.getByRole("combobox", { name: "Фільтр стану" })).toHaveTextContent("Усі")
  await act(async () => {
    window.history.pushState({}, "", "/accounting?status=paused")
    window.dispatchEvent(new PopStateEvent("popstate"))
  })
  expect(await screen.findByRole("combobox", { name: "Фільтр стану" })).toHaveTextContent(
    "Призупинені",
  )
})

test("parts page opens a part from the import query", async () => {
  const user = userEvent.setup()
  const part = {
    id: 11,
    code: "HOLD-01",
    name: "Чужа",
    description: "",
    is_active: true,
    route_step_count: 0,
    max_complexity: null as number | null,
    created_at: "2026-03-18T10:00:00Z",
    updated_at: "2026-03-18T10:00:00Z",
  }
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    const url = String(input)
    if (url.endsWith("/api/auth/login")) {
      return new Response(JSON.stringify({ token: "token", user: admin, pages: adminPages }))
    }
    if (url.match(/\/api\/parts\/11\/route/)) return new Response("[]")
    if (url.includes("/api/parts")) {
      return new Response(JSON.stringify({ items: [part], total: 1, limit: 50, offset: 0 }))
    }
    if (url.includes("/api/operations")) return new Response("[]")
    return new Response("[]")
  })

  window.history.pushState({}, "", "/parts?part=11&q=HOLD-01")
  render(<App />)
  await enterAsAdmin(user)
  expect(await screen.findByText("HOLD-01 — Чужа")).toBeInTheDocument()
})

test("overview shows dashes instead of skeletons when requests fail", async () => {
  const user = userEvent.setup()
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    const url = String(input)
    if (url.endsWith("/api/auth/login")) {
      return new Response(JSON.stringify({ token: "token", user: admin, pages: adminPages }))
    }
    if (
      url.includes("/api/parts") ||
      url.includes("/api/orders") ||
      url.includes("/api/orders/load")
    ) {
      return new Response(JSON.stringify({ detail: "Збій." }), { status: 500 })
    }
    return new Response("[]")
  })

  render(<App />)
  await enterAsAdmin(user)
  await user.click(screen.getAllByRole("link", { name: "Огляд" })[0])
  expect(
    await screen.findByText("Не вдалося завантажити огляд.", {}, { timeout: 4000 }),
  ).toBeInTheDocument()
  expect(screen.getByRole("link", { name: "З маршрутом: —" })).toBeInTheDocument()
  expect(
    screen.getByRole("link", { name: "З маршрутом: —" }).querySelector("[data-slot=skeleton]"),
  ).toBeNull()
  expect(
    screen.getByText("Вільні").closest("[data-slot=card]")?.querySelector("[data-slot=skeleton]"),
  ).toBeNull()
  expect(screen.getByText("Вільні").closest("[data-slot=card]")).toHaveTextContent("—")
})

test("import history shows Kyiv time", async () => {
  const user = userEvent.setup()
  const createdAt = "2026-12-23T14:50:11+00:00"
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    const url = String(input)
    if (url.endsWith("/api/auth/login")) {
      return new Response(
        JSON.stringify({
          token: "token",
          user: admin,
          pages: adminPages,
        }),
      )
    }
    if (url.endsWith("/api/parts/import/history")) {
      return new Response(
        JSON.stringify([
          {
            id: 1,
            created_at: createdAt,
            actor_id: 1,
            filename: "catalog.xlsx",
            mode: "all",
            reactivate: false,
            inserted: 1,
            updated_parts: 0,
            new_operations: 0,
          },
        ]),
      )
    }
    return new Response("[]")
  })
  render(<App />)
  await enterAsAdmin(user)
  await user.click(screen.getAllByRole("link", { name: "Імпорт" })[0])
  expect(await screen.findByText(formatWhen(createdAt))).toBeInTheDocument()
})

test("import history row opens inserted and updated codes", async () => {
  const user = userEvent.setup()
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    const url = String(input)
    if (url.endsWith("/api/auth/login")) {
      return new Response(JSON.stringify({ token: "token", user: admin, pages: adminPages }))
    }
    if (url.endsWith("/api/parts/import/history")) {
      return new Response(
        JSON.stringify([
          {
            id: 7,
            created_at: "2026-12-23T14:50:11+00:00",
            actor_id: 1,
            filename: "shop.xlsx",
            mode: "all",
            reactivate: false,
            inserted: 1,
            updated_parts: 1,
            new_operations: 0,
          },
        ]),
      )
    }
    if (url.endsWith("/api/parts/import/history/7")) {
      return new Response(
        JSON.stringify({
          id: 7,
          created_at: "2026-12-23T14:50:11+00:00",
          actor_id: 1,
          filename: "shop.xlsx",
          mode: "all",
          reactivate: false,
          inserted: 1,
          updated_parts: 1,
          new_operations: 0,
          inserted_items: [{ part_id: 11, code: "NEW-01", name: "Втулка" }],
          updated_items: [{ part_id: 12, code: "OLD-02", name: "Вал" }],
        }),
      )
    }
    return new Response("[]")
  })
  render(<App />)
  await enterAsAdmin(user)
  await user.click(screen.getAllByRole("link", { name: "Імпорт" })[0])
  await user.click(await screen.findByText("shop.xlsx"))
  const panel = await screen.findByRole("dialog")
  expect(panel).toHaveTextContent("shop.xlsx")
  expect(await within(panel).findByRole("link", { name: "NEW-01 · Втулка" })).toHaveAttribute(
    "href",
    "/parts?part=11&q=NEW-01",
  )
  expect(within(panel).getByRole("link", { name: "OLD-02 · Вал" })).toHaveAttribute(
    "href",
    "/parts?part=12&q=OLD-02",
  )
  await user.type(within(panel).getByLabelText("Пошук деталей застосування"), "NEW")
  expect(within(panel).getByRole("link", { name: "NEW-01 · Втулка" })).toBeInTheDocument()
  expect(within(panel).queryByRole("link", { name: "OLD-02 · Вал" })).not.toBeInTheDocument()
})

test("import history distinguishes unsaved lists from an empty apply", async () => {
  const user = userEvent.setup()
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    const url = String(input)
    if (url.endsWith("/api/auth/login")) {
      return new Response(JSON.stringify({ token: "token", user: admin, pages: adminPages }))
    }
    if (url.endsWith("/api/parts/import/history")) {
      return new Response(
        JSON.stringify([
          {
            id: 8,
            created_at: "2026-12-23T14:50:11+00:00",
            actor_id: 1,
            filename: "old.xlsx",
            mode: "all",
            reactivate: false,
            inserted: 2,
            updated_parts: 1,
            new_operations: 0,
          },
          {
            id: 9,
            created_at: "2026-12-25T10:00:00+00:00",
            actor_id: 1,
            filename: "same.xlsx",
            mode: "all",
            reactivate: false,
            inserted: 0,
            updated_parts: 0,
            new_operations: 0,
          },
        ]),
      )
    }
    if (url.endsWith("/api/parts/import/history/8")) {
      return new Response(
        JSON.stringify({
          id: 8,
          created_at: "2026-12-23T14:50:11+00:00",
          actor_id: 1,
          filename: "old.xlsx",
          mode: "all",
          reactivate: false,
          inserted: 2,
          updated_parts: 1,
          new_operations: 0,
          inserted_items: [],
          updated_items: [],
        }),
      )
    }
    if (url.endsWith("/api/parts/import/history/9")) {
      return new Response(
        JSON.stringify({
          id: 9,
          created_at: "2026-12-25T10:00:00+00:00",
          actor_id: 1,
          filename: "same.xlsx",
          mode: "all",
          reactivate: false,
          inserted: 0,
          updated_parts: 0,
          new_operations: 0,
          inserted_items: [],
          updated_items: [],
        }),
      )
    }
    return new Response("[]")
  })
  render(<App />)
  await enterAsAdmin(user)
  await user.click(screen.getAllByRole("link", { name: "Імпорт" })[0])
  await user.click(await screen.findByText("old.xlsx"))
  expect(
    await screen.findByText("Для цього застосування список деталей не збережено."),
  ).toBeInTheDocument()
  await user.click(screen.getByRole("button", { name: "Закрити" }))
  await user.click(await screen.findByText("same.xlsx"))
  expect(await screen.findByText("Деталей не додано й не змінено.")).toBeInTheDocument()
})

test("import history headings keep the filtered total across pages", async () => {
  const user = userEvent.setup()
  const inserted_items = Array.from({ length: 21 }, (_, index) => ({
    part_id: index + 1,
    code: `NEW-${String(index + 1).padStart(2, "0")}`,
    name: "Втулка",
  }))
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    const url = String(input)
    if (url.endsWith("/api/auth/login")) {
      return new Response(JSON.stringify({ token: "token", user: admin, pages: adminPages }))
    }
    if (url.endsWith("/api/parts/import/history")) {
      return new Response(
        JSON.stringify([
          {
            id: 10,
            created_at: "2026-12-25T10:00:00+00:00",
            actor_id: 1,
            filename: "many.xlsx",
            mode: "all",
            reactivate: false,
            inserted: 21,
            updated_parts: 0,
            new_operations: 0,
          },
        ]),
      )
    }
    if (url.endsWith("/api/parts/import/history/10")) {
      return new Response(
        JSON.stringify({
          id: 10,
          created_at: "2026-12-25T10:00:00+00:00",
          actor_id: 1,
          filename: "many.xlsx",
          mode: "all",
          reactivate: false,
          inserted: 21,
          updated_parts: 0,
          new_operations: 0,
          inserted_items,
          updated_items: [],
        }),
      )
    }
    return new Response("[]")
  })
  render(<App />)
  await enterAsAdmin(user)
  await user.click(screen.getAllByRole("link", { name: "Імпорт" })[0])
  await user.click(await screen.findByText("many.xlsx"))
  const panel = await screen.findByRole("dialog")
  expect(await within(panel).findByText("Нові · 21")).toBeInTheDocument()
  await user.click(within(panel).getByRole("link", { name: "На наступну сторінку" }))
  expect(within(panel).getByText("Нові · 21")).toBeInTheDocument()
  expect(within(panel).getByRole("link", { name: "NEW-21 · Втулка" })).toBeInTheDocument()
})

test("import routes_only editor keeps code and name locked", async () => {
  const user = userEvent.setup()
  const preview = {
    rows: 1,
    parts: 1,
    operations: 1,
    steps: 1,
    collapsed_routes: 0,
    new_parts: 0,
    updated_parts: 1,
    unchanged_parts: 0,
    renamed_parts: 0,
    absent_parts: 0,
    new_operations: 0,
    errors: [],
    inserted: 0,
    updated: 0,
    complexity_null: 0,
    norm_zero: 0,
    new_part_items: [],
    updated_part_items: [
      {
        code: "RTE-04",
        file_code: "RTE-04",
        name: "Втулка",
        part_id: 4,
        note: "оновлення",
        source: "RTE-04_Втулка",
        steps: [
          {
            step_no: 1,
            operation_name: "Балансування",
            norm_minutes: "5",
            complexity: 2,
          },
        ],
        route_diff: { summary: "Було 1 операція, стане 1 операція.", steps: [] },
      },
    ],
    renamed_part_items: [],
    absent_part_items: [],
    warning_items: [],
    error_items: [],
    preview_token: "preview-token",
  }
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = String(input)
    if (url.endsWith("/api/auth/login")) {
      return new Response(JSON.stringify({ token: "token", user: admin, pages: adminPages }))
    }
    if (url.includes("/api/operations")) {
      return new Response(JSON.stringify([sampleOperation]))
    }
    if (url.endsWith("/api/parts/import/preview") && init?.method === "POST") {
      return new Response(JSON.stringify(preview))
    }
    if (url.endsWith("/api/parts/import/history")) return new Response("[]")
    return new Response("[]")
  })

  render(<App />)
  await enterAsAdmin(user)
  await user.click(screen.getAllByRole("link", { name: "Імпорт" })[0])
  await user.click(screen.getByLabelText("Режим оновлення"))
  await user.click(await screen.findByRole("option", { name: "Лише маршрути" }))
  const file = new File(["xlsx"], "routes.xlsx", {
    type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  })
  await user.upload(screen.getByLabelText("Файл Excel"), file)
  await user.click(screen.getByRole("button", { name: "Переглянути" }))
  expect(await screen.findByRole("tab", { name: "Змінені · 1" })).toBeInTheDocument()
  expect(screen.queryByLabelText("Код позиції")).not.toBeInTheDocument()
  expect(screen.queryByLabelText("Назва позиції")).not.toBeInTheDocument()
  expect(screen.getByLabelText("Норма операції 1")).toBeInTheDocument()
})

test("admin opens the operator page", async () => {
  const user = userEvent.setup()
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    const url = String(input)
    if (url.endsWith("/api/auth/login")) {
      return new Response(JSON.stringify({ token: "token", user: admin, pages: adminPages }))
    }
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

  render(<App />)
  await enterAsAdmin(user)
  await user.click(screen.getAllByRole("link", { name: "Оператор" })[0])
  expect(await screen.findByRole("heading", { name: "Оператор" })).toBeInTheDocument()
  expect(await screen.findByText("Для цього виконавця завдань немає")).toBeInTheDocument()
})

test("an unsaved route draft does not follow the user to another part", async () => {
  const user = userEvent.setup()
  const bare = (id: number, code: string) => ({
    id,
    code,
    name: "Вал",
    description: "",
    is_active: true,
    route_step_count: 0,
    max_complexity: null,
    route_preview: [],
    created_at: "2026-03-18T10:00:00Z",
    updated_at: "2026-03-18T10:00:00Z",
  })
  const saved: Array<{ url: string; body: unknown }> = []
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = String(input)
    if (url.endsWith("/api/auth/login")) {
      return new Response(JSON.stringify({ token: "token", user: admin, pages: adminPages }))
    }
    if (init?.method === "PUT") {
      saved.push({ url, body: JSON.parse(String(init.body)) })
      return new Response("[]")
    }
    if (url.includes("/api/parts?")) {
      const items = [bare(1, "A-1"), bare(2, "B-2")]
      return new Response(JSON.stringify({ items, total: 2, limit: 50, offset: 0 }))
    }
    if (url.includes("/api/operations")) return new Response(JSON.stringify([sampleOperation]))
    return new Response("[]")
  })

  render(<App />)
  await enterAsAdmin(user)
  await user.click(screen.getAllByRole("link", { name: "Деталі" })[0])
  await user.click(await screen.findByRole("cell", { name: "A-1" }))
  await user.click(await screen.findByRole("button", { name: "Редагувати маршрут" }))
  await user.click(screen.getByRole("button", { name: "Додати операцію" }))
  expect(screen.getByLabelText("Норма операції 1")).toBeInTheDocument()

  const confirmLeave = vi.spyOn(window, "confirm").mockReturnValue(false)
  await user.click(screen.getByRole("cell", { name: "A-1" }))
  expect(confirmLeave).not.toHaveBeenCalled()
  expect(screen.getByLabelText("Норма операції 1")).toBeInTheDocument()
  await user.click(screen.getByRole("cell", { name: "B-2" }))
  await user.click(screen.getByRole("tab", { name: "Дублікати" }))
  await user.click(screen.getByRole("button", { name: "Закрити" }))
  expect(confirmLeave).toHaveBeenCalledTimes(3)
  expect(screen.getByLabelText("Норма операції 1")).toBeInTheDocument()

  confirmLeave.mockReturnValue(true)
  await user.click(screen.getByRole("cell", { name: "B-2" }))
  await user.click(await screen.findByRole("button", { name: "Редагувати маршрут" }))
  expect(screen.queryByLabelText("Норма операції 1")).not.toBeInTheDocument()
  await user.click(screen.getByRole("button", { name: "Зберегти маршрут" }))
  await waitFor(() => expect(saved).toHaveLength(1))
  expect(saved[0].url).toContain("/api/parts/2/route")
  expect(saved[0].body).toEqual([])
})

const professionsPage = {
  id: "professions",
  path: "/professions",
  title: "Професії",
  routes: ["professions.create", "professions.delete", "professions.list", "professions.update"],
}

const peopleWithProfessions = {
  ...peoplePage,
  routes: [...peoplePage.routes, "professions.list"],
}

test("professions are added, disabled and deleted only when unused", async () => {
  const user = userEvent.setup()
  let rows = [{ id: 1, name: "Токар", is_active: true, people_count: 2, people: [] }]
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = String(input)
    if (url.endsWith("/api/auth/login")) {
      return new Response(JSON.stringify({ token: "token", user: admin, pages: [professionsPage] }))
    }
    if (url.endsWith("/api/professions") && init?.method === "POST") {
      const body = JSON.parse(String(init.body)) as { name: string }
      if (body.name === "Токар") {
        return new Response(JSON.stringify({ detail: "Така професія вже є." }), { status: 409 })
      }
      const created = { id: 2, name: body.name, is_active: true, people_count: 0, people: [] }
      rows = [...rows, created]
      return new Response(JSON.stringify(created), { status: 201 })
    }
    if (url.endsWith("/api/professions/1") && init?.method === "PUT") {
      rows = rows.map((row) => (row.id === 1 ? { ...row, ...JSON.parse(String(init.body)) } : row))
      return new Response(JSON.stringify(rows[0]))
    }
    if (url.endsWith("/api/professions/2") && init?.method === "DELETE") {
      rows = rows.filter((row) => row.id !== 2)
      return new Response(null, { status: 204 })
    }
    if (url.endsWith("/api/professions")) return new Response(JSON.stringify(rows))
    return new Response("[]")
  })

  render(<App />)
  await enterAsAdmin(user)
  expect(await screen.findByRole("article", { name: "Токар" })).toBeInTheDocument()
  expect(screen.queryByRole("button", { name: "Видалити Токар" })).not.toBeInTheDocument()

  await user.click(screen.getByRole("button", { name: "Додати" }))
  await user.type(screen.getByLabelText("Назва"), "Токар")
  await user.click(screen.getByRole("button", { name: "Зберегти" }))
  expect(await screen.findByText("Така професія вже є.")).toBeInTheDocument()
  await user.clear(screen.getByLabelText("Назва"))
  await user.type(screen.getByLabelText("Назва"), "Слюсар")
  await user.click(screen.getByRole("button", { name: "Зберегти" }))
  expect(await screen.findByRole("article", { name: "Слюсар" })).toBeInTheDocument()

  await user.click(screen.getByRole("button", { name: "Вимкнути Токар" }))
  expect(await screen.findByRole("button", { name: "Увімкнути Токар" })).toBeInTheDocument()

  await user.click(screen.getByRole("button", { name: "Видалити Слюсар" }))
  await user.click(
    within(await screen.findByRole("dialog")).getByRole("button", { name: "Видалити" }),
  )
  await waitFor(() =>
    expect(screen.queryByRole("article", { name: "Слюсар" })).not.toBeInTheDocument(),
  )
})

test("profession is assigned only to selected people that the filter still shows", async () => {
  const user = userEvent.setup()
  const executor = {
    ...admin,
    role_id: 4,
    role_name: "Виконавець",
    patronymic: "",
    profession_id: null,
    profession_name: null,
  }
  const people = [
    { ...executor, id: 2, surname: "Горбань", name: "Олександр", employee_code: "000002" },
    { ...executor, id: 3, surname: "Рой", name: "Олександр", employee_code: "000003" },
    { ...executor, id: 4, surname: "Мовчан", name: "Микола", employee_code: "000004" },
  ]
  const sent: unknown[] = []
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = String(input)
    if (url.endsWith("/api/auth/login")) {
      return new Response(
        JSON.stringify({ token: "token", user: admin, pages: [peopleWithProfessions] }),
      )
    }
    if (url.endsWith("/api/roles")) return new Response(JSON.stringify(roles))
    if (url.endsWith("/api/professions")) {
      return new Response(
        JSON.stringify([
          { id: 7, name: "Токар", is_active: true, people_count: 0, people: [] },
          { id: 8, name: "Стара", is_active: false, people_count: 0, people: [] },
        ]),
      )
    }
    if (url.endsWith("/api/users/profession")) {
      sent.push(JSON.parse(String(init?.body)))
      return new Response(JSON.stringify({ changed: 2 }))
    }
    return new Response(JSON.stringify(people))
  })

  render(<App />)
  await enterAsAdmin(user)
  await screen.findByText("Мовчан Микола")
  await user.click(screen.getByRole("checkbox", { name: "Вибрати всіх" }))
  expect(screen.getByText("Вибрано: 3")).toBeInTheDocument()
  await user.type(screen.getByLabelText("Пошук людей"), "олександр")
  expect(screen.queryByText("Мовчан Микола")).not.toBeInTheDocument()
  expect(screen.getByText("Вибрано: 2")).toBeInTheDocument()

  expect(screen.getByRole("button", { name: "Призначити" })).toBeDisabled()
  await user.click(screen.getByRole("combobox", { name: "Професія для вибраних" }))
  expect(await screen.findByRole("option", { name: "Токар" })).toBeInTheDocument()
  expect(screen.queryByRole("option", { name: /Стара/ })).not.toBeInTheDocument()
  await user.click(screen.getByRole("option", { name: "Токар" }))
  await user.click(screen.getByRole("button", { name: "Призначити" }))

  await waitFor(() => expect(sent).toEqual([{ user_ids: [2, 3], profession_id: 7 }]))
  const row = await screen.findByRole("row", { name: /Горбань/ })
  await waitFor(() => expect(within(row).getByText(/Токар/)).toBeInTheDocument())
  expect(screen.queryByText(/Вибрано:/)).not.toBeInTheDocument()
})

test("person is saved with patronymic, profession and no phone", async () => {
  const user = userEvent.setup()
  let sent: Record<string, unknown> = {}
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = String(input)
    if (url.endsWith("/api/auth/login")) {
      return new Response(
        JSON.stringify({ token: "token", user: admin, pages: [peopleWithProfessions] }),
      )
    }
    if (url.endsWith("/api/roles")) return new Response(JSON.stringify(roles))
    if (url.endsWith("/api/professions")) {
      return new Response(
        JSON.stringify([{ id: 7, name: "Токар", is_active: true, people_count: 0, people: [] }]),
      )
    }
    if (url.endsWith("/api/users") && init?.method === "POST") {
      sent = JSON.parse(String(init.body)) as Record<string, unknown>
      return new Response(
        JSON.stringify({
          ...admin,
          ...sent,
          id: 2,
          employee_code: "000001",
          role_name: "Технолог",
          profession_name: "Токар",
        }),
        { status: 201 },
      )
    }
    return new Response(JSON.stringify([admin]))
  })

  render(<App />)
  await enterAsAdmin(user)
  await user.click(await screen.findByRole("button", { name: "Додати людину" }))
  await user.type(await screen.findByLabelText("Прізвище"), "Горбань")
  await user.type(screen.getByLabelText("По батькові"), "Леонідович")
  await user.click(screen.getByRole("combobox", { name: "Роль" }))
  await user.click(await screen.findByRole("option", { name: "Технолог" }))
  await user.click(screen.getByRole("combobox", { name: "Професія" }))
  await user.click(await screen.findByRole("option", { name: "Токар" }))
  fireEvent.change(screen.getByLabelText("Телефон"), { target: { value: "+380 50" } })
  await user.click(screen.getByRole("button", { name: "Зареєструвати" }))
  expect(await screen.findByRole("alert")).toHaveTextContent("Вкажіть телефон у форматі +380.")
  fireEvent.change(screen.getByLabelText("Телефон"), { target: { value: "" } })
  await user.click(screen.getByRole("button", { name: "Зареєструвати" }))

  const row = await screen.findByRole("row", { name: /Горбань/ })
  expect(within(row).getByText(/Леонідович/)).toBeInTheDocument()
  expect(within(row).getByText(/Токар/)).toBeInTheDocument()
  expect(sent).toMatchObject({ patronymic: "Леонідович", profession_id: 7, phone: "" })
})

function mockPeople(people: unknown[], onWrite?: (url: string, body: unknown) => unknown) {
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = String(input)
    if (url.endsWith("/api/auth/login")) {
      return new Response(
        JSON.stringify({ token: "token", user: admin, pages: [peopleWithProfessions] }),
      )
    }
    if (url.endsWith("/api/roles")) return new Response(JSON.stringify(roles))
    if (url.endsWith("/api/professions")) {
      return new Response(
        JSON.stringify([
          { id: 7, name: "Токар", is_active: true, people_count: 1, people: [] },
          { id: 8, name: "Слюсар", is_active: true, people_count: 1, people: [] },
        ]),
      )
    }
    if (init?.method === "PATCH") {
      return new Response(JSON.stringify(onWrite?.(url, JSON.parse(String(init.body)))))
    }
    return new Response(JSON.stringify(people))
  })
}

test("people counters filter the table and groups follow professions", async () => {
  const user = userEvent.setup()
  const turner = { ...executorPerson, patronymic: "", profession_id: 7, profession_name: "Токар" }
  mockPeople([
    { ...turner, id: 2, surname: "Яковенко", absence: "sick" },
    { ...turner, id: 3, surname: "Бойко", profession_id: 8, profession_name: "Слюсар" },
    { ...turner, id: 4, surname: "Гнатюк", name: "", profession_id: null, profession_name: null },
    { ...turner, id: 5, surname: "Дорош", phone: "", status: "disabled" },
  ])
  render(<App />)
  await enterAsAdmin(user)

  await screen.findByRole("row", { name: /Яковенко/ })
  const cells = () =>
    screen
      .getAllByRole("row")
      .slice(1)
      .map((row) => row.textContent)
  expect(cells()[0]).toBe("Слюсар · 1")
  expect(cells()[2]).toBe("Токар · 2")
  expect(cells()[5]).toBe("Без професії · 1")
  const views = within(screen.getByRole("group", { name: "Кого показати" }))
  // Вимкнені не рахуються серед незаповнених і відсутніх.
  expect(views.getByRole("button", { name: "Без телефону 0" })).toBeInTheDocument()
  await user.click(views.getByRole("button", { name: "Відсутні 1" }))
  expect(screen.getByRole("row", { name: /Яковенко/ })).toBeInTheDocument()
  expect(screen.queryByRole("row", { name: /Бойко/ })).not.toBeInTheDocument()
  await user.click(views.getByRole("button", { name: "Вимкнені 1" }))
  expect(screen.getByRole("row", { name: /Дорош/ })).toBeInTheDocument()

  await user.click(views.getByRole("button", { name: "Усі 4" }))
  await user.click(screen.getByRole("combobox", { name: "Групування" }))
  await user.click(await screen.findByRole("option", { name: "Без групування" }))
  expect(cells().map((text) => text?.slice(0, 5))).toEqual(["Бойко", "Гнатю", "Дорош", "Якове"])
  await user.click(screen.getByRole("button", { name: "Людина, за зростанням" }))
  expect(cells()[0]).toContain("Яковенко")
})

test("save and next walks through unfinished people and unsaved edits are guarded", async () => {
  const user = userEvent.setup()
  const base = {
    ...executorPerson,
    name: "",
    patronymic: "",
    profession_id: 7,
    profession_name: "Токар",
  }
  const first = { ...base, id: 2, surname: "Бойко" }
  const second = { ...base, id: 3, surname: "Гнатюк" }
  const sent: unknown[] = []
  mockPeople([first, second], (url, body) => {
    sent.push([url, body])
    return { ...first, ...(body as object) }
  })
  render(<App />)
  await enterAsAdmin(user)

  await user.click(await screen.findByRole("row", { name: /Бойко/ }))
  await user.type(within(await screen.findByRole("dialog")).getByLabelText("Ім’я"), "Іван")
  await user.click(screen.getByRole("button", { name: "Зберегти й далі" }))
  expect(await screen.findByRole("heading", { name: "Гнатюк" })).toBeInTheDocument()
  expect(sent).toEqual([["/api/users/2", { name: "Іван" }]])

  await user.type(screen.getByLabelText("Ім’я"), "Олег")
  await user.keyboard("{Escape}")
  expect(await screen.findByText("Закрити без збереження?")).toBeInTheDocument()
  await user.click(screen.getByRole("button", { name: "Повернутися" }))
  expect(screen.getByLabelText("Ім’я")).toHaveValue("Олег")
  await user.keyboard("{Escape}")
  await user.click(await screen.findByRole("button", { name: "Закрити без збереження" }))
  await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument())
  expect(sent).toHaveLength(1)
})

test("mechanic opens the list of stops under the shared menu", async () => {
  const user = userEvent.setup()
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input) =>
    String(input).endsWith("/api/auth/login")
      ? new Response(
          JSON.stringify({
            token: "token",
            user: { ...admin, role_name: "Механік" },
            pages: [{ id: "mechanic", path: "/mechanic", title: "Механік", routes: ["stops.list", "stops.fix"] }],
          }),
        )
      : new Response("[]"),
  )

  render(<App />)
  await enterAsAdmin(user)
  expect(await screen.findByRole("heading", { name: "Механік" })).toBeInTheDocument()
  expect(await screen.findByText("Поломок і зупинок немає.")).toBeInTheDocument()
})

test("another person's change arrives by itself and keeps an open route draft", async () => {
  const user = userEvent.setup()
  const routeStep = (norm: number) => ({
    id: 1,
    part_id: 1,
    step_no: 1,
    operation_id: sampleOperation.id,
    operation_name: sampleOperation.name,
    norm_minutes: norm,
    complexity: null,
  })
  let name = "Вал"
  let norm = 10
  let push: (text: string) => void = () => {}
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    const url = String(input)
    if (url.endsWith("/api/auth/login")) {
      return new Response(JSON.stringify({ token: "token", user: admin, pages: adminPages }))
    }
    if (url.endsWith("/api/events")) {
      const encoder = new TextEncoder()
      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          push = (text) => controller.enqueue(encoder.encode(text))
          push(": ok\n\n")
        },
      })
      return new Response(body, { headers: { "content-type": "text/event-stream" } })
    }
    if (url.includes("/route")) return new Response(JSON.stringify([routeStep(norm)]))
    if (url.includes("/api/parts?")) {
      const part = {
        id: 1,
        code: "A-1",
        name,
        description: "",
        is_active: true,
        route_step_count: 1,
        max_complexity: null,
        route_preview: [],
        created_at: "2026-03-18T10:00:00Z",
        updated_at: "2026-03-18T10:00:00Z",
      }
      return new Response(JSON.stringify({ items: [part], total: 1, limit: 50, offset: 0 }))
    }
    if (url.includes("/api/operations")) return new Response(JSON.stringify([sampleOperation]))
    return new Response("[]")
  })

  render(<App />)
  await enterAsAdmin(user)
  await user.click(screen.getAllByRole("link", { name: "Деталі" })[0])
  await user.click(await screen.findByRole("cell", { name: "A-1" }))
  await user.click(await screen.findByRole("button", { name: "Редагувати маршрут" }))
  const field = () => screen.getByLabelText("Норма операції 1")
  await waitFor(() => expect(field()).toHaveValue("10"))
  await user.clear(field())
  await user.type(field(), "77")

  name = "Вал новий"
  norm = 25
  push("data: catalog\n\n")
  expect(await screen.findByRole("cell", { name: /Вал новий/ })).toBeInTheDocument()
  expect(field()).toHaveValue("77")

  await user.click(screen.getByRole("button", { name: "Скасувати" }))
  await user.click(await screen.findByRole("button", { name: "Редагувати маршрут" }))
  await waitFor(() => expect(field()).toHaveValue("25"))
})

test("an ended login brings the person back to the login screen", async () => {
  const user = userEvent.setup()
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    const url = String(input)
    if (url.endsWith("/api/auth/login")) {
      return new Response(JSON.stringify({ token: "token", user: admin, pages: adminPages }))
    }
    if (url.endsWith("/api/events")) return new Response("{}", { status: 401 })
    return new Response("[]")
  })
  render(<App />)
  await user.type(screen.getByLabelText("Код"), "ADMIN1")
  await user.click(screen.getByRole("button", { name: "Увійти" }))
  expect(await screen.findByText("Вхід закінчився. Увійдіть ще раз.")).toBeInTheDocument()
  expect(screen.getByLabelText("Код")).toBeInTheDocument()
  expect(sessionStorage.getItem("mes-token")).toBeNull()
})
