import { cleanup, render, screen, waitFor, within } from "@testing-library/react"
import { QueryClientProvider } from "@tanstack/react-query"
import userEvent from "@testing-library/user-event"
import { beforeEach, expect, test, vi } from "vitest"

import { queryClient } from "@/api/query-client"
import { duration, liveNow, momentText, readyText } from "@/tasks/live"
import type { Person } from "@/types"

import { ExecutorPage } from "./executor"
import type { PerformerQueue, PerformerTask } from "./executor-tasks"

const task = (id: number, change: Partial<PerformerTask> = {}): PerformerTask => ({
  step_id: id,
  order_id: id,
  order_number: `Н-000${id}`,
  part_code: "Д-1",
  part_name: "Вал",
  project: "",
  hot: false,
  step_no: 1,
  operation_name: "Токарна",
  qty_in: 1,
  planned_minutes: "60",
  spent_minutes: 0,
  clock_started_at: null,
  status: "assigned",
  started: false,
  broken: false,
  scrap_recorded: 0,
  ...change,
})
const running = task(1, { status: "in_progress", started: true })

function open(queue: Partial<PerformerQueue>) {
  const sent: { path: string; body: unknown }[] = []
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const path = String(input)
    if (init?.method === "POST") {
      sent.push({ path, body: init.body ? JSON.parse(String(init.body)) : null })
      return new Response("{}")
    }
    if (path.endsWith("/api/me/queue")) {
      return new Response(
        JSON.stringify({ now: null, next: null, hint: "", time_kind: "work", ...queue }),
      )
    }
    return new Response("[]")
  })
  const routes = ["order_steps.mine", "order_steps.stop_own", "order_steps.scrap_own", "timesheet.extra_own"]
  render(
    <QueryClientProvider client={queryClient}>
      <ExecutorPage
        token="token"
        me={{ id: 1 } as unknown as Person}
        page={{ id: "executor", path: "/executor", title: "Виконавець", routes }}
        sessionRoutes={routes}
        sessionPages={["executor"]}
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

test.each([
  ["Поломка", "breakdown"],
  ["Зупинка", "unknown"],
])("%s is one tap without questions", async (button, reason) => {
  const user = userEvent.setup()
  const sent = open({ now: running, next: task(2) })
  await user.click(await screen.findByRole("button", { name: button }))
  await waitFor(() =>
    expect(sent).toEqual([{ path: "/api/order-steps/1/stop", body: { reason } }]),
  )
  // Поки є робота, наступну видно, але взяти її не можна.
  expect(screen.queryByRole("button", { name: "Взяв" })).not.toBeInTheDocument()
})

test("another task needs a reason, blocked ones say why", async () => {
  const user = userEvent.setup()
  const sent = open({
    next: task(2),
    later: [task(3)],
    blocked: [
      task(4, { blocked: "Чекає: Фрезерна, Рой", status: "waiting" }),
      task(5, { blocked: "Термінова деталь", broken: true, stop_reason: "urgent" }),
    ],
  })
  expect(await screen.findByText("Чекає: Фрезерна, Рой")).toBeInTheDocument()
  // Перервану термінова поверне сама.
  expect(screen.queryByRole("button", { name: "Продовжити" })).not.toBeInTheDocument()
  await user.click(screen.getByRole("button", { name: "Взяти цю" }))
  const form = screen.getByRole("dialog")
  expect(within(form).getByRole("button", { name: "Взяти в роботу" })).toBeDisabled()
  await user.type(within(form).getByLabelText(/^Чому саме/), "Верстат налаштовано")
  await user.click(within(form).getByRole("button", { name: "Взяти в роботу" }))
  await waitFor(() =>
    expect(sent).toEqual([
      { path: "/api/order-steps/3/start", body: { note: "Верстат налаштовано" } },
    ]),
  )
})

test("a stopped task says who is waited for and can go on", async () => {
  const user = userEvent.setup()
  const sent = open({
    blocked: [task(6, { blocked: "Зупинка", broken: true, stop_reason: "unknown" })],
  })
  expect(await screen.findByText("причину ще не записано")).toBeInTheDocument()
  await user.click(screen.getByRole("button", { name: "Продовжити" }))
  await waitFor(() => expect(sent).toEqual([{ path: "/api/order-steps/6/resume", body: null }]))
})

test("urgent work blinks until it is taken", async () => {
  open({ next: task(2, { hot: true }), later: [task(3, { hot: true }), task(4)] })
  await screen.findByText("Н-0002 · Д-1 Вал")
  expect(document.querySelectorAll(".hot-blink")).toHaveLength(2)
  cleanup()
  queryClient.clear()
  open({ now: { ...running, hot: true } })
  await screen.findByText("Н-0001 · Д-1 Вал")
  expect(document.querySelectorAll(".hot-blink")).toHaveLength(0)
})

test("work done today is folded into one line", async () => {
  open({
    done_today: [
      {
        step_id: 9,
        order_number: "Н-0009",
        part_code: "Д-9",
        part_name: "Шків",
        operation_name: "Токарна",
        qty_good: 9,
        qty_scrap: 1,
      },
    ],
  })
  expect((await screen.findByText("Зроблено сьогодні: 1")).closest("details")).not.toHaveAttribute(
    "open",
  )
  expect(screen.getByText("9 шт, брак 1")).toBeInTheDocument()
})

test("asks for extra time and explains why the clock stands", async () => {
  const user = userEvent.setup()
  const sent = open({ now: running, time_kind: "off" })
  expect(await screen.findByText(/поза графіком/)).toBeInTheDocument()
  await user.click(screen.getByRole("button", { name: "Працюю додатково" }))
  await user.click(screen.getByRole("button", { name: "Записати" }))
  await waitFor(() => expect(sent).toEqual([{ path: "/api/me/extra", body: { until: "20:00" } }]))
})

test("live labels read as plain words", () => {
  const now = new Date("2026-12-28T10:30:00Z")
  const live = { order_id: 1, ready_at: null, approximate: false, problem: null, shift: null }
  const state = (value: object) =>
    liveNow({ ...live, now: { reason: null, until: null, minutes: null, ...value } } as never, now)
  expect(duration(80)).toBe("1 год 20 хв")
  expect(momentText("2026-12-29T06:00:00Z", now)).toBe("завтра о 8:00")
  expect(state({ kind: "work" })).toBeNull()
  expect(state({ kind: "break", until: "2026-12-28T11:00:00Z" })?.text).toBe("Перерва до 13:00")
  expect(state({ kind: "off", until: "2026-12-29T06:00:00Z" })?.text).toBe(
    "Поза графіком, продовжить завтра о 8:00",
  )
  expect(state({ kind: "queue", minutes: 80 })?.text).toBe("У черзі 1 год 20 хв")
  expect(state({ kind: "idle", reason: "breakdown", minutes: 40 })?.text).toBe("Поломка 40 хв")
  expect(readyText({ ...live, now: null, problem: "paused" }, now)).toBe(
    "Дати готовності немає: наряд на паузі",
  )
})

test("scrap is written while the work goes on", async () => {
  const user = userEvent.setup()
  const sent = open({ now: { ...running, qty_in: 10, scrap_recorded: 2 } })
  expect(await screen.findByText("брак 2 шт")).toBeInTheDocument()
  await user.click(screen.getByRole("button", { name: "Брак" }))
  const form = screen.getByRole("dialog")
  expect(within(form).getByRole("button", { name: "Записати брак" })).toBeDisabled()
  await user.click(within(form).getByRole("button", { name: "Кількість браку: більше" }))
  expect(within(form).getByText(/Решта 6 шт лишається в роботі/)).toBeInTheDocument()
  await user.click(within(form).getByRole("button", { name: "Розмір" }))
  await user.click(within(form).getByRole("button", { name: "Записати брак" }))
  await waitFor(() =>
    expect(sent).toEqual([
      { path: "/api/order-steps/1/scrap", body: { qty: 2, reason: "Розмір" } },
    ]),
  )
})

test("finishing already knows the recorded scrap", async () => {
  const user = userEvent.setup()
  const sent = open({ now: { ...running, qty_in: 10, scrap_recorded: 3 } })
  await user.click(await screen.findByRole("button", { name: "Зробив" }))
  expect(screen.getByLabelText("Придатні")).toHaveValue("7")
  await user.click(screen.getByRole("button", { name: "Зберегти" }))
  await waitFor(() =>
    expect(sent).toEqual([
      {
        path: "/api/order-steps/1/finish",
        body: { qty_good: 7, qty_scrap: 3, scrap_note: "" },
      },
    ]),
  )
})
