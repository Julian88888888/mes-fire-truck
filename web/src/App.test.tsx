import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { beforeEach, expect, test, vi } from "vitest"

import { queryClient } from "@/api/query-client"

import App from "./App"

const roles = [
  { id: 1, code: "admin", name: "Адмін" },
  { id: 2, code: "manager", name: "Менеджер" },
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
    "users.create",
    "users.update",
    "users.delete",
    "users.history",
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
  "order_steps.assign",
  "order_steps.correct",
  "order_steps.finish",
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

const accountingPage = {
  id: "accounting",
  path: "/accounting",
  title: "Облік",
  routes: ["orders.list", "orders.load", "orders.read"],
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
  routes: ["parts.import", "parts.import.preview"],
}

const adminPages = [
  { id: "admin", path: "/admin", title: "Керування", routes: [] },
  peoplePage,
  { id: "operations", path: "/operations", title: "Операції", routes: operationRoutes },
  { id: "assignments", path: "/assignments", title: "Виконавці", routes: assignmentRoutes },
  partsPage,
  ordersPage,
  accountingPage,
  overviewPage,
  importPage,
]

const managerPeople = {
  id: "people",
  path: "/people",
  title: "Люди",
  routes: ["roles.list", "users.list", "users.update", "users.history"],
}

const managerPages = [
  { id: "manager", path: "/manager", title: "Менеджер", routes: [] },
  managerPeople,
  { id: "operations", path: "/operations", title: "Операції", routes: operationRoutes },
  { id: "assignments", path: "/assignments", title: "Виконавці", routes: assignmentRoutes },
  partsPage,
  ordersPage,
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

  expect(await screen.findByRole("button", { name: "Зареєструвати" })).toBeInTheDocument()
  await user.type(screen.getByLabelText("Прізвище"), "Коваленко")
  await user.type(screen.getByLabelText("Ім’я"), "Іван")
  fireEvent.change(screen.getByLabelText("Телефон"), { target: { value: "+380501112233" } })
  expect(screen.queryByLabelText("Код")).not.toBeInTheDocument()
  expect(screen.queryByRole("combobox", { name: "Операції" })).not.toBeInTheDocument()
  await user.click(screen.getByRole("combobox", { name: "Рівень кваліфікації" }))
  await user.click(await screen.findByRole("option", { name: "3" }))
  await user.click(screen.getByRole("button", { name: "Зареєструвати" }))

  expect(await screen.findByText("Коваленко")).toBeInTheDocument()
  expect(screen.getByText("Іван")).toBeInTheDocument()
  expect(screen.getByText("+380 50 111 22 33")).toBeInTheDocument()
  expect(screen.getByText("000001")).toBeInTheDocument()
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
  await user.type(await screen.findByLabelText("Прізвище"), "Коваленко")
  fireEvent.change(screen.getByLabelText("Телефон"), { target: { value: "+380501112233" } })
  expect(screen.queryByRole("combobox", { name: "Операції" })).not.toBeInTheDocument()
  await user.click(screen.getByRole("combobox", { name: "Рівень кваліфікації" }))
  await user.click(await screen.findByRole("option", { name: "2" }))
  await user.click(screen.getByRole("button", { name: "Зареєструвати" }))

  expect(await screen.findAllByText("Коваленко")).not.toHaveLength(0)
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
  }
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = String(input)
    if (url.endsWith("/api/auth/login")) {
      return new Response(JSON.stringify({ token: "token", user: admin, pages: [peoplePage] }))
    }
    if (url.endsWith("/api/roles")) return new Response(JSON.stringify(roles))
    if (init?.method === "PATCH") {
      const body = JSON.parse(String(init.body)) as { status: "active" | "disabled" }
      current = { ...current, status: body.status, absence: body.status === "disabled" ? "none" : current.absence }
      return new Response(JSON.stringify(current))
    }
    return new Response(JSON.stringify([current, admin]))
  })

  render(<App />)
  await enterAsAdmin(user)
  await user.click(await screen.findByRole("combobox", { name: "Стан Коваленко" }))
  await user.click(await screen.findByRole("option", { name: "Вимкнений" }))

  const row = () => screen.getByRole("row", { name: /Коваленко/ })
  expect(within(row()).getByRole("combobox", { name: "Стан Коваленко" })).toHaveTextContent("Вимкнений")
  expect(within(row()).getByText("Виконавець")).toBeInTheDocument()
  expect(screen.getByRole("row", { name: /Тест/ })).toBeInTheDocument()

  await user.click(screen.getByRole("combobox", { name: "Стан Коваленко" }))
  await user.click(await screen.findByRole("option", { name: "Активний" }))
  expect(screen.getByRole("combobox", { name: "Стан Коваленко" })).toHaveTextContent("Активний")
  expect(screen.getByRole("combobox", { name: "Роль Коваленко" })).toHaveTextContent("Виконавець")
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
        qualification_level: number
      }
      expect(body.phone).toBe("+380509998877")
      expect(body.qualification_level).toBe(2)
      return new Response(JSON.stringify({ ...other, surname: "Петренко", name: body.name, phone: body.phone }))
    }
    return new Response(JSON.stringify([other, admin]))
  })

  render(<App />)
  await enterAsAdmin(user)
  await user.click(await screen.findByRole("button", { name: "Редагувати Коваленко" }))
  const dialog = await screen.findByRole("dialog")
  await user.clear(within(dialog).getByLabelText("Прізвище"))
  await user.type(within(dialog).getByLabelText("Прізвище"), "Петренко")
  fireEvent.change(within(dialog).getByLabelText("Телефон"), { target: { value: "+380509998877" } })
  await user.click(within(dialog).getByRole("button", { name: "Зберегти" }))

  expect(await screen.findByText("Петренко")).toBeInTheDocument()
  expect(screen.getByText("000001")).toBeInTheDocument()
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
  await user.click(await screen.findByRole("button", { name: "Видалити Коваленко" }))
  const dialog = await screen.findByRole("dialog")
  await user.click(within(dialog).getByRole("button", { name: "Видалити" }))

  expect(screen.queryByText("Коваленко")).not.toBeInTheDocument()
  expect(screen.getByRole("row", { name: /Тест/ })).toBeInTheDocument()
  expect(screen.queryByRole("button", { name: "Видалити Тест" })).not.toBeInTheDocument()
})

test("admin sets vacation and changes the role of an active person", async () => {
  const user = userEvent.setup()
  let current = {
    id: 2,
    surname: "Коваленко",
    name: "Іван",
    phone: "+380501112233",
    employee_code: "EXEC03",
    role_id: 4,
    role_name: "Виконавець",
    status: "active" as const,
    absence: "none" as "none" | "vacation",
  }
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = String(input)
    if (url.endsWith("/api/auth/login")) {
      return new Response(JSON.stringify({ token: "token", user: admin, pages: [peoplePage] }))
    }
    if (url.endsWith("/api/roles")) return new Response(JSON.stringify(roles))
    if (init?.method === "PATCH") {
      const body = JSON.parse(String(init.body)) as { absence?: "vacation"; role_id?: number }
      if (body.absence) current = { ...current, absence: body.absence }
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
  await user.click(await screen.findByRole("combobox", { name: "Відсутність Коваленко" }))
  await user.click(await screen.findByRole("option", { name: "Відпустка" }))
  await user.click(screen.getByRole("combobox", { name: "Роль Коваленко" }))
  await user.click(await screen.findByRole("option", { name: "Технолог" }))

  expect(screen.getByRole("combobox", { name: "Відсутність Коваленко" })).toHaveTextContent("Відпустка")
  expect(screen.getByRole("combobox", { name: "Роль Коваленко" })).toHaveTextContent("Технолог")
  expect(screen.getByText("Коваленко")).toBeInTheDocument()
  expect(screen.getAllByText("Активний").length).toBeGreaterThan(0)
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
      return new Response(JSON.stringify({ ...executorPerson, surname: body.surname, name: body.name }), {
        status: 201,
      })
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
  await user.click(screen.getByRole("button", { name: "Зареєструвати" }))

  expect(await screen.findByText("000001")).toBeInTheDocument()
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
      return new Response(
        JSON.stringify({ ...executorPerson, role_id: 1, role_name: "Адмін" }),
        { status: 201 },
      )
    }
    if (init?.method === "PUT") throw new Error("операції не записують")
    if (url.endsWith("/api/users")) return new Response(JSON.stringify([admin]))
    return new Response("[]")
  })

  render(<App />)
  await enterAsAdmin(user)
  await user.click((await screen.findAllByRole("link", { name: "Люди" }))[0])
  expect(await screen.findByRole("combobox", { name: "Операції" })).toBeInTheDocument()
  expect(screen.getByRole("combobox", { name: "Рівень кваліфікації" })).toBeInTheDocument()
  await user.click(screen.getByRole("combobox", { name: "Роль" }))
  await user.click(await screen.findByRole("option", { name: "Адмін" }))
  expect(screen.queryByRole("combobox", { name: "Операції" })).not.toBeInTheDocument()
  expect(screen.queryByRole("combobox", { name: "Рівень кваліфікації" })).not.toBeInTheDocument()
  await user.type(screen.getByLabelText("Прізвище"), "Коваленко")
  fireEvent.change(screen.getByLabelText("Телефон"), { target: { value: "+380501112233" } })
  await user.click(screen.getByRole("button", { name: "Зареєструвати" }))
  expect(await screen.findAllByText("Коваленко")).not.toHaveLength(0)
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
  await user.click(await screen.findByRole("button", { name: "Редагувати Коваленко" }))
  const dialog = await screen.findByRole("dialog")
  expect(await within(dialog).findByRole("button", { name: "Прибрати Балансування" })).toBeInTheDocument()
  expect(within(dialog).queryByRole("combobox", { name: "Рівень Балансування" })).not.toBeInTheDocument()
  await user.click(within(dialog).getByRole("combobox", { name: "Рівень кваліфікації" }))
  await user.click(await screen.findByRole("option", { name: "4" }))
  await user.click(within(dialog).getByRole("button", { name: "Зберегти" }))
  expect(await screen.findByRole("button", { name: "Редагувати Коваленко" })).toBeInTheDocument()
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument()
})

test("manager edits executor operations and cannot register a person", async () => {
  const user = userEvent.setup()
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = String(input)
    if (url.endsWith("/api/auth/login")) {
      return new Response(
        JSON.stringify({ token: "token", user: { ...admin, role_name: "Менеджер" }, pages: managerPages }),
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
  expect(screen.queryByRole("button", { name: "Зареєструвати" })).not.toBeInTheDocument()
  await user.click(await screen.findByRole("button", { name: "Редагувати Коваленко" }))
  const dialog = await screen.findByRole("dialog")
  expect(await within(dialog).findByRole("button", { name: "Прибрати Балансування" })).toBeInTheDocument()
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
        JSON.stringify({ token: "token", user: { ...admin, role_name: "Менеджер" }, pages: managerPages }),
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
  await user.click(await screen.findByRole("button", { name: "Редагувати Коваленко" }))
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
      return new Response(JSON.stringify([{ operation_id: 2, code: "002", name: "Балансування", is_active: true }]))
    }
    if (url.endsWith("/api/users")) return new Response(JSON.stringify([executorPerson]))
    return new Response("[]")
  })

  render(<App />)
  await enterAsAdmin(user)
  await user.click((await screen.findAllByRole("link", { name: "Люди" }))[0])
  await user.click(await screen.findByRole("button", { name: "Редагувати Коваленко" }))
  const dialog = await screen.findByRole("dialog")
  expect(await within(dialog).findByRole("alert")).toHaveTextContent("Немає доступу.")
  expect(within(dialog).queryByRole("button", { name: "Прибрати Балансування" })).not.toBeInTheDocument()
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
  await user.click(await screen.findByRole("combobox", { name: "Роль Коваленко" }))
  await user.click(await screen.findByRole("option", { name: "Технолог" }))

  expect(await screen.findByRole("combobox", { name: "Роль Коваленко" })).toHaveTextContent("Технолог")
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
  await user.click(await screen.findByRole("button", { name: "Історія Коваленко" }))

  const dialog = await screen.findByRole("dialog")
  expect(within(dialog).getByText("Історія Коваленко")).toBeInTheDocument()
  expect(within(dialog).getByText("Роль: Виконавець → Менеджер")).toBeInTheDocument()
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
    if (url.endsWith("/api/users")) return new Response(JSON.stringify([executorPerson, other, admin]))
    return new Response("[]")
  })

  render(<App />)
  await enterAsAdmin(user)
  await user.click((await screen.findAllByRole("link", { name: "Люди" }))[0])
  await user.click(await screen.findByRole("button", { name: "Історія Коваленко" }))
  expect(await screen.findByText("Завантаження…")).toBeInTheDocument()
  await user.keyboard("{Escape}")
  await waitFor(() => {
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument()
  })
  await user.click(await screen.findByRole("button", { name: "Історія Петренко" }))

  const dialog = await screen.findByRole("dialog")
  expect(within(dialog).getByText("Історія Петренко")).toBeInTheDocument()
  expect(within(dialog).getByText("Створено")).toBeInTheDocument()
  releaseFirst?.()
  await waitFor(() => {
    expect(within(dialog).queryByText("Стан: Активний → Вимкнений")).not.toBeInTheDocument()
  })
  expect(within(dialog).getByText("Історія Петренко")).toBeInTheDocument()
  expect(within(dialog).getByText("Створено")).toBeInTheDocument()
})

test("manager home links to people and keeps later modules closed", async () => {
  const user = userEvent.setup()
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    const url = String(input)
    if (url.endsWith("/api/auth/login")) {
      return new Response(
        JSON.stringify({ token: "token", user: { ...admin, role_name: "Менеджер" }, pages: managerPages }),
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

  expect(await screen.findByRole("heading", { name: "Менеджер" })).toBeInTheDocument()
  expect(screen.getByText("Звіти")).toBeInTheDocument()
  expect(screen.getAllByRole("link", { name: "Завдання" }).length).toBeGreaterThan(0)
  expect(screen.getAllByText("Ще не підключено.").length).toBeGreaterThan(0)

  await user.click(screen.getAllByRole("link", { name: "Люди" })[0])

  expect(await screen.findByRole("button", { name: "Редагувати Коваленко" })).toBeInTheDocument()
  expect(screen.queryByRole("button", { name: "Зареєструвати" })).not.toBeInTheDocument()
  expect(screen.queryByRole("button", { name: "Видалити Коваленко" })).not.toBeInTheDocument()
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

test("executor sees assigned operations and no catalog buttons", async () => {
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
    if (url.endsWith("/api/me/tasks")) return new Response("[]")
    return new Response("[]")
  })

  render(<App />)
  await enterAsAdmin(user)

  expect(await screen.findByRole("heading", { name: "Виконавець" })).toBeInTheDocument()
  expect(await screen.findByText("Балансування")).toBeInTheDocument()
  expect(screen.getByText("Рівень кваліфікації: 3")).toBeInTheDocument()
  expect(screen.queryByRole("columnheader", { name: "Рівень" })).not.toBeInTheDocument()
  expect(screen.getByText("Мої завдання")).toBeInTheDocument()
  expect(await screen.findByText("Завдань немає.")).toBeInTheDocument()
  expect(screen.getByText("Сканування")).toBeInTheDocument()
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
      const body = JSON.parse(String(init.body)) as { code: string; name: string; description?: string }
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
  await user.type(screen.getByLabelText("Код"), "164-00-00-04")
  await user.type(screen.getByLabelText("Назва"), "Болт")
  await user.click(screen.getByRole("button", { name: "Зберегти" }))
  expect(await screen.findByRole("heading", { name: "Маршрут деталі" })).toBeInTheDocument()
  expect(screen.getByText("164-00-00-04 — Болт")).toBeInTheDocument()
  expect(screen.getAllByText(/Кроків: 0/).length).toBeGreaterThan(0)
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
  expect(screen.getAllByText("Балансування")).toHaveLength(2)
  expect(screen.getByText("Норма: 0.5 хв")).toBeInTheDocument()
  expect(screen.getByText("Норма: 5.3 хв")).toBeInTheDocument()
  expect(screen.getByText("Складність: 2")).toBeInTheDocument()
  expect(screen.queryByRole("button", { name: "Прибрати" })).not.toBeInTheDocument()
  expect(screen.queryByRole("button", { name: "Зберегти маршрут" })).not.toBeInTheDocument()
  await user.click(screen.getByRole("button", { name: "Редагувати маршрут" }))
  expect(screen.getByLabelText("Операція кроку 1")).toBeInTheDocument()
  expect(screen.getByLabelText("Операція кроку 2")).toBeInTheDocument()
  expect(screen.getByLabelText("Норма кроку 1")).toHaveValue("0.5")
  expect(screen.getByLabelText("Норма кроку 2")).toHaveValue("5.3")
  expect(screen.getByLabelText("Складність кроку 2")).toBeInTheDocument()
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
  expect(screen.queryByText("Кроків ще немає.")).not.toBeInTheDocument()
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
  expect(screen.getByText("Маршрут: немає кроків → Маршрут змінено")).toBeInTheDocument()
  expect(
    screen.getByText("Маршрут: немає кроків → 1. 002 · 0.5 хв; 2. 002 · 5.3 хв, скл. 2"),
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
  await user.click(screen.getByRole("button", { name: "Зберегти" }))

  expect(await screen.findByText("Маркування")).toBeInTheDocument()
  expect(screen.getByText("115")).toBeInTheDocument()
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
  await user.click(await screen.findAllByRole("link", { name: "Операції" }).then((links) => links[0]))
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
  await user.click(await screen.findAllByRole("link", { name: "Виконавці" }).then((links) => links[0]))
  expect(await screen.findByRole("columnheader", { name: "Рівень кваліфікації" })).toBeInTheDocument()
  expect(screen.getByRole("cell", { name: "4" })).toBeInTheDocument()
  expect(screen.getByText("Операцій немає.")).toBeInTheDocument()
  expect(screen.getByRole("tab", { name: "Усі" })).toBeInTheDocument()
  await user.click(await screen.findByRole("cell", { name: "Коваленко" }))
  const panel = await screen.findByRole("dialog")
  expect(within(panel).getByRole("heading", { name: "Операції виконавця" })).toBeInTheDocument()
  expect(await within(panel).findByText("Рівень кваліфікації: 4")).toBeInTheDocument()
  expect(within(panel).queryByRole("combobox", { name: "Рівень Балансування" })).not.toBeInTheDocument()
  await user.click(await within(panel).findByRole("combobox", { name: "Операції" }))
  await user.click(await screen.findByRole("option", { name: /Балансування/ }))
  await user.click(screen.getByRole("button", { name: "Додати вибрані" }))
  expect(await within(panel).findByRole("button", { name: "Прибрати Балансування" })).toBeInTheDocument()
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
  await user.click(await screen.findAllByRole("link", { name: "Виконавці" }).then((links) => links[0]))
  await user.click(await screen.findByRole("cell", { name: "Коваленко" }))
  const panel = await screen.findByRole("dialog")
  await user.click(await within(panel).findByRole("combobox", { name: "Операції" }))
  await user.click(await screen.findByRole("option", { name: /Зачищення/ }))
  await user.click(screen.getByRole("option", { name: /Розмітка/ }))
  expect(within(panel).queryByRole("button", { name: "Прибрати Зачищення" })).not.toBeInTheDocument()
  await user.click(screen.getByRole("button", { name: "Додати вибрані" }))
  expect(await within(panel).findByRole("button", { name: "Прибрати Зачищення" })).toBeInTheDocument()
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
  await user.click(await screen.findAllByRole("link", { name: "Виконавці" }).then((links) => links[0]))
  await user.click(await screen.findByRole("cell", { name: "Коваленко" }))
  const panel = await screen.findByRole("dialog")
  fireEvent.change(await within(panel).findByLabelText("Список операцій"), {
    target: { value: "Зачищення, Розмітка, різьбонарізування" },
  })
  await user.click(within(panel).getByRole("button", { name: "Додати зі списку" }))
  expect(await within(panel).findByRole("button", { name: "Прибрати Зачищення" })).toBeInTheDocument()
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
  await user.click(await screen.findAllByRole("link", { name: "Виконавці" }).then((links) => links[0]))
  expect(await screen.findByText("Коваленко")).toBeInTheDocument()
  await user.type(screen.getByLabelText("Пошук виконавців"), "Бойко")
  expect(await screen.findByText("Бойко")).toBeInTheDocument()
  expect(screen.queryByText("Коваленко")).not.toBeInTheDocument()
  expect(requests.some((url) => url.includes("q=%D0%91%D0%BE%D0%B9%D0%BA%D0%BE") || url.includes("q=Бойко"))).toBe(
    true,
  )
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
  await user.click(await screen.findAllByRole("link", { name: "Виконавці" }).then((links) => links[0]))
  await user.click(await screen.findByRole("cell", { name: "Коваленко" }))
  const panel = await screen.findByRole("dialog")
  await user.click(await within(panel).findByRole("combobox", { name: "Операції" }))
  await user.click(screen.getByRole("button", { name: "Вибрати всі" }))
  await user.click(screen.getByRole("button", { name: "Додати вибрані" }))
  expect(await within(panel).findByRole("button", { name: "Прибрати Балансування" })).toBeInTheDocument()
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
  await user.click(await screen.findAllByRole("link", { name: "Виконавці" }).then((links) => links[0]))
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
      return new Response(JSON.stringify(people.find((person) => person.id === 21)?.operations ?? []))
    }
    if (url.includes("/api/users/21/operations")) {
      return new Response(JSON.stringify(people.find((person) => person.id === 21)?.operations ?? []))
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
  await user.click(await screen.findAllByRole("link", { name: "Виконавці" }).then((links) => links[0]))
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
  await user.click(await screen.findAllByRole("link", { name: "Виконавці" }).then((links) => links[0]))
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
  await user.click(await screen.findAllByRole("link", { name: "Виконавці" }).then((links) => links[0]))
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
  await user.click(await screen.findAllByRole("link", { name: "Виконавці" }).then((links) => links[0]))
  expect(await screen.findByText("Коваленко")).toBeInTheDocument()
  expect(await screen.findByText("Немає доступу.")).toBeInTheDocument()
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
  await user.click(await screen.findAllByRole("link", { name: "Виконавці" }).then((links) => links[0]))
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

  expect(await screen.findByRole("button", { name: "Зареєструвати" })).toBeInTheDocument()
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
      const visible = hasRoute === "false" ? parts.filter((part) => part.route_step_count === 0) : parts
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
  await user.click(screen.getByRole("button", { name: "Додати крок" }))
  await user.click(screen.getByLabelText("Операція кроку 1"))
  await user.click(await screen.findByRole("option", { name: "Балансування" }))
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

test("admin opens orders, sees load and can launch a batch", async () => {
  const user = userEvent.setup()
  let stepStatus = "assigned"
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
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
            open_minutes: "120",
            capacity_minutes: 960,
            open_steps: 1,
          },
        ]),
      )
    }
    if (url.endsWith("/api/orders/1")) {
      return new Response(
        JSON.stringify({
          id: 1,
          number: "Н-0001",
          part_id: 4,
          part_code: "164-00-00-04",
          part_name: "Болт",
          quantity: 40,
          planned_on: "2026-12-21",
          status: "in_progress",
          qty_current: 40,
          qty_scrap: 0,
          qty_finished: null,
          current_step_no: 1,
          current_operation: "002 Балансування",
          current_assignee: "Бахмач",
          created_at: "2026-12-21T10:00:00+00:00",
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
              qty_good: null,
              qty_scrap: null,
              scrap_note: "",
              planned_minutes: "400",
              assignee_id: 8,
              assignee_name: "Бахмач",
              status: stepStatus,
              assigned_at: "2026-12-21T10:00:00+00:00",
              started_at: stepStatus === "in_progress" ? "2026-12-21T10:05:00+00:00" : null,
              finished_at: null,
            },
          ],
        }),
      )
    }
    if (url.endsWith("/api/order-steps/11/start") && init?.method === "POST") {
      stepStatus = "in_progress"
      return new Response(
        JSON.stringify({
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
          qty_good: null,
          qty_scrap: null,
          scrap_note: "",
          planned_minutes: "400",
          assignee_id: 8,
          assignee_name: "Бахмач",
          status: "in_progress",
          assigned_at: "2026-12-21T10:00:00+00:00",
          started_at: "2026-12-21T10:05:00+00:00",
          finished_at: null,
        }),
      )
    }
    if (url.includes("/api/orders")) {
      return new Response(
        JSON.stringify({
          items: [
            {
              id: 1,
              number: "Н-0001",
              part_id: 4,
              part_code: "164-00-00-04",
              part_name: "Болт",
              quantity: 40,
              planned_on: "2026-12-21",
              status: "in_progress",
              qty_current: 40,
              qty_scrap: 0,
              qty_finished: null,
              current_step_no: 1,
              current_operation: "002 Балансування",
              current_assignee: "Бахмач",
              created_at: "2026-12-21T10:00:00+00:00",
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
                  qty_good: null,
                  qty_scrap: null,
                  scrap_note: "",
                  planned_minutes: "400",
                  assignee_id: 8,
                  assignee_name: "Бахмач",
                  status: "assigned",
                  assigned_at: "2026-12-21T10:00:00+00:00",
                  started_at: null,
                  finished_at: null,
                },
                {
                  id: 12,
                  order_id: 1,
                  order_number: "Н-0001",
                  part_code: "164-00-00-04",
                  part_name: "Болт",
                  step_no: 2,
                  operation_id: 13,
                  operation_code: "013",
                  operation_name: "Вирубування",
                  norm_minutes: "5",
                  qty_in: 40,
                  qty_good: null,
                  qty_scrap: null,
                  scrap_note: "",
                  planned_minutes: "200",
                  assignee_id: 9,
                  assignee_name: "Коваль",
                  status: "waiting",
                  assigned_at: null,
                  started_at: null,
                  finished_at: null,
                },
              ],
            },
          ],
          total: 1,
          limit: 50,
          offset: 0,
        }),
      )
    }
    if (url.includes("/api/parts")) {
      return new Response(JSON.stringify({ items: [], total: 0, limit: 50, offset: 0 }))
    }
    if (url.endsWith("/api/users/8/operations")) {
      return new Response(
        JSON.stringify([
          { operation_id: 2, code: "002", name: "Балансування", is_active: true },
          { operation_id: 15, code: "015", name: "Відрізна", is_active: true },
          ...Array.from({ length: 18 }, (_, index) => ({
            operation_id: 100 + index,
            code: String(200 + index).padStart(3, "0"),
            name: `Операція ${index + 1}`,
            is_active: true,
          })),
        ]),
      )
    }
    return new Response("[]")
  })

  render(<App />)
  await enterAsAdmin(user)
  await user.click(screen.getAllByRole("link", { name: "Завдання" })[0])

  expect(await screen.findByRole("heading", { name: "Завдання" })).toBeInTheDocument()
  expect(await screen.findByText("Н-0001")).toBeInTheDocument()
  expect(screen.getByText("164-00-00-04 · Болт")).toBeInTheDocument()
  const chain = screen.getByRole("list", { name: "Ланцюжок" })
  expect(chain).toHaveAttribute("data-orientation", "horizontal")
  expect(within(chain).getByText("002 Балансування")).toBeInTheDocument()
  expect(within(chain).getByText("013 Вирубування")).toBeInTheDocument()
  expect(within(chain).getByText(/Призначено/)).toBeInTheDocument()
  expect(within(chain).getByRole("button", { name: "Бахмач" })).toBeInTheDocument()
  expect(within(chain).getByText(/Очікує/)).toBeInTheDocument()
  expect(within(chain).getByRole("button", { name: "Коваль" })).toBeInTheDocument()
  expect(within(chain).getByText("002 Балансування").closest("[data-tone]")).toHaveAttribute("data-tone", "ready")
  expect(within(chain).getByText("013 Вирубування").closest("[data-tone]")).toHaveAttribute("data-tone", "next")
  expect(screen.getByText("Колір: у роботі, далі, зроблено.")).toBeInTheDocument()
  expect(screen.getByRole("button", { name: "Видалити Н-0001" })).toBeInTheDocument()
  expect(screen.getByRole("button", { name: "Запустити партію" })).toBeInTheDocument()

  await user.click(within(chain).getByRole("button", { name: "Бахмач" }))
  const operationsDialog = await screen.findByRole("dialog")
  expect(within(operationsDialog).getByRole("heading", { name: "Бахмач" })).toBeInTheDocument()
  expect(within(operationsDialog).getByText("002")).toBeInTheDocument()
  expect(within(operationsDialog).getByText("Балансування")).toBeInTheDocument()
  expect(within(operationsDialog).getByText("015")).toBeInTheDocument()
  expect(within(operationsDialog).getByText("Відрізна")).toBeInTheDocument()
  expect(within(operationsDialog).getByText("Операція 18")).toBeInTheDocument()
  expect(within(operationsDialog).getByRole("table").closest(".overflow-y-auto")).toHaveClass(
    "max-h-72",
    "overflow-y-auto",
  )
  await user.keyboard("{Escape}")

  await user.click(screen.getByText("Н-0001"))
  expect(await screen.findByRole("button", { name: "Взяв у роботу" })).toBeInTheDocument()
  expect(screen.queryByRole("button", { name: "Зробив" })).not.toBeInTheDocument()
  expect(screen.queryByRole("button", { name: "Закрити крок" })).not.toBeInTheDocument()
  await user.click(screen.getByRole("button", { name: "Взяв у роботу" }))
  expect(await screen.findByRole("button", { name: "Зробив" })).toBeInTheDocument()
  expect(screen.queryByRole("button", { name: "Взяв у роботу" })).not.toBeInTheDocument()
  await user.keyboard("{Escape}")

  await user.click(screen.getByRole("tab", { name: "Завантаженість" }))
  expect(await screen.findByText("Бахмач")).toBeInTheDocument()
  expect(screen.getByText("120 / 960")).toBeInTheDocument()

  await user.click(screen.getByRole("button", { name: "Запустити партію" }))
  expect(await screen.findByRole("heading", { name: "Запустити партію" })).toBeInTheDocument()
  expect(screen.getByText("Дата завдання — сьогодні. Можна додати кілька рядків або вставити список.")).toBeInTheDocument()
})

test("admin deletes an order from the list", async () => {
  const user = userEvent.setup()
  let items = [
    {
      id: 1,
      number: "Н-0001",
      part_id: 4,
      part_code: "164-00-00-04",
      part_name: "Болт",
      quantity: 40,
      planned_on: "2026-12-21",
      status: "in_progress",
      qty_current: 40,
      qty_scrap: 0,
      qty_finished: null,
      current_step_no: 1,
      current_operation: "002 Балансування",
      current_assignee: "Бахмач",
      created_at: "2026-12-21T10:00:00+00:00",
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
          qty_good: null,
          qty_scrap: null,
          scrap_note: "",
          planned_minutes: "400",
          assignee_id: 8,
          assignee_name: "Бахмач",
          status: "assigned",
          assigned_at: "2026-12-21T10:00:00+00:00",
          started_at: null,
          finished_at: null,
        },
      ],
    },
  ]
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = String(input)
    if (url.endsWith("/api/auth/login")) {
      return new Response(JSON.stringify({ token: "token", user: admin, pages: adminPages }))
    }
    if (url.includes("/api/orders/load")) return new Response("[]")
    if (url.endsWith("/api/orders/1") && init?.method === "DELETE") {
      items = []
      return new Response(null, { status: 204 })
    }
    if (url.includes("/api/orders")) {
      return new Response(JSON.stringify({ items, total: items.length, limit: 50, offset: 0 }))
    }
    if (url.includes("/api/parts")) {
      return new Response(JSON.stringify({ items: [], total: 0, limit: 50, offset: 0 }))
    }
    return new Response("[]")
  })

  render(<App />)
  await enterAsAdmin(user)
  await user.click(screen.getAllByRole("link", { name: "Завдання" })[0])
  expect(await screen.findByText("Н-0001")).toBeInTheDocument()
  await user.click(screen.getByRole("button", { name: "Видалити Н-0001" }))
  expect(await screen.findByRole("heading", { name: "Видалити Н-0001?" })).toBeInTheDocument()
  await user.click(screen.getByRole("button", { name: "Видалити" }))
  expect(await screen.findByText("Завдань немає.")).toBeInTheDocument()
})

test("admin orders list returns to the previous page after deleting the last row", async () => {
  const user = userEvent.setup()
  let items = Array.from({ length: 51 }, (_, index) => ({
    id: index + 1,
    number: `Н-${String(index + 1).padStart(4, "0")}`,
    part_id: 4,
    part_code: "164-00-00-04",
    part_name: "Болт",
    quantity: 2,
    planned_on: "2026-12-21",
    status: "in_progress",
    qty_current: 2,
    qty_scrap: 0,
    qty_finished: null,
    current_step_no: 1,
    current_operation: "002 Балансування",
    current_assignee: "Бахмач",
    created_at: "2026-12-21T10:00:00+00:00",
    steps: [],
  }))
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = String(input)
    if (url.endsWith("/api/auth/login")) {
      return new Response(JSON.stringify({ token: "token", user: admin, pages: adminPages }))
    }
    if (url.includes("/api/orders/load")) return new Response("[]")
    const deleted = url.match(/\/api\/orders\/(\d+)$/)
    if (deleted && init?.method === "DELETE") {
      const id = Number(deleted[1])
      items = items.filter((order) => order.id !== id)
      return new Response(null, { status: 204 })
    }
    if (url.includes("/api/orders")) {
      const parsed = new URL(url, "http://localhost")
      const offset = Number(parsed.searchParams.get("offset") ?? "0")
      const limit = Number(parsed.searchParams.get("limit") ?? "50")
      return new Response(
        JSON.stringify({
          items: items.slice(offset, offset + limit),
          total: items.length,
          limit,
          offset,
        }),
      )
    }
    if (url.includes("/api/parts")) {
      return new Response(JSON.stringify({ items: [], total: 0, limit: 50, offset: 0 }))
    }
    return new Response("[]")
  })

  render(<App />)
  await enterAsAdmin(user)
  await user.click(screen.getAllByRole("link", { name: "Завдання" })[0])
  expect(await screen.findByText("Н-0001")).toBeInTheDocument()
  await user.click(screen.getByRole("link", { name: "На наступну сторінку" }))
  expect(await screen.findByText("Н-0051")).toBeInTheDocument()
  expect(screen.getByText("Сторінка 2 з 2")).toBeInTheDocument()
  await user.click(screen.getByRole("button", { name: "Видалити Н-0051" }))
  expect(await screen.findByRole("heading", { name: "Видалити Н-0051?" })).toBeInTheDocument()
  await user.click(screen.getByRole("button", { name: "Видалити" }))
  expect(await screen.findByText("Н-0001")).toBeInTheDocument()
  expect(screen.queryByText("Н-0051")).not.toBeInTheDocument()
  expect(screen.queryByText("Сторінка 2 з 2")).not.toBeInTheDocument()
})

test("admin corrects quantities only while the order is open", async () => {
  const user = userEvent.setup()
  const doneStep = {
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
    scrap_note: "",
    planned_minutes: "400",
    assignee_id: 8,
    assignee_name: "Бахмач",
    status: "done",
    assigned_at: "2026-12-21T10:00:00+00:00",
    started_at: "2026-12-21T10:05:00+00:00",
    finished_at: "2026-12-21T10:20:00+00:00",
  }
  const openOrder = {
    id: 1,
    number: "Н-0001",
    part_id: 4,
    part_code: "164-00-00-04",
    part_name: "Болт",
    quantity: 40,
    planned_on: "2026-12-21",
    status: "in_progress",
    qty_current: 38,
    qty_scrap: 2,
    qty_finished: null,
    current_step_no: 2,
    current_operation: "013 Вирубування",
    current_assignee: "Коваль",
    created_at: "2026-12-21T10:00:00+00:00",
    steps: [doneStep],
  }
  const cancelledOrder = { ...openOrder, id: 2, number: "Н-0002", status: "cancelled", current_step_no: null }
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    const url = String(input)
    if (url.endsWith("/api/auth/login")) {
      return new Response(JSON.stringify({ token: "token", user: admin, pages: adminPages }))
    }
    if (url.includes("/api/orders/load")) return new Response("[]")
    if (url.endsWith("/api/orders/1")) return new Response(JSON.stringify(openOrder))
    if (url.endsWith("/api/orders/2")) return new Response(JSON.stringify(cancelledOrder))
    if (url.includes("/api/orders")) {
      return new Response(
        JSON.stringify({
          items: [openOrder, cancelledOrder],
          total: 2,
          limit: 50,
          offset: 0,
        }),
      )
    }
    return new Response("[]")
  })

  render(<App />)
  await enterAsAdmin(user)
  await user.click(screen.getAllByRole("link", { name: "Завдання" })[0])
  expect(await screen.findByText("Н-0001")).toBeInTheDocument()
  await user.click(screen.getByText("Н-0001"))
  expect(await screen.findByRole("button", { name: "Виправити кількості" })).toBeInTheDocument()
  await user.keyboard("{Escape}")
  await user.click(screen.getByText("Н-0002"))
  expect(await screen.findByRole("heading", { name: "Н-0002" })).toBeInTheDocument()
  expect(screen.getAllByText("Скасовано").length).toBeGreaterThan(0)
  expect(screen.queryByRole("button", { name: "Виправити кількості" })).not.toBeInTheDocument()
})

test("admin pastes a shop list into a batch launch", async () => {
  const user = userEvent.setup()
  const catalog = [
    {
      id: 11,
      code: "В-00-08",
      name: "Прокладка",
      description: "",
      is_active: true,
      route_step_count: 2,
      max_complexity: null,
      created_at: "2026-12-21T10:00:00+00:00",
      updated_at: "2026-12-21T10:00:00+00:00",
    },
    {
      id: 12,
      code: "442R-15-17-03",
      name: "Труба",
      description: "",
      is_active: true,
      route_step_count: 3,
      max_complexity: null,
      created_at: "2026-12-21T10:00:00+00:00",
      updated_at: "2026-12-21T10:00:00+00:00",
    },
  ]
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    const url = String(input)
    if (url.endsWith("/api/auth/login")) {
      return new Response(JSON.stringify({ token: "token", user: admin, pages: adminPages }))
    }
    if (url.includes("/api/orders/load")) return new Response("[]")
    if (url.includes("/api/orders")) {
      return new Response(JSON.stringify({ items: [], total: 0, limit: 50, offset: 0 }))
    }
    if (url.includes("/api/parts")) {
      const query = new URL(url, "http://local").searchParams.get("q") ?? ""
      const items = catalog.filter((part) => part.code.includes(query) || part.name.includes(query))
      return new Response(JSON.stringify({ items, total: items.length, limit: 50, offset: 0 }))
    }
    return new Response("[]")
  })

  render(<App />)
  await enterAsAdmin(user)
  await user.click(screen.getAllByRole("link", { name: "Завдання" })[0])
  await user.click(await screen.findByRole("button", { name: "Запустити партію" }))
  await user.click(screen.getByLabelText("Список деталей"))
  await user.paste("В-00-08_Прокладка {X}\t24\n442R-15-17-03_Труба\t6")
  await user.click(screen.getByRole("button", { name: "Додати зі списку" }))

  expect(await screen.findByText("Додано 2.")).toBeInTheDocument()
  expect(screen.getByLabelText("Деталь рядка 1")).toHaveTextContent("В-00-08 · Прокладка")
  expect(screen.getByLabelText("Деталь рядка 2")).toHaveTextContent("442R-15-17-03 · Труба")
  expect(screen.getAllByLabelText("Кількість")[0]).toHaveValue("24")
  expect(screen.getAllByLabelText("Кількість")[1]).toHaveValue("6")
})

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
    if (url.endsWith("/api/me/tasks")) return new Response(JSON.stringify(tasks))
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
  expect(screen.getByRole("button", { name: "Взяв у роботу" })).toBeInTheDocument()
  expect(screen.queryByRole("button", { name: "Зробив" })).not.toBeInTheDocument()
  await user.click(screen.getByRole("button", { name: "Взяв у роботу" }))
  expect(await screen.findByText("У роботі")).toBeInTheDocument()
  expect(screen.queryByRole("button", { name: "Взяв у роботу" })).not.toBeInTheDocument()
  await user.click(screen.getByRole("button", { name: "Зробив" }))
  expect(await screen.findByRole("heading", { name: "Зробив" })).toBeInTheDocument()
  await user.click(screen.getByRole("button", { name: "Зберегти" }))
  expect(await screen.findByText("Завдань немає.")).toBeInTheDocument()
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
    if (url.endsWith("/api/me/tasks")) return new Response(JSON.stringify(tasks))
    return new Response("[]")
  })

  render(<App />)
  await enterAsAdmin(user)

  expect(await screen.findByText("Н-0001 · 164-00-00-04 Болт")).toBeInTheDocument()
  expect(screen.getByText("Н-0002 · 164-00-00-04 Болт")).toBeInTheDocument()
  expect(screen.getByRole("button", { name: "Зробив" })).toBeInTheDocument()
  expect(screen.queryByRole("button", { name: "Взяв у роботу" })).not.toBeInTheDocument()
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
                qty_current: 38,
                qty_scrap: 2,
                qty_finished: 38,
                current_step_no: null,
                current_operation: null,
                current_assignee: null,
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
                    scrap_note: "",
                    planned_minutes: "400",
                    assignee_id: 8,
                    assignee_name: "Бахмач",
                    status: "done",
                    assigned_at: "2026-12-21T08:00:00+00:00",
                    started_at: "2026-12-21T08:10:00+00:00",
                    finished_at: "2026-12-21T09:10:00+00:00",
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
                qty_current: 12,
                qty_scrap: 0,
                qty_finished: null,
                current_step_no: 1,
                current_operation: "002 Балансування",
                current_assignee: "Бахмач",
                created_at: "2026-12-21T09:00:00+00:00",
                steps: [],
              },
            ]
      return new Response(JSON.stringify({ items, total: items.length ? 51 : 0, limit: 50, offset: 0 }))
    }
    return new Response("[]")
  })

  render(<App />)
  await enterAsAdmin(user)
  await user.click(screen.getAllByRole("link", { name: "Облік" })[0])

  expect(await screen.findByRole("heading", { name: "Облік" })).toBeInTheDocument()
  expect(await screen.findByText("Н-0001")).toBeInTheDocument()
  expect(screen.getByText("Н-0002")).toBeInTheDocument()
  expect(screen.getAllByText("164-00-00-04 · Болт")).toHaveLength(2)
  expect(screen.getByText("38 / 2")).toBeInTheDocument()
  expect(screen.getByText("12 / 0")).toBeInTheDocument()
  expect(screen.queryByText("null / 0")).not.toBeInTheDocument()
  expect(screen.getByText("Взяв: 21.12.2026, 10:10:00")).toBeInTheDocument()
  expect(screen.getByText("Передав: 21.12.2026, 11:10:00")).toBeInTheDocument()
  expect(screen.getByText("Робота: 60 хв")).toBeInTheDocument()
  expect(screen.getByText("У нормі")).toBeInTheDocument()
  expect(screen.getByRole("link", { name: "На наступну сторінку" })).toBeInTheDocument()

  await user.click(screen.getByRole("combobox", { name: "Фільтр стану" }))
  await user.click(await screen.findByRole("option", { name: "Закриті" }))
  expect(await screen.findByText("Записів немає.")).toBeInTheDocument()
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
      const total = unassigned === "true" ? 3 : status === "paused" ? 1 : status === "in_progress" ? 5 : 6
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
  expect(screen.queryByRole("img", { name: "Маршрути довідника: 8 з маршрутом, 2 без маршруту" })).not.toBeInTheDocument()
  expect(await screen.findByRole("img", { name: "Бахмач: 120 з 960 хв" })).toBeInTheDocument()
  expect(screen.getByRole("img", { name: "Прийма: 1100 з 960 хв" })).toBeInTheDocument()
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
  await user.click(screen.getByRole("button", { name: "Додати крок" }))
  await user.click(screen.getByLabelText("Операція кроку 1"))
  await user.click(await screen.findByRole("option", { name: "Балансування" }))
  await user.click(screen.getByRole("button", { name: "Зберегти маршрут" }))
  expect((await screen.findAllByText("Маршрут збережено.")).length).toBeGreaterThan(0)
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
  await user.click(screen.getByRole("button", { name: "Додати крок" }))
  await user.click(screen.getByLabelText("Операція кроку 1"))
  expect(await screen.findByRole("option", { name: "Балансування" })).toBeInTheDocument()
  expect(screen.queryByRole("option", { name: "Нова операція" })).not.toBeInTheDocument()
  await user.keyboard("{Escape}")
  await user.click(screen.getByRole("button", { name: "Закрити" }))

  await user.click(screen.getAllByRole("link", { name: "Імпорт" })[0])
  const file = new File(["xlsx"], "catalog.xlsx", {
    type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  })
  await user.upload(screen.getByLabelText("Файл Excel"), file)
  await user.click(screen.getByRole("button", { name: "Переглянути" }))
  await user.click(await screen.findByRole("button", { name: "Оновити довідник" }))
  expect(await screen.findByText("Довідник оновлено: нових 0, змінених 1.")).toBeInTheDocument()

  await user.click(screen.getAllByRole("link", { name: "Деталі" })[0])
  expect(await screen.findByRole("cell", { name: "P-007" })).toBeInTheDocument()
  await user.click(screen.getByRole("cell", { name: "P-007" }).closest("tr")!)
  await user.click(screen.getByRole("button", { name: "Редагувати маршрут" }))
  await user.click(screen.getByRole("button", { name: "Додати крок" }))
  await user.click(screen.getByLabelText("Операція кроку 1"))
  expect(await screen.findByRole("option", { name: "Нова операція" })).toBeInTheDocument()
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
  await user.click(await screen.findAllByRole("link", { name: "Виконавці" }).then((links) => links[0]))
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
  await user.click(await screen.findByRole("button", { name: "Оновити довідник" }))
  expect(
    (await screen.findAllByText("Довідник оновлено: нових 0, змінених 1.")).length,
  ).toBeGreaterThan(0)

  await user.click(await screen.findAllByRole("link", { name: "Виконавці" }).then((links) => links[0]))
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
  const file = new File(["xlsx"], "catalog.xlsx", {
    type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  })
  await user.upload(screen.getByLabelText("Файл Excel"), file)
  await user.click(screen.getByRole("button", { name: "Переглянути" }))

  expect(await screen.findByText("Нових деталей")).toBeInTheDocument()
  expect(screen.getByText("Нових деталей").closest("div")).toHaveTextContent("1")
  expect(screen.getByText("Перейменованих кодів").closest("div")).toHaveTextContent("1")
  await user.click(screen.getByRole("button", { name: "Оновити довідник" }))
  expect(await screen.findByText("Довідник оновлено: нових 1, змінених 1.")).toBeInTheDocument()
})

function sampleOrder(overrides: {
  id: number
  number: string
  stepId: number
  stepStatus: string
  assigneeId?: number
}) {
  return {
    id: overrides.id,
    number: overrides.number,
    part_id: 4,
    part_code: "164-00-00-04",
    part_name: "Болт",
    quantity: 2,
    planned_on: "2026-12-21",
    status: "in_progress",
    qty_current: 2,
    qty_scrap: 0,
    qty_finished: null,
    current_step_no: 1,
    current_operation: "002 Балансування",
    current_assignee: "Бахмач",
    created_at: "2026-12-21T10:00:00+00:00",
    steps: [
      {
        id: overrides.stepId,
        order_id: overrides.id,
        order_number: overrides.number,
        part_code: "164-00-00-04",
        part_name: "Болт",
        step_no: 1,
        operation_id: 2,
        operation_code: "002",
        operation_name: "Балансування",
        norm_minutes: "10",
        qty_in: 2,
        qty_good: null,
        qty_scrap: null,
        scrap_note: "",
        planned_minutes: "20",
        assignee_id: overrides.assigneeId ?? 8,
        assignee_name: "Бахмач",
        status: overrides.stepStatus,
        assigned_at: "2026-12-21T10:00:00+00:00",
        started_at: overrides.stepStatus === "in_progress" ? "2026-12-21T10:05:00+00:00" : null,
        finished_at: null,
      },
    ],
  }
}

test("orders page hides start when the assignee already has a step in progress", async () => {
  const user = userEvent.setup()
  const busy = sampleOrder({ id: 1, number: "Н-0001", stepId: 11, stepStatus: "in_progress" })
  const waiting = sampleOrder({ id: 2, number: "Н-0002", stepId: 21, stepStatus: "assigned" })
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    const url = String(input)
    if (url.endsWith("/api/auth/login")) {
      return new Response(JSON.stringify({ token: "token", user: admin, pages: adminPages }))
    }
    if (url.includes("/api/orders/load")) return new Response("[]")
    if (url.endsWith("/api/orders/1")) return new Response(JSON.stringify(busy))
    if (url.endsWith("/api/orders/2")) return new Response(JSON.stringify(waiting))
    if (url.includes("/api/orders")) {
      const parsed = new URL(url, "http://local")
      const status = parsed.searchParams.get("status")
      const items = status === "in_progress" || status === "all" || status == null ? [busy, waiting] : []
      return new Response(JSON.stringify({ items, total: items.length, limit: 200, offset: 0 }))
    }
    return new Response("[]")
  })

  render(<App />)
  await enterAsAdmin(user)
  await user.click(screen.getAllByRole("link", { name: "Завдання" })[0])
  expect(await screen.findByText("Н-0002")).toBeInTheDocument()
  await user.click(screen.getByText("Н-0002"))
  expect(await screen.findByRole("heading", { name: "Н-0002" })).toBeInTheDocument()
  expect(screen.queryByRole("button", { name: "Взяв у роботу" })).not.toBeInTheDocument()
})

test("orders page hides start when occupancy cannot be loaded", async () => {
  const user = userEvent.setup()
  const waiting = sampleOrder({ id: 2, number: "Н-0002", stepId: 21, stepStatus: "assigned" })
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    const url = String(input)
    if (url.endsWith("/api/auth/login")) {
      return new Response(JSON.stringify({ token: "token", user: admin, pages: adminPages }))
    }
    if (url.includes("/api/orders/load")) return new Response("[]")
    if (url.endsWith("/api/orders/2")) return new Response(JSON.stringify(waiting))
    if (url.includes("/api/orders")) {
      const parsed = new URL(url, "http://local")
      if (parsed.searchParams.get("limit") === "200") {
        return new Response(JSON.stringify({ detail: "Збій." }), { status: 500 })
      }
      return new Response(JSON.stringify({ items: [waiting], total: 1, limit: 50, offset: 0 }))
    }
    return new Response("[]")
  })

  render(<App />)
  await enterAsAdmin(user)
  await user.click(screen.getAllByRole("link", { name: "Завдання" })[0])
  expect(await screen.findByText("Н-0002")).toBeInTheDocument()
  expect(await screen.findByText("Не вдалося перевірити зайнятість.")).toBeInTheDocument()
  await user.click(screen.getByText("Н-0002"))
  expect(await screen.findByRole("heading", { name: "Н-0002" })).toBeInTheDocument()
  expect(screen.queryByRole("button", { name: "Взяв у роботу" })).not.toBeInTheDocument()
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
      return new Response(JSON.stringify({ items: [], total: 0, limit: 50, offset: 0 }))
    }
    return new Response("[]")
  })

  render(<App />)
  await enterAsAdmin(user)
  await user.click(screen.getAllByRole("link", { name: "Деталі" })[0])
  expect(await screen.findByRole("heading", { name: "Деталі" })).toBeInTheDocument()
  expect(screen.getByRole("tab", { name: "Будь-який маршрут" })).toHaveAttribute("aria-selected", "true")
  await act(async () => {
    window.history.pushState({}, "", "/parts?has_route=false")
    window.dispatchEvent(new PopStateEvent("popstate"))
  })
  expect(await screen.findByRole("tab", { name: "Без маршруту" })).toHaveAttribute("aria-selected", "true")

  await user.click(screen.getAllByRole("link", { name: "Завдання" })[0])
  expect(await screen.findByRole("heading", { name: "Завдання" })).toBeInTheDocument()
  expect(screen.getByRole("combobox", { name: "Фільтр стану" })).toHaveTextContent("Усі")
  await act(async () => {
    window.history.pushState({}, "", "/orders?status=paused")
    window.dispatchEvent(new PopStateEvent("popstate"))
  })
  expect(await screen.findByRole("combobox", { name: "Фільтр стану" })).toHaveTextContent("Призупинені")

  await user.click(screen.getAllByRole("link", { name: "Облік" })[0])
  expect(await screen.findByRole("heading", { name: "Облік" })).toBeInTheDocument()
  expect(screen.getByRole("combobox", { name: "Фільтр стану" })).toHaveTextContent("Усі")
  await act(async () => {
    window.history.pushState({}, "", "/accounting?status=paused")
    window.dispatchEvent(new PopStateEvent("popstate"))
  })
  expect(await screen.findByRole("combobox", { name: "Фільтр стану" })).toHaveTextContent("Призупинені")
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
  expect(await screen.findByText("Не вдалося завантажити огляд.", {}, { timeout: 4000 })).toBeInTheDocument()
  expect(screen.getByRole("link", { name: "З маршрутом: —" })).toBeInTheDocument()
  expect(screen.getByRole("link", { name: "З маршрутом: —" }).querySelector("[data-slot=skeleton]")).toBeNull()
  expect(screen.getByText("Вільні").closest("[data-slot=card]")?.querySelector("[data-slot=skeleton]")).toBeNull()
  expect(screen.getByText("Вільні").closest("[data-slot=card]")).toHaveTextContent("—")
})
