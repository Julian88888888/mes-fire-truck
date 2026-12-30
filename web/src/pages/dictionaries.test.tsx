import { render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { beforeEach, expect, test, vi } from "vitest"

import { queryClient } from "@/api/query-client"
import App from "@/App"
import type { AppPage } from "@/types"

import { operationGroup } from "./operation-groups"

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
function open(
  page: Omit<AppPage, "routes">,
  answers: Record<string, unknown>,
  others: Omit<AppPage, "routes">[] = [],
  rights = ["create", "update", "delete"],
) {
  sessionStorage.setItem("mes-token", "token")
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    const url = String(input)
    if (url.endsWith("/api/me")) {
      return new Response(
        JSON.stringify({
          ...me,
          pages: [page, ...others].map((item) => ({
            ...item,
            routes: rights.map((right) => `${item.id}.${right}`),
          })),
        }),
      )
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

const operation = (id: number, name: string, is_active = true, counts = {}) => ({
  id,
  code: String(id).padStart(3, "0"),
  name,
  description: "",
  is_active,
  group_code: operationGroup(name).id,
  routes_count: 0,
  people_count: 0,
  ...counts,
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
  const group = screen.getByRole("combobox", { name: "Група" })
  expect(group).toHaveTextContent("Фрезерні")
  expect(screen.getByText(/Уже є схожа: «Фрезерна»/)).toBeInTheDocument()

  // Вибрана вручну група вже не йде за назвою.
  await user.click(group)
  await user.click(await screen.findByRole("option", { name: "Контроль і випробування" }))
  await user.type(screen.getByLabelText("Назва"), " токарна")
  expect(group).toHaveTextContent("Контроль і випробування")
  await user.click(screen.getByRole("button", { name: "Зберегти" }))
  await waitFor(() =>
    expect(globalThis.fetch).toHaveBeenCalledWith(
      "/api/operations",
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({
          name: "фрезерна токарна",
          description: "",
          group_code: "control",
        }),
      }),
    ),
  )
})

test("the group comes from the server, not from the name", async () => {
  const user = userEvent.setup()
  open(
    { id: "operations", path: "/operations", title: "Операції" },
    { "/api/operations": [operation(1, "Токарна", true, { group_code: "cleaning" })] },
  )
  expect(await screen.findByRole("button", { name: "Очищення й миття 1" })).toBeInTheDocument()
  await user.click(screen.getByRole("button", { name: "Редагувати Токарна" }))
  expect(await screen.findByRole("combobox", { name: "Група" })).toHaveTextContent(
    "Очищення й миття",
  )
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
      "/api/summary/finished-steps": [
        { day: "2026-12-28", count: 21 },
        { day: "2026-12-29", count: 4 },
      ],
      "/api/summary/sections": [
        {
          id: 1,
          name: "Механічна",
          is_active: true,
          on_duty_count: 2,
          open_minutes: "480.0000",
          capacity_minutes: 1920,
        },
        {
          id: 2,
          name: "Складальна",
          is_active: true,
          on_duty_count: 0,
          open_minutes: "0",
          capacity_minutes: 0,
        },
        {
          id: 3,
          name: "Стара",
          is_active: false,
          on_duty_count: 0,
          open_minutes: "0",
          capacity_minutes: 0,
        },
      ],
      "/api/": { items: [], total: 0, limit: 1, offset: 0 },
    },
    [{ id: "operator", path: "/operator", title: "Оператор" }],
  )
  await user.click(await screen.findByRole("button", { name: "Без роботи 1" }))
  expect(screen.getByText("Ткач")).toBeInTheDocument()
  expect(screen.queryByText("Коваль")).not.toBeInTheDocument()
  await user.click(screen.getByRole("button", { name: "Перевантажені 1" }))
  expect(screen.getByText("Коваль")).toBeInTheDocument()
  expect(screen.queryByText("Бондар")).not.toBeInTheDocument()
  expect(screen.getByText(/Наживо, оновлено/)).toBeInTheDocument()

  // Найзавантаженішого відкриває «Оператор».
  expect(screen.getByRole("link", { name: "Понад 960: 1" })).toHaveAttribute(
    "href",
    "/operator?executor=1",
  )
  expect(screen.getByLabelText("пн, 28.12: закрито 21 операцію")).toBeInTheDocument()
  expect(screen.getByLabelText("Сьогодні, 29.12: закрито 4 операції")).toBeInTheDocument()
  expect(
    screen.getByRole("img", { name: "Завантаження, Механічна: 480 з 1920 хв" }),
  ).toBeInTheDocument()
  expect(screen.getByText("Виконавців на роботі немає")).toBeInTheDocument()
  expect(screen.queryByText("Стара")).not.toBeInTheDocument()
})

test("operations warn when a routed one has nobody to do it", async () => {
  open(
    { id: "operations", path: "/operations", title: "Операції" },
    {
      "/api/operations": [
        operation(1, "Токарна", true, { routes_count: 5, people_count: 3 }),
        operation(2, "Фрезерна", true, { routes_count: 2 }),
        operation(3, "Промивання"),
      ],
    },
  )
  const cells = async (name: string) =>
    within((await screen.findByRole("cell", { name })).closest("tr")!)
      .getAllByRole("cell")
      .slice(3, 5)
  expect((await cells("Токарна")).map((cell) => cell.textContent)).toEqual(["5", "3"])
  const [, needed] = await cells("Фрезерна")
  expect(needed.querySelector("svg")).not.toBeNull()
  const [, unused] = await cells("Промивання")
  expect(unused).toHaveTextContent("Нікого")
  expect(unused.querySelector("svg")).toBeNull()
})

test("profession card names its people and folds a long list", async () => {
  const user = userEvent.setup()
  const people = ["Бондар", "Гнатюк", "Коваль", "Мельник", "Ткач"].map((name, index) => ({
    id: index + 1,
    name,
    status: name === "Гнатюк" ? "disabled" : "active",
  }))
  open(
    { id: "professions", path: "/professions", title: "Професії" },
    {
      "/api/professions": [{ id: 1, name: "Токар", is_active: true, people_count: 5, people }],
    },
  )
  const card = await screen.findByRole("article", { name: "Токар" })
  expect(within(card).getByText("Гнатюк (вимкнений)")).toBeInTheDocument()
  expect(within(card).queryByText("Ткач")).not.toBeInTheDocument()
  await user.click(within(card).getByRole("button", { name: "Ще 1" }))
  expect(within(card).getByText("Ткач")).toBeInTheDocument()
})

test("skill matrix counts operations by group and warns about a single person", async () => {
  const user = userEvent.setup()
  const skill = (operation_id: number, name: string, is_active = true) => ({
    operation_id,
    code: String(operation_id).padStart(3, "0"),
    name,
    group_code: operationGroup(name).id,
    is_active,
  })
  const person = (id: number, surname: string, operations: unknown[]) => ({
    id,
    surname,
    name: "",
    employee_code: String(id),
    status: "active",
    qualification_level: 3,
    operations,
  })
  open(
    { id: "assignments", path: "/assignments", title: "Виконавці" },
    {
      "/api/executors": {
        items: [
          person(1, "Коваль", [
            skill(1, "Токарна"),
            skill(2, "Токарна з ЧПК"),
            skill(3, "Гартування"),
          ]),
          person(2, "Бондар", [
            skill(1, "Токарна"),
            skill(4, "Фрезерна", false),
            skill(5, "Маркування"),
          ]),
        ],
        total: 2,
        limit: 200,
        offset: 0,
      },
    },
  )
  await user.click(await screen.findByRole("tab", { name: "Матриця" }))
  const table = await screen.findByRole("table", { name: "Матриця вмінь" })
  const row = within(table).getByRole("button", { name: "Коваль" }).closest("tr")!
  expect(within(row).getAllByRole("cell")[0]).toHaveTextContent("2")
  // Вимкнена операція не рахується, а «Інші» не дають попередження.
  expect(screen.getByText("Термічні: Коваль")).toBeInTheDocument()
  await user.click(within(table).getByRole("button", { name: "Бондар" }))
  expect(await screen.findByRole("dialog", { name: "Операції виконавця" })).toBeInTheDocument()
})

test("several operations of one group are counted, other ones keep their names", async () => {
  const chip = (operation_id: number, name: string) => ({
    operation_id,
    code: String(operation_id).padStart(3, "0"),
    name,
    group_code: operationGroup(name).id,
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
              chip(4, "Разметка"),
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
  for (const name of ["003 Фрезерна", "004 Разметка", "005 Маркування"]) {
    expect(screen.getByText(name)).toBeInTheDocument()
  }
  expect(screen.queryByText("001 Токарна")).not.toBeInTheDocument()
})

test.each([
  {
    page: { id: "operations", path: "/operations", title: "Операції" },
    answers: { "/api/operations": [operation(1, "Токарна")] },
    name: "Токарна",
  },
  {
    page: { id: "professions", path: "/professions", title: "Професії" },
    answers: {
      "/api/professions": [
        { id: 1, name: "Токар", is_active: true, people_count: 0, people: [] },
      ],
    },
    name: "Токар",
  },
  {
    page: { id: "sections", path: "/sections", title: "Дільниці" },
    answers: {
      "/api/sections": [
        { id: 1, name: "Механічна", is_active: true, people_count: 0, masters: [] },
      ],
    },
    name: "Механічна",
  },
])("without rights $name is shown but has no action buttons", async ({ page, answers, name }) => {
  open(page, answers, [], [])
  expect((await screen.findAllByText(name)).length).toBeGreaterThan(0)
  expect(
    screen.queryByRole("button", { name: /^(Додати|Редагувати|Вимкнути|Видалити)/ }),
  ).not.toBeInTheDocument()
})
