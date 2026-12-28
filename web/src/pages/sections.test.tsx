import { render, screen, waitFor, within } from "@testing-library/react"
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

function serve(page: AppPage, answer: (request: Sent) => unknown = () => ({})) {
  const sent: Sent[] = []
  sessionStorage.setItem("mes-token", "token")
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = String(input)
    if (init?.method && init.method !== "GET") {
      const request = { method: init.method, url, body: JSON.parse(String(init.body)) }
      sent.push(request)
      return new Response(JSON.stringify(answer(request)))
    }
    if (url.endsWith("/api/me")) return new Response(JSON.stringify({ ...boss, pages: [page] }))
    if (url.endsWith("/api/roles")) return new Response(JSON.stringify(roles))
    if (url.endsWith("/api/sections")) return new Response(JSON.stringify(sections))
    if (url.endsWith("/api/users")) return new Response(JSON.stringify([boss, worker, master]))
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
  const free = await screen.findByRole("row", { name: /Складальна/ })
  expect(within(free).getByText("Без майстра")).toBeInTheDocument()
  expect(screen.getByRole("row", { name: /Механічна/ })).toHaveTextContent("Коваль Степан")
  expect(screen.queryByRole("button", { name: "Видалити Механічна" })).not.toBeInTheDocument()

  await user.click(screen.getByRole("button", { name: "Редагувати Складальна" }))
  const dialog = await screen.findByRole("dialog")
  // Керувати може лише майстер, тож працівника серед варіантів немає.
  expect(await within(dialog).findAllByRole("checkbox")).toHaveLength(1)
  await user.click(within(dialog).getByRole("checkbox", { name: /Коваль/ }))
  await user.click(within(dialog).getByRole("button", { name: "Зберегти" }))
  await waitFor(() =>
    expect(sent).toEqual([{ method: "PUT", url: "/api/sections/2", body: { master_ids: [5] } }]),
  )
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
  await waitFor(() => expect(sent.map((item) => item.body)).toEqual([{ led_section_ids: [1, 2] }]))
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
    expect(sent.map((item) => item.body)).toEqual([{ role_id: 6 }, { led_section_ids: [1] }]),
  )
})
