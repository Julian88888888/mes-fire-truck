import { stepWorkMinutes } from "@/pages/order-time"
import { idleLabel } from "@/tasks/stops"

import type { GroupedRow, OperatorGroupId, OperatorKind, OperatorRow } from "./types"

export const GROUP_TITLES = [
  "Зроблено",
  "У роботі",
  "Термінові",
  "Можна взяти",
  "Чекають попередніх кроків",
] as const

export const OPERATOR_STORAGE_KEY = "mes-operator-executor"

function plannedMinutes(row: OperatorRow) {
  const planned = Number(row.planned_minutes)
  if (Number.isFinite(planned) && planned > 0) return planned
  const norm = Number(row.norm_minutes)
  return Number.isFinite(norm) ? norm : 0
}

function workMinutes(row: OperatorRow, now: number) {
  return stepWorkMinutes(
    {
      status: row.step_status,
      spent_minutes: row.spent_minutes,
      clock_started_at: row.clock_started_at,
      broken: row.broken,
    },
    now,
  )
}

function overNorm(row: OperatorRow, now: number) {
  return workMinutes(row, now) > plannedMinutes(row)
}

function currentStep(row: OperatorRow) {
  return row.launched && row.current_step_no === row.step_no
}

export function classifyRow(row: OperatorRow, executorId: number, busy: boolean, now: number): {
  group: OperatorGroupId
  kind: OperatorKind
  statusText: string
} {
  if (row.step_status === "done") {
    return {
      group: 0,
      kind: "done",
      statusText: overNorm(row, now) ? "✓ Зроблено, понад норму" : "✓ Зроблено",
    }
  }
  if (row.step_status === "in_progress" && row.taken_by_id === executorId) {
    if (row.broken) {
      return { group: 1, kind: "break", statusText: `🔧 ${idleLabel(row.stop_reason ?? "breakdown")}` }
    }
    return { group: 1, kind: "work", statusText: "● У роботі" }
  }
  const canTake = row.order_status === "in_progress"
  if (row.hot && row.launched) {
    if (
      canTake &&
      currentStep(row) &&
      (row.step_status === "assigned" || row.step_status === "queued")
    ) {
      if (row.taken_by_id && row.taken_by_id !== executorId) {
        return {
          group: 2,
          kind: "wait",
          statusText: `Взяв ${row.taken_by_name ?? ""}`.trim(),
        }
      }
      return {
        group: 2,
        kind: busy ? "busy" : "ready",
        statusText: busy ? "Готова, є робота в процесі" : "✓ Можна взяти",
      }
    }
    if (!row.launched) {
      return { group: 2, kind: "wait", statusText: "Не запущено" }
    }
    if (row.order_status === "paused") {
      return { group: 2, kind: "wait", statusText: "Наряд призупинено" }
    }
    const who = row.current_who || "—"
    return {
      group: 2,
      kind: "wait",
      statusText: `Після операції ${row.current_step_no ?? "—"}: ${who}`,
    }
  }
  if (!row.launched) {
    return { group: 4, kind: "wait", statusText: "Не запущено" }
  }
  if (row.order_status === "paused") {
    return { group: 4, kind: "wait", statusText: "Наряд призупинено" }
  }
  if (
    canTake &&
    currentStep(row) &&
    (row.step_status === "assigned" || row.step_status === "queued")
  ) {
    if (row.taken_by_id && row.taken_by_id !== executorId) {
      return {
        group: 4,
        kind: "wait",
        statusText: `Взяв ${row.taken_by_name ?? ""}`.trim(),
      }
    }
    return {
      group: 3,
      kind: busy ? "busy" : "ready",
      statusText: busy ? "Готова, є робота в процесі" : "✓ Можна взяти",
    }
  }
  const who = row.current_who || "—"
  return {
    group: 4,
    kind: "wait",
    statusText: `Після операції ${row.current_step_no ?? "—"}: ${who}`,
  }
}

export function groupQueue(rows: OperatorRow[], executorId: number, busy: boolean, now = Date.now()) {
  const grouped: GroupedRow[] = rows.map((row) => {
    const classified = classifyRow(row, executorId, busy, now)
    const fact =
      classified.kind === "work" || classified.kind === "break" || classified.kind === "done"
        ? `${workMinutes(row, now)} / ${plannedMinutes(row)} хв`
        : `${plannedMinutes(row)} хв`
    return {
      ...row,
      ...classified,
      timeText: fact,
      number: null,
    }
  })
  grouped.sort((left, right) => {
    if (left.group !== right.group) return left.group - right.group
    const leftPos = left.position ?? 10_000
    const rightPos = right.position ?? 10_000
    if (leftPos !== rightPos) return leftPos - rightPos
    return left.order_id - right.order_id || left.step_no - right.step_no
  })
  let number = 0
  return grouped.map((row) => {
    if (row.group === 0) return row
    number += 1
    return { ...row, number }
  })
}

export function queueSummary(rows: GroupedRow[]) {
  const ready = rows.filter((row) => row.group === 3 || (row.group === 2 && row.kind === "ready"))
  const minutes = Math.round(ready.reduce((sum, row) => sum + plannedMinutes(row), 0) * 10) / 10
  return { count: ready.length, minutes }
}

export function executorLabel(person: { surname: string; name: string }) {
  return [person.surname, person.name].filter(Boolean).join(" ")
}

export function compactPeople(names: string[], keep = 2) {
  const clean = names.map((name) => name.trim()).filter(Boolean)
  if (clean.length <= keep) return clean.join(", ")
  return `${clean.slice(0, keep).join(", ")} +${clean.length - keep}`
}

export function rowTeamNames(row: {
  taken_by_name: string | null
  current_who?: string | null
  team: { surname: string }[]
}) {
  if (row.taken_by_name) return [row.taken_by_name]
  const designated = row.team.map((person) => person.surname).filter(Boolean)
  if (designated.length) return designated.slice(0, 1)
  return row.current_who ? [row.current_who] : []
}

export function compactStatus(text: string) {
  const marker = ": "
  const at = text.indexOf(marker)
  if (at < 0) return text
  return `${text.slice(0, at + marker.length)}${compactPeople(text.slice(at + marker.length).split(", "))}`
}

/** Поломку лагодять, решту причин просто усувають. */
export function resumeLabel(row: { stop_reason?: string | null }) {
  return (row.stop_reason ?? "breakdown") === "breakdown" ? "Полагоджено" : "Продовжити"
}

export function rowTone(kind: OperatorKind) {
  if (kind === "work") return "work"
  if (kind === "ready") return "ready"
  if (kind === "break") return "break"
  if (kind === "wait") return "wait"
  if (kind === "busy" || kind === "done") return "plain"
  return "plain"
}
