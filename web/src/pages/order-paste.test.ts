import { expect, test } from "vitest"

import { parseOrderPaste } from "./order-paste"

const shopList = `В-00-08_Прокладка {X}\t24
442R-15-17-03_Труба\t6
PML.02-4601056_Пластина {X}\t5
PML.02-4601069_Пластина {X}\t10
PML.02-4601054_Пластина {X}\t5
535М-15-51-04_Боковина права {X}\t6
535М-15-51-09_Дно {X}\t6
535М-15-51-03_Боковина ліва {X}\t6
535М-15-51-02_Панель {X}\t6
535М-15-51-01_Панель {X}\t6
FPN30-141-01_Шайба {X}\t6
НЦП110-01-01-00_Колесо рабочее {X}\t1
НЦП110-01-01-02_Кольцо уплотнительное {X}\t2
НЦП110-01-02-00_Кришка насоса {X}\t1
PML.02-4601053_Пластина\t10
FPN30-151-05_Труба {X}\t3
442М-15-49-01_Ніпель {X}\t6
537IS-15-00-01_Гайка {X}\t126`

test("shop paste reads code and quantity and drops the {X} mark", () => {
  const result = parseOrderPaste(shopList)
  expect(result.errors).toEqual([])
  expect(result.items).toEqual([
    { code: "В-00-08", quantity: 24 },
    { code: "442R-15-17-03", quantity: 6 },
    { code: "PML.02-4601056", quantity: 5 },
    { code: "PML.02-4601069", quantity: 10 },
    { code: "PML.02-4601054", quantity: 5 },
    { code: "535М-15-51-04", quantity: 6 },
    { code: "535М-15-51-09", quantity: 6 },
    { code: "535М-15-51-03", quantity: 6 },
    { code: "535М-15-51-02", quantity: 6 },
    { code: "535М-15-51-01", quantity: 6 },
    { code: "FPN30-141-01", quantity: 6 },
    { code: "НЦП110-01-01-00", quantity: 1 },
    { code: "НЦП110-01-01-02", quantity: 2 },
    { code: "НЦП110-01-02-00", quantity: 1 },
    { code: "PML.02-4601053", quantity: 10 },
    { code: "FPN30-151-05", quantity: 3 },
    { code: "442М-15-49-01", quantity: 6 },
    { code: "537IS-15-00-01", quantity: 126 },
  ])
})

test("paste accepts spaces, blank lines and a repeated code", () => {
  const result = parseOrderPaste("В-00-08 24\n\nВ-00-08_Прокладка 6\n")
  expect(result.errors).toEqual([])
  expect(result.items).toEqual([{ code: "В-00-08", quantity: 30 }])
})

test("paste reports a line without quantity", () => {
  const result = parseOrderPaste("В-00-08_Прокладка {X}\n442R-15-17-03_Труба\t6")
  expect(result.items).toEqual([{ code: "442R-15-17-03", quantity: 6 }])
  expect(result.errors).toEqual(["В-00-08_Прокладка {X}"])
})
