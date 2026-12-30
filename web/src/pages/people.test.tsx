import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { beforeEach, expect, test, vi } from "vitest"

import { queryClient } from "@/api/query-client"
import App from "@/App"
import type { AppPage, Person } from "@/types"

const roles = [
  { id: 1, code: "admin", name: "Адмін" },
  { id: 2, code: "manager", name: "Начальник цеху" },
  { id: 3, code: "technologist", name: "Технолог" },
  { id: 4, code: "executor", name: "Виконавець" },
]

const managerRoutes = [
  "professions.list",
  "roles.list",
  "users.codes",
  "users.history",
  "users.list",
  "users.update",
]
const adminRoutes = [...managerRoutes, "users.admins", "users.create", "users.delete"]
const peoplePage = (routes: string[]): AppPage => ({
  id: "people",
  path: "/people",
  title: "Люди",
  routes,
})

const base: Person = {
  id: 1,
  surname: "Тест",
  name: "Іван",
  patronymic: "Іванович",
  phone: "+380501110000",
  employee_code: "BOSS01",
  role_id: 2,
  role_name: "Начальник цеху",
  status: "active",
  absence: "none",
  qualification_level: null,
  profession_id: 7,
  profession_name: "Токар",
  section_id: null,
  section_name: null,
  is_master: false,
  led_sections: [],
}
const hiddenAdmin: Person = {
  ...base,
  id: 2,
  surname: "Головний",
  employee_code: null,
  role_id: 1,
  role_name: "Адмін",
}
const technologist: Person = {
  ...base,
  id: 3,
  surname: "Рой",
  employee_code: "000003",
  role_id: 3,
  role_name: "Технолог",
}

const turner = { id: 7, name: "Токар", is_active: true, people_count: 1, people: [] }
const fitter = { id: 8, name: "Слюсар", is_active: true, people_count: 0, people: [] }

type Sent = { method: string; url: string; body: unknown }
type Answer = { status?: number; body: unknown }

/** Відповідає на запити сторінки; `answer` перекриває окремі з них. */
function serve(
  pages: AppPage[],
  me: Person,
  answer: (request: Sent) => Answer | Promise<Answer> | undefined,
) {
  const sent: Sent[] = []
  sessionStorage.setItem("mes-token", "token")
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const request: Sent = {
      method: init?.method ?? "GET",
      url: String(input),
      body: init?.body ? JSON.parse(String(init.body)) : undefined,
    }
    if (request.method !== "GET") sent.push(request)
    const own = await answer(request)
    if (own) return new Response(JSON.stringify(own.body), { status: own.status ?? 200 })
    if (request.url.endsWith("/api/me")) return new Response(JSON.stringify({ ...me, pages }))
    if (request.url.endsWith("/api/roles")) return new Response(JSON.stringify(roles))
    if (request.url.endsWith("/api/professions")) {
      return new Response(JSON.stringify([turner, fitter]))
    }
    return new Response("[]")
  })
  render(<App />)
  return sent
}

const isPeopleList = ({ method, url }: Sent) => method === "GET" && url.endsWith("/api/users")

beforeEach(() => {
  sessionStorage.clear()
  localStorage.clear()
  window.history.pushState({}, "", "/")
  queryClient.clear()
  vi.restoreAllMocks()
})

test("without the admins right an admin's card is read-only and stays out of bulk actions", async () => {
  const user = userEvent.setup()
  serve([peoplePage(managerRoutes)], base, (request) =>
    isPeopleList(request) ? { body: [base, hiddenAdmin, technologist] } : undefined,
  )

  const row = await screen.findByRole("row", { name: /Головний/ })
  await screen.findByRole("button", { name: /Редагувати Рой/ })
  expect(within(row).getByText(/— ·/)).toBeInTheDocument()
  expect(within(row).queryByRole("button", { name: /Редагувати/ })).not.toBeInTheDocument()
  expect(within(row).getByRole("button", { name: /Історія/ })).toBeInTheDocument()
  expect(within(row).getByRole("checkbox")).toBeDisabled()
  await user.click(screen.getByRole("checkbox", { name: "Вибрати всіх" }))
  expect(screen.getByText("Вибрано: 2")).toBeInTheDocument()
  expect(within(row).getByRole("checkbox")).not.toBeChecked()

  await user.click(row)
  let card = await screen.findByRole("dialog")
  expect(within(card).getByText("Код — · Токар")).toBeInTheDocument()
  expect(within(card).getByRole("combobox", { name: "Роль" })).toHaveTextContent("Адмін")
  expect(within(card).getByLabelText("Прізвище")).toBeDisabled()
  for (const field of within(card).getAllByRole("combobox")) expect(field).toBeDisabled()
  expect(within(card).queryByRole("button", { name: "Зберегти" })).not.toBeInTheDocument()
  await user.keyboard("{Escape}")
  await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument())

  await user.click(screen.getByRole("button", { name: /Редагувати Рой/ }))
  card = await screen.findByRole("dialog")
  await user.click(within(card).getByRole("combobox", { name: "Роль" }))
  expect(await screen.findByRole("option", { name: "Начальник цеху" })).toBeInTheDocument()
  expect(screen.queryByRole("option", { name: "Адмін" })).not.toBeInTheDocument()
})

test("search does not match a hidden code", async () => {
  const user = userEvent.setup()
  serve([peoplePage(managerRoutes)], base, (request) =>
    isPeopleList(request) ? { body: [base, hiddenAdmin, technologist] } : undefined,
  )
  await screen.findByRole("row", { name: /Головний/ })
  await user.type(screen.getByLabelText("Пошук людей"), "null")
  expect(screen.getByText("Нікого не знайдено.")).toBeInTheDocument()
  await user.clear(screen.getByLabelText("Пошук людей"))
  await user.type(screen.getByLabelText("Пошук людей"), "головний")
  expect(screen.getByRole("row", { name: /Головний/ })).toBeInTheDocument()
})

test("with the admins right an admin is edited like anyone else", async () => {
  const user = userEvent.setup()
  const second = { ...hiddenAdmin, employee_code: "ADMIN2" }
  serve([peoplePage(adminRoutes)], base, (request) =>
    isPeopleList(request) ? { body: [second, technologist] } : undefined,
  )
  const row = await screen.findByRole("row", { name: /Головний/ })
  expect(await within(row).findByText(/ADMIN2/)).toBeInTheDocument()
  await user.click(screen.getByRole("checkbox", { name: "Вибрати всіх" }))
  expect(screen.getByText("Вибрано: 2")).toBeInTheDocument()
  await user.click(await screen.findByRole("button", { name: /Редагувати Рой/ }))
  const card = await screen.findByRole("dialog")
  await user.click(within(card).getByRole("combobox", { name: "Роль" }))
  expect(await screen.findByRole("option", { name: "Адмін" })).toBeInTheDocument()
})

test("bulk assignment never clears professions when the chosen one is gone", async () => {
  const user = userEvent.setup()
  let professions = [turner, fitter]
  const sent = serve([peoplePage(managerRoutes)], base, (request) => {
    if (isPeopleList(request)) return { body: [base, technologist] }
    if (request.url.endsWith("/api/professions")) return { body: professions }
    if (request.url.endsWith("/api/users/profession")) return { body: { changed: 2 } }
  })
  await screen.findByRole("button", { name: /Редагувати Рой/ })
  await user.click(screen.getByRole("checkbox", { name: "Вибрати всіх" }))
  await user.click(screen.getByRole("combobox", { name: "Професія для вибраних" }))
  await user.click(await screen.findByRole("option", { name: "Слюсар" }))
  expect(screen.getByRole("button", { name: "Призначити" })).toBeEnabled()

  for (const next of [[turner], [turner, { ...fitter, is_active: false }]]) {
    professions = next
    await act(() => queryClient.invalidateQueries({ queryKey: ["professions"] }))
    expect(await screen.findByRole("alert")).toHaveTextContent("Обраної професії вже немає")
    expect(screen.getByRole("button", { name: "Призначити" })).toBeDisabled()
  }
  expect(sent).toEqual([])

  await user.click(screen.getByRole("combobox", { name: "Професія для вибраних" }))
  await user.click(await screen.findByRole("option", { name: "Без професії" }))
  await user.click(screen.getByRole("button", { name: "Прибрати професію" }))
  await waitFor(() =>
    expect(sent.map((item) => item.body)).toEqual([{ user_ids: [3, 1], profession_id: null }]),
  )
})

test("saving other fields keeps an absence set by someone else, also on retry", async () => {
  const user = userEvent.setup()
  let failName = true
  const sent = serve([peoplePage(managerRoutes)], base, (request) => {
    if (isPeopleList(request)) return { body: [base, technologist] }
    if (request.method !== "PATCH") return undefined
    const body = request.body as Partial<Person>
    if (body.name && failName) {
      failName = false
      return { status: 500, body: { detail: "Збій." } }
    }
    // Поки картка була відкрита, інший керівник поставив лікарняний.
    return { body: { ...technologist, ...body, absence: "sick" } }
  })
  await user.click(await screen.findByRole("button", { name: /Редагувати Рой/ }))
  const card = await screen.findByRole("dialog")
  await user.click(within(card).getByRole("combobox", { name: "Роль" }))
  await user.click(await screen.findByRole("option", { name: "Начальник цеху" }))
  fireEvent.change(within(card).getByLabelText("Ім’я"), { target: { value: "Олег" } })
  await user.click(within(card).getByRole("button", { name: "Зберегти" }))
  expect(await within(card).findByRole("alert")).toHaveTextContent("Частину змін уже збережено.")
  await user.click(within(card).getByRole("button", { name: "Зберегти" }))

  await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument())
  expect(sent.map((item) => item.body)).toEqual([
    { role_id: 2 },
    { name: "Олег" },
    { name: "Олег" },
  ])
  expect(
    within(screen.getByRole("row", { name: /Рой/ })).getByText("Лікарняний, ще не закрито"),
  ).toBeInTheDocument()
})

const timesheetPage: AppPage = {
  id: "timesheet",
  path: "/timesheet",
  title: "Табель",
  routes: ["timesheet.read", "timesheet.absences"],
}

test("an absence is recorded from the card without losing other edits", async () => {
  const user = userEvent.setup()
  let current: Person = technologist
  const sent = serve([peoplePage(managerRoutes), timesheetPage], base, (request) => {
    if (isPeopleList(request)) return { body: [base, current] }
    if (request.method === "POST" && request.url.includes("/api/timesheet/absences")) {
      if (!request.url.includes("preview")) current = { ...current, absence: "sick" }
      return { body: { items: [], moved: [] } }
    }
    if (request.url.includes("/api/timesheet/")) return { body: [] }
  })
  await user.click(await screen.findByRole("button", { name: /Редагувати Рой/ }))
  const card = await screen.findByRole("dialog")
  fireEvent.change(within(card).getByLabelText("Ім’я"), { target: { value: "Олег" } })
  await user.click(within(card).getByRole("button", { name: "Записати відсутність" }))
  const form = await screen.findByRole("dialog", { name: "Записати відсутність" })
  await user.click(within(form).getByRole("combobox", { name: "Причина" }))
  await user.click(await screen.findByRole("option", { name: "Лікарняний" }))
  await user.click(within(form).getByRole("button", { name: "Зберегти" }))

  expect(await within(card).findByText("Лікарняний, ще не закрито")).toBeInTheDocument()
  expect(within(card).getByLabelText("Ім’я")).toHaveValue("Олег")
  expect(sent.map((item) => item.url.replace(/^.*\/api/, ""))).toEqual([
    "/timesheet/absences?preview=true",
    "/timesheet/absences",
  ])
  expect(sent[1].body).toMatchObject({ user_id: 3, kind: "sick", date_to: null })
})

test("without timesheet rights the card only shows the state", async () => {
  const user = userEvent.setup()
  const away: Person = { ...technologist, absence: "coming", absence_time: "14:00:00" }
  serve([peoplePage(managerRoutes)], base, (request) =>
    isPeopleList(request) ? { body: [base, away] } : undefined,
  )
  await user.click(await screen.findByRole("button", { name: /Редагувати Рой/ }))
  const card = await screen.findByRole("dialog")
  expect(within(card).getByText("З 14:00")).toBeInTheDocument()
  expect(within(card).queryByRole("button", { name: "Вийшов на роботу" })).not.toBeInTheDocument()
})

test("a person added before the list has loaded does not replace it", async () => {
  const user = userEvent.setup()
  const added = { ...technologist, id: 9, surname: "Новак", employee_code: "000009" }
  let listCalls = 0
  serve([peoplePage(adminRoutes)], base, (request) => {
    if (isPeopleList(request)) {
      listCalls += 1
      // Перший запит зависає: людину додають раніше, ніж приходить список.
      return listCalls === 1 ? new Promise<Answer>(() => {}) : { body: [added, base, technologist] }
    }
    if (request.method === "POST") return { status: 201, body: added }
  })
  const add = await screen.findByRole("button", { name: "Додати людину" })
  await waitFor(() => expect(add).toBeEnabled())
  await user.click(add)
  const card = await screen.findByRole("dialog")
  await user.type(within(card).getByLabelText("Прізвище"), "Новак")
  await user.click(within(card).getByRole("combobox", { name: "Роль" }))
  await user.click(await screen.findByRole("option", { name: "Технолог" }))
  await user.click(within(card).getByRole("button", { name: "Зареєструвати" }))

  expect(await screen.findByRole("row", { name: /Новак/ })).toBeInTheDocument()
  expect(screen.getByRole("row", { name: /Рой/ })).toBeInTheDocument()
  expect(screen.getByRole("row", { name: /Тест/ })).toBeInTheDocument()
})

test("save and next refreshes related lists after operations are saved", async () => {
  const user = userEvent.setup()
  const operation = { id: 2, code: "002", name: "Балансування", description: "", is_active: true }
  const executor: Person = {
    ...base,
    id: 4,
    surname: "Бойко",
    role_id: 4,
    role_name: "Виконавець",
    qualification_level: 2,
  }
  const unfinished = { ...technologist, name: "" }
  const sent = serve(
    [
      peoplePage(managerRoutes),
      {
        id: "assignments",
        path: "/assignments",
        title: "Виконавці",
        routes: ["operations.list", "user_operations.replace"],
      },
    ],
    base,
    (request) => {
      if (isPeopleList(request)) return { body: [executor, unfinished] }
      if (request.url.includes("/api/operations")) return { body: [operation] }
      if (request.url.endsWith("/operations") && request.method === "GET") {
        return { body: [{ operation_id: 2, code: "002", name: "Балансування", is_active: true }] }
      }
    },
  )
  await user.click(await screen.findByRole("button", { name: /Редагувати Бойко/ }))
  await user.click(await screen.findByRole("button", { name: "Прибрати Балансування" }))
  const refreshed: unknown[] = []
  const invalidate = queryClient.invalidateQueries.bind(queryClient)
  vi.spyOn(queryClient, "invalidateQueries").mockImplementation((filters) => {
    if (sent.length > 0) refreshed.push(filters?.queryKey?.[0])
    return invalidate(filters)
  })
  await user.click(screen.getByRole("button", { name: "Зберегти й далі" }))
  expect(await screen.findByRole("heading", { name: /^Рой/ })).toBeInTheDocument()
  expect(sent.map((item) => [item.method, item.url])).toEqual([["PUT", "/api/users/4/operations"]])
  expect(refreshed).toEqual(expect.arrayContaining(["executors", "orders", "operator-queue"]))
})

test("professions page sends only the field that was changed", async () => {
  const user = userEvent.setup()
  const page = {
    id: "professions",
    path: "/professions",
    title: "Професії",
    routes: ["professions.create", "professions.delete", "professions.list", "professions.update"],
  }
  const sent = serve([page], base, (request) =>
    request.method === "PUT" ? { body: { ...turner, ...(request.body as object) } } : undefined,
  )
  await user.click(await screen.findByRole("button", { name: "Вимкнути Токар" }))
  await waitFor(() => expect(sent).toHaveLength(1))
  await user.click(screen.getByRole("button", { name: "Редагувати Токар" }))
  fireEvent.change(await screen.findByLabelText("Назва"), { target: { value: "Токар-універсал" } })
  await user.click(screen.getByRole("button", { name: "Зберегти" }))
  await waitFor(() =>
    expect(sent.map((item) => item.body)).toEqual([
      { is_active: false },
      { name: "Токар-універсал" },
    ]),
  )
})

test("overview cards about parts are plain counters without the parts page", async () => {
  serve(
    [
      { id: "overview", path: "/overview", title: "Огляд", routes: ["orders.list", "parts.list"] },
      { id: "orders", path: "/orders", title: "Завдання", routes: ["orders.list", "parts.list"] },
    ],
    base,
    ({ url }) =>
      url.includes("/api/parts") || url.includes("/api/orders?")
        ? { body: { items: [], total: 4, limit: 1, offset: 0 } }
        : undefined,
  )
  expect(await screen.findByRole("link", { name: "У роботі: 4" })).toBeInTheDocument()
  for (const label of ["З маршрутом", "Без маршруту", "Деталі"]) {
    expect(await screen.findByText(`${label}: 4`)).toBeInTheDocument()
    expect(screen.queryByRole("link", { name: `${label}: 4` })).not.toBeInTheDocument()
  }
})

const executor: Person = {
  ...technologist,
  surname: "Бойко",
  role_id: 4,
  role_name: "Виконавець",
  qualification_level: 2,
}

function servePatches(person: Person) {
  let current = person
  return serve([peoplePage(managerRoutes)], base, (request) => {
    if (isPeopleList(request)) return { body: [base, current] }
    if (request.method !== "PATCH") return undefined
    current = { ...current, ...(request.body as Partial<Person>) }
    return { body: current }
  })
}

test("an executor's level is sent only when it was changed in the card", async () => {
  const user = userEvent.setup()
  const sent = servePatches(executor)
  const edit = async (change: (card: HTMLElement) => Promise<void> | void) => {
    await user.click(await screen.findByRole("button", { name: /Редагувати Бойко/ }))
    const card = await screen.findByRole("dialog")
    await change(card)
    await user.click(within(card).getByRole("button", { name: "Зберегти" }))
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument())
  }
  await edit((card) => {
    fireEvent.change(within(card).getByLabelText("Телефон"), { target: { value: "+380509998877" } })
  })
  await edit(async (card) => {
    await user.click(within(card).getByRole("combobox", { name: "Рівень кваліфікації" }))
    await user.click(await screen.findByRole("option", { name: "4" }))
  })
  expect(sent.map((item) => item.body)).toEqual([
    { phone: "+380509998877" },
    { qualification_level: 4 },
  ])
})

test.each([
  { stored: 3, expected: [{ role_id: 4 }, { name: "Олег" }] },
  { stored: null, expected: [{ role_id: 4 }, { name: "Олег", qualification_level: 5 }] },
])(
  "a new executor keeps the stored level $stored or must get one",
  async ({ stored, expected }) => {
    const user = userEvent.setup()
    const sent = servePatches({ ...technologist, qualification_level: stored })
    await user.click(await screen.findByRole("button", { name: /Редагувати Рой/ }))
    const card = await screen.findByRole("dialog")
    fireEvent.change(within(card).getByLabelText("Ім’я"), { target: { value: "Олег" } })
    await user.click(within(card).getByRole("combobox", { name: "Роль" }))
    await user.click(await screen.findByRole("option", { name: "Виконавець" }))
    await user.click(within(card).getByRole("button", { name: "Зберегти" }))
    if (stored === null) {
      expect(await within(card).findByText("Вкажіть рівень кваліфікації.")).toBeInTheDocument()
      expect(sent).toEqual([])
      await user.click(within(card).getByRole("combobox", { name: "Рівень кваліфікації" }))
      await user.click(await screen.findByRole("option", { name: "5" }))
      await user.click(within(card).getByRole("button", { name: "Зберегти" }))
    }
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument())
    expect(sent.map((item) => item.body)).toEqual(expected)
  },
)

test("the next user on the same tab does not see the previous user's people", async () => {
  const user = userEvent.setup()
  const second = { ...hiddenAdmin, employee_code: "ADMIN2" }
  let loggedOut = false
  serve([peoplePage(adminRoutes)], { ...second, employee_code: "ADMIN1" }, (request) => {
    if (request.url.endsWith("/api/auth/login")) {
      return { body: { token: "deputy", user: base, pages: [peoplePage(managerRoutes)] } }
    }
    if (isPeopleList(request)) {
      return loggedOut ? new Promise<Answer>(() => {}) : { body: [second, technologist] }
    }
  })
  expect(await screen.findByText(/ADMIN2/)).toBeInTheDocument()
  await user.click(screen.getByRole("button", { name: /Головний/, expanded: false }))
  loggedOut = true
  await user.click(await screen.findByRole("menuitem", { name: "Вийти" }))
  expect(queryClient.getQueryData(["people"])).toBeUndefined()
  fireEvent.change(await screen.findByLabelText("Код"), { target: { value: "BOSS01" } })
  await user.click(screen.getByRole("button", { name: "Увійти" }))

  expect(await screen.findByRole("heading", { name: "Люди" })).toBeInTheDocument()
  expect(screen.queryByText(/ADMIN2/)).not.toBeInTheDocument()
  expect(screen.queryByRole("row", { name: /Рой/ })).not.toBeInTheDocument()
})

test("a rejected session and a new entry both start with an empty cache", async () => {
  const user = userEvent.setup()
  queryClient.setQueryData(["people"], [hiddenAdmin])
  serve([peoplePage(managerRoutes)], base, (request) => {
    if (request.url.endsWith("/api/me")) return { status: 401, body: { detail: "Увійдіть." } }
    if (request.url.endsWith("/api/auth/login")) {
      return { body: { token: "deputy", user: base, pages: [peoplePage(managerRoutes)] } }
    }
    if (isPeopleList(request)) return new Promise<Answer>(() => {})
  })
  const code = await screen.findByLabelText("Код")
  expect(queryClient.getQueryData(["people"])).toBeUndefined()
  queryClient.setQueryData(["people"], [hiddenAdmin])
  fireEvent.change(code, { target: { value: "BOSS01" } })
  await user.click(screen.getByRole("button", { name: "Увійти" }))
  expect(await screen.findByRole("heading", { name: "Люди" })).toBeInTheDocument()
  expect(queryClient.getQueryData(["people"])).toBeUndefined()
})
