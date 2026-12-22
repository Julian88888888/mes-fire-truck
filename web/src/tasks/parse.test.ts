import { expect, test } from "vitest"

import { matchCatalogPart } from "./catalog"
import { parsePaste } from "./parse"

test("paste splits excel tabs or semicolons and checks the row", () => {
  const rows = parsePaste(
    "Втулка В-10; 12; 2026 451R; ст 45\nКільце К-22\t4\t2026 451R\tст 40Х\tтак\n; 2; проєкт; ст 45\nВал; нуль; проєкт; ст 45",
  )
  expect(rows).toEqual([
    {
      name: "Втулка В-10",
      qty: 12,
      project: "2026 451R",
      material: "ст 45",
      hot: false,
      error: "",
    },
    {
      name: "Кільце К-22",
      qty: 4,
      project: "2026 451R",
      material: "ст 40Х",
      hot: true,
      error: "",
    },
    {
      name: "",
      qty: 2,
      project: "проєкт",
      material: "ст 45",
      hot: false,
      error: "немає назви",
    },
    {
      name: "Вал",
      qty: Number.NaN,
      project: "проєкт",
      material: "ст 45",
      hot: false,
      error: "кількість не число",
    },
  ])
})

test("catalog match uses code or unique name", () => {
  const parts = [
    {
      id: 1,
      code: "В-10",
      name: "Втулка В-10",
      description: "",
      is_active: true,
      route_step_count: 2,
      max_complexity: null,
      created_at: "",
      updated_at: "",
    },
  ]
  expect(matchCatalogPart(parts, "В-10").part?.id).toBe(1)
  expect(matchCatalogPart(parts, "Втулка В-10").part?.id).toBe(1)
  expect(matchCatalogPart(parts, "Немає").error).toBe("немає в довіднику")
})

test("catalog match reads shop labels code_name and {X}", () => {
  const parts = [
    {
      id: 7,
      code: "FST1-10-04",
      name: "Труба",
      description: "",
      is_active: true,
      route_step_count: 1,
      max_complexity: null,
      created_at: "",
      updated_at: "",
    },
  ]
  expect(matchCatalogPart(parts, "FST1-10-04_Труба {X}").part?.id).toBe(7)
  expect(matchCatalogPart(parts, "FST1-10-04_Труба").part?.id).toBe(7)
})

test("paste skips a header row from excel", () => {
  const rows = parsePaste("Назва\tШт\tПроєкт\tМатеріал\nВ-10\t2\t2026\tст 45")
  expect(rows).toHaveLength(1)
  expect(rows[0]?.name).toBe("В-10")
  expect(rows[0]?.qty).toBe(2)
})

test("paste keeps shop project text and empty project cells", () => {
  const rows = parsePaste(
    "ГМ-80-01_Головка {X}\t1\t2026 FST1- НРК Терміт\nFST1-10-04_Труба\t3\t",
  )
  expect(rows).toEqual([
    {
      name: "ГМ-80-01_Головка {X}",
      qty: 1,
      project: "2026 FST1- НРК Терміт",
      material: "",
      hot: false,
      error: "",
    },
    {
      name: "FST1-10-04_Труба",
      qty: 3,
      project: "",
      material: "",
      hot: false,
      error: "",
    },
  ])
})
