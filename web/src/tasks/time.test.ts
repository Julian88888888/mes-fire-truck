import { expect, test } from "vitest"

import type { TaskStep } from "./types"
import type { TaskPart } from "./types"
import {
  cardQtyLabel,
  currentStepIndex,
  partDone,
  partInWork,
  partNoStepDone,
  scrapReasonOf,
  stepCanCorrect,
  stepMinutes,
  stepOverNorm,
} from "./time"

const waiting: TaskStep = {
  id: 1,
  worker: "Різальник",
  operation: "001 Різання",
  operationId: 1,
  norm: 8,
  status: 0,
  accrued: 0,
  startedAt: 0,
  broken: false,
  apiStatus: "assigned",
  assigneeId: 8,
  team: [{ id: 8, name: "Різальник" }],
  teamCount: 1,
  qtyIn: 2,
  qtyGood: null,
  qtyScrap: null,
  scrapNote: "",
}

test("minutes stay frozen until the step is taken", () => {
  expect(stepMinutes(waiting, 120_000)).toBe(0)
  expect(stepOverNorm(waiting, 120_000)).toBe(false)
})

test("running step adds whole minutes and flags overtime", () => {
  const running: TaskStep = {
    ...waiting,
    status: 1,
    accrued: 2,
    startedAt: 60_000,
    apiStatus: "in_progress",
  }
  expect(stepMinutes(running, 7 * 60_000)).toBe(8)
  expect(stepOverNorm(running, 8 * 60_000)).toBe(true)
})

test("clock skew does not show negative minutes", () => {
  const running: TaskStep = {
    ...waiting,
    status: 1,
    accrued: 0,
    startedAt: 60_000,
    apiStatus: "in_progress",
  }
  expect(stepMinutes(running, 30_000)).toBe(0)
})

test("breakdown stops the clock", () => {
  const broken: TaskStep = {
    ...waiting,
    status: 1,
    accrued: 4,
    startedAt: 0,
    broken: true,
    apiStatus: "in_progress",
  }
  expect(stepMinutes(broken, 20 * 60_000)).toBe(4)
})

test("current step is the first unfinished one", () => {
  const steps: TaskStep[] = [
    { ...waiting, status: 2, accrued: 7, apiStatus: "done" },
    { ...waiting, id: 2, worker: "Онопрієнко" },
  ]
  expect(currentStepIndex(steps)).toBe(1)
  expect(partDone(steps)).toBe(false)
  expect(partDone([{ ...waiting, status: 2, apiStatus: "done" }])).toBe(true)
})

test("card shows remaining quantity after scrap", () => {
  const part = {
    qty: 8,
    qtyCurrent: 6,
    launched: true,
  } as TaskPart
  expect(cardQtyLabel(part)).toBe("6 з 8 шт")
  expect(cardQtyLabel({ ...part, launched: false, qtyCurrent: 8 })).toBe("8 шт")
})

test("scrap can be corrected until the next step is taken", () => {
  const part = {
    status: "in_progress",
    steps: [
      { ...waiting, status: 2, apiStatus: "done" },
      { ...waiting, id: 2, apiStatus: "assigned" },
    ],
  } as TaskPart
  expect(stepCanCorrect(part, 0)).toBe(true)
  expect(
    stepCanCorrect(
      {
        ...part,
        steps: [part.steps[0]!, { ...part.steps[1]!, apiStatus: "in_progress", status: 1 }],
      },
      0,
    ),
  ).toBe(false)
})

test("no-step-done keeps drafts and launched orders until a step closes", () => {
  const draft = {
    status: "draft",
    steps: [{ ...waiting, apiStatus: "waiting" }],
  } as TaskPart
  const launched = {
    status: "in_progress",
    steps: [{ ...waiting, status: 1, apiStatus: "in_progress" }],
  } as TaskPart
  const started = {
    status: "in_progress",
    steps: [
      { ...waiting, status: 2, apiStatus: "done" },
      { ...waiting, id: 2, apiStatus: "assigned" },
    ],
  } as TaskPart
  expect(partNoStepDone(draft)).toBe(true)
  expect(partNoStepDone(launched)).toBe(true)
  expect(partNoStepDone(started)).toBe(false)
  expect(partNoStepDone({ ...launched, status: "cancelled" })).toBe(false)
  expect(partNoStepDone({ ...launched, status: "done" })).toBe(false)
})

test("paused order is not in the in-work filter", () => {
  const running = {
    status: "in_progress",
    steps: [{ ...waiting, status: 1, apiStatus: "in_progress" }],
  } as TaskPart
  expect(partInWork(running)).toBe(true)
  expect(partInWork({ ...running, status: "paused" })).toBe(false)
})

test("unknown scrap note maps to the other reason", () => {
  expect(scrapReasonOf("тріщина")).toBe("Інше")
  expect(scrapReasonOf("Розмір")).toBe("Розмір")
})
