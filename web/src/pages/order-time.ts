export function formatWhen(value: string | null | undefined) {
  if (!value) return "—"
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return value
  return date.toLocaleString("uk-UA", { timeZone: "Europe/Kyiv" })
}

export function minutesBetween(start: string | null | undefined, end: string | null | undefined) {
  if (!start || !end) return null
  const ms = new Date(end).getTime() - new Date(start).getTime()
  if (!Number.isFinite(ms) || ms < 0) return null
  return Math.round(ms / 60000)
}

export function workPace(
  start: string | null | undefined,
  end: string | null | undefined,
  plannedMinutes: string | number | null | undefined,
  now = Date.now(),
): "on_time" | "late" | null {
  if (!start || plannedMinutes == null || plannedMinutes === "") return null
  const started = new Date(start).getTime()
  const finished = end ? new Date(end).getTime() : now
  const planned = Number(plannedMinutes) * 60000
  if (!Number.isFinite(started) || !Number.isFinite(finished) || !Number.isFinite(planned) || planned < 0) {
    return null
  }
  if (finished - started > planned) return "late"
  return end ? "on_time" : null
}

export type StepClock = {
  status: string
  spent_minutes?: number | null
  clock_started_at?: string | null
  broken?: boolean
  finished_at?: string | null
}

export function stepWorkMinutes(step: StepClock, now = Date.now()) {
  const accrued = step.spent_minutes ?? 0
  if (step.broken || !step.clock_started_at) return accrued
  const started = new Date(step.clock_started_at).getTime()
  if (!Number.isFinite(started)) return accrued
  return accrued + Math.max(0, Math.floor((now - started) / 60000))
}

function stepHasWork(step: StepClock) {
  return (
    step.status === "in_progress" ||
    step.status === "done" ||
    Boolean(step.clock_started_at) ||
    (step.spent_minutes ?? 0) > 0 ||
    Boolean(step.finished_at)
  )
}

export function formatStepWork(step: StepClock, now = Date.now()) {
  if (!stepHasWork(step)) return "—"
  return `${stepWorkMinutes(step, now)} хв`
}

export function stepWorkPace(
  step: StepClock,
  plannedMinutes: string | number | null | undefined,
  now = Date.now(),
): "on_time" | "late" | null {
  if (!stepHasWork(step) || plannedMinutes == null || plannedMinutes === "") return null
  const planned = Number(plannedMinutes)
  if (!Number.isFinite(planned) || planned < 0) return null
  if (stepWorkMinutes(step, now) > planned) return "late"
  return step.status === "done" || step.finished_at ? "on_time" : null
}

export function formatWorkMinutes(start: string | null | undefined, end: string | null | undefined) {
  if (!start || !end) return "—"
  const ms = new Date(end).getTime() - new Date(start).getTime()
  if (!Number.isFinite(ms) || ms < 0) return "—"
  const minutes = Math.round(ms / 60000)
  if (minutes === 0) return `${Math.max(1, Math.round(ms / 1000))} с`
  return `${minutes} хв`
}

export function orderSpanEnd(
  status: string,
  steps: { started_at: string | null; finished_at: string | null }[],
  now = Date.now(),
) {
  const ends = steps.map((step) => step.finished_at).filter((value): value is string => Boolean(value))
  return status === "done" || status === "cancelled"
    ? (ends.sort().at(-1) ?? null)
    : new Date(now).toISOString()
}

export function orderSpanMinutes(
  createdAt: string,
  status: string,
  steps: { started_at: string | null; finished_at: string | null }[],
  now = Date.now(),
) {
  return minutesBetween(createdAt, orderSpanEnd(status, steps, now))
}

export function formatOrderSpan(
  createdAt: string,
  status: string,
  steps: { started_at: string | null; finished_at: string | null }[],
  now = Date.now(),
) {
  return formatWorkMinutes(createdAt, orderSpanEnd(status, steps, now))
}
