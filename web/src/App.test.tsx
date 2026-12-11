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
      return new Response(JSON.stringify({ token: "token", user: admin }))
    }
    if (url.endsWith("/api/roles")) return new Response(JSON.stringify(roles))
    if (url.endsWith("/api/users") && init?.method === "POST") {
      return new Response(
        JSON.stringify({
          id: 2,
          surname: "Коваленко",
          name: "Іван",
          phone: "+380501112233",
          role_id: 4,
          role_name: "Виконавець",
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
  await user.click(screen.getByRole("button", { name: "Зареєструвати" }))

  expect(await screen.findByText("Коваленко")).toBeInTheDocument()
  expect(screen.getByText("Іван")).toBeInTheDocument()
  expect(screen.getByText("+380 50 111 22 33")).toBeInTheDocument()
  expect(screen.getByText("+380 50 111 00 00")).toBeInTheDocument()
})

test("shows an error when the phone already exists", async () => {
  const user = userEvent.setup()
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = String(input)
    if (url.endsWith("/api/auth/login")) {
      return new Response(JSON.stringify({ token: "token", user: admin }))
    }
    if (url.endsWith("/api/roles")) return new Response(JSON.stringify(roles))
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
  await user.click(screen.getByRole("button", { name: "Зареєструвати" }))

  expect(await screen.findByRole("alert")).toHaveTextContent("Такий телефон уже є.")
})

test("admin can register a person without a name", async () => {
  const user = userEvent.setup()
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = String(input)
    if (url.endsWith("/api/auth/login")) {
      return new Response(JSON.stringify({ token: "token", user: admin }))
    }
    if (url.endsWith("/api/roles")) return new Response(JSON.stringify(roles))
    if (url.endsWith("/api/users") && init?.method === "POST") {
      const body = JSON.parse(String(init.body))
      expect(body.name).toBe("")
      expect(body.phone).toBe("+380501112233")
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
      return new Response(JSON.stringify({ token: "token", user: admin }))
    }
    if (url.endsWith("/api/roles")) return new Response(JSON.stringify(roles))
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
