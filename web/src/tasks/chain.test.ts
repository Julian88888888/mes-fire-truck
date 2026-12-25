import { expect, test } from "vitest"

import { groupConsecutive, groupConsecutiveAssignees } from "./chain"
import type { TaskStep } from "./types"

function step(partial: Partial<TaskStep> & Pick<TaskStep, "id" | "worker" | "assigneeId">): TaskStep {
  return {
    operation: "001 Балансування",
    operationId: 1,
    norm: 10,
    status: 0,
    accrued: 0,
    startedAt: 0,
    broken: false,
    apiStatus: "assigned",
    team: [],
    teamCount: 0,
    qtyIn: 4,
    qtyGood: null,
    qtyScrap: null,
    scrapNote: "",
    ...partial,
  }
}

test("consecutive steps of the same assignee become one chain cell", () => {
  const groups = groupConsecutiveAssignees([
    step({ id: 1, worker: "Прийма", assigneeId: 8 }),
    step({ id: 2, worker: "Прийма", assigneeId: 8 }),
    step({ id: 3, worker: "Горбань", assigneeId: 9 }),
  ])
  expect(groups.map((group) => group.items[0]?.worker)).toEqual(["Прийма", "Горбань"])
  expect(groups[0]?.indexes).toEqual([0, 1])
  expect(groups[1]?.indexes).toEqual([2])
})

test("the same assignee stays twice when another person is between the steps", () => {
  const groups = groupConsecutiveAssignees([
    step({ id: 1, worker: "Прийма", assigneeId: 8 }),
    step({ id: 2, worker: "Рой", assigneeId: 9 }),
    step({ id: 3, worker: "Прийма", assigneeId: 8 }),
  ])
  expect(groups.map((group) => group.items[0]?.worker)).toEqual(["Прийма", "Рой", "Прийма"])
})

test("unassigned draft steps stay separate even with the same label", () => {
  const groups = groupConsecutiveAssignees([
    step({ id: 1, worker: "Токарна", assigneeId: null, apiStatus: "waiting" }),
    step({ id: 2, worker: "Токарна", assigneeId: null, apiStatus: "waiting" }),
  ])
  expect(groups).toHaveLength(2)
})

test("order steps group by assignee id", () => {
  const groups = groupConsecutive(
    [
      { assignee_id: 8, assignee_name: "Прийма" },
      { assignee_id: 8, assignee_name: "Прийма" },
      { assignee_id: 9, assignee_name: "Горбань" },
    ],
    (step) => step.assignee_id,
  )
  expect(groups.map((group) => group.items.map((step) => step.assignee_name))).toEqual([
    ["Прийма", "Прийма"],
    ["Горбань"],
  ])
})
