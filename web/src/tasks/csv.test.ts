import { expect, test } from "vitest"

import { csvFromParts } from "./csv"
import type { TaskPart } from "./types"

test("csv uses semicolon, bom and quotes dangerous cells", () => {
  const part: TaskPart = {
    id: "1",
    orderId: 1,
    name: "=Втулка",
    qty: 2,
    qtyCurrent: 2,
    project: "2026",
    material: "ст 45",
    hot: true,
    launched: false,
    status: "draft",
    scrap: [],
    handoffs: [],
    dispatchNote: "",
    peopleChain: [],
    steps: [
      {
        id: 1,
        worker: "ОТК",
        operation: "ОТК",
        operationId: 1,
        norm: 5,
        status: 0,
        accrued: 0,
        startedAt: 0,
        broken: false,
        apiStatus: "waiting",
        assigneeId: null,
        team: [],
        teamCount: 0,
        qtyIn: null,
        qtyGood: null,
        qtyScrap: null,
        scrapNote: "",
      },
    ],
  }
  const csv = csvFromParts([part])
  expect(csv.startsWith("\ufeff")).toBe(true)
  expect(csv).toContain('"\'=Втулка"')
  expect(csv).toContain('"Назва";"Кількість";"Проєкт";"Матеріал";"Поточний виконавець";"Брак";"Терміново"')
})
