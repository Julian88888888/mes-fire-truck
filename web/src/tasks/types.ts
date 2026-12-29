import type { components } from "@/api/schema"

export const DEFAULT_NORM = 10
export const SCRAP_REASONS = ["Розмір", "Поверхня", "Матеріал", "Інструмент", "Інше"] as const
export const VISIBLE_STEPS = 5

export type ScrapReason = (typeof SCRAP_REASONS)[number]

export type TaskStep = {
  id: number
  /** Номер операції в маршруті: партія переробки починається не з першої. */
  no?: number
  worker: string
  operation: string
  operationId: number
  norm: number
  status: 0 | 1 | 2
  accrued: number
  startedAt: number
  broken: boolean
  stopReason?: string | null
  apiStatus: "waiting" | "queued" | "assigned" | "in_progress" | "done" | "skipped"
  assigneeId: number | null
  team: { id: number; name: string }[]
  teamCount: number
  qtyIn: number | null
  qtyGood: number | null
  qtyScrap: number | null
  scrapNote: string
  /** Брак, записаний на операцію, також поки вона в роботі. */
  scrapRecorded?: number
}

export type ScrapRecord = {
  stepId: number
  worker: string
  qty: number
  why: string
}

export type Handoff = {
  step: number
  from: string
  to: string
}

export type TaskPart = {
  id: string
  orderId: number
  name: string
  qty: number
  qtyCurrent: number
  project: string
  material: string
  hot: boolean
  launched: boolean
  status: "draft" | "in_progress" | "paused" | "done" | "cancelled"
  scrap: ScrapRecord[]
  steps: TaskStep[]
  handoffs: Handoff[]
  dispatchNote: string
  peopleChain: string[]
  number?: string
  batchKind?: components["schemas"]["OrderOut"]["batch_kind"]
  family?: components["schemas"]["OrderFamilyOut"] | null
}

export type PasteRow = {
  name: string
  qty: number
  project: string
  material: string
  hot: boolean
  error: string
}
