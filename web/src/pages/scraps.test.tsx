import { cleanup, render, screen, waitFor } from "@testing-library/react"
import { QueryClientProvider } from "@tanstack/react-query"
import userEvent from "@testing-library/user-event"
import { beforeEach, expect, test, vi } from "vitest"

import { queryClient } from "@/api/query-client"
import type { components } from "@/api/schema"

import { ScrapSection } from "./scraps"

type Scrap = components["schemas"]["ScrapOut"]

const scrap: Scrap = {
  id: 5,
  order_number: "Н-0042",
  part_code: "Д-1",
  part_name: "Вал",
  hot: false,
  step_no: 2,
  operation_name: "Фрезерна",
  qty: 3,
  reason: "Розмір",
  who: "Іваненко Петро",
  worker: "Іваненко Петро",
  created_at: "2026-12-28T08:00:00Z",
  decided_at: null,
  rework: 0,
  replace: 0,
  writeoff: 0,
  batches: [],
  can_reopen: false,
  returned_from: null,
  steps: [
    { step_no: 1, operation_name: "Токарна" },
    { step_no: 2, operation_name: "Фрезерна" },
  ],
}

function open(rows: Scrap[], canDecide: boolean) {
  const sent: { path: string; body: unknown }[] = []
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    if (init?.method) {
      sent.push({ path: String(input), body: init.body ? JSON.parse(String(init.body)) : null })
      return new Response(null, { status: 204 })
    }
    return new Response(JSON.stringify(rows))
  })
  render(
    <QueryClientProvider client={queryClient}>
      <ScrapSection token="token" canDecide={canDecide} />
    </QueryClientProvider>,
  )
  return sent
}

beforeEach(() => {
  cleanup()
  queryClient.clear()
  vi.restoreAllMocks()
})

test("the mechanic sees the scrap without buttons", async () => {
  open([scrap], false)
  expect(await screen.findByText("Іваненко Петро")).toBeInTheDocument()
  expect(screen.getByText("Операція 2 · Фрезерна · Розмір")).toBeInTheDocument()
  expect(screen.queryByRole("button")).not.toBeInTheDocument()
})

test("returned parts say which batch was cancelled", async () => {
  open([{ ...scrap, returned_from: "Н-0042/З1" }], true)
  expect(
    await screen.findByText("Повернулося зі скасованої Н-0042/З1. Деталі заміни могли ще не вирізати."),
  ).toBeInTheDocument()
})

test("the master splits the scrap, the rest is written off", async () => {
  const user = userEvent.setup()
  const sent = open([scrap], true)
  expect(await screen.findByRole("button", { name: "Списати 3 шт" })).toBeEnabled()
  await user.click(screen.getByRole("button", { name: "Переробити: більше" }))
  await user.click(screen.getByRole("button", { name: "Виготовити заміну: більше" }))
  await user.click(screen.getByRole("button", { name: "Виготовити заміну: більше" }))
  // Разом не більше, ніж є браку.
  expect(screen.getByRole("button", { name: "Переробити: більше" })).toBeDisabled()
  await user.click(screen.getByRole("button", { name: "Виготовити заміну: менше" }))
  await user.click(screen.getByRole("button", { name: "Розділити маршрут" }))
  await waitFor(() =>
    expect(sent).toEqual([
      {
        path: "/api/scraps/5/decide",
        body: { rework: 1, replace: 1, writeoff: 1, rework_step_no: 2 },
      },
    ]),
  )
})

test("a decision can be taken back while the batch is untouched", async () => {
  const user = userEvent.setup()
  const decided = {
    ...scrap,
    decided_at: "2026-12-28T09:00:00Z",
    rework: 3,
    batches: ["Н-0042/П1"],
    can_reopen: true,
  }
  const sent = open([decided, { ...decided, id: 6, can_reopen: false }], true)
  await user.click(await screen.findByText("Вирішено за останні дні: 2"))
  await user.click(screen.getByRole("button", { name: "Скасувати рішення" }))
  await waitFor(() => expect(sent).toEqual([{ path: "/api/scraps/5/reopen", body: null }]))
})
