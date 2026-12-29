import type { components } from "@/api/schema"
import { shortDate } from "@/absence"

export type Shift = components["schemas"]["ShiftOut"]

const dayText = (day: string | null) => (day ? shortDate(day) : "без дати")

/** Наряди, у яких змінюється день готовності: «Н-0012 Вал: 29.12.2026 → 30.12.2026». */
export function ShiftList({ shifts }: { shifts: Shift[] }) {
  if (shifts.length === 0) return null
  return (
    <div className="grid gap-2">
      <p className="text-sm font-medium">Зміниться дата готовності</p>
      <ul className="border-border divide-border max-h-48 divide-y overflow-y-auto rounded-lg border">
        {shifts.map((row) => (
          <li key={row.order_id} className="flex flex-wrap justify-between gap-x-3 p-2.5 text-sm">
            <span>
              {row.order_number} · {row.part_name}
            </span>
            <span className="tabular-nums">
              {dayText(row.before)} → {dayText(row.after)}
            </span>
          </li>
        ))}
      </ul>
    </div>
  )
}
