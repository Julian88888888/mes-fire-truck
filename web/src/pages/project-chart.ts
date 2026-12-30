import type { components } from "@/api/schema"

import { addDays, isWeekend } from "./timesheet-dates"

export type ProjectOrder = components["schemas"]["ProjectOrderOut"]
export type ProjectStep = components["schemas"]["ProjectStepOut"]
/** Робочі дні підряд, без ночей; `from` і `to` — межі дня у хвилинах. */
export type Axis = { days: string[]; from: number; to: number }

const kyiv = new Intl.DateTimeFormat("sv-SE", {
  timeZone: "Europe/Kyiv",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
})

function shopMoment(value: string) {
  const [day, time] = kyiv.format(new Date(value)).split(" ")
  const [hours, minutes] = time.split(":").map(Number)
  return { day, minute: hours * 60 + minutes }
}

export const shopDay = (value: string) => shopMoment(value).day

/** «06.01» */
export const shortDay = (day: string) => `${day.slice(8, 10)}.${day.slice(5, 7)}`

/** «06.01, 10:20» */
export function momentLabel(value: string) {
  const time = kyiv.format(new Date(value)).slice(11)
  return `${shortDay(shopDay(value))}, ${time}`
}

export const isOpen = (order: ProjectOrder) => order.status !== "done"

const planned = (order: ProjectOrder) =>
  order.steps.filter((step) => step.status !== "done" && step.start && step.end)

export function buildAxis(orders: ProjectOrder[], now: string): Axis {
  const today = shopDay(now)
  const moments = orders
    .filter(isOpen)
    .flatMap(planned)
    .flatMap((step) => [shopMoment(step.start!), shopMoment(step.end!)])
  const touched = new Set(moments.map((moment) => moment.day))
  const last = [...touched].reduce((left, right) => (left > right ? left : right), today)
  const days = []
  for (let day = today; day <= last; day = addDays(day, 1)) {
    if (day === today || touched.has(day) || !isWeekend(day)) days.push(day)
  }
  const minutes = moments.map((moment) => moment.minute)
  // Зміна через північ: показуємо добу цілою.
  if (minutes.some((minute) => minute < 5 * 60)) return { days, from: 0, to: 24 * 60 }
  return {
    days,
    from: Math.floor(Math.min(8 * 60, ...minutes) / 60) * 60,
    to: Math.ceil(Math.max(17 * 60, ...minutes) / 60) * 60,
  }
}

/** Місце на осі у відсотках. */
export function place(axis: Axis, value: string) {
  const { day, minute } = shopMoment(value)
  const passed = axis.days.filter((item) => item < day).length
  if (!axis.days.includes(day)) return (100 * passed) / axis.days.length
  const part = (minute - axis.from) / (axis.to - axis.from)
  return (100 * (passed + Math.max(0, Math.min(1, part)))) / axis.days.length
}

/** Кінець дня строку; `null` — строк за межами графіка. */
export function duePlace(axis: Axis, due: string | null) {
  if (!due || due >= axis.days[axis.days.length - 1]) return null
  return (100 * axis.days.filter((day) => day <= due).length) / axis.days.length
}

/** Спершу наряди без дати, далі ті, що закінчуються найпізніше. */
export function openOrders(orders: ProjectOrder[]) {
  return orders.filter(isOpen).sort((left, right) => {
    if (!left.ready_at || !right.ready_at) {
      return Number(Boolean(left.ready_at)) - Number(Boolean(right.ready_at)) || left.id - right.id
    }
    return Date.parse(right.ready_at) - Date.parse(left.ready_at) || left.id - right.id
  })
}

/** Скільки нарядів буде закрито на кінець кожного дня. */
export function closedByDay(orders: ProjectOrder[], days: string[]) {
  const done = orders.filter((order) => !isOpen(order)).length
  const ready = orders
    .filter(isOpen)
    .flatMap((order) => (order.ready_at ? [shopDay(order.ready_at)] : []))
  return days.map((day) => ({ day, count: done + ready.filter((item) => item <= day).length }))
}

/** Залишок роботи за операціями, від найбільшого. */
export function workLeft(orders: ProjectOrder[]) {
  const minutes = new Map<string, number>()
  for (const step of orders.filter(isOpen).flatMap((order) => order.steps)) {
    if (step.left_minutes > 0) {
      minutes.set(step.operation_name, (minutes.get(step.operation_name) ?? 0) + step.left_minutes)
    }
  }
  return [...minutes]
    .map(([name, left]) => ({ name, left }))
    .sort((left, right) => right.left - left.left || left.name.localeCompare(right.name, "uk-UA"))
}
