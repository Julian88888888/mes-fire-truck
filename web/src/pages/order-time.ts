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
) {
  const ends = steps.map((step) => step.finished_at).filter((value): value is string => Boolean(value))
  return status === "done" || status === "cancelled" ? (ends.sort().at(-1) ?? null) : new Date().toISOString()
}

export function orderSpanMinutes(
  createdAt: string,
  status: string,
  steps: { started_at: string | null; finished_at: string | null }[],
) {
  return minutesBetween(createdAt, orderSpanEnd(status, steps))
}

export function formatOrderSpan(
  createdAt: string,
  status: string,
  steps: { started_at: string | null; finished_at: string | null }[],
) {
  return formatWorkMinutes(createdAt, orderSpanEnd(status, steps))
}
