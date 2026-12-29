import { cleanup, render, screen, waitFor } from "@testing-library/react"
import { QueryClientProvider } from "@tanstack/react-query"
import userEvent from "@testing-library/user-event"
import { beforeEach, expect, test, vi } from "vitest"

import { queryClient } from "@/api/query-client"
import type { components } from "@/api/schema"
import type { Person } from "@/types"

import { StopsPage } from "./stops"

type Stop = components["schemas"]["StopOut"]

const stop: Stop = {
  id: 7,
  step_id: 1,
  order_number: "Н-0042",
  part_code: "Д-1",
  part_name: "Вал",
  hot: false,
  step_no: 2,
  operation_name: "Токарна",
  reason: "unknown",
  note: "",
  who: "Іваненко Петро",
  started_at: "2026-12-28T08:00:00Z",
  ended_at: null,
}

function open(rows: Stop[]) {
  const sent: { path: string; body: unknown }[] = []
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    if (init?.method) {
      sent.push({ path: String(input), body: init.body ? JSON.parse(String(init.body)) : null })
      return new Response(null, { status: 204 })
    }
    return new Response(JSON.stringify(rows))
  })
  const routes = ["stops.list", "stops.fix"]
  render(
    <QueryClientProvider client={queryClient}>
      <StopsPage
        token="token"
        me={{ id: 1 } as unknown as Person}
        page={{ id: "mechanic", path: "/mechanic", title: "Механік", routes }}
        sessionRoutes={routes}
        sessionPages={["mechanic"]}
        onLogout={() => {}}
      />
    </QueryClientProvider>,
  )
  return sent
}

beforeEach(() => {
  cleanup()
  queryClient.clear()
  vi.restoreAllMocks()
})

test("shows who stopped and needs a reason first", async () => {
  const user = userEvent.setup()
  const sent = open([stop])
  expect(await screen.findByText("Іваненко Петро")).toBeInTheDocument()
  expect(screen.getByRole("button", { name: "Усунено" })).toBeDisabled()
  await user.click(screen.getByRole("button", { name: "Немає матеріалу" }))
  await waitFor(() =>
    expect(sent).toEqual([
      { path: "/api/stops/7/reason", body: { reason: "no_material", note: "" } },
    ]),
  )
})

test("another reason needs words", async () => {
  const user = userEvent.setup()
  const sent = open([stop])
  await user.click(await screen.findByRole("button", { name: "Інше" }))
  expect(screen.getByRole("button", { name: "Записати" })).toBeDisabled()
  await user.type(screen.getByLabelText("Що сталося"), "Немає світла")
  await user.click(screen.getByRole("button", { name: "Записати" }))
  await waitFor(() =>
    expect(sent[0]).toEqual({
      path: "/api/stops/7/reason",
      body: { reason: "other", note: "Немає світла" },
    }),
  )
})

test("a breakdown can be fixed at once, a running one only needs a reason", async () => {
  const user = userEvent.setup()
  const sent = open([
    { ...stop, reason: "breakdown" },
    { ...stop, id: 8, order_number: "Н-0043", ended_at: "2026-12-28T09:00:00Z" },
  ])
  await user.click(await screen.findByRole("button", { name: "Усунено" }))
  await waitFor(() => expect(sent).toEqual([{ path: "/api/stops/7/fix", body: null }]))
  expect(screen.getByText(/бракує причини/)).toBeInTheDocument()
})
