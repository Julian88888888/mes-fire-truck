import type { components } from "@/api/schema"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { cn } from "@/lib/utils"

import { formatStepWork, stepWorkMinutes, stepWorkPace } from "./order-time"

type OrderStep = components["schemas"]["OrderStepOut"]

export const stepStatusLabel = {
  waiting: "Очікує",
  queued: "Без виконавця",
  assigned: "Призначено",
  in_progress: "У роботі",
  done: "Закрито",
  skipped: "Пропущено",
} as const

export function chainTone(status: OrderStep["status"]) {
  if (status === "in_progress") return "working"
  if (status === "assigned") return "ready"
  if (status === "waiting") return "next"
  if (status === "done") return "done"
  return "idle"
}

function stepToneClass(step: OrderStep, now: number) {
  if (step.broken) return "bg-state-break text-state-break-fg"
  if (stepWorkPace(step, step.planned_minutes, now) === "late") return "bg-state-bad text-state-bad-fg"
  if (step.status === "done" || step.status === "skipped") return "bg-state-done text-state-done-fg"
  if (step.status === "in_progress") return "bg-state-work text-state-work-fg"
  return "bg-state-wait text-state-wait-fg"
}

export function ChainLegend() {
  return (
    <div className="flex flex-wrap items-center gap-3 text-sm text-muted-foreground">
      <p>Колір: у роботі, далі, зроблено.</p>
      <span className="inline-flex items-center gap-1.5">
        <span className="size-3 bg-state-work" />
        у роботі
      </span>
      <span className="inline-flex items-center gap-1.5">
        <span className="size-3 bg-state-wait" />
        чекає
      </span>
      <span className="inline-flex items-center gap-1.5">
        <span className="size-3 bg-state-done" />
        зроблено
      </span>
      <span className="inline-flex items-center gap-1.5">
        <span className="size-3 bg-state-break" />
        поломка
      </span>
      <span className="inline-flex items-center gap-1.5">
        <span className="size-3 bg-state-bad" />
        брак, понад норму
      </span>
    </div>
  )
}

export function OrderChain({
  steps,
  compact = false,
  onAssigneeClick,
  now,
}: {
  steps: OrderStep[]
  compact?: boolean
  onAssigneeClick?: (person: { id: number; name: string }) => void
  now: number
}) {
  if (steps.length === 0) {
    return <p className="text-sm text-muted-foreground">Операцій немає.</p>
  }
  const current = steps.find((step) => step.status === "in_progress" || step.status === "assigned")
  return (
    <ol
      aria-label="Ланцюжок"
      data-orientation="horizontal"
      className="flex min-w-0 gap-0.5 overflow-x-auto pb-1"
    >
      {steps.map((step, index) => {
        const isCurrent = current?.id === step.id
        const team = (step.assignees ?? []).map((person) => person.surname).filter(Boolean).join(", ")
        const worker = step.assignee_name || team || (step.status === "queued" ? "без виконавця" : "—")
        const hint = `${step.step_no}. ${worker}, ${formatStepWork(step, now)}, ${step.part_name}`
        return (
          <li key={step.id} className={cn("min-w-0", compact ? "flex-1" : "min-w-28 flex-1")}>
            <Tooltip>
              <TooltipTrigger asChild>
                <div
                  tabIndex={0}
                  data-tone={chainTone(step.status)}
                  className={cn(
                    "tasks-step flex h-9 min-w-0 flex-col justify-center px-2 text-left text-xs leading-tight hover:bg-chart-hover focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
                    index === 0 ? "tasks-step-first" : "",
                    stepToneClass(step, now),
                    isCurrent && "font-semibold shadow-[inset_0_-2px_currentColor]",
                  )}
                >
                  {onAssigneeClick && step.assignee_id != null && step.assignee_name ? (
                    <button
                      type="button"
                      className="truncate text-left"
                      onClick={() => onAssigneeClick({ id: step.assignee_id as number, name: step.assignee_name as string })}
                    >
                      {worker}
                    </button>
                  ) : (
                    <span className="truncate">{worker}</span>
                  )}
                  <span className="truncate">
                    {stepWorkMinutes(step, now) > 0 || step.status === "in_progress" || step.status === "done"
                      ? formatStepWork(step, now)
                      : `${step.planned_minutes ?? "—"} хв`}
                  </span>
                </div>
              </TooltipTrigger>
              <TooltipContent>{hint}</TooltipContent>
            </Tooltip>
          </li>
        )
      })}
    </ol>
  )
}
