import { useQuery } from "@tanstack/react-query"

import { apiJson, authHeaders } from "@/api/client"
import type { components } from "@/api/schema"
import { Skeleton } from "@/components/ui/skeleton"
import { cn } from "@/lib/utils"
import { duration, momentText } from "@/tasks/live"
import { idleLabel } from "@/tasks/stops"

type Total = components["schemas"]["TimeTotalOut"]
type OrderTime = components["schemas"]["OrderTimeOut"]

const kinds = [
  { key: "work_minutes", label: "Робота", className: "bg-chart-fill" },
  { key: "queue_minutes", label: "Черга", className: "bg-state-break-fg" },
  { key: "idle_minutes", label: "Простій", className: "bg-state-bad-fg" },
  { key: "break_minutes", label: "Перерви", className: "bg-chart-empty" },
] as const

const minutesOf = (total: Total, key: (typeof kinds)[number]["key"]) => total[key] ?? 0

/** «11:26», «завтра о 8:00». */
const clean = (value: string) => momentText(value).replace(/^о /, "")

function reasons(total: Total) {
  return Object.entries(total.idle_reasons ?? {})
    .filter(([, minutes]) => minutes > 0)
    .map(
      ([reason, minutes]) => `${idleLabel(reason).toLocaleLowerCase("uk-UA")} ${duration(minutes)}`,
    )
    .join(", ")
}

/** На що пішов час наряду. Ночі й вихідні названо текстом, щоб вони не з'їли смугу. */
export function OrderTimeStrip({ token, orderId }: { token: string; orderId: number }) {
  const query = useQuery({
    queryKey: ["orders", "time", orderId],
    refetchInterval: 60_000,
    queryFn: () =>
      apiJson<OrderTime>(`/api/orders/${orderId}/time`, { headers: authHeaders(token) }),
  })
  if (query.isPending) return <Skeleton className="mt-2 h-16 w-full" />
  if (query.isLoadingError) {
    return (
      <p role="alert" className="text-destructive mt-2 text-sm">
        {query.error.message}
      </p>
    )
  }
  const { total, steps } = query.data
  if (!total?.total_minutes) {
    return <p className="text-muted-foreground mt-2 text-sm">Час ще не рахується.</p>
  }
  const shown = kinds.filter((kind) => minutesOf(total, kind.key) > 0)
  return (
    <section aria-label="Час наряду" className="mt-2 grid gap-2 text-sm">
      {shown.length > 0 ? (
        <div className="flex h-4 gap-0.5" aria-hidden>
          {shown.map((kind) => (
            <span
              key={kind.key}
              title={`${kind.label}: ${duration(minutesOf(total, kind.key))}`}
              className={cn("min-w-1 rounded-sm", kind.className)}
              style={{ flexGrow: minutesOf(total, kind.key), flexBasis: 0 }}
            />
          ))}
        </div>
      ) : null}
      <ul className="flex flex-wrap gap-x-4 gap-y-1">
        {shown.map((kind) => (
          <li key={kind.key} className="flex items-center gap-1.5">
            <span aria-hidden className={cn("size-3 rounded-sm", kind.className)} />
            {kind.label} {duration(minutesOf(total, kind.key))}
            {kind.key === "idle_minutes" && reasons(total) ? ` (${reasons(total)})` : ""}
          </li>
        ))}
        {total.off_minutes ? <li>Поза графіком {duration(total.off_minutes)}</li> : null}
      </ul>
      <ul className="text-muted-foreground grid gap-0.5">
        {steps.map((step) => (
          <li key={step.step_id}>
            {step.step_no}. {step.operation_name}
            {kinds
              .filter((kind) => minutesOf(step.total, kind.key) > 0)
              .map(
                (kind) =>
                  ` · ${kind.label.toLocaleLowerCase("uk-UA")} ${duration(minutesOf(step.total, kind.key))}`,
              )
              .join("")}
            {step.plan_start && step.plan_end
              ? ` · за прогнозом ${clean(step.plan_start)} – ${clean(step.plan_end)}`
              : ""}
          </li>
        ))}
      </ul>
    </section>
  )
}
