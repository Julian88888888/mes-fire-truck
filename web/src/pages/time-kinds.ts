import type { Tint } from "@/components/tint"

type KindKey = "work_minutes" | "queue_minutes" | "idle_minutes" | "break_minutes"
export type TimeParts = Partial<Record<KindKey, number>>

/** Види часу й кольори, однакові в усіх смугах. */
export const timeKinds: { key: KindKey; label: string; tint: Tint }[] = [
  { key: "work_minutes", label: "Робота", tint: "blue" },
  { key: "queue_minutes", label: "Черга", tint: "amber" },
  { key: "idle_minutes", label: "Простій", tint: "red" },
  { key: "break_minutes", label: "Перерви", tint: "gray" },
]

export const shownKinds = (total: TimeParts) => timeKinds.filter(({ key }) => (total[key] ?? 0) > 0)
