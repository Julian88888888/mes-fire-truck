import { expect, test } from "vitest"

import { matchOperationList } from "./operation-list"

const catalog = [
  { id: 1, code: "006", name: "Випробування" },
  { id: 2, code: "112", name: "випробування" },
  { id: 3, code: "025", name: "Зачищення" },
  { id: 4, code: "060", name: "Розмітка" },
  { id: 5, code: "068", name: "Свердлувальна" },
  { id: 6, code: "070", name: "Свердлувальна з ЧПК" },
  { id: 7, code: "058", name: "Регулювання, налаштування, юстування" },
]

test("pasted list matches existing operations and keeps missing names", () => {
  const result = matchOperationList(
    "Зачищення, Розмітка, Свердлувальна, різьбонарізування, випробування",
    catalog,
  )
  expect(result.matched.map((row) => row.id)).toEqual([3, 4, 5, 2])
  expect(result.missing).toEqual(["різьбонарізування"])
})

test("pasted list accepts new lines and operation codes", () => {
  const result = matchOperationList("025\n060 Розмітка", catalog)
  expect(result.matched.map((row) => row.id)).toEqual([3, 4])
  expect(result.missing).toEqual([])
})

test("pasted list keeps a catalog name that contains commas", () => {
  const result = matchOperationList(
    "Зачищення, Регулювання, налаштування, юстування, Розмітка",
    catalog,
  )
  expect(result.matched.map((row) => row.id)).toEqual([3, 7, 4])
  expect(result.missing).toEqual([])
})
