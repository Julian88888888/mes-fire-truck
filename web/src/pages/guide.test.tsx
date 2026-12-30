import { render, screen, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { MemoryRouter } from "react-router-dom"
import { beforeEach, expect, test, vi } from "vitest"

import type { PageProps } from "@/types"

import { GuidePage } from "./guide"
import { sections } from "./guide-content"

const props = {
  token: "t",
  me: { id: 7 },
  page: { id: "guide", path: "/guide", title: "Як користуватися", routes: [] },
  sessionRoutes: [],
  sessionPages: ["guide", "orders"],
  onLogout: () => undefined,
} as unknown as PageProps

const open = () =>
  render(
    <MemoryRouter>
      <GuidePage {...props} />
    </MemoryRouter>,
  )
const press = (name: string | RegExp) => userEvent.click(screen.getByRole("button", { name }))

beforeEach(() => localStorage.clear())

test("вправи проходяться до кінця, прогрес лишається, запитів до сервера немає", async () => {
  const fetchSpy = vi.spyOn(globalThis, "fetch")
  const view = open()
  await userEvent.click(screen.getByRole("tab", { name: "Спробуйте самі" }))

  await press("Фланець")
  await press("Додати")
  await press("Запустити")
  expect(screen.getByText("Ткаченко")).toBeInTheDocument()

  await press("Далі: Взяти й завершити")
  await press("Взяв")
  await press("Зробив")
  await press("Зберегти")
  expect(screen.getByText("Можна взяти")).toBeInTheDocument()

  await press("Далі: Записати брак")
  expect(screen.getByRole("button", { name: "Записати брак" })).toBeDisabled()
  await press("Розмір")
  await press("Записати брак")
  await press("Списати")

  await press("Далі: Поломка")
  await userEvent.click(screen.getAllByRole("button", { name: "Поломка" }).at(-1)!)
  await press("Усунено")

  await press("Далі: Передати роботу")
  await press("Передати")
  await press("Савчук")
  expect(screen.getByText("Вправ пройдено: 5 з 5")).toBeInTheDocument()
  expect(fetchSpy).not.toHaveBeenCalled()

  view.unmount()
  open()
  expect(screen.getByText("Вправ пройдено: 5 з 5")).toBeInTheDocument()
  await press("Почати спочатку")
  expect(screen.getByText("Вправ пройдено: 0 з 5")).toBeInTheDocument()
})

test("кожен розділ має кроки, а посилання є лише на доступні сторінки", async () => {
  open()
  await userEvent.click(screen.getByRole("tab", { name: "Розділи" }))
  const list = screen.getByRole("group", { name: "Розділи" })
  for (const section of sections) {
    await userEvent.click(within(list).getByRole("button", { name: section.title }))
    const steps = screen.getByRole("list", { name: `Кроки: ${section.title}` })
    expect(within(steps).getAllByRole("listitem")).toHaveLength(section.steps.length)
    const link = screen.queryByRole("link", { name: "Відкрити розділ" })
    if (section.id === "orders") expect(link).toHaveAttribute("href", "/orders")
    else expect(link).toBeNull()
  }
})
