import { Button } from "@/components/ui/button"
import type { Person } from "@/types"

export function PageHeading({
  title,
  me,
  onLogout,
}: {
  title: string
  me: Person
  onLogout: () => void
}) {
  return (
    <div className="flex items-center justify-between gap-4">
      <h1 className="font-heading text-2xl font-medium tracking-tight">{title}</h1>
      <div className="flex items-center gap-3 text-sm">
        <span>{[me.surname, me.name].filter(Boolean).join(" ")}</span>
        <Button type="button" variant="outline" onClick={onLogout}>
          Вийти
        </Button>
      </div>
    </div>
  )
}
