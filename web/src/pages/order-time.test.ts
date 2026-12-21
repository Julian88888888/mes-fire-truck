import { expect, test } from "vitest"

import { formatWorkMinutes, minutesBetween, orderSpanMinutes, workPace } from "./order-time"

test("step work minutes use start and handoff", () => {
  expect(minutesBetween("2026-12-21T08:10:00+00:00", "2026-12-21T09:10:00+00:00")).toBe(60)
  expect(formatWorkMinutes("2026-12-21T08:10:00+00:00", "2026-12-21T09:10:00+00:00")).toBe("60 хв")
  expect(formatWorkMinutes(null, "2026-12-21T09:10:00+00:00")).toBe("—")
  expect(formatWorkMinutes("2026-12-21T08:10:00+00:00", "2026-12-21T08:10:02+00:00")).toBe("2 с")
})

test("finished step is on time or late against planned minutes", () => {
  expect(
    workPace("2026-12-21T08:10:00+00:00", "2026-12-21T08:10:10+00:00", "15.12"),
  ).toBe("on_time")
  expect(
    workPace("2026-12-21T08:10:00+00:00", "2026-12-21T08:26:00+00:00", "15.12"),
  ).toBe("late")
  expect(workPace("2026-12-21T08:10:00+00:00", null, "15.12", Date.parse("2026-12-21T08:20:00+00:00"))).toBe(
    null,
  )
  expect(workPace("2026-12-21T08:10:00+00:00", null, "15.12", Date.parse("2026-12-21T08:26:00+00:00"))).toBe(
    "late",
  )
})

test("part span uses launch and last handoff", () => {
  expect(
    orderSpanMinutes("2026-12-21T08:00:00+00:00", "done", [
      { started_at: "2026-12-21T08:10:00+00:00", finished_at: "2026-12-21T09:10:00+00:00" },
      { started_at: "2026-12-21T09:20:00+00:00", finished_at: "2026-12-21T10:00:00+00:00" },
    ]),
  ).toBe(120)
})
