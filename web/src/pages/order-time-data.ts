import { useQuery } from "@tanstack/react-query"

import { apiJson, authHeaders } from "@/api/client"
import type { components } from "@/api/schema"
import { duration, momentText } from "@/tasks/live"
import { idleLabel } from "@/tasks/stops"

type OrderTime = components["schemas"]["OrderTimeOut"]
export type StepTime = components["schemas"]["StepTimeOut"]

/** «11:26», «завтра о 8:00». */
const clean = (value: string) => momentText(value).replace(/^о /, "")

export function planText(step: StepTime) {
  return step.plan_start && step.plan_end
    ? `за прогнозом ${clean(step.plan_start)} – ${clean(step.plan_end)}`
    : null
}

export const idleReasons = (reasons: Record<string, number> | undefined) =>
  Object.entries(reasons ?? {})
    .filter(([, minutes]) => minutes > 0)
    .map(([reason, minutes]) => `${idleLabel(reason)} ${duration(minutes)}`)

export function useOrderTime(token: string, orderId: number) {
  return useQuery({
    queryKey: ["orders", "time", orderId],
    refetchInterval: 60_000,
    queryFn: () =>
      apiJson<OrderTime>(`/api/orders/${orderId}/time`, { headers: authHeaders(token) }),
  })
}
