import { expect, test } from "vitest"

import { groupByOperation, operationGroup, similarNames } from "./operation-groups"

const rows = (...names: string[]) =>
  names.map((name) => ({ name, group_code: operationGroup(name).id }))

test.each([
  ["Токарна з ЧПК (П2)", "Токарні"],
  ["Зубофрезерувальна", "Зубчасті й шліцьові"],
  ["Вертикально-фрезерна", "Фрезерні"],
  ["Вертикально-свердлильна", "Свердлувальні"],
  ["Плоскошліфувальна", "Шліфування й полірування"],
  ["Заготівельна(різання)", "Різання й заготівля"],
  ["Гартування", "Термічні"],
  ["Складальна", "Складання й слюсарні"],
  ["Випробування механічні", "Контроль і випробування"],
  ["Контролер", "Контроль і випробування"],
  ["Зварювальник", "Зварювання"],
  ["Дуговая сварка в смеси газов", "Зварювання"],
  ["Відпустка", "Термічні"],
  ["Знежирення", "Очищення й миття"],
  ["Маркування", "Інші"],
])("%s belongs to the group %s", (name, label) => {
  expect(operationGroup(name).label).toBe(label)
})

test("every row lands in exactly one group and empty groups stay", () => {
  const groups = groupByOperation(rows("Токарна", "Фрезерна", "Токарно-гвинторізна"))
  expect(groups).toHaveLength(12)
  expect(groups[0].rows.map((row) => row.name)).toEqual(["Токарна", "Токарно-гвинторізна"])
  expect(groups.reduce((sum, item) => sum + item.rows.length, 0)).toBe(3)
  // Групу вирішує база, а не назва.
  const moved = groupByOperation([{ name: "Токарна", group_code: "control" as const }])
  expect(moved.find((item) => item.rows.length > 0)?.group.label).toBe("Контроль і випробування")
})

test("similar names are found by case, punctuation and russian spelling", () => {
  const found = similarNames(
    rows(
      "Токарна з ЧПК (П2)",
      "Відрізна",
      "Розмітка",
      "Токарна з ЧПК (п2)",
      "Отрезная",
      "Розміткая",
      "Разметка",
      "Токарна з ЧПК (П1)",
    ),
  )
  expect(found.map((set) => set.map((row) => row.name))).toEqual([
    ["Токарна з ЧПК (П2)", "Токарна з ЧПК (п2)"],
    ["Відрізна", "Отрезная"],
    ["Розмітка", "Розміткая", "Разметка"],
  ])
})
