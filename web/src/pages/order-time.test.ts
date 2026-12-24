import { expect, test } from "vitest"

import {
  formatStepWork,
  formatWhen,
  formatWorkMinutes,
  minutesBetween,
  formatOrderSpan,
  orderSpanMinutes,
  stepWorkPace,
  workPace,
} from "./order-time"

test("journal time is shown in Europe/Kyiv", () => {
  expect(formatWhen("2026-12-23T14:50:11+00:00")).toBe(
    new Date("2026-12-23T14:50:11+00:00").toLocaleString("uk-UA", { timeZone: "Europe/Kyiv" }),
  )
  expect(formatWhen("2026-12-23T14:50:11+00:00")).not.toBe(
    new Date("2026-12-23T14:50:11+00:00").toLocaleString("uk-UA", { timeZone: "UTC" }),
  )
})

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

test("step work uses spent minutes and the running clock", () => {
  expect(
    formatStepWork({
      status: "done",
      spent_minutes: 60,
      clock_started_at: null,
      finished_at: "2026-12-21T09:10:00+00:00",
    }),
  ).toBe("60 хв")
  expect(
    formatStepWork({
      status: "assigned",
      spent_minutes: 12,
      clock_started_at: null,
    }),
  ).toBe("12 хв")
  expect(
    formatStepWork(
      {
        status: "in_progress",
        spent_minutes: 4,
        clock_started_at: "2026-12-21T08:10:00+00:00",
        broken: false,
      },
      Date.parse("2026-12-21T08:16:00+00:00"),
    ),
  ).toBe("10 хв")
  expect(
    formatStepWork(
      {
        status: "in_progress",
        spent_minutes: 4,
        clock_started_at: "2026-12-21T08:10:00+00:00",
        broken: true,
      },
      Date.parse("2026-12-21T08:16:00+00:00"),
    ),
  ).toBe("4 хв")
  expect(
    stepWorkPace(
      {
        status: "done",
        spent_minutes: 10,
        finished_at: "2026-12-21T09:10:00+00:00",
      },
      "15.12",
    ),
  ).toBe("on_time")
  expect(
    stepWorkPace(
      {
        status: "done",
        spent_minutes: 16,
        finished_at: "2026-12-21T09:10:00+00:00",
      },
      "15.12",
    ),
  ).toBe("late")
  expect(
    stepWorkPace(
      {
        status: "in_progress",
        spent_minutes: 4,
        clock_started_at: "2026-12-21T08:10:00+00:00",
      },
      "15.12",
      Date.parse("2026-12-21T08:26:00+00:00"),
    ),
  ).toBe("late")
})

test("open order calendar uses the given now", () => {
  expect(
    formatOrderSpan(
      "2026-12-22T13:00:00+00:00",
      "in_progress",
      [{ started_at: null, finished_at: null }],
      Date.parse("2026-12-22T13:28:00+00:00"),
    ),
  ).toBe("28 хв")
})

test("part span uses launch and last handoff", () => {
  expect(
    orderSpanMinutes("2026-12-21T08:00:00+00:00", "done", [
      { started_at: "2026-12-21T08:10:00+00:00", finished_at: "2026-12-21T09:10:00+00:00" },
      { started_at: "2026-12-21T09:20:00+00:00", finished_at: "2026-12-21T10:00:00+00:00" },
    ]),
  ).toBe(120)
})
