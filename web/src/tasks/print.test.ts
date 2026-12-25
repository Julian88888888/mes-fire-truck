import { expect, test } from "vitest"

import { routeSheetsHtml } from "./print"
import type { TaskPart } from "./types"

test("route sheet prints remaining quantity and scrap per closed step", () => {
  const part: TaskPart = {
    id: "1",
    orderId: 1,
    name: "Д-002 Шайба",
    qty: 4,
    qtyCurrent: 3,
    project: "2026",
    material: "ст 45",
    hot: false,
    launched: true,
    status: "done",
    scrap: [{ stepId: 1, worker: "Бахмач", qty: 1, why: "Розмір" }],
    handoffs: [],
    dispatchNote: "",
    peopleChain: [],
    steps: [
      {
        id: 1,
        worker: "Бахмач",
        operation: "001 Балансування",
        operationId: 1,
        norm: 8,
        status: 2,
        accrued: 5,
        startedAt: 0,
        broken: false,
        apiStatus: "done",
        assigneeId: 8,
        team: [{ id: 8, name: "Бахмач" }],
        teamCount: 1,
        qtyIn: 4,
        qtyGood: 3,
        qtyScrap: 1,
        scrapNote: "Розмір",
      },
    ],
  }
  const html = routeSheetsHtml([part])
  expect(html).toContain("3 з 4 шт")
  expect(html).toContain("<td>1</td>")
  expect(html).toContain("Брак, шт")
})
