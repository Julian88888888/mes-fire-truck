import { render, screen, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { beforeEach, expect, test, vi } from "vitest"

import { queryClient } from "@/api/query-client"
import App from "@/App"
import type { AppPage } from "@/types"

const me = {
  id: 1,
  surname: "Тест",
  name: "Адмін",
  patronymic: "",
  phone: "",
  employee_code: null,
  role_id: 1,
  role_name: "Адмін",
  status: "active",
  absence: "none",
  qualification_level: null,
  profession_id: null,
  profession_name: null,
  section_id: null,
  section_name: null,
  is_master: false,
  led_sections: [],
}

/** Відповіді за початком шляху; решта запитів отримує порожній список. */
function open(page: Omit<AppPage, "routes">, answers: Record<string, unknown>) {
  sessionStorage.setItem("mes-token", "token")
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    const url = String(input)
    if (url.endsWith("/api/me")) {
      return new Response(JSON.stringify({ ...me, pages: [{ ...page, routes: [] }] }))
    }
    const key = Object.keys(answers).find((path) => url.includes(path))
    return new Response(JSON.stringify(key ? answers[key] : []))
  })
  render(<App />)
}

beforeEach(() => {
  sessionStorage.clear()
  localStorage.clear()
  window.history.pushState({}, "", "/")
  queryClient.clear()
  vi.restoreAllMocks()
})

const operation = (id: number, name: string, is_active = true) => ({
  id,
  code: String(id).padStart(3, "0"),
  name,
  description: "",
  is_active,
})

const names = () =>
  screen
    .getAllByRole("row")
    .slice(1)
    .map((row) => within(row).getAllByRole("cell")[1].textContent)

test("operations are filtered by group, state and search, and sorted", async () => {
  const user = userEvent.setup()
  open(
    { id: "operations", path: "/operations", title: "Операції" },
    {
      "/api/operations": [
        operation(1, "Фрезерна"),
        operation(2, "Токарна"),
        operation(3, "Токарна з ЧПК", false),
        operation(4, "Токарно-гвинторізна"),
      ],
    },
  )
  const turning = await screen.findByRole("button", { name: "Токарні 2" })
  expect(names()).toEqual(["Фрезерна", "Токарна", "Токарно-гвинторізна"])
  expect(screen.queryByText(/Є схожі назви/)).not.toBeInTheDocument()

  await user.click(turning)
  expect(turning).toHaveAttribute("aria-pressed", "true")
  expect(names()).toEqual(["Токарна", "Токарно-гвинторізна"])
  expect(screen.getByText("Показано 2 з 3")).toBeInTheDocument()

  await user.click(screen.getByRole("combobox", { name: "Стан" }))
  await user.click(await screen.findByRole("option", { name: "Усі" }))
  await user.click(screen.getByRole("button", { name: /^Код/ }))
  expect(names()).toEqual(["Токарно-гвинторізна", "Токарна з ЧПК", "Токарна"])

  await user.type(screen.getByLabelText("Пошук"), "чпк")
  expect(names()).toEqual(["Токарна з ЧПК"])
})

test("similar operation names are shown together and warned about in the form", async () => {
  const user = userEvent.setup()
  open(
    { id: "operations", path: "/operations", title: "Операції" },
    {
      "/api/operations": [
        operation(1, "Відрізна"),
        operation(2, "Фрезерна"),
        operation(3, "Отрезная"),
      ],
    },
  )
  await user.click(await screen.findByRole("button", { name: "Показати схожі" }))
  expect(names()).toEqual(["Відрізна", "Отрезная"])
  await user.click(screen.getByRole("button", { name: "Повернутися до груп" }))
  expect(names()).toHaveLength(3)

  await user.click(screen.getByRole("button", { name: "Додати" }))
  await user.type(await screen.findByLabelText("Назва"), "фрезерна")
  expect(screen.getByText("Група: Фрезерні")).toBeInTheDocument()
  expect(screen.getByText(/Уже є схожа: «Фрезерна»/)).toBeInTheDocument()
})

test("sections show their composition and people left without a section", async () => {
  const worker = { ...me, id: 3, surname: "Бондар", profession_id: 1, profession_name: "Токар" }
  open(
    { id: "sections", path: "/sections", title: "Дільниці" },
    {
      "/api/sections": [
        { id: 1, name: "Механічна", is_active: true, people_count: 2, masters: [] },
      ],
      "/api/users": [
        me,
        { ...worker, section_id: 1 },
        { ...worker, id: 4, section_id: 1, profession_id: null, profession_name: null },
        { ...worker, id: 5 },
        { ...worker, id: 6, status: "disabled" },
      ],
    },
  )
  const card = await screen.findByRole("article", { name: "Механічна" })
  expect(await within(card).findByText("Токар 1")).toBeInTheDocument()
  expect(within(card).getByText("Без професії 1")).toBeInTheDocument()
  expect(screen.getByText("Без дільниці: 1 людина")).toBeInTheDocument()
  // Сторінки «Люди» ця роль не має, тож посилання туди немає.
  expect(screen.queryByRole("link", { name: "Розподілити" })).not.toBeInTheDocument()
})

test("overview load list is narrowed to free or overloaded people", async () => {
  const user = userEvent.setup()
  const person = { employee_code: "1", name: "", absence: "none", capacity_minutes: 960 }
  open(
    { id: "overview", path: "/overview", title: "Огляд" },
    {
      "/api/orders/load": [
        { ...person, id: 1, surname: "Коваль", open_minutes: "1100", open_steps: 3 },
        { ...person, id: 2, surname: "Бондар", open_minutes: "100", open_steps: 1 },
        { ...person, id: 3, surname: "Ткач", open_minutes: "0", open_steps: 0 },
      ],
      "/api/": { items: [], total: 0, limit: 1, offset: 0 },
    },
  )
  await user.click(await screen.findByRole("button", { name: "Без роботи 1" }))
  expect(screen.getByText("Ткач")).toBeInTheDocument()
  expect(screen.queryByText("Коваль")).not.toBeInTheDocument()
  await user.click(screen.getByRole("button", { name: "Перевантажені 1" }))
  expect(screen.getByText("Коваль")).toBeInTheDocument()
  expect(screen.queryByText("Бондар")).not.toBeInTheDocument()
  expect(screen.getByText(/Наживо, оновлено/)).toBeInTheDocument()
})

test("several operations of one group are counted, other ones keep their names", async () => {
  const chip = (operation_id: number, name: string) => ({
    operation_id,
    code: String(operation_id).padStart(3, "0"),
    name,
    is_active: true,
  })
  open(
    { id: "assignments", path: "/assignments", title: "Виконавці" },
    {
      "/api/executors": {
        items: [
          {
            id: 4,
            surname: "Коваленко",
            name: "Іван",
            employee_code: "000001",
            status: "active",
            qualification_level: 4,
            operations: [
              chip(1, "Токарна"),
              chip(2, "Токарна з ЧПК"),
              chip(3, "Фрезерна"),
              chip(4, "Промивання"),
              chip(5, "Маркування"),
            ],
          },
        ],
        total: 1,
        limit: 20,
        offset: 0,
      },
    },
  )
  expect(await screen.findByText("Токарні")).toHaveTextContent("Токарні2")
  for (const name of ["003 Фрезерна", "004 Промивання", "005 Маркування"]) {
    expect(screen.getByText(name)).toBeInTheDocument()
  }
  expect(screen.queryByText("001 Токарна")).not.toBeInTheDocument()
})
