import type { ReactNode } from "react"
import { Link } from "react-router"

import { Button } from "@/components/ui/button"
import type { PageProps } from "@/types"

export function PageFrame({
  page,
  pages,
  onLogout,
  children,
}: PageProps & { children?: ReactNode }) {
  return (
    <main className="mx-auto flex max-w-5xl flex-col gap-8 px-6 py-10">
      <div className="flex items-center justify-between gap-4">
        <h1 className="font-heading text-2xl font-medium tracking-tight">{page.title}</h1>
        <Button type="button" variant="outline" onClick={onLogout}>
          Вийти
        </Button>
      </div>
      {pages.length > 1 ? (
        <nav className="flex gap-4">
          {pages.map((item) => (
            <Button key={item.id} variant="link" asChild>
              <Link to={item.path}>{item.title}</Link>
            </Button>
          ))}
        </nav>
      ) : null}
      {children}
    </main>
  )
}
