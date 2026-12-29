import { Check, TrendingDown, TrendingUp } from "lucide-react"

import { solidClass, type Tint } from "@/components/tint"
import { TintBadge } from "@/components/visuals"
import { cn } from "@/lib/utils"
import { duration } from "@/tasks/live"

import { shownKinds, timeKinds, type TimeParts } from "./time-kinds"

export function KindMark({ tint }: { tint: Tint }) {
  return <span aria-hidden="true" className={cn("size-3 shrink-0 rounded-sm", solidClass[tint])} />
}

/** Смуга часу. Числа мають стояти поруч текстом: для диктора вона схована. */
export function TimeBar({
  total,
  norm = 0,
  max,
}: {
  total: TimeParts
  norm?: number
  max?: number
}) {
  const kinds = shownKinds(total)
  const sum = kinds.reduce((all, { key }) => all + (total[key] ?? 0), 0)
  const scale = max ?? sum
  return (
    <span aria-hidden="true" className="relative block py-0.5">
      <span
        className={cn("grow-x flex gap-0.5 overflow-hidden rounded-full", max ? "h-2.5" : "h-4")}
        style={{ width: scale > 0 ? `${(100 * sum) / scale}%` : 0 }}
      >
        {kinds.map(({ key, label, tint }) => (
          <span
            key={key}
            title={`${label}: ${duration(total[key] ?? 0)}`}
            className={cn("min-w-1", solidClass[tint])}
            style={{ flexGrow: total[key], flexBasis: 0 }}
          />
        ))}
      </span>
      {norm > 0 && scale > 0 ? (
        <span
          title={`Норма: ${duration(norm)}`}
          className="bg-foreground absolute inset-y-0 w-0.5"
          style={{ left: `min(calc(100% - 2px), ${(100 * norm) / scale}%)` }}
        />
      ) : null}
    </span>
  )
}

export function TimeLegend() {
  return (
    <ul className="text-muted-foreground flex flex-wrap gap-x-4 gap-y-1 text-sm">
      {timeKinds
        .filter(({ key }) => key !== "break_minutes")
        .map(({ key, label, tint }) => (
          <li key={key} className="flex items-center gap-1.5">
            <KindMark tint={tint} />
            {label}
          </li>
        ))}
      <li className="flex items-center gap-1.5">
        <span aria-hidden="true" className="bg-foreground h-3.5 w-0.5" />
        Норма роботи
      </li>
    </ul>
  )
}

export function PaceBadge({ norm, work }: { norm: number; work: number }) {
  if (norm === 0) return <TintBadge tint="gray">норми немає</TintBadge>
  const over = work - norm
  if (over === 0) {
    return (
      <TintBadge tint="green" icon={Check}>
        у нормі
      </TintBadge>
    )
  }
  return over > 0 ? (
    <TintBadge tint="red" icon={TrendingUp}>
      {duration(over)} понад норму
    </TintBadge>
  ) : (
    <TintBadge tint="green" icon={TrendingDown}>
      {duration(-over)} менше норми
    </TintBadge>
  )
}
