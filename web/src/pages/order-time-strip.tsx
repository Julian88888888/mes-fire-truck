import type { components } from "@/api/schema"
import { Skeleton } from "@/components/ui/skeleton"
import { duration } from "@/tasks/live"

import { idleReasons, planText, useOrderTime } from "./order-time-data"
import { KindMark, TimeBar } from "./time-bar"
import { shownKinds } from "./time-kinds"

type Total = components["schemas"]["TimeTotalOut"]

function reasons(total: Total) {
  return idleReasons(total.idle_reasons)
    .map((text) => text.charAt(0).toLocaleLowerCase("uk-UA") + text.slice(1))
    .join(", ")
}

/** На що пішов час наряду. Ночі й вихідні названо текстом, щоб вони не з'їли смугу. */
export function OrderTimeStrip({
  token,
  orderId,
  withSteps = true,
}: {
  token: string
  orderId: number
  withSteps?: boolean
}) {
  const query = useOrderTime(token, orderId)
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
  const shown = shownKinds(total)
  return (
    <section aria-label="Час наряду" className="mt-2 grid gap-2 text-sm">
      {shown.length > 0 ? <TimeBar total={total} /> : null}
      <ul className="flex flex-wrap gap-x-4 gap-y-1">
        {shown.map((kind) => (
          <li key={kind.key} className="flex items-center gap-1.5">
            <KindMark tint={kind.tint} />
            {kind.label} {duration(total[kind.key] ?? 0)}
            {kind.key === "idle_minutes" && reasons(total) ? ` (${reasons(total)})` : ""}
          </li>
        ))}
        {total.off_minutes ? <li>Поза графіком {duration(total.off_minutes)}</li> : null}
      </ul>
      {withSteps ? (
        <ul className="text-muted-foreground grid gap-0.5">
          {steps.map((step) => {
            const plan = planText(step)
            return (
              <li key={step.step_id}>
                {step.step_no}. {step.operation_name}
                {shownKinds(step.total)
                  .map(
                    (kind) =>
                      ` · ${kind.label.toLocaleLowerCase("uk-UA")} ${duration(step.total[kind.key] ?? 0)}`,
                  )
                  .join("")}
                {plan ? ` · ${plan}` : ""}
              </li>
            )
          })}
        </ul>
      ) : null}
    </section>
  )
}
