import { expect, test } from "vitest"

import { canonicalPhone, formatPhone, nationalDigits } from "./phone"

test("keeps the +380 mask and nine national digits", () => {
  expect(formatPhone("")).toBe("+380 ")
  expect(formatPhone("958408325")).toBe("+380 95 840 83 25")
  expect(nationalDigits("+380 95 840 83 25")).toBe("958408325")
  expect(canonicalPhone("0958408325")).toBe("+380958408325")
  expect(canonicalPhone("+380")).toBeNull()
})
