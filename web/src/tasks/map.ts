import type { components } from "@/api/schema"

import type { Handoff, ScrapRecord, TaskPart, TaskStep } from "./types"

type Order = components["schemas"]["OrderOut"]
type OrderStep = components["schemas"]["OrderStepOut"]

function stepStatus(status: OrderStep["status"]): TaskStep["status"] {
  if (status === "done" || status === "skipped") return 2
  if (status === "in_progress") return 1
  return 0
}

function stepNorm(step: OrderStep) {
  const planned = Number(step.planned_minutes)
  if (Number.isFinite(planned) && planned > 0) return planned
  const norm = Number(step.norm_minutes)
  return Number.isFinite(norm) ? norm : 0
}

export function orderToPart(order: Order): TaskPart {
  const steps: TaskStep[] = order.steps.map((step) => ({
    id: step.id,
    no: step.step_no,
    worker: step.assignee_name || step.operation_name,
    operation: `${step.operation_code} ${step.operation_name}`,
    operationId: step.operation_id,
    norm: stepNorm(step),
    status: stepStatus(step.status),
    accrued: step.spent_minutes,
    startedAt: step.clock_started_at ? new Date(step.clock_started_at).getTime() : 0,
    broken: step.broken,
    stopReason: step.stop_reason ?? null,
    apiStatus: step.status,
    assigneeId: step.assignee_id,
    team: (step.assignees ?? []).map((person) => ({
      id: person.id,
      name: [person.surname, person.name].filter(Boolean).join(" "),
    })),
    teamCount: (step.assignees ?? []).length,
    qtyIn: step.qty_in,
    qtyGood: step.qty_good,
    qtyScrap: step.qty_scrap,
    scrapNote: step.scrap_note,
    scrapRecorded: step.scrap_recorded ?? 0,
  }))
  const scrap: ScrapRecord[] = order.steps
    .filter((step) => (step.qty_scrap ?? step.scrap_recorded ?? 0) > 0)
    .map((step) => ({
      stepId: step.id,
      worker: step.assignee_name || step.operation_name,
      qty: step.qty_scrap ?? step.scrap_recorded ?? 0,
      why: step.scrap_note || "Інше",
    }))
  const handoffs: Handoff[] =
    order.last_handoff_step_no != null && order.last_handoff_from && order.last_handoff_to
      ? [
          {
            step: order.last_handoff_step_no - 1,
            from: order.last_handoff_from,
            to: order.last_handoff_to,
          },
        ]
      : []
  return {
    id: String(order.id),
    orderId: order.id,
    name: `${order.part_code} ${order.part_name}`,
    qty: order.quantity,
    qtyCurrent: order.qty_finished ?? order.qty_current,
    project: order.project,
    material: order.material,
    hot: order.hot,
    launched: order.status !== "draft",
    status: order.status,
    scrap,
    steps,
    handoffs,
    dispatchNote: order.dispatch_note ?? "",
    peopleChain: order.people_chain ?? [],
    number: order.number,
    batchKind: order.batch_kind ?? null,
    family: order.family ?? null,
  }
}
