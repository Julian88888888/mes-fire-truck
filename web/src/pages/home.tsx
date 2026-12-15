import { Link } from "react-router-dom"

import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import type { PageProps } from "@/types"

import { PageHeading } from "./heading"

type Block = { title: string; to?: string }

const blocks: Record<string, Block[]> = {
  admin: [
    { title: "Люди", to: "/people" },
    { title: "Операції", to: "/operations" },
    { title: "Призначення", to: "/assignments" },
    { title: "Верстати" },
    { title: "Деталі" },
  ],
  manager: [
    { title: "Люди", to: "/people" },
    { title: "Операції", to: "/operations" },
    { title: "Призначення", to: "/assignments" },
    { title: "Звіти" },
    { title: "Контроль виконання" },
  ],
  technologist: [{ title: "Техпроцеси" }, { title: "Маршрути деталей" }],
}

export function HomePage({ me, page, onLogout }: PageProps) {
  return (
    <main className="mx-auto flex max-w-6xl flex-col gap-8 px-6 py-10">
      <PageHeading title={page.title} me={me} onLogout={onLogout} />
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {(blocks[page.id] ?? []).map((block) =>
          block.to ? (
            <Link key={block.title} to={block.to} className="block h-full">
              <Card className="h-full">
                <CardHeader>
                  <CardTitle>{block.title}</CardTitle>
                </CardHeader>
              </Card>
            </Link>
          ) : (
            <Card key={block.title}>
              <CardHeader>
                <CardTitle>{block.title}</CardTitle>
              </CardHeader>
              <CardContent>
                <p className="text-sm text-muted-foreground">Ще не підключено.</p>
              </CardContent>
            </Card>
          ),
        )}
      </div>
    </main>
  )
}
