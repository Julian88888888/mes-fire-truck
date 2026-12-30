import { useRef, useState } from "react"
import { useQuery } from "@tanstack/react-query"
import type { ColumnDef } from "@tanstack/react-table"
import { Plus, Search } from "lucide-react"
import { useSearchParams } from "react-router-dom"

import { apiJson, authHeaders } from "@/api/client"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { DataTable } from "@/components/ui/data-table"
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group"
import { Skeleton } from "@/components/ui/skeleton"
import { FilterChip, Meter, TintBadge } from "@/components/visuals"
import type { PageProps } from "@/types"

import { PageHeading } from "./heading"
import { shortDay } from "./project-chart"
import { ProjectDetail } from "./project-detail"
import { ProjectDialog } from "./project-dialogs"
import { dueState, readyLabel, type Project } from "./project-state"

const columns: ColumnDef<Project>[] = [
  {
    header: "Назва",
    cell: ({ row }) => <span className="font-medium">{row.original.name}</span>,
  },
  {
    header: "Закрито нарядів",
    cell: ({ row: { original } }) => (
      <div className="grid min-w-28 gap-1">
        <span className="tabular-nums">
          {original.orders_done} з {original.orders_total}
        </span>
        <Meter
          tint="green"
          value={original.orders_total ? (100 * original.orders_done) / original.orders_total : 0}
        />
      </div>
    ),
  },
  {
    header: "Буде готово",
    cell: ({ row }) => <span className="tabular-nums">{readyLabel(row.original)}</span>,
  },
  {
    header: "Строк",
    cell: ({ row }) => (
      <span className="tabular-nums">
        {row.original.due_on
          ? `${shortDay(row.original.due_on)}.${row.original.due_on.slice(0, 4)}`
          : "—"}
      </span>
    ),
  },
  {
    header: "Стан",
    cell: ({ row }) => {
      const { tint, text } = dueState(row.original)
      return <TintBadge tint={tint}>{text}</TintBadge>
    },
  },
]

export function ProjectsPage({ token, page }: PageProps) {
  const [searchParams, setSearchParams] = useSearchParams()
  const [status, setStatus] = useState<Project["status"]>("active")
  const [query, setQuery] = useState("")
  const [adding, setAdding] = useState(false)
  const detailRef = useRef<HTMLDivElement>(null)
  const canEdit = page.routes?.includes("projects.update") ?? false
  const canDelete = page.routes?.includes("projects.delete") ?? false

  const projectsQuery = useQuery({
    queryKey: ["projects"],
    refetchInterval: 60_000,
    queryFn: () => apiJson<Project[]>("/api/projects", { headers: authHeaders(token) }),
  })
  const all = projectsQuery.data ?? []
  const needle = query.trim().toLocaleLowerCase("uk-UA")
  const rows = all.filter(
    (project) =>
      project.status === status && project.name.toLocaleLowerCase("uk-UA").includes(needle),
  )
  const pickedId = Number(searchParams.get("id"))
  const selected = all.find((project) => project.id === pickedId) ?? rows[0]
  const count = (value: Project["status"]) =>
    all.filter((project) => project.status === value).length

  const select = (id: number | null) =>
    setSearchParams(id === null ? {} : { id: String(id) }, { replace: true })

  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-4 px-4 py-4 sm:px-6">
      <PageHeading title={page.title}>
        {canEdit ? (
          <Button type="button" onClick={() => setAdding(true)}>
            <Plus aria-hidden="true" />
            Новий проєкт
          </Button>
        ) : null}
      </PageHeading>
      {projectsQuery.isPending ? (
        <Skeleton className="h-64 rounded-xl" />
      ) : projectsQuery.isLoadingError ? (
        <p role="alert" className="text-destructive text-sm">
          {projectsQuery.error.message}
        </p>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-3">
            <InputGroup className="bg-card w-full max-w-xs">
              <InputGroupAddon>
                <Search aria-hidden="true" />
              </InputGroupAddon>
              <InputGroupInput
                placeholder="Назва проєкту"
                aria-label="Пошук проєкту"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
              />
            </InputGroup>
            <FilterChip
              pressed={status === "active"}
              count={count("active")}
              onClick={() => setStatus("active")}
            >
              Активні
            </FilterChip>
            <FilterChip
              pressed={status === "closed"}
              count={count("closed")}
              onClick={() => setStatus("closed")}
            >
              Закриті
            </FilterChip>
          </div>
          <Card className="rounded-xl py-0">
            <CardContent className="max-h-96 overflow-y-auto px-0">
              <DataTable
                columns={columns}
                data={rows}
                emptyMessage={needle ? "Нічого не знайдено." : "Проєктів немає."}
                isRowSelected={(row) => row.original.id === selected?.id}
                onRowClick={(row) => {
                  select(row.original.id)
                  detailRef.current?.scrollIntoView?.({ behavior: "smooth", block: "start" })
                }}
              />
            </CardContent>
          </Card>
          <div ref={detailRef} className="scroll-mt-4">
            {selected ? (
              <ProjectDetail
                key={selected.id}
                token={token}
                projectId={selected.id}
                canEdit={canEdit}
                canDelete={canDelete}
                onDeleted={() => select(null)}
              />
            ) : null}
          </div>
        </>
      )}
      {adding ? (
        <ProjectDialog
          token={token}
          project={null}
          onClose={() => setAdding(false)}
          onSaved={(saved) => {
            setAdding(false)
            setStatus("active")
            select(saved.id)
          }}
        />
      ) : null}
    </div>
  )
}
