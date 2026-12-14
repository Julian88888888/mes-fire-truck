import { fireEvent, render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { beforeEach, expect, test, vi } from "vitest"

import App from "./App"

const roles = [
  { id: 1, name: "Адмін" },
  { id: 2, name: "Менеджер" },
  { id: 3, name: "Технолог" },
  { id: 4, name: "Виконавець" },
]

const peoplePage = { id: "people", path: "/people", title: "Люди" }

const admin = {
  id: 1,
  surname: "Тест",
  name: "Адмін",
  phone: "+380501110000",
  role_id: 1,
  role_name: "Адмін",
  status: "active",
}

beforeEach(() => {
  sessionStorage.clear()
  vi.restoreAllMocks()
})

test("opens on login and the phone field starts with +380", async () => {
  render(<App />)

  expect(await screen.findByRole("heading", { name: "Вхід" })).toBeInTheDocument()
  expect(screen.getByLabelText("Телефон")).toHaveValue("+380 ")
  expect(screen.getByRole("button", { name: "Увійти" })).toBeInTheDocument()
  expect(screen.queryByLabelText("Фамілія")).not.toBeInTheDocument()
})

test("rejects a phone that is not in the list", async () => {
  const user = userEvent.setup()
  vi.spyOn(globalThis, "fetch").mockResolvedValue(
    new Response(JSON.stringify({ detail: "Цього номера немає в списку." }), { status: 401 }),
  )

  render(<App />)
  fireEvent.change(await screen.findByLabelText("Телефон"), { target: { value: "+380671112233" } })
  await user.click(screen.getByRole("button", { name: "Увійти" }))

  expect(await screen.findByRole("alert")).toHaveTextContent("Цього номера немає в списку.")
})

test("admin registers a person and the row appears", async () => {
  const user = userEvent.setup()
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = String(input)
    if (url.endsWith("/api/auth/login")) {
      return new Response(JSON.stringify({ token: "token", user: admin, pages: [peoplePage] }))
    }
    if (url.endsWith("/api/roles")) return new Response(JSON.stringify(roles))
    if (url.endsWith("/api/operations")) {
      return new Response(
        JSON.stringify([{ id: 7, name: "Відрізка", complexity: 2, norm_seconds: 90 }]),
      )
    }
    if (url.endsWith("/api/users") && init?.method === "POST") {
      const body = JSON.parse(String(init.body))
      expect(body.grade).toBe(3)
      expect(body.operation_ids).toEqual([7])
      return new Response(
        JSON.stringify({
          id: 2,
          surname: "Коваленко",
          name: "Іван",
          phone: "+380501112233",
          role_id: 4,
          role_name: "Виконавець",
          grade: 3,
          operations: [{ id: 7, name: "Відрізка" }],
          status: "active",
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
  fireEvent.change(await screen.findByLabelText("Телефон"), { target: { value: "+380501110000" } })
  await user.click(screen.getByRole("button", { name: "Увійти" }))

  expect(await screen.findByRole("button", { name: "Зареєструвати" })).toBeInTheDocument()
  await user.type(screen.getByLabelText("Фамілія"), "Коваленко")
  await user.type(screen.getByLabelText("Ім’я"), "Іван")
  fireEvent.change(screen.getByLabelText("Телефон"), { target: { value: "+380501112233" } })
  await user.click(screen.getByLabelText("Розряд"))
  await user.click(await screen.findByRole("option", { name: "3" }))
  await user.click(screen.getByRole("checkbox", { name: "Відрізка" }))
  await user.click(screen.getByRole("button", { name: "Зареєструвати" }))

  expect(await screen.findByText("Коваленко")).toBeInTheDocument()
  expect(screen.getByText("Іван")).toBeInTheDocument()
  expect(screen.getByText("+380 50 111 22 33")).toBeInTheDocument()
  expect(screen.getByText("+380 50 111 00 00")).toBeInTheDocument()
  expect(screen.getByRole("cell", { name: "3" })).toBeInTheDocument()
  expect(screen.getByRole("cell", { name: "Відрізка" })).toBeInTheDocument()
})

test("shows an error when the phone already exists", async () => {
  const user = userEvent.setup()
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = String(input)
    if (url.endsWith("/api/auth/login")) {
      return new Response(JSON.stringify({ token: "token", user: admin, pages: [peoplePage] }))
    }
    if (url.endsWith("/api/roles")) return new Response(JSON.stringify(roles))
    if (url.endsWith("/api/operations")) return new Response(JSON.stringify([]))
    if (url.endsWith("/api/users") && init?.method === "POST") {
      return new Response(JSON.stringify({ detail: "Такий телефон уже є." }), { status: 409 })
    }
    return new Response(JSON.stringify([admin]))
  })

  render(<App />)
  fireEvent.change(await screen.findByLabelText("Телефон"), { target: { value: "+380501110000" } })
  await user.click(screen.getByRole("button", { name: "Увійти" }))
  await user.type(await screen.findByLabelText("Фамілія"), "Друга")
  await user.type(screen.getByLabelText("Ім’я"), "Людина")
  fireEvent.change(screen.getByLabelText("Телефон"), { target: { value: "+380507778899" } })
  await user.click(screen.getByLabelText("Розряд"))
  await user.click(await screen.findByRole("option", { name: "1" }))
  await user.click(screen.getByRole("button", { name: "Зареєструвати" }))

  expect(await screen.findByRole("alert")).toHaveTextContent("Такий телефон уже є.")
})

test("admin can register a person without a name", async () => {
  const user = userEvent.setup()
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = String(input)
    if (url.endsWith("/api/auth/login")) {
      return new Response(JSON.stringify({ token: "token", user: admin, pages: [peoplePage] }))
    }
    if (url.endsWith("/api/roles")) return new Response(JSON.stringify(roles))
    if (url.endsWith("/api/operations")) return new Response(JSON.stringify([]))
    if (url.endsWith("/api/users") && init?.method === "POST") {
      const body = JSON.parse(String(init.body))
      expect(body.name).toBe("")
      expect(body.phone).toBe("+380501112233")
      expect(body.grade).toBe(2)
      return new Response(
        JSON.stringify({
          id: 2,
          surname: "Коваленко",
          name: "",
          phone: "+380501112233",
          role_id: 4,
          role_name: "Виконавець",
          status: "active",
        }),
        { status: 201 },
      )
    }
    return new Response(JSON.stringify([admin]))
  })

  render(<App />)
  fireEvent.change(await screen.findByLabelText("Телефон"), { target: { value: "+380501110000" } })
  await user.click(screen.getByRole("button", { name: "Увійти" }))
  await user.type(await screen.findByLabelText("Фамілія"), "Коваленко")
  fireEvent.change(screen.getByLabelText("Телефон"), { target: { value: "+380501112233" } })
  await user.click(screen.getByLabelText("Розряд"))
  await user.click(await screen.findByRole("option", { name: "2" }))
  await user.click(screen.getByRole("button", { name: "Зареєструвати" }))

  expect(await screen.findAllByText("Коваленко")).not.toHaveLength(0)
  expect(screen.queryByText("Вкажіть ім’я.")).not.toBeInTheDocument()
})

test("admin removes another person from the table", async () => {
  const user = userEvent.setup()
  const other = {
    id: 2,
    surname: "Коваленко",
    name: "Іван",
    phone: "+380501112233",
    role_id: 4,
    role_name: "Виконавець",
    status: "active",
  }
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = String(input)
    if (url.endsWith("/api/auth/login")) {
      return new Response(JSON.stringify({ token: "token", user: admin, pages: [peoplePage] }))
    }
    if (url.endsWith("/api/roles")) return new Response(JSON.stringify(roles))
    if (url.endsWith("/api/operations")) return new Response(JSON.stringify([]))
    if (init?.method === "DELETE") return new Response(null, { status: 204 })
    return new Response(JSON.stringify([other, admin]))
  })

  render(<App />)
  fireEvent.change(await screen.findByLabelText("Телефон"), { target: { value: "+380501110000" } })
  await user.click(screen.getByRole("button", { name: "Увійти" }))
  await user.click(await screen.findByRole("button", { name: "Видалити" }))

  expect(screen.queryByText("Коваленко")).not.toBeInTheDocument()
  expect(screen.getByText("Тест")).toBeInTheDocument()
})

test("manager opens operations and can switch to distribution", async () => {
  const user = userEvent.setup()
  const person = { ...admin, role_name: "Менеджер" }
  const pages = [
    { id: "operations", path: "/operations", title: "Операції" },
    { id: "distribution", path: "/distribution", title: "Розподіл" },
  ]
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    if (String(input).endsWith("/api/auth/login")) {
      return new Response(JSON.stringify({ token: "token", user: person, pages }))
    }
    return new Response("{}", { status: 404 })
  })

  render(<App />)
  fireEvent.change(await screen.findByLabelText("Телефон"), { target: { value: "+380501110000" } })
  await user.click(screen.getByRole("button", { name: "Увійти" }))

  expect(await screen.findByRole("heading", { name: "Операції" })).toBeInTheDocument()
  expect(screen.getByRole("heading", { name: "Довідник операцій" })).toBeInTheDocument()
  expect(screen.getByRole("heading", { name: "Склад деталі" })).toBeInTheDocument()
  expect(screen.queryByRole("button", { name: "Зареєструвати" })).not.toBeInTheDocument()

  await user.click(screen.getByRole("link", { name: "Розподіл" }))

  expect(await screen.findByRole("heading", { name: "Розподіл" })).toBeInTheDocument()
  expect(screen.getByRole("button", { name: "Вийти" })).toBeInTheDocument()
  expect(screen.queryByRole("heading", { name: "Довідник операцій" })).not.toBeInTheDocument()
})

test.each([
  ["Технолог", "technologist", "/technologist"],
])("%s opens an empty page", async (title, id, path) => {
  const user = userEvent.setup()
  const person = { ...admin, role_name: title }
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    if (String(input).endsWith("/api/auth/login")) {
      return new Response(
        JSON.stringify({ token: "token", user: person, pages: [{ id, path, title }] }),
      )
    }
    return new Response("{}", { status: 404 })
  })

  render(<App />)
  fireEvent.change(await screen.findByLabelText("Телефон"), { target: { value: "+380501110000" } })
  await user.click(screen.getByRole("button", { name: "Увійти" }))

  expect(await screen.findByRole("heading", { name: title })).toBeInTheDocument()
  expect(screen.getByRole("button", { name: "Вийти" })).toBeInTheDocument()
  expect(screen.queryByRole("button", { name: "Зареєструвати" })).not.toBeInTheDocument()
})

test("executor sees the work table", async () => {
  const user = userEvent.setup()
  const person = { ...admin, role_name: "Виконавець" }
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    const url = String(input)
    if (url.endsWith("/api/auth/login")) {
      return new Response(
        JSON.stringify({
          token: "token",
          user: person,
          pages: [{ id: "executor", path: "/executor", title: "Виконавець" }],
        }),
      )
    }
    if (url.endsWith("/api/work")) return new Response(JSON.stringify([]))
    return new Response("{}", { status: 404 })
  })

  render(<App />)
  fireEvent.change(await screen.findByLabelText("Телефон"), { target: { value: "+380501110000" } })
  await user.click(screen.getByRole("button", { name: "Увійти" }))

  expect(await screen.findByRole("heading", { name: "Виконавець" })).toBeInTheDocument()
  for (const title of ["Деталь", "Кількість", "Операція", "Складність", "Норма", "З’явилось", "Закінчено"]) {
    expect(screen.getByRole("columnheader", { name: title })).toBeInTheDocument()
  }
  expect(screen.queryByRole("button", { name: "Зареєструвати" })).not.toBeInTheDocument()
  expect(screen.getByRole("button", { name: "Вийти" })).toBeInTheDocument()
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
  fireEvent.change(await screen.findByLabelText("Телефон"), { target: { value: "+380501110000" } })
  await user.click(screen.getByRole("button", { name: "Увійти" }))

  expect(await screen.findByRole("heading", { name: "Нова Роль" })).toBeInTheDocument()
  expect(screen.getByText("Для цієї ролі сторінки ще немає.")).toBeInTheDocument()
  expect(screen.queryByRole("button", { name: "Зареєструвати" })).not.toBeInTheDocument()
})
