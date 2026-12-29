import { expect, test } from "vitest"

import { aggregateParts, attentionItems, groupOpenByReadiness, orderPercent, type Order } from "./accounting-stats"
import { chartBarHeight, dominantCount, formatChartPercent } from "./chart-format"

function order(partial: Partial<Order> & Pick<Order, "id" | "number" | "status">): Order {
  return {
    part_id: 4,
    part_code: "FPN-01",
    part_name: "Фланець",
    quantity: 6,
    planned_on: "2026-12-22",
    hot: false,
    project: "Цех",
    material: "",
    qty_current: 6,
    qty_scrap: 0,
    qty_finished: null,
    current_step_no: 1,
    current_operation: "Токарна",
    current_assignee: "Горбань",
    last_handoff_step_no: null,
    last_handoff_from: null,
    last_handoff_to: null,
    created_at: "2026-12-22T13:00:00+00:00",
    steps: [
      {
        id: partial.id * 10,
        order_id: partial.id,
        order_number: partial.number,
        part_code: "FPN-01",
        part_name: "Фланець",
        step_no: 1,
        operation_id: 2,
        operation_code: "083",
        operation_name: "Токарна",
        norm_minutes: "10",
        qty_in: 6,
        qty_good: null,
        qty_scrap: null,
        scrap_note: "",
        planned_minutes: "60",
        assignee_id: 8,
        assignee_name: "Горбань",
        assignees: [],
        status: "assigned",
        assigned_at: "2026-12-22T13:00:00+00:00",
        started_at: null,
        clock_started_at: null,
        finished_at: null,
        broken: false,
        spent_minutes: 0,
        scrap_recorded: 0,
      },
    ],
    ...partial,
  } as Order
}

test("chart percent uses one decimal and a comma", () => {
  expect(formatChartPercent(1.5)).toBe("1,5%")
  expect(formatChartPercent(0)).toBe("0,0%")
  expect(formatChartPercent(100)).toBe("100,0%")
})

test("zero bars stay empty and nonzero bars are at least 3px", () => {
  expect(chartBarHeight(0, 10, 72)).toBe(0)
  expect(chartBarHeight(1, 221, 72)).toBe(3)
  expect(chartBarHeight(221, 221, 72)).toBe(72)
})

test("a group fifty times larger than the rest is shown apart", () => {
  expect(dominantCount([221, 2, 3, 0, 0, 0])).toBe(221)
  expect(dominantCount([13, 0, 0, 0, 0, 0])).toBe(null)
  expect(dominantCount([4, 3, 2])).toBe(null)
})

test("groups open orders into readiness buckets", () => {
  const rows = [
    order({ id: 1, number: "Н-0001", status: "in_progress" }),
    order({
      id: 2,
      number: "Н-0002",
      status: "in_progress",
      steps: [
        {
          id: 21,
          order_id: 2,
          order_number: "Н-0002",
          part_code: "FPN-01",
          part_name: "Фланець",
          step_no: 1,
          operation_id: 2,
          operation_code: "083",
          operation_name: "Токарна",
          norm_minutes: "10",
          qty_in: 6,
          qty_good: 6,
          qty_scrap: 0,
          scrap_note: "",
          planned_minutes: "60",
          assignee_id: 8,
          assignee_name: "Горбань",
          assignees: [],
          status: "done",
          assigned_at: "2026-12-22T13:00:00+00:00",
          started_at: "2026-12-22T13:10:00+00:00",
          clock_started_at: null,
          finished_at: "2026-12-22T13:40:00+00:00",
          broken: false,
          spent_minutes: 30,
          scrap_recorded: 0,
        },
        {
          id: 22,
          order_id: 2,
          order_number: "Н-0002",
          part_code: "FPN-01",
          part_name: "Фланець",
          step_no: 2,
          operation_id: 3,
          operation_code: "084",
          operation_name: "Фрезерна",
          norm_minutes: "10",
          qty_in: 6,
          qty_good: null,
          qty_scrap: null,
          scrap_note: "",
          planned_minutes: "60",
          assignee_id: 8,
          assignee_name: "Горбань",
          assignees: [],
          status: "assigned",
          assigned_at: "2026-12-22T13:40:00+00:00",
          started_at: null,
          clock_started_at: null,
          finished_at: null,
          broken: false,
          spent_minutes: 0,
          scrap_recorded: 0,
        },
      ],
    }),
    order({ id: 3, number: "Н-0003", status: "done", qty_finished: 6 }),
  ]
  expect(orderPercent(rows[1])).toBe(50)
  const buckets = groupOpenByReadiness(rows)
  expect(buckets.map((bucket) => bucket.label)).toEqual(["0%", "1–25%", "26–50%", "51–75%", "76–99%", "100%"])
  expect(buckets[0].orders.map((row) => row.number)).toEqual(["Н-0001"])
  expect(buckets[2].orders.map((row) => row.number)).toEqual(["Н-0002"])
  expect(buckets.flatMap((bucket) => bucket.orders).some((row) => row.number === "Н-0003")).toBe(false)
})

test("attention counts the queue in working time, not overnight", () => {
  const order = {
    id: 7,
    number: "Н-0007",
    status: "in_progress",
    qty_scrap: 0,
    steps: [
      {
        step_no: 1,
        status: "assigned",
        assignee_name: "Пробний",
        assigned_at: "2026-12-28T14:00:00Z",
      },
    ],
  } as unknown as Order
  const now = Date.parse("2026-12-29T07:00:00Z")
  const state = (value: object) =>
    new Map([
      [7, { order_id: 7, ready_at: null, approximate: false, problem: null, shift: null, now: value }],
    ]) as never
  const texts = (value: object) => attentionItems([order], now, state(value)).map((item) => item.text)
  expect(texts({ kind: "queue", minutes: 60 })).toContain(
    "Н-0007 · Пробний · призначено, не взято 60 хв",
  )
  expect(texts({ kind: "idle", reason: "breakdown", minutes: 40 })).toContain("Н-0007 · Поломка 40 хв")
  expect(texts({ kind: "off" }).join()).not.toContain("не взято 1")
})

test("batches after scrap are not counted twice and only undecided scrap needs attention", () => {
  const family = {
    ordered: 6,
    ready: 0,
    in_work: 5,
    written_off: 0,
    waiting: 1,
    cancelled: 0,
    batches: ["Н-0001/П1"],
    complete: false,
  }
  const main = order({ id: 1, number: "Н-0001", status: "in_progress", qty_scrap: 2, family })
  const batch = order({
    id: 2,
    number: "Н-0001/П1",
    status: "in_progress",
    quantity: 1,
    parent_id: 1,
    batch_kind: "rework",
    qty_scrap: 1,
  })
  expect(aggregateParts([main, batch])[0]).toMatchObject({ qty: 6, scrap: 3 })
  const scrap = (rows: Order[]) =>
    attentionItems(rows)
      .filter((item) => item.key.endsWith("-scrap"))
      .map((item) => item.text)
  expect(scrap([main, batch])).toEqual(["Н-0001 · FPN-01 · брак чекає рішення 1 шт"])
  expect(scrap([{ ...main, family: { ...family, waiting: 0 } }, batch])).toEqual([])
})

test("a cancelled batch does not add good parts again", () => {
  const main = order({ id: 1, number: "Н-0001", status: "done", quantity: 10, qty_scrap: 3, qty_finished: 7 })
  const batch = { quantity: 3, parent_id: 1, batch_kind: "rework" } as const
  const rows = [
    main,
    order({ id: 2, number: "Н-0001/П1", status: "cancelled", ...batch }),
    order({ id: 3, number: "Н-0001/П2", status: "in_progress", ...batch }),
  ]
  expect(aggregateParts(rows)[0]).toMatchObject({ qty: 10, good: 10 })
})
