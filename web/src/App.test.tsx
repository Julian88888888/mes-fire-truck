import { fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { beforeEach, expect, test, vi } from "vitest"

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

const adminPages = [
  { id: "admin", path: "/admin", title: "Керування", routes: [] },
  peoplePage,
  { id: "operations", path: "/operations", title: "Операції", routes: operationRoutes },
  { id: "assignments", path: "/assignments", title: "Виконавці", routes: assignmentRoutes },
  partsPage,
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
  expect(await screen.findByRole("button", { name: "Прибрати Балансування" })).toBeInTheDocument()
  expect(await screen.findByText("Усі операції додано.")).toBeInTheDocument()
  await user.click(screen.getByRole("button", { name: "Прибрати Балансування" }))
  expect(screen.queryByRole("button", { name: "Прибрати Балансування" })).not.toBeInTheDocument()

  await user.click(screen.getByRole("combobox", { name: "Операції" }))
  const search = await screen.findByLabelText("Пошук операції")
  await user.clear(search)
  await user.type(search, "Балансування")
  await user.keyboard("{Enter}")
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
  expect(screen.getByText("Контроль виконання")).toBeInTheDocument()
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
          ],
        }),
      )
    }
    if (url.includes("/api/parts")) return new Response("[]")
    if (url.includes("/api/operations")) return new Response("[]")
    return new Response("[]")
  })

  render(<App />)
  await enterAsAdmin(user)

  expect(await screen.findByRole("heading", { name: "Технолог" })).toBeInTheDocument()
  expect(screen.getAllByRole("link", { name: "Деталі" }).length).toBeGreaterThan(0)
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
          pages: [{ id: "executor", path: "/executor", title: "Виконавець", routes: ["user_operations.mine"] }],
        }),
      )
    }
    if (url.endsWith("/api/me/operations")) {
      return new Response(
        JSON.stringify([{ operation_id: 2, code: "002", name: "Балансування" }]),
      )
    }
    return new Response("[]")
  })

  render(<App />)
  await enterAsAdmin(user)

  expect(await screen.findByRole("heading", { name: "Виконавець" })).toBeInTheDocument()
  expect(await screen.findByText("Балансування")).toBeInTheDocument()
  expect(screen.getByText("Рівень кваліфікації: 3")).toBeInTheDocument()
  expect(screen.queryByRole("columnheader", { name: "Рівень" })).not.toBeInTheDocument()
  expect(screen.getByText("Мої завдання")).toBeInTheDocument()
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
    if (url.includes("/api/parts")) return new Response(JSON.stringify(parts))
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
  expect(await screen.findByText("164-00-00-04")).toBeInTheDocument()
  expect(screen.getByText("Болт")).toBeInTheDocument()

  await user.click(screen.getByRole("button", { name: "Дії 164-00-00-04" }))
  await user.click(screen.getByRole("menuitem", { name: "Історія" }))
  expect(await screen.findByText("Історія 164-00-00-04")).toBeInTheDocument()
  expect(screen.getByText("Створено")).toBeInTheDocument()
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

test("admin assigns an operation", async () => {
  const user = userEvent.setup()
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = String(input)
    if (url.endsWith("/api/auth/login")) {
      return new Response(JSON.stringify({ token: "token", user: admin, pages: adminPages }))
    }
    if (url.endsWith("/api/executors")) {
      return new Response(
        JSON.stringify([
          {
            id: 4,
            surname: "Коваленко",
            name: "Іван",
            employee_code: "000001",
            status: "active",
            qualification_level: 4,
          },
        ]),
      )
    }
    if (url.includes("/api/users/4/operations") && init?.method === "PUT") {
      const body = JSON.parse(String(init.body))
      expect(body).toEqual([{ operation_id: 2 }])
      return new Response(JSON.stringify(body))
    }
    if (url.includes("/api/users/4/operations")) return new Response("[]")
    if (url.includes("/api/operations")) return new Response(JSON.stringify([sampleOperation]))
    return new Response("[]")
  })

  render(<App />)
  await enterAsAdmin(user)
  await user.click(await screen.findAllByRole("link", { name: "Виконавці" }).then((links) => links[0]))
  expect(await screen.findByRole("columnheader", { name: "Рівень кваліфікації" })).toBeInTheDocument()
  expect(screen.getByRole("cell", { name: "4" })).toBeInTheDocument()
  expect(screen.getByRole("tab", { name: "Усі" })).toBeInTheDocument()
  await user.click(await screen.findByRole("button", { name: "Дії Коваленко" }))
  await user.click(await screen.findByRole("menuitem", { name: "Операції" }))
  expect(await screen.findByText("Рівень кваліфікації: 4")).toBeInTheDocument()
  expect(screen.queryByRole("combobox", { name: "Рівень Балансування" })).not.toBeInTheDocument()
  await user.click(await screen.findByRole("combobox", { name: "Операції" }))
  await user.click(await screen.findByRole("option", { name: /Балансування/ }))
  expect(await screen.findByRole("button", { name: "Прибрати Балансування" })).toBeInTheDocument()
  await user.click(screen.getByRole("button", { name: "Зберегти" }))

  expect(await screen.findByRole("button", { name: "Дії Коваленко" })).toBeInTheDocument()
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
