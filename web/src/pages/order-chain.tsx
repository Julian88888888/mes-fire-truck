import type { components } from "@/api/schema"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"

import { formatStepWork, formatWhen, stepWorkPace } from "./order-time"

type OrderStep = components["schemas"]["OrderStepOut"]

export const stepStatusLabel = {
  waiting: "Очікує",
  queued: "Без виконавця",
  assigned: "Призначено",
  in_progress: "У роботі",
  done: "Закрито",
  skipped: "Пропущено",
} as const

const stepTone = {
  in_progress: "working",
  assigned: "ready",
  waiting: "next",
  done: "done",
  queued: "idle",
  skipped: "idle",
} as const

const toneClass = {
  working: "border-primary bg-primary/45",
  ready: "border-chart-2 bg-chart-2/55",
  next: "border-chart-3 bg-chart-3/45",
  done: "border-border bg-secondary",
  idle: "border-border bg-background",
} as const

export function chainTone(status: OrderStep["status"]) {
  return stepTone[status]
}

export function ChainLegend() {
  return (
    <div className="flex flex-wrap items-center gap-3 text-sm text-muted-foreground">
      <p>Колір: у роботі, далі, зроблено.</p>
      <span className="inline-flex items-center gap-1.5">
        <span className="size-3 rounded-sm border border-primary bg-primary/45" />
        у роботі
      </span>
      <span className="inline-flex items-center gap-1.5">
        <span className="size-3 rounded-sm border border-chart-2 bg-chart-2/55" />
        призначено
      </span>
      <span className="inline-flex items-center gap-1.5">
        <span className="size-3 rounded-sm border border-chart-3 bg-chart-3/45" />
        далі
      </span>
      <span className="inline-flex items-center gap-1.5">
        <span className="size-3 rounded-sm border border-border bg-secondary" />
        зроблено
      </span>
    </div>
  )
}

function formatMinutes(value: string | number | null | undefined) {
  if (value == null || value === "") return "—"
  const text = String(value)
  if (!text.includes(".")) return text
  return text.replace(/\.?0+$/, "") || "0"
}

export function OrderChain({
  steps,
  compact = false,
  onAssigneeClick,
}: {
  steps: OrderStep[]
  compact?: boolean
  onAssigneeClick?: (person: { id: number; name: string }) => void
}) {
  if (steps.length === 0) {
    return <p className="text-sm text-muted-foreground">Кроків немає.</p>
  }
  return (
    <ol
      aria-label="Ланцюжок"
      data-orientation="horizontal"
      className="flex flex-nowrap items-center gap-2 overflow-x-auto pb-1"
    >
      {steps.map((step, index) => {
        const tone = chainTone(step.status)
        const pace = stepWorkPace(step, step.planned_minutes)
        return (
          <li key={step.id} className="flex shrink-0 items-center gap-2">
            <div
              data-tone={tone}
              className={cn(
                "grid gap-1 rounded-md border px-2 py-1.5",
                compact ? "min-w-36" : "min-w-52 px-3 py-2",
                toneClass[tone],
              )}
            >
              <div className="flex flex-wrap items-center gap-2 text-sm">
                <Badge variant={step.status === "in_progress" || step.status === "assigned" ? "default" : "secondary"}>
                  {step.step_no}
                </Badge>
                <span className="font-medium">
                  {step.operation_code} {step.operation_name}
                </span>
              </div>
              <p className="text-xs text-muted-foreground">
                {stepStatusLabel[step.status]}
                {step.assignee_name ? (
                  <>
                    {" · "}
                    {onAssigneeClick && step.assignee_id != null ? (
                      <Button
                        type="button"
                        variant="link"
                        className="h-auto p-0 text-xs text-muted-foreground"
                        onClick={(event) => {
                          event.stopPropagation()
                          onAssigneeClick({ id: step.assignee_id as number, name: step.assignee_name as string })
                        }}
                      >
                        {step.assignee_name}
                      </Button>
                    ) : (
                      step.assignee_name
                    )}
                  </>
                ) : null}
              </p>
              {!compact && step.qty_in != null ? (
                <p className="text-xs text-muted-foreground">
                  {step.qty_in} шт · {formatMinutes(step.planned_minutes)} хв
                </p>
              ) : null}
              {!compact || step.started_at || step.finished_at || (step.spent_minutes ?? 0) > 0 || step.clock_started_at ? (
                <div className="grid gap-0.5 text-xs text-muted-foreground">
                  <p>Взяв: {formatWhen(step.started_at)}</p>
                  <p>Передав: {formatWhen(step.finished_at)}</p>
                  <p>Робота: {formatStepWork(step)}</p>
                  {pace === "on_time" ? (
                    <Badge className="w-fit bg-success/15 text-success">У нормі</Badge>
                  ) : null}
                  {pace === "late" ? (
                    <Badge variant="destructive" className="w-fit">
                      Довше норми
                    </Badge>
                  ) : null}
                </div>
              ) : null}
            </div>
            {index < steps.length - 1 ? (
              <span className="text-muted-foreground" aria-hidden="true">
                →
              </span>
            ) : null}
          </li>
        )
      })}
    </ol>
  )
}
