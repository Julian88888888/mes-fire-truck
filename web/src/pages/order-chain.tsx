import type { components } from "@/api/schema"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { cn } from "@/lib/utils"
import { groupConsecutive } from "@/tasks/chain"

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

function stepMinutesValue(step: OrderStep, now: number) {
  if (stepWorkMinutes(step, now) > 0 || step.status === "in_progress" || step.status === "done") {
    return stepWorkMinutes(step, now)
  }
  const planned = Number(step.planned_minutes)
  return Number.isFinite(planned) ? planned : null
}

function groupMinutesLabel(steps: OrderStep[], now: number) {
  const values = steps.map((step) => stepMinutesValue(step, now))
  if (values.every((value) => value == null)) return "— хв"
  const total = values.reduce<number>((sum, value) => sum + (value ?? 0), 0)
  return `${total} хв`
}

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
  const groups = groupConsecutive(steps, (step) => step.assignee_id)
  return (
    <ol
      aria-label="Ланцюжок"
      data-orientation="horizontal"
      className="flex min-w-0 gap-0.5 overflow-x-auto pb-1"
    >
      {groups.map((group, groupIndex) => {
        const focus =
          group.items.find((step) => step.id === current?.id) ??
          group.items.find((step) => step.status !== "done" && step.status !== "skipped") ??
          group.items[group.items.length - 1]!
        const isCurrent = current != null && group.items.some((step) => step.id === current.id)
        const worker = focus.assignee_name || (focus.status === "queued" ? "без виконавця" : "—")
        const hint = group.items
          .map((step) => {
            const name = step.assignee_name || (step.status === "queued" ? "без виконавця" : "—")
            return `${step.step_no}. ${name}, ${formatStepWork(step, now)}, ${step.part_name}`
          })
          .join(" · ")
        const minutesLabel = groupMinutesLabel(group.items, now)
        return (
          <li key={group.items[0]!.id} className={cn("min-w-0", compact ? "flex-1" : "min-w-28 flex-1")}>
            <Tooltip>
              <TooltipTrigger asChild>
                <div
                  tabIndex={0}
                  data-tone={chainTone(focus.status)}
                  className={cn(
                    "tasks-step flex h-9 min-w-0 flex-col justify-center px-2 text-left text-xs leading-tight hover:bg-chart-hover focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
                    groupIndex === 0 ? "tasks-step-first" : "",
                    stepToneClass(focus, now),
                    isCurrent && "font-semibold shadow-[inset_0_-2px_currentColor]",
                  )}
                >
                  {onAssigneeClick && focus.assignee_id != null && focus.assignee_name ? (
                    <button
                      type="button"
                      className="truncate text-left"
                      onClick={() =>
                        onAssigneeClick({
                          id: focus.assignee_id as number,
                          name: focus.assignee_name as string,
                        })
                      }
                    >
                      {worker}
                    </button>
                  ) : (
                    <span className="truncate">{worker}</span>
                  )}
                  <span className="truncate">{minutesLabel}</span>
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
