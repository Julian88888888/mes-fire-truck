import { render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { beforeEach, expect, test, vi } from "vitest"

import { ExecutorPage } from "./executor"

const me = {
  id: 8,
  surname: "Петро",
  name: "Робота",
  phone: "+380505551001",
  role_id: 4,
  role_name: "Виконавець",
  status: "active" as const,
}

const page = { id: "executor", path: "/executor", title: "Виконавець" }

const openRow = {
  id: 4,
  part_name: "Вал",
  quantity: 5,
  operation_name: "Відрізка",
  complexity: 2,
  norm_seconds: 120,
  appeared_at: "2026-12-11T12:00:00Z",
  finished_at: null,
}

beforeEach(() => {
  vi.restoreAllMocks()
})

test("executor fills in the finish time for their row", async () => {
  const user = userEvent.setup()
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = String(input)
    if (url.endsWith("/api/work/4/finish") && init?.method === "POST") {
      return new Response(
        JSON.stringify({ ...openRow, finished_at: "2026-12-11T13:00:00Z" }),
        { status: 200 },
      )
    }
    if (url.endsWith("/api/work")) return new Response(JSON.stringify([openRow]))
    return new Response("{}", { status: 404 })
  })

  render(<ExecutorPage token="token" me={me} page={page} pages={[page]} onLogout={() => undefined} />)

  expect(await screen.findByRole("cell", { name: "Вал" })).toBeInTheDocument()
  expect(screen.getByRole("cell", { name: "5" })).toBeInTheDocument()
  expect(screen.getByRole("cell", { name: "Відрізка" })).toBeInTheDocument()
  expect(screen.getByRole("cell", { name: "—" })).toBeInTheDocument()

  await user.click(screen.getByRole("button", { name: "Завершити" }))

  await waitFor(() => {
    expect(screen.queryByRole("button", { name: "Завершити" })).not.toBeInTheDocument()
  })
  expect(screen.queryByRole("cell", { name: "—" })).not.toBeInTheDocument()
})
