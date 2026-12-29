import { liveNow, type OrderLive } from "@/tasks/live"
import type { components } from "@/api/schema"

import { minutesBetween, stepWorkMinutes, stepWorkPace } from "./order-time"

export type Order = components["schemas"]["OrderOut"]
export type OrderStep = components["schemas"]["OrderStepOut"]

export const orderStatusLabel = {
  draft: "Не запущено",
  in_progress: "У роботі",
  paused: "Призупинено",
  done: "Закрито",
  cancelled: "Скасовано",
} as const

export function isOpen(order: Order) {
  return order.status === "in_progress" || order.status === "paused"
}

export function closedSteps(order: Order) {
  return order.steps.filter((step) => step.status === "done" || step.status === "skipped").length
}

export function orderPercent(order: Order) {
  if (order.steps.length === 0) return order.status === "done" ? 100 : 0
  return Math.round((100 * closedSteps(order)) / order.steps.length)
}

export function openPercent(orders: Order[]) {
  const value = openPercentExact(orders)
  return value == null ? null : Math.round(value)
}

export function openPercentExact(orders: Order[]) {
  const open = orders.filter(isOpen)
  if (open.length === 0) return null
  return open.reduce((sum, order) => sum + orderPercent(order), 0) / open.length
}

export const OPEN_BARS_LIMIT = 12

export const readinessBucketDefs = [
  { key: "0", label: "0%", min: 0, max: 0 },
  { key: "1-25", label: "1–25%", min: 1, max: 25 },
  { key: "26-50", label: "26–50%", min: 26, max: 50 },
  { key: "51-75", label: "51–75%", min: 51, max: 75 },
  { key: "76-99", label: "76–99%", min: 76, max: 99 },
  { key: "100", label: "100%", min: 100, max: 100 },
] as const

export type ReadinessBucket = {
  key: (typeof readinessBucketDefs)[number]["key"]
  label: (typeof readinessBucketDefs)[number]["label"]
  orders: Order[]
}

export function bucketForPercent(percent: number) {
  return readinessBucketDefs.find((bucket) => percent >= bucket.min && percent <= bucket.max) ?? readinessBucketDefs[0]
}

export function groupOpenByReadiness(orders: Order[]): ReadinessBucket[] {
  const open = orders.filter(isOpen)
  return readinessBucketDefs.map((bucket) => ({
    key: bucket.key,
    label: bucket.label,
    orders: open.filter((order) => {
      const percent = orderPercent(order)
      return percent >= bucket.min && percent <= bucket.max
    }),
  }))
}

export function ordersWord(count: number) {
  const mod10 = count % 10
  const mod100 = count % 100
  if (mod10 === 1 && mod100 !== 11) return "наряд"
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return "наряди"
  return "нарядів"
}

export function currentStep(order: Order) {
  return order.steps.find(
    (step) => step.status === "in_progress" || step.status === "assigned" || step.status === "queued",
  )
}

export function remainingGood(order: Order) {
  // Незакінчені деталі скасованої партії повернулися майстру й рахуються там.
  if (order.status === "cancelled" && order.parent_id != null) return 0
  if (order.qty_finished != null) return order.qty_finished
  return Math.max(0, order.quantity - order.qty_scrap)
}

/** Партія після браку — ті самі замовлені деталі, вдруге їх не рахуємо. */
const orderedQty = (order: Order) => (order.parent_id == null ? order.quantity : 0)

export type PartAgg = {
  code: string
  name: string
  orders: Order[]
  qty: number
  scrap: number
  good: number
  done: number
  doing: number
  cancelled: number
}

export function aggregateParts(orders: Order[]): PartAgg[] {
  const map = new Map<string, PartAgg>()
  for (const order of orders) {
    const row = map.get(order.part_code) ?? {
      code: order.part_code,
      name: order.part_name,
      orders: [],
      qty: 0,
      scrap: 0,
      good: 0,
      done: 0,
      doing: 0,
      cancelled: 0,
    }
    row.orders.push(order)
    row.qty += orderedQty(order)
    row.scrap += order.qty_scrap
    row.good += remainingGood(order)
    if (order.status === "done") row.done += 1
    else if (order.status === "cancelled") row.cancelled += 1
    else if (isOpen(order)) row.doing += 1
    map.set(order.part_code, row)
  }
  return [...map.values()].sort(
    (left, right) => right.orders.length - left.orders.length || left.code.localeCompare(right.code, "uk"),
  )
}

export type PersonAgg = {
  name: string
  closed: number
  doing: number
  assigned: number
  ahead: number
  scrap: number
  work: number
  steps: { order: Order; step: OrderStep }[]
}

export function aggregatePeople(orders: Order[], now = Date.now()): PersonAgg[] {
  const map = new Map<string, PersonAgg>()
  for (const order of orders) {
    for (const step of order.steps) {
      if (!step.assignee_name) continue
      const row = map.get(step.assignee_name) ?? {
        name: step.assignee_name,
        closed: 0,
        doing: 0,
        assigned: 0,
        ahead: 0,
        scrap: 0,
        work: 0,
        steps: [],
      }
      row.steps.push({ order, step })
      if (step.status === "done") {
        row.closed += 1
        row.scrap += step.qty_scrap ?? 0
        row.work += stepWorkMinutes(step, now)
      } else if (step.status === "in_progress") row.doing += 1
      else if (step.status === "assigned") row.assigned += 1
      else if ((step.status === "waiting" || step.status === "queued") && isOpen(order)) row.ahead += 1
      map.set(step.assignee_name, row)
    }
  }
  return [...map.values()].sort(
    (left, right) =>
      right.closed - left.closed || right.doing - left.doing || left.name.localeCompare(right.name, "uk"),
  )
}

export type ProjectAgg = {
  name: string
  orders: Order[]
  qty: number
  scrap: number
  done: number
  doing: number
  cancelled: number
}

export function aggregateProjects(orders: Order[]): ProjectAgg[] {
  const map = new Map<string, ProjectAgg>()
  for (const order of orders) {
    const name = order.project.trim() || "Без проєкту"
    const row = map.get(name) ?? {
      name,
      orders: [],
      qty: 0,
      scrap: 0,
      done: 0,
      doing: 0,
      cancelled: 0,
    }
    row.orders.push(order)
    row.qty += orderedQty(order)
    row.scrap += order.qty_scrap
    if (order.status === "done") row.done += 1
    else if (order.status === "cancelled") row.cancelled += 1
    else if (isOpen(order)) row.doing += 1
    map.set(name, row)
  }
  return [...map.values()].sort(
    (left, right) => right.orders.length - left.orders.length || left.name.localeCompare(right.name, "uk"),
  )
}

export type AttentionItem = {
  key: string
  kind: "scrap" | "idle" | "stop" | "late" | "wait"
  tone: "warn" | "bad"
  text: string
  orderNumber: string
}

/** Черга й простій рахуються в робочі години, тому беруться зі стану нарядів на сервері. */
export function attentionItems(
  orders: Order[],
  now = Date.now(),
  live?: Map<number, OrderLive>,
): AttentionItem[] {
  const items: AttentionItem[] = []
  for (const order of orders) {
    if (order.family) {
      // Коли майстер вирішив щодо всього браку, нагадувати вже не треба.
      if (order.family.waiting > 0) {
        items.push({
          key: `${order.number}-scrap`,
          kind: "scrap",
          tone: "bad",
          text: `${order.number} · ${order.part_code} · брак чекає рішення ${order.family.waiting} шт`,
          orderNumber: order.number,
        })
      }
    } else if (order.qty_scrap > 0 && order.parent_id == null) {
      const scrapStep = order.steps.find((step) => (step.qty_scrap ?? 0) > 0)
      items.push({
        key: `${order.number}-scrap`,
        kind: "scrap",
        tone: "bad",
        text: `${order.number} · ${order.part_code} · брак ${order.qty_scrap} шт${scrapStep?.scrap_note ? ` · ${scrapStep.scrap_note}` : ""}`,
        orderNumber: order.number,
      })
    }
    if (!isOpen(order)) continue
    if (order.steps.every((step) => step.status !== "done" && step.status !== "in_progress")) {
      items.push({
        key: `${order.number}-idle`,
        kind: "idle",
        tone: "warn",
        text: `${order.number} · жодну операцію ще не взято`,
        orderNumber: order.number,
      })
    }
    const state = live?.get(order.id)
    if (state?.now?.kind === "idle") {
      items.push({
        key: `${order.number}-stop`,
        kind: "stop",
        tone: "warn",
        text: `${order.number} · ${liveNow(state, new Date(now))?.text}`,
        orderNumber: order.number,
      })
    }
    for (const step of order.steps) {
      if (stepWorkPace(step, step.planned_minutes, now) === "late") {
        items.push({
          key: `${order.number}-late-${step.step_no}`,
          kind: "late",
          tone: "warn",
          text: `${order.number} · ${step.assignee_name ?? "операція"} · ${step.operation_name} · довше норми`,
          orderNumber: order.number,
        })
      }
      if (step.status === "assigned" && step.assigned_at) {
        const prev = order.steps.find((row) => row.step_no === step.step_no - 1)
        const from = prev?.finished_at ?? step.assigned_at
        const current = order.steps.find((row) => row.status !== "done" && row.status !== "skipped")
        const queued = state?.now?.kind === "queue" && step === current ? state.now.minutes : null
        const wait = state ? queued : minutesBetween(from, new Date(now).toISOString())
        if (wait != null && wait >= 30) {
          items.push({
            key: `${order.number}-wait-${step.step_no}`,
            kind: "wait",
            tone: "warn",
            text: `${order.number} · ${step.assignee_name ?? "операція"} · призначено, не взято ${wait} хв`,
            orderNumber: order.number,
          })
        }
      }
    }
  }
  return items.slice(0, 8)
}
