import { describe, expect, test } from "vitest"

import { classifyRow, compactPeople, compactStatus, groupQueue, queueSummary } from "./queue"
import type { OperatorRow } from "./types"

function row(partial: Partial<OperatorRow>): OperatorRow {
  return {
    step_id: 1,
    order_id: 1,
    order_number: "Н-0001",
    part_name: "Вал",
    project: "2026",
    quantity: 2,
    step_no: 1,
    step_count: 2,
    hot: false,
    launched: true,
    order_status: "in_progress",
    step_status: "assigned",
    broken: false,
    taken_by_id: null,
    taken_by_name: null,
    team: [{ id: 8, surname: "Бахмач", name: "" }],
    operation_id: 3,
    norm_minutes: "10",
    planned_minutes: "20",
    spent_minutes: 0,
    scrap_recorded: 0,
    clock_started_at: null,
    current_step_no: 1,
    current_who: "Бахмач",
    qty_in: 2,
    position: null,
    ...partial,
  }
}

describe("черга оператора", () => {
  test("групи йдуть у заданому порядку", () => {
    const grouped = groupQueue(
      [
        row({ step_id: 5, order_id: 5, launched: false, order_status: "draft", step_status: "waiting" }),
        row({ step_id: 4, order_id: 4, step_status: "assigned" }),
        row({ step_id: 3, order_id: 3, hot: true, step_status: "assigned" }),
        row({
          step_id: 2,
          order_id: 2,
          step_status: "in_progress",
          taken_by_id: 8,
          taken_by_name: "Бахмач",
        }),
        row({
          step_id: 1,
          order_id: 1,
          step_status: "done",
          spent_minutes: 4,
        }),
      ],
      8,
      false,
    )
    expect(grouped.map((item) => item.group)).toEqual([0, 1, 2, 3, 4])
    expect(grouped[0].number).toBeNull()
    expect(grouped[0].statusText).toBe("✓ Зроблено")
    expect(grouped[1].statusText).toBe("● У роботі")
    expect(grouped[3].statusText).toBe("✓ Можна взяти")
    expect(grouped[4].statusText).toBe("Не запущено")
  })

  test("зайнятий виконавець бачить готову деталь без зеленого фону", () => {
    const classified = classifyRow(row({}), 8, true, Date.now())
    expect(classified.kind).toBe("busy")
    expect(classified.statusText).toBe("Готова, є робота в процесі")
    expect(classified.group).toBe(3)
  })

  test("призупинений наряд не показує взяття", () => {
    const classified = classifyRow(row({ order_status: "paused" }), 8, false, Date.now())
    expect(classified.kind).toBe("wait")
    expect(classified.statusText).toBe("Наряд призупинено")
    expect(classified.group).toBe(4)
  })

  test("порожня черга дає нуль", () => {
    expect(queueSummary([])).toEqual({ count: 0, minutes: 0 })
  })

  test("довгий список людей стискає до двох прізвищ", () => {
    expect(compactPeople(["Горбань", "Коляда", "Мороз"])).toBe("Горбань, Коляда +1")
    expect(compactStatus("Після операції 2: Бульба, Конопенко, Крупко")).toBe(
      "Після операції 2: Бульба, Конопенко +1",
    )
  })

  test("хвилини черги округлює до десятих", () => {
    const grouped = groupQueue(
      [
        row({ step_id: 1, planned_minutes: "10.1" }),
        row({ step_id: 2, order_id: 2, planned_minutes: "20.2" }),
      ],
      8,
      false,
    )
    expect(queueSummary(grouped)).toEqual({ count: 2, minutes: 30.3 })
  })
})
