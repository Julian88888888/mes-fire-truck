import { Link } from "react-router-dom"

import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import type { PageProps } from "@/types"

import { PageHeading } from "./heading"

type Block = { title: string; to?: string }

const blocks: Record<string, Block[]> = {
  admin: [
    { title: "Люди", to: "/people" },
    { title: "Професії", to: "/professions" },
    { title: "Дільниці", to: "/sections" },
    { title: "Операції", to: "/operations" },
    { title: "Виконавці", to: "/assignments" },
    { title: "Деталі", to: "/parts" },
    { title: "Завдання", to: "/orders" },
    { title: "Проєкти", to: "/projects" },
    { title: "Оператор", to: "/operator" },
    { title: "Облік", to: "/accounting" },
    { title: "Огляд", to: "/overview" },
    { title: "Імпорт", to: "/parts-import" },
    { title: "Як користуватися", to: "/guide" },
    { title: "Верстати" },
  ],
  manager: [
    { title: "Люди", to: "/people" },
    { title: "Професії", to: "/professions" },
    { title: "Дільниці", to: "/sections" },
    { title: "Операції", to: "/operations" },
    { title: "Виконавці", to: "/assignments" },
    { title: "Деталі", to: "/parts" },
    { title: "Завдання", to: "/orders" },
    { title: "Проєкти", to: "/projects" },
    { title: "Оператор", to: "/operator" },
    { title: "Облік", to: "/accounting" },
    { title: "Огляд", to: "/overview" },
    { title: "Імпорт", to: "/parts-import" },
    { title: "Як користуватися", to: "/guide" },
    { title: "Звіти" },
  ],
  technologist: [
    { title: "Деталі", to: "/parts" },
    { title: "Імпорт", to: "/parts-import" },
    { title: "Техпроцеси" },
  ],
  storekeeper: [{ title: "Матеріали" }],
}

export function HomePage({ page }: PageProps) {
  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-4 px-4 py-4 sm:px-6">
      <PageHeading title={page.title} />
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
    </div>
  )
}
