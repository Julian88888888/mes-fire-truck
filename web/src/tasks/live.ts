import { useQuery } from "@tanstack/react-query"

import { apiJson, authHeaders } from "@/api/client"
import type { components } from "@/api/schema"

import { idleLabel } from "./stops"

export type OrderLive = components["schemas"]["OrderLiveOut"]
type Shift = components["schemas"]["ShiftOut"]

const KYIV = { timeZone: "Europe/Kyiv" } as const
const dayOf = (moment: Date) => moment.toLocaleDateString("uk-UA", KYIV)

/** Стан відкритих нарядів змінюється сам: перерва, вечір, дата готовності. */
export function useLiveOrders(token: string) {
  return useQuery({
    queryKey: ["orders", "live"],
    refetchInterval: 30_000,
    queryFn: () => apiJson<OrderLive[]>("/api/orders/live", { headers: authHeaders(token) }),
    select: (rows) => new Map(rows.map((row) => [row.order_id, row])),
  })
}

/** «1 год 20 хв», «40 хв». */
export function duration(minutes: number) {
  const hours = Math.floor(minutes / 60)
  const rest = minutes % 60
  return [hours ? `${hours} год` : "", rest || !hours ? `${rest} хв` : ""].filter(Boolean).join(" ")
}

/** «о 13:00», «завтра о 8:00», «04.01.2027 о 8:00». */
export function momentText(value: string, now = new Date()) {
  const moment = new Date(value)
  const time = moment.toLocaleTimeString("uk-UA", { ...KYIV, hour: "numeric", minute: "2-digit" })
  if (dayOf(moment) === dayOf(now)) return `о ${time}`
  if (dayOf(moment) === dayOf(new Date(now.getTime() + 86_400_000))) return `завтра о ${time}`
  return `${dayOf(moment)} о ${time}`
}

/** Що з нарядом зараз. Робота не потребує підпису: її видно на картці. */
export function liveNow(live: OrderLive, now = new Date()) {
  const state = live.now
  if (!state || state.kind === "work") return null
  const until = state.until ? momentText(state.until, now) : ""
  const spent = state.minutes ? ` ${duration(state.minutes)}` : ""
  if (state.kind === "break") {
    return {
      tone: "plain" as const,
      text: until ? `Перерва до ${until.replace(/^о /, "")}` : "Перерва",
    }
  }
  if (state.kind === "off") {
    return { tone: "plain" as const, text: `Поза графіком${until ? `, продовжить ${until}` : ""}` }
  }
  if (state.kind === "queue") return { tone: "wait" as const, text: `У черзі${spent}` }
  return {
    tone: "stop" as const,
    text: `${idleLabel(state.reason)}${spent}${until ? `, продовжить ${until}` : ""}`,
  }
}

const problems = {
  paused: "наряд на паузі",
  stopped: "операцію зупинено",
  unassigned: "немає виконавця",
  away: "виконавця немає",
} as const

export function readyText(live: OrderLive, now = new Date()) {
  if (live.ready_at) {
    const when = momentText(live.ready_at, now)
    return live.approximate
      ? `Готовність приблизно ${when} (не всі норми задано)`
      : `Готовність ${when}`
  }
  return live.problem ? `Дати готовності немає: ${problems[live.problem]}` : ""
}

/** Які наряди змінять день, якщо цей стане терміновим. Збій підказки не заважає дії. */
export async function hotShifts(token: string, orderId: number): Promise<Shift[]> {
  try {
    const result = await apiJson<components["schemas"]["ShiftsOut"]>(
      `/api/orders/${orderId}/hot-preview`,
      { headers: authHeaders(token) },
    )
    return result.shifted ?? []
  } catch {
    return []
  }
}
