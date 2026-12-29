import { expect, test } from "vitest"

import { historyDays, historyLook, historyTime } from "./accounting-look"

test("history is split into days by Kyiv time and keeps the server order", () => {
  const rows = [
    { id: 1, created_at: "2026-12-28T22:30:00+00:00" },
    { id: 2, created_at: "2026-12-28T21:30:00+00:00" },
    { id: 3, created_at: "2026-12-27T10:00:00+00:00" },
  ]
  const days = historyDays(rows, new Date("2026-12-29T09:00:00+00:00"))
  expect(days.map((day) => [day.label, day.rows.map((row) => row.id)])).toEqual([
    ["Сьогодні", [1]],
    ["Учора", [2]],
    ["27.12.2026", [3]],
  ])
  expect(historyTime(rows[0].created_at)).toBe("00:30")
})

test("an unknown action falls back to the look of its kind", () => {
  expect(historyLook({ kind: "step", action: "scrap" }).tint).toBe("red")
  expect(historyLook({ kind: "user", action: "new_action" }).tint).toBe("pink")
})
