import { Button } from "@/components/ui/button"
import type { Person } from "@/types"

export function MissingPage({ person, onLogout }: { person: Person; onLogout: () => void }) {
  return (
    <main className="mx-auto flex min-h-svh max-w-md flex-col justify-center gap-4 px-6 py-16">
      <h1 className="font-heading text-[18px] font-medium tracking-tight">
        {[person.surname, person.name].filter(Boolean).join(" ")}
      </h1>
      <p className="text-sm text-muted-foreground">Для цієї ролі сторінки ще немає.</p>
      <Button type="button" variant="outline" onClick={onLogout}>
        Вийти
      </Button>
    </main>
  )
}
