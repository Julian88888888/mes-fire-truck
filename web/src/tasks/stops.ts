import type { components } from "@/api/schema"

/** Чому стоїть операція: зупинки, які записує людина, і причини з табеля. */
const idleLabels: Record<string, string> = {
  breakdown: "Поломка",
  no_material: "Немає матеріалу",
  no_tool: "Немає інструмента",
  drawing: "Питання до креслення",
  other: "Інше",
  unknown: "Зупинка без причини",
  pause: "Наряд на паузі",
  urgent: "Термінова деталь",
  away: "Людини немає",
  extra_draft: "Додатковий час не погоджено",
}

export const idleLabel = (reason: string | null | undefined) =>
  (reason && idleLabels[reason]) || "Простій"

export type StopReason = components["schemas"]["StepStopIn"]["reason"]
export const stopReasons: StopReason[] = ["breakdown", "no_material", "no_tool", "drawing"]

/** Причини, які записує механік або майстер уже після зупинки. */
export type FixReason = components["schemas"]["StopReasonIn"]["reason"]
export const fixReasons: FixReason[] = ["breakdown", "no_material", "no_tool", "drawing", "other"]
