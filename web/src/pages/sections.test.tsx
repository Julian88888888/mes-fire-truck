import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { beforeEach, expect, test, vi } from "vitest"

import { queryClient } from "@/api/query-client"
import App from "@/App"
import type { AppPage, Person } from "@/types"

const roles = [
  { id: 2, code: "manager", name: "Начальник цеху" },
  { id: 4, code: "executor", name: "Виконавець" },
  { id: 6, code: "master_1", name: "Майстер 1" },
]
const peoplePage: AppPage = {
  id: "people",
  path: "/people",
  title: "Люди",
  routes: ["roles.list", "sections.list", "users.list", "users.update"],
}
const sectionsPage: AppPage = {
  id: "sections",
  path: "/sections",
  title: "Дільниці",
  routes: ["sections.create", "sections.delete", "sections.list", "sections.update", "users.list"],
}

const worker: Person = {
  id: 3,
  surname: "Бондар",
  name: "Олег",
  patronymic: "Вікторович",
  phone: "",
  employee_code: "000003",
  role_id: 4,
  role_name: "Виконавець",
  status: "active",
  absence: "none",
  qualification_level: 3,
  profession_id: null,
  profession_name: null,
  section_id: 1,
  section_name: "Механічна",
  is_master: false,
  led_sections: [],
}
const master: Person = {
  ...worker,
  id: 5,
  surname: "Коваль",
  name: "Степан",
  employee_code: "000005",
  role_id: 6,
  role_name: "Майстер 1",
  qualification_level: null,
  section_id: null,
  section_name: null,
  is_master: true,
  led_sections: [{ id: 1, name: "Механічна" }],
}
const boss: Person = {
  ...worker,
  id: 1,
  surname: "Нагірний",
  role_id: 2,
  role_name: "Начальник цеху",
  section_id: null,
  section_name: null,
}

const sections = [
  {
    id: 1,
    name: "Механічна",
    is_active: true,
    people_count: 1,
    masters: [{ id: 5, name: "Коваль Степан Вікторович", status: "active" }],
  },
  { id: 2, name: "Складальна", is_active: true, people_count: 0, masters: [] },
]

type Sent = { method: string; url: string; body: Record<string, unknown> }

type Lists = { sections?: () => unknown; people?: () => unknown }

const refusal = (detail: string, status = 422) =>
  new Response(JSON.stringify({ detail }), { status })

/** Готова `Response` іде як є, решту загортаємо у відповідь 200. */
async function reply(value: unknown) {
  const ready = await value
  return ready instanceof Response ? ready : new Response(JSON.stringify(ready))
}

function serve(
  page: AppPage,
  answer: (request: Sent) => unknown = () => ({}),
  { sections: listSections = () => sections, people = () => [boss, worker, master] }: Lists = {},
) {
  const sent: Sent[] = []
  sessionStorage.setItem("mes-token", "token")
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = String(input)
    if (init?.method && init.method !== "GET") {
      const request = { method: init.method, url, body: JSON.parse(String(init.body)) }
      sent.push(request)
      return reply(answer(request))
    }
    if (url.endsWith("/api/me")) return new Response(JSON.stringify({ ...boss, pages: [page] }))
    if (url.endsWith("/api/roles")) return new Response(JSON.stringify(roles))
    if (url.endsWith("/api/sections")) return reply(listSections())
    if (url.endsWith("/api/users")) return reply(people())
    return new Response("[]")
  })
  render(<App />)
  return sent
}

beforeEach(() => {
  sessionStorage.clear()
  localStorage.clear()
  window.history.pushState({}, "", "/")
  queryClient.clear()
  vi.restoreAllMocks()
})

test("sections page shows masters and sends only what was changed", async () => {
  const user = userEvent.setup()
  const sent = serve(sectionsPage)
  const free = await screen.findByRole("article", { name: "Складальна" })
  expect(within(free).getByText("Без майстра")).toBeInTheDocument()
  expect(screen.getByRole("article", { name: "Механічна" })).toHaveTextContent("Коваль Степан")
  expect(screen.queryByRole("button", { name: "Видалити Механічна" })).not.toBeInTheDocument()

  await user.click(screen.getByRole("button", { name: "Редагувати Складальна" }))
  const dialog = await screen.findByRole("dialog")
  // Керувати може лише майстер, тож працівника серед варіантів немає.
  expect(await within(dialog).findAllByRole("checkbox")).toHaveLength(1)
  await user.click(within(dialog).getByRole("checkbox", { name: /Коваль/ }))
  await user.click(within(dialog).getByRole("button", { name: "Зберегти" }))
  await waitFor(() =>
    expect(sent).toEqual([
      { method: "PUT", url: "/api/sections/2", body: { add_master_ids: [5] } },
    ]),
  )
})

test("the section form sends only its own additions and removals", async () => {
  const user = userEvent.setup()
  const second = { ...master, id: 8, surname: "Чумак", led_sections: [] }
  const third = { ...master, id: 9, surname: "Яремчук", led_sections: [] }
  let current = sections
  const sent = serve(sectionsPage, undefined, {
    sections: () => current,
    people: () => [boss, master, second, third],
  })
  await user.click(await screen.findByRole("button", { name: "Редагувати Механічна" }))
  const dialog = await screen.findByRole("dialog")
  expect(await within(dialog).findByRole("checkbox", { name: /Коваль/ })).toBeChecked()
  // Поки форма відкрита, колега додає другого майстра.
  current = [
    {
      ...sections[0],
      masters: [...sections[0].masters, { id: 8, name: "Чумак Степан", status: "active" }],
    },
    sections[1],
  ]
  await act(() => queryClient.invalidateQueries({ queryKey: ["sections"] }))
  await user.click(within(dialog).getByRole("checkbox", { name: /Коваль/ }))
  await user.click(within(dialog).getByRole("checkbox", { name: /Яремчук/ }))
  await user.click(within(dialog).getByRole("button", { name: "Зберегти" }))
  await waitFor(() =>
    expect(sent.map((item) => item.body)).toEqual([
      { add_master_ids: [9], remove_master_ids: [5] },
    ]),
  )
})

test("a refused section form reloads the lists and lets the wrong person be unticked", async () => {
  const user = userEvent.setup()
  const detail = "Керувати дільницею може лише активний майстер. Перевірте: Коваль Степан."
  let demoted = false
  const calls = { sections: 0, people: 0 }
  const sent = serve(
    sectionsPage,
    ({ body }) => {
      if (!("add_master_ids" in body)) return sections[1]
      demoted = true
      return refusal(detail)
    },
    {
      sections: () => {
        calls.sections += 1
        return sections
      },
      people: () => {
        calls.people += 1
        return [boss, demoted ? { ...master, is_master: false, role_name: "Диспетчер" } : master]
      },
    },
  )
  await user.click(await screen.findByRole("button", { name: "Редагувати Складальна" }))
  const dialog = await screen.findByRole("dialog")
  fireEvent.change(within(dialog).getByLabelText("Назва"), { target: { value: "Зварювальна" } })
  await user.click(await within(dialog).findByRole("checkbox", { name: /Коваль/ }))
  const before = { ...calls }
  await user.click(within(dialog).getByRole("button", { name: "Зберегти" }))
  expect(await within(dialog).findByRole("alert")).toHaveTextContent(detail)
  const wrong = await within(dialog).findByRole("checkbox", { name: /Коваль.*Диспетчер/ })
  expect(calls).toEqual({ sections: before.sections + 1, people: before.people + 1 })
  expect(wrong).toBeChecked()
  await user.click(wrong)
  await user.click(within(dialog).getByRole("button", { name: "Зберегти" }))
  await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument())
  expect(sent.map((item) => item.body)).toEqual([
    { name: "Зварювальна", add_master_ids: [5] },
    { name: "Зварювальна" },
  ])
})

test("selected people are moved to another section, masters are not", async () => {
  const user = userEvent.setup()
  const sent = serve(peoplePage, () => ({ changed: 1 }))
  await user.click(await screen.findByRole("checkbox", { name: /Вибрати Бондар/ }))
  await user.click(screen.getByRole("combobox", { name: "Дільниця для вибраних" }))
  await user.click(await screen.findByRole("option", { name: "Складальна" }))
  const move = screen.getByRole("button", { name: "Перевести" })
  await user.click(screen.getByRole("checkbox", { name: /Вибрати Коваль/ }))
  expect(move).toBeDisabled()
  expect(screen.getByText(/Серед вибраних є майстер/)).toBeInTheDocument()
  await user.click(screen.getByRole("checkbox", { name: /Вибрати Коваль/ }))
  await user.click(move)
  await waitFor(() =>
    expect(sent).toEqual([
      { method: "PUT", url: "/api/users/section", body: { user_ids: [3], section_id: 2 } },
    ]),
  )
})

test("people are grouped and filtered by section", async () => {
  const user = userEvent.setup()
  serve(peoplePage)
  await screen.findByRole("row", { name: /Бондар/ })
  await user.click(screen.getByRole("combobox", { name: "Групування" }))
  await user.click(await screen.findByRole("option", { name: "За дільницями" }))
  const rows = screen.getAllByRole("row").map((row) => row.textContent)
  expect([rows[1], rows[3], rows[5]]).toEqual(["Механічна · 1", "Майстри · 1", "Без дільниці · 1"])
  await user.click(screen.getByRole("combobox", { name: "Фільтр за дільницею" }))
  await user.click(await screen.findByRole("option", { name: "Механічна" }))
  expect(screen.getByRole("row", { name: /Бондар/ })).toBeInTheDocument()
  expect(screen.getByRole("row", { name: /Коваль/ })).toBeInTheDocument()
  expect(screen.queryByRole("row", { name: /Нагірний/ })).not.toBeInTheDocument()
})

test("a master gets several sections in the card", async () => {
  const user = userEvent.setup()
  const sent = serve(peoplePage, () => master)
  await user.click(await screen.findByRole("button", { name: /Редагувати Коваль/ }))
  const card = await screen.findByRole("dialog")
  expect(within(card).queryByRole("combobox", { name: "Дільниця" })).not.toBeInTheDocument()
  expect(await within(card).findByRole("checkbox", { name: "Механічна" })).toBeChecked()
  await user.click(within(card).getByRole("checkbox", { name: "Складальна" }))
  await user.click(within(card).getByRole("button", { name: "Зберегти" }))
  await waitFor(() => expect(sent.map((item) => item.body)).toEqual([{ add_led_section_ids: [2] }]))
})

test("a worker who becomes a master gets sections after the role is saved", async () => {
  const user = userEvent.setup()
  const sent = serve(peoplePage, ({ body }) => ({
    ...master,
    id: 3,
    led_sections: [],
    ...("role_id" in body ? {} : { led_sections: [{ id: 1, name: "Механічна" }] }),
  }))
  await user.click(await screen.findByRole("button", { name: /Редагувати Бондар/ }))
  const card = await screen.findByRole("dialog")
  await user.click(within(card).getByRole("combobox", { name: "Роль" }))
  await user.click(await screen.findByRole("option", { name: "Майстер 1" }))
  await user.click(await within(card).findByRole("checkbox", { name: "Механічна" }))
  await user.click(within(card).getByRole("button", { name: "Зберегти" }))
  await waitFor(() =>
    expect(sent.map((item) => item.body)).toEqual([{ role_id: 6 }, { add_led_section_ids: [1] }]),
  )
})

test("the card sends additions and removals separately, also on retry", async () => {
  const user = userEvent.setup()
  let failed = false
  const sent = serve(peoplePage, () => {
    if (failed) return master
    failed = true
    return refusal("Збій.", 500)
  })
  await user.click(await screen.findByRole("button", { name: /Редагувати Коваль/ }))
  const card = await screen.findByRole("dialog")
  await user.click(await within(card).findByRole("checkbox", { name: "Складальна" }))
  await user.click(within(card).getByRole("checkbox", { name: "Механічна" }))
  await user.click(within(card).getByRole("button", { name: "Зберегти" }))
  expect(await within(card).findByRole("alert")).toHaveTextContent("Збій.")
  await user.click(within(card).getByRole("button", { name: "Зберегти" }))
  await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument())
  const body = { add_led_section_ids: [2], remove_led_section_ids: [1] }
  expect(sent.map((item) => item.body)).toEqual([body, body])
})

test("sections cleared by a role change are added again when the role is returned", async () => {
  const user = userEvent.setup()
  let current: Person = master
  let failed = false
  const sent = serve(peoplePage, ({ body }) => {
    if ("name" in body && !failed) {
      failed = true
      return refusal("Збій.", 500)
    }
    if (body.role_id === 2) current = { ...current, role_id: 2, is_master: false, led_sections: [] }
    if (body.role_id === 6) current = { ...current, role_id: 6, is_master: true }
    return current
  })
  await user.click(await screen.findByRole("button", { name: /Редагувати Коваль/ }))
  const card = await screen.findByRole("dialog")
  const pickRole = async (name: string) => {
    await user.click(within(card).getByRole("combobox", { name: "Роль" }))
    await user.click(await screen.findByRole("option", { name }))
  }
  await pickRole("Начальник цеху")
  fireEvent.change(within(card).getByLabelText("Ім’я"), { target: { value: "Олег" } })
  await user.click(within(card).getByRole("button", { name: "Зберегти" }))
  expect(await within(card).findByRole("alert")).toHaveTextContent("Частину змін уже збережено.")
  await pickRole("Майстер 1")
  expect(await within(card).findByRole("checkbox", { name: "Механічна" })).toBeChecked()
  await user.click(within(card).getByRole("button", { name: "Зберегти" }))
  await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument())
  expect(sent.map((item) => item.body)).toEqual([
    { role_id: 2 },
    { name: "Олег" },
    { role_id: 6 },
    { name: "Олег", add_led_section_ids: [1] },
  ])
})

test.each([
  { state: "loading", list: () => new Promise(() => {}), role: "status", text: "Завантаження" },
  { state: "failed", list: () => refusal("Збій.", 500), role: "alert", text: "Збій." },
])("while sections are $state the card shows known ones and keeps them", async (item) => {
  const user = userEvent.setup()
  const sent = serve(peoplePage, () => master, { sections: item.list })
  for (const surname of ["Коваль", "Бондар"]) {
    await user.click(
      await screen.findByRole("button", { name: new RegExp(`Редагувати ${surname}`) }),
    )
    const card = await screen.findByRole("dialog")
    // Перша невдача ще не остаточна: запит повторюється за секунду.
    await waitFor(() => expect(within(card).getByRole(item.role)).toHaveTextContent(item.text), {
      timeout: 4000,
    })
    if (surname === "Коваль") {
      const led = within(card).getByRole("checkbox", { name: "Механічна" })
      expect(led).toBeChecked()
      expect(led).toBeDisabled()
    } else {
      const section = within(card).getByRole("combobox", { name: "Дільниця" })
      expect(section).toHaveTextContent("Механічна")
      expect(section).toBeDisabled()
    }
    expect(within(card).queryByText("Без дільниці")).not.toBeInTheDocument()
    expect(within(card).queryByText("Дільниць ще немає.")).not.toBeInTheDocument()
    fireEvent.change(within(card).getByLabelText("Ім’я"), { target: { value: "Тарас" } })
    await user.click(within(card).getByRole("button", { name: "Зберегти" }))
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument())
  }
  expect(sent.map((request) => request.body)).toEqual([{ name: "Тарас" }, { name: "Тарас" }])
})

test.each([
  { surname: "Коваль", empty: "Дільниць ще немає." },
  { surname: "Нагірний", empty: "Без дільниці" },
])("the empty card of $surname claims nothing until sections load", async (item) => {
  const user = userEvent.setup()
  let load: (value: unknown) => void = () => {}
  serve(peoplePage, undefined, {
    sections: () => new Promise((resolve) => (load = resolve)),
    people: () => [boss, { ...master, led_sections: [] }],
  })
  await user.click(
    await screen.findByRole("button", { name: new RegExp(`Редагувати ${item.surname}`) }),
  )
  const card = await screen.findByRole("dialog")
  expect(within(card).getByRole("status")).toHaveTextContent("Завантаження дільниць…")
  expect(within(card).queryByText(item.empty)).not.toBeInTheDocument()
  await act(async () => load([]))
  expect(await within(card).findByText(item.empty)).toBeInTheDocument()
  expect(within(card).queryByRole("status")).not.toBeInTheDocument()
})
