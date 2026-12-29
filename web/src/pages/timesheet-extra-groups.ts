import { shortDate, shortTime } from "@/absence"

import type { ExtraWork } from "./timesheet-api"
import { weekdayName } from "./timesheet-dates"

/** Люди, які лишаються на той самий день і час: для них одна службова. */
export type ExtraGroup = {
  key: string
  day: string
  start: string
  end: string
  rows: ExtraWork[]
}

/** Порядок лишаємо серверний: спершу найновіші дні. */
export function groupExtra(rows: ExtraWork[]): ExtraGroup[] {
  const groups = new Map<string, ExtraGroup>()
  for (const row of rows) {
    const start = shortTime(row.start_time)
    const end = shortTime(row.end_time)
    const key = `${row.work_date} ${start}-${end}`
    const group = groups.get(key) ?? { key, day: row.work_date, start, end, rows: [] }
    group.rows.push(row)
    groups.set(key, group)
  }
  return [...groups.values()]
}

export function peopleWord(count: number) {
  const tens = count % 100
  const ones = count % 10
  if (tens > 10 && tens < 20) return "людей"
  if (ones === 1) return "людина"
  return ones > 1 && ones < 5 ? "людини" : "людей"
}

/** «Пн, 28.12.2026, 17:00–20:00 · 10 людей». */
export function groupTitle(group: ExtraGroup) {
  return `${weekdayName(group.day)}, ${shortDate(group.day)}, ${group.start}–${group.end} · ${group.rows.length} ${peopleWord(group.rows.length)}`
}
