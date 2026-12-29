import type { components } from "@/api/schema"
import { Badge } from "@/components/ui/badge"

export type OrderFamily = components["schemas"]["OrderFamilyOut"]
export type BatchKind = "rework" | "replace"

export const batchLabel: Record<BatchKind, string> = { rework: "Переробка", replace: "Заміна" }

/** Де зараз кожна замовлена деталь: головний наряд разом із партіями після браку. */
export function FamilyNote({ family }: { family: OrderFamily }) {
  const rows: [string, number][] = [
    ["Замовлено", family.ordered],
    ["Готово", family.ready],
    ["У роботі", family.in_work],
    ["Списано", family.written_off],
  ]
  return (
    <div className="flex flex-wrap items-center gap-2 text-sm" aria-label="Підсумок із партіями">
      {rows.map(([label, value]) => (
        <Badge key={label} variant="outline" className="text-inherit">
          {label} {value}
        </Badge>
      ))}
      {family.cancelled > 0 ? <Badge variant="secondary">Скасовано {family.cancelled}</Badge> : null}
      {family.waiting > 0 ? (
        <Badge variant="destructive">Чекає рішення {family.waiting}</Badge>
      ) : null}
      {family.batches.length > 0 ? <span>Партії: {family.batches.join(", ")}</span> : null}
      {family.complete ? <span className="text-state-done-fg">Усі партії закрито</span> : null}
    </div>
  )
}
