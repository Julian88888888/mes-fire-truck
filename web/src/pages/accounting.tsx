import { useMemo, useState } from "react"
import { useQuery } from "@tanstack/react-query"
import { type ColumnDef } from "@tanstack/react-table"
import { useSearchParams } from "react-router-dom"

import { apiJson, authHeaders } from "@/api/client"
import type { components } from "@/api/schema"
import { Badge } from "@/components/ui/badge"
import { Card, CardContent } from "@/components/ui/card"
import { DataTable } from "@/components/ui/data-table"
import { Input } from "@/components/ui/input"
import {
  Pagination,
  PaginationContent,
  PaginationItem,
  PaginationNext,
  PaginationPrevious,
} from "@/components/ui/pagination"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Skeleton } from "@/components/ui/skeleton"
import type { PageProps } from "@/types"

import { PageHeading } from "./heading"
import { ChainLegend, OrderChain } from "./order-chain"
import { formatOrderSpan, formatWhen } from "./order-time"

type Order = components["schemas"]["OrderOut"]
type OrderList = components["schemas"]["OrderListOut"]
type LoadRow = components["schemas"]["ExecutorLoadOut"]

const PAGE_SIZE = 50

const orderStatusLabel = {
  draft: "Не запущено",
  in_progress: "У роботі",
  paused: "Призупинено",
  done: "Закрито",
  cancelled: "Скасовано",
} as const

function personName(row: { surname: string; name: string }) {
  return [row.surname, row.name].filter(Boolean).join(" ")
}

export function AccountingPage({ token, page }: PageProps) {
  const [searchParams] = useSearchParams()
  const statusFromUrl = searchParams.get("status")
  const statusFromQuery =
    statusFromUrl === "in_progress" ||
    statusFromUrl === "paused" ||
    statusFromUrl === "done" ||
    statusFromUrl === "cancelled"
      ? statusFromUrl
      : "all"
  const [statusFilter, setStatusFilter] = useState(statusFromQuery)
  const [assigneeFilter, setAssigneeFilter] = useState("all")
  const [query, setQuery] = useState("")
  const [pageIndex, setPageIndex] = useState(0)
  const [statusQuerySeen, setStatusQuerySeen] = useState(statusFromQuery)
  if (statusFromQuery !== statusQuerySeen) {
    setStatusQuerySeen(statusFromQuery)
    setStatusFilter(statusFromQuery)
    setPageIndex(0)
  }

  const ordersQuery = useQuery({
    queryKey: ["accounting", statusFilter, assigneeFilter, query, pageIndex],
    queryFn: () => {
      const params = new URLSearchParams({
        status: statusFilter,
        q: query,
        limit: String(PAGE_SIZE),
        offset: String(pageIndex * PAGE_SIZE),
      })
      if (assigneeFilter !== "all") params.set("assignee_id", assigneeFilter)
      return apiJson<OrderList>(`/api/orders?${params}`, { headers: authHeaders(token) })
    },
  })

  const loadQuery = useQuery({
    queryKey: ["orders-load"],
    queryFn: () => apiJson<LoadRow[]>("/api/orders/load", { headers: authHeaders(token) }),
  })

  const rows = ordersQuery.data?.items ?? []
  const total = ordersQuery.data?.total ?? 0
  const pageCount = Math.max(1, Math.ceil(total / PAGE_SIZE))
  const from = total === 0 ? 0 : pageIndex * PAGE_SIZE + 1
  const to = Math.min(total, (pageIndex + 1) * PAGE_SIZE)

  const columns = useMemo<ColumnDef<Order>[]>(
    () => [
      { accessorKey: "number", header: "Завдання" },
      {
        id: "part",
        header: "Деталь",
        cell: ({ row }) => `${row.original.part_code} · ${row.original.part_name}`,
      },
      { accessorKey: "quantity", header: "К-сть" },
      {
        id: "qty",
        header: "Придатні / брак",
        cell: ({ row }) =>
          `${row.original.qty_finished ?? row.original.qty_current} / ${row.original.qty_scrap}`,
      },
      {
        id: "started",
        header: "Запущено",
        cell: ({ row }) => formatWhen(row.original.created_at),
      },
      {
        id: "span",
        header: "Деталь",
        cell: ({ row }) => formatOrderSpan(row.original.created_at, row.original.status, row.original.steps),
      },
      {
        id: "status",
        header: "Стан",
        cell: ({ row }) => <Badge variant="secondary">{orderStatusLabel[row.original.status]}</Badge>,
      },
    ],
    [],
  )

  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-8 px-6 py-10">
      <PageHeading title={page.title} />
      <div className="flex flex-wrap items-center gap-3">
        <Input
          className="max-w-xs"
          placeholder="Код завдання або деталь"
          value={query}
          onChange={(event) => {
            setQuery(event.target.value)
            setPageIndex(0)
          }}
          aria-label="Пошук обліку"
        />
        <Select
          value={statusFilter}
          onValueChange={(value) => {
            setStatusFilter(value)
            setPageIndex(0)
          }}
        >
          <SelectTrigger aria-label="Фільтр стану" className="w-44">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">Усі</SelectItem>
            <SelectItem value="in_progress">У роботі</SelectItem>
            <SelectItem value="paused">Призупинені</SelectItem>
            <SelectItem value="done">Закриті</SelectItem>
            <SelectItem value="cancelled">Скасовані</SelectItem>
          </SelectContent>
        </Select>
        <Select
          value={assigneeFilter}
          onValueChange={(value) => {
            setAssigneeFilter(value)
            setPageIndex(0)
          }}
        >
          <SelectTrigger aria-label="Фільтр виконавця" className="w-56">
            <SelectValue placeholder="Усі виконавці" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">Усі виконавці</SelectItem>
            {(loadQuery.data ?? []).map((row) => (
              <SelectItem key={row.id} value={String(row.id)}>
                {personName(row)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <p className="text-sm text-muted-foreground">
          {total === 0 ? "Нічого не знайдено" : `Показано ${from}–${to} з ${total}`}
        </p>
      </div>
      <ChainLegend />
      <Card className="py-0">
        <CardContent className="px-0">
          {ordersQuery.isLoading ? (
            <div className="grid gap-3 p-4">
              <Skeleton className="h-8 w-full" />
              <Skeleton className="h-8 w-full" />
            </div>
          ) : ordersQuery.isError ? (
            <p className="p-4 text-sm text-destructive">
              {ordersQuery.error.message || "Не вдалося завантажити облік."}
            </p>
          ) : (
            <DataTable
              columns={columns}
              data={rows}
              emptyMessage="Записів немає."
              renderAfterRow={(row) => (
                <div className="grid gap-2">
                  <p className="text-sm font-medium">Ланцюжок</p>
                  <div className="w-0 min-w-full">
                    <OrderChain steps={row.original.steps} />
                  </div>
                </div>
              )}
            />
          )}
        </CardContent>
      </Card>
      {total > PAGE_SIZE ? (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-sm text-muted-foreground">
            Сторінка {pageIndex + 1} з {pageCount}
          </p>
          <Pagination className="mx-0 w-auto justify-end">
            <PaginationContent>
              <PaginationItem>
                <PaginationPrevious
                  href="#"
                  text="Назад"
                  aria-disabled={pageIndex === 0}
                  className={pageIndex === 0 ? "pointer-events-none opacity-50" : undefined}
                  onClick={(event) => {
                    event.preventDefault()
                    if (pageIndex > 0) setPageIndex((current) => current - 1)
                  }}
                />
              </PaginationItem>
              <PaginationItem>
                <PaginationNext
                  href="#"
                  text="Далі"
                  aria-disabled={pageIndex + 1 >= pageCount}
                  className={
                    pageIndex + 1 >= pageCount ? "pointer-events-none opacity-50" : undefined
                  }
                  onClick={(event) => {
                    event.preventDefault()
                    if (pageIndex + 1 < pageCount) setPageIndex((current) => current + 1)
                  }}
                />
              </PaginationItem>
            </PaginationContent>
          </Pagination>
        </div>
      ) : null}
    </div>
  )
}
