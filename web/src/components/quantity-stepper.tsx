import { Minus, Plus } from "lucide-react"

import { Button } from "@/components/ui/button"

/** Кількість кнопками − і +: на телефоні зручніше, ніж клавіатура. */
export function QuantityStepper({
  label,
  value,
  min = 0,
  max,
  onChange,
}: {
  label: string
  value: number
  min?: number
  max: number
  onChange: (value: number) => void
}) {
  return (
    <div role="group" aria-label={label} className="flex items-center gap-2">
      <Button
        type="button"
        variant="outline"
        className="size-12 shrink-0"
        aria-label={`${label}: менше`}
        disabled={value <= min}
        onClick={() => onChange(value - 1)}
      >
        <Minus aria-hidden="true" />
      </Button>
      <output className="min-w-12 text-center text-2xl font-bold">{value}</output>
      <Button
        type="button"
        variant="outline"
        className="size-12 shrink-0"
        aria-label={`${label}: більше`}
        disabled={value >= max}
        onClick={() => onChange(value + 1)}
      >
        <Plus aria-hidden="true" />
      </Button>
    </div>
  )
}
