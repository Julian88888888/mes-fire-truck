import { SCRAP_REASONS, type ScrapReason, type TaskPart, type TaskStep } from "./types"

export function stepMinutes(step: TaskStep, now: number) {
  if (step.status === 1 && !step.broken && step.startedAt > 0) {
    return step.accrued + Math.max(0, Math.floor((now - step.startedAt) / 60000))
  }
  return step.accrued
}

export function stepOverNorm(step: TaskStep, now: number) {
  return step.status > 0 && stepMinutes(step, now) > step.norm
}

export function currentStepIndex(steps: TaskStep[]) {
  return steps.findIndex((step) => step.status < 2)
}

export function partDone(steps: TaskStep[]) {
  return currentStepIndex(steps) < 0
}

export function partCurrent(part: TaskPart) {
  return part.qty > 0 ? currentStepIndex(part.steps) : -1
}

export function partInWork(part: TaskPart) {
  return (
    part.status === "in_progress" && part.steps.some((step) => step.status === 1 && !step.broken)
  )
}

export function partNoStepDone(part: TaskPart) {
  if (part.status === "cancelled" || part.status === "done") return false
  return part.steps.every((step) => step.status < 2)
}

export function partOverNorm(part: TaskPart, now: number) {
  return part.steps.some((step) => stepOverNorm(step, now))
}

export function partBroken(part: TaskPart) {
  return part.steps.some((step) => step.broken)
}

export function stepCanCorrect(part: TaskPart, index: number) {
  if (part.status !== "in_progress" && part.status !== "paused" && part.status !== "done") {
    return false
  }
  const step = part.steps[index]
  if (!step || step.apiStatus !== "done") return false
  const next = part.steps[index + 1]
  return !next || (next.apiStatus !== "in_progress" && next.apiStatus !== "done")
}

export function cardQtyLabel(part: TaskPart) {
  if (!part.launched || part.qtyCurrent === part.qty) return `${part.qty} шт`
  return `${part.qtyCurrent} з ${part.qty} шт`
}

export function scrapReasonOf(note: string): ScrapReason {
  return (SCRAP_REASONS as readonly string[]).includes(note) ? (note as ScrapReason) : "Інше"
}
