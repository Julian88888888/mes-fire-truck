import type { components } from "@/api/schema"

export type OperatorExecutor = components["schemas"]["OperatorExecutorOut"]
export type OperatorTeamMember = components["schemas"]["StepAssigneeOut"]
export type OperatorRow = components["schemas"]["OperatorQueueRowOut"]
export type OperatorQueue = components["schemas"]["OperatorQueueOut"]

export type OperatorGroupId = 0 | 1 | 2 | 3 | 4

export type OperatorKind = "done" | "work" | "break" | "ready" | "busy" | "wait"

export type GroupedRow = OperatorRow & {
  group: OperatorGroupId
  kind: OperatorKind
  statusText: string
  timeText: string
  number: number | null
}
