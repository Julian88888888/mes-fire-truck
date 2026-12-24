import { Button } from "@/components/ui/button"
import type { PageProps } from "@/types"

export function EmptyPage({ page, onLogout }: PageProps) {
  return (
    <main className="mx-auto flex min-h-svh max-w-md flex-col justify-center gap-4 px-6 py-16">
      <h1 className="font-heading text-[18px] font-medium tracking-tight">{page.title}</h1>
      <Button type="button" variant="outline" onClick={onLogout}>
        Вийти
      </Button>
    </main>
  )
}
