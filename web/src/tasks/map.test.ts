import { expect, test } from "vitest"

import type { components } from "@/api/schema"

import { orderToPart } from "./map"

type Order = components["schemas"]["OrderOut"]

const order = {
  id: 4,
  number: "Н-0004",
  part_id: 2,
  part_code: "Д-003",
  part_name: "Фланець",
  quantity: 2,
  planned_on: "2026-12-22",
  status: "draft",
  hot: false,
  project: "2026 451R",
  material: "ст 40Х",
  qty_current: 2,
  qty_scrap: 0,
  qty_finished: null,
  current_step_no: null,
  current_operation: null,
  current_assignee: null,
  last_handoff_step_no: null,
  last_handoff_from: null,
  last_handoff_to: null,
  created_at: "2026-12-22T10:00:00Z",
  steps: [
    {
      id: 9,
      order_id: 4,
      order_number: "Н-0004",
      part_code: "Д-003",
      part_name: "Фланець",
      step_no: 1,
      operation_id: 1,
      operation_code: "001",
      operation_name: "Балансування",
      norm_minutes: "10",
      qty_in: null,
      qty_good: null,
      qty_scrap: null,
      scrap_note: "",
      planned_minutes: null,
      assignee_id: null,
      assignee_name: null,
      status: "waiting",
      assigned_at: null,
      started_at: null,
      clock_started_at: null,
      finished_at: null,
      broken: false,
      spent_minutes: 0,
    },
  ],
} as Order

test("draft order maps to an unlaunched card", () => {
  const part = orderToPart(order)
  expect(part.launched).toBe(false)
  expect(part.name).toBe("Д-003 Фланець")
  expect(part.steps[0]?.worker).toBe("Балансування")
  expect(part.steps[0]?.apiStatus).toBe("waiting")
  expect(part.steps[0]?.assigneeId).toBeNull()
  expect(part.qtyCurrent).toBe(2)
})

test("card keeps remaining good quantity after scrap", () => {
  const part = orderToPart({
    ...order,
    status: "in_progress",
    quantity: 8,
    qty_current: 6,
    qty_scrap: 2,
    steps: [
      {
        ...order.steps[0]!,
        status: "done",
        qty_in: 8,
        qty_good: 6,
        qty_scrap: 2,
        scrap_note: "Розмір",
      },
      {
        ...order.steps[0]!,
        id: 10,
        step_no: 2,
        status: "assigned",
        qty_in: 6,
      },
    ],
  })
  expect(part.qty).toBe(8)
  expect(part.qtyCurrent).toBe(6)
  expect(part.scrap).toEqual([{ stepId: 9, worker: "Балансування", qty: 2, why: "Розмір" }])
})

test("card chain shows the designated executor", () => {
  const part = orderToPart({
    ...order,
    status: "in_progress",
    people_chain: ["Бульба", "Костюченко"],
    dispatch_note: "",
    steps: [
      {
        ...order.steps[0]!,
        status: "assigned",
        qty_in: 2,
        assignee_id: 1,
        assignee_name: "Бульба",
        assignees: [{ id: 1, surname: "Бульба", name: "" }],
      },
    ],
  })
  expect(part.steps[0]?.worker).toBe("Бульба")
  expect(part.peopleChain).toEqual(["Бульба", "Костюченко"])
})

test("unassigned step keeps the operation name", () => {
  const part = orderToPart({
    ...order,
    dispatch_note: "Немає виконавця на Токарна.",
    steps: [
      {
        ...order.steps[0]!,
        assignees: [{ id: 1, surname: "Бульба", name: "" }],
      },
    ],
  })
  expect(part.steps[0]?.worker).toBe("Балансування")
  expect(part.dispatchNote).toBe("Немає виконавця на Токарна.")
})

test("a batch keeps its number, step numbers and scrap of the running step", () => {
  const part = orderToPart({
    ...order,
    number: "Н-0004/П1",
    batch_kind: "rework",
    steps: [{ ...order.steps[0]!, step_no: 3, scrap_recorded: 2, scrap_note: "Розмір" }],
  })
  expect([part.number, part.batchKind, part.steps[0]?.no]).toEqual(["Н-0004/П1", "rework", 3])
  expect(part.scrap).toMatchObject([{ qty: 2, why: "Розмір" }])
})
