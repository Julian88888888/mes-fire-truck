import { useEffect, useMemo, useState } from "react"
import { useQuery } from "@tanstack/react-query"
import { type ColumnDef } from "@tanstack/react-table"
import { useSearchParams } from "react-router-dom"

import { apiJson, authHeaders } from "@/api/client"
import type { components } from "@/api/schema"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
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
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet"
import { Skeleton } from "@/components/ui/skeleton"
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { cn } from "@/lib/utils"
import { useLiveOrders } from "@/tasks/live"
import { idleLabel } from "@/tasks/stops"
import type { PageProps } from "@/types"

import {
  aggregateParts,
  aggregatePeople,
  aggregateProjects,
  attentionItems,
  currentStep,
  groupOpenByReadiness,
  isOpen,
  openPercent,
  openPercentExact,
  orderPercent,
  orderStatusLabel,
  ordersWord,
  remainingGood,
  type Order,
  type PartAgg,
  type PersonAgg,
  type ProjectAgg,
  type ReadinessBucket,
} from "./accounting-stats"
import { TimeReport } from "./accounting-time"
import { chartBarHeight, dominantCount, formatChartPercent } from "./chart-format"
import { PageHeading } from "./heading"
import { ChainLegend, OrderChain } from "./order-chain"
import { batchLabel, FamilyNote } from "./order-family"
import { OrderTimeStrip } from "./order-time-strip"
import { formatOrderSpan, formatWhen, minutesBetween, stepWorkMinutes, stepWorkPace } from "./order-time"

type OrderList = components["schemas"]["OrderListOut"]
type LoadRow = components["schemas"]["ExecutorLoadOut"]
type HistoryRow = components["schemas"]["AccountingHistoryOut"]
type TabId = "sum" | "time" | "orders" | "parts" | "people" | "projects" | "history"
type Panel =
  | { kind: "order"; number: string }
  | { kind: "part"; code: string; name: string }
  | { kind: "person"; name: string }
  | { kind: "project"; name: string }
  | { kind: "none" }
  | null

const rowButtonClass =
  "h-auto w-full justify-start whitespace-normal rounded-md px-2 py-1.5 text-left text-sm font-normal"

type ChartPick =
  | { kind: "bucket"; key: ReadinessBucket["key"] }
  | { kind: "project"; name: string }
  | { kind: "status"; status: "open" | "done" | "cancelled" }
  | null

const chartGroupClass = [
  "bg-chart-group-0",
  "bg-chart-group-1",
  "bg-chart-group-2",
  "bg-chart-group-3",
  "bg-chart-group-4",
  "bg-chart-group-5",
] as const

const PAGE_SIZE = 50
const ALL_LIMIT = 200

function personName(row: { surname: string; name: string }) {
  return [row.surname, row.name].filter(Boolean).join(" ")
}

async function fetchAllOrders(token: string) {
  const items: Order[] = []
  let offset = 0
  let total = 0
  do {
    const params = new URLSearchParams({
      status: "all",
      limit: String(ALL_LIMIT),
      offset: String(offset),
    })
    const page = await apiJson<OrderList>(`/api/orders?${params}`, { headers: authHeaders(token) })
    items.push(...page.items)
    total = page.total
    offset += ALL_LIMIT
    if (page.items.length === 0) break
  } while (offset < total)
  return items
}

function ProgressBar({ value, label }: { value: number; label: string }) {
  const width = Math.max(0, Math.min(100, value))
  return (
    <div className="h-2.5 overflow-hidden rounded-[5px] bg-chart-empty" role="img" aria-label={label}>
      {width > 0 ? (
        <div className="h-full rounded-[5px] bg-chart-fill" style={{ width: `${Math.max(width, 0)}%`, minWidth: 3 }} />
      ) : null}
    </div>
  )
}

function OrderPickList({
  title,
  orders,
  onPick,
}: {
  title: string
  orders: Order[]
  onPick: (number: string) => void
}) {
  return (
    <div className="mt-3 grid gap-1" aria-label={title}>
      <p className="text-sm font-medium">{title}</p>
      {orders.length === 0 ? (
        <p className="text-sm text-muted-foreground">Нарядів немає.</p>
      ) : (
        orders.map((order) => (
          <Button
            key={order.id}
            type="button"
            variant="ghost"
            className={rowButtonClass}
            onClick={() => onPick(order.number)}
          >
            <span>
              {order.number} · {order.part_code} · {order.part_name}
              <span className="text-muted-foreground block">
                {orderStatusLabel[order.status]} · {formatChartPercent(orderPercent(order))}
              </span>
            </span>
          </Button>
        ))
      )}
    </div>
  )
}

function Meta({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <p className="text-muted-foreground text-xs">{label}</p>
      <p>{value}</p>
    </div>
  )
}

function OrderDetail({ token, order, now }: { token: string; order: Order; now: number }) {
  const current = currentStep(order)
  const ahead = order.steps.filter(
    (step) => step.status !== "done" && step.status !== "skipped" && step.step_no !== current?.step_no,
  )
  return (
    <Card>
      <CardHeader>
        <CardTitle>
          {order.number} · {order.part_code} · {order.part_name}
        </CardTitle>
        <CardDescription className="flex flex-wrap items-center gap-2">
          <span>{orderStatusLabel[order.status]}</span>
          {order.batch_kind ? <Badge variant="secondary">{batchLabel[order.batch_kind]}</Badge> : null}
          {order.hot ? <Badge variant="destructive">терміново</Badge> : null}
        </CardDescription>
      </CardHeader>
      <CardContent className="grid gap-4">
        {order.family ? <FamilyNote family={order.family} /> : null}
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Meta label="Готовність" value={`${orderPercent(order)}% · ${order.steps.filter((step) => step.status === "done" || step.status === "skipped").length} з ${order.steps.length} операцій`} />
          <Meta label="Календар наряду" value={formatOrderSpan(order.created_at, order.status, order.steps, now)} />
          <Meta label="Придатні / брак" value={`${remainingGood(order)} / ${order.qty_scrap}`} />
          <Meta label="Кількість" value={`${order.quantity} шт`} />
          <Meta label="Залишок після браку" value={`${Math.max(0, order.quantity - order.qty_scrap)} шт`} />
          <Meta label="Проєкт" value={order.project || "—"} />
          <Meta label="Матеріал" value={order.material || "—"} />
          <Meta label="Зараз" value={current ? `${current.assignee_name ?? "без виконавця"} · ${current.operation_name}` : order.status === "done" ? "маршрут закрито" : "—"} />
          <Meta
            label="Попереду"
            value={
              ahead.length
                ? ahead.map((step) => `${step.assignee_name ?? "без виконавця"} · операція ${step.step_no}`).join(", ")
                : "операцій більше немає"
            }
          />
        </div>
        <OrderTimeStrip token={token} orderId={order.id} />
        <ChainLegend />
        <OrderChain steps={order.steps} now={now} />
        <div className="grid gap-2">
          {order.steps.map((step, index) => {
            const prev = order.steps[index - 1]
            const wait =
              prev?.finished_at && step.started_at
                ? minutesBetween(prev.finished_at, step.started_at)
                : prev?.finished_at && !step.started_at
                  ? minutesBetween(prev.finished_at, new Date(now).toISOString())
                  : null
            const pace = stepWorkPace(step, step.planned_minutes, now)
            return (
              <div key={step.id} className="grid gap-2">
                {prev?.status === "done" ? (
                  <p className="text-muted-foreground text-sm">
                    Між операціями {wait == null ? "—" : `${wait} хв за календарем`} · {prev.assignee_name ?? "—"} передав →{" "}
                    {step.assignee_name ?? "ще без виконавця"}
                    {step.started_at ? " взяв" : " ще не взяв"}
                  </p>
                ) : null}
                <div className="border px-3 py-2 text-sm">
                  <p className="font-medium">
                    Операція {step.step_no} · {step.operation_code} {step.operation_name} · {step.assignee_name ?? "—"}
                  </p>
                  <p className="text-muted-foreground">
                    План {step.planned_minutes ?? "—"} хв · факт {stepWorkMinutes(step, now)} хв
                    {(step.qty_scrap ?? 0) > 0 ? ` · брак ${step.qty_scrap}` : ""}
                    {step.broken ? ` · ${idleLabel(step.stop_reason).toLocaleLowerCase("uk-UA")}` : ""}
                    {step.status === "assigned" ? " · призначено, ще не взято" : ""}
                    {pace === "on_time" ? " · у нормі" : ""}
                    {pace === "late" ? " · довше норми" : ""}
                  </p>
                  {(step.qty_scrap ?? 0) > 0 ? (
                    <p className="text-muted-foreground">{step.scrap_note || "причина не вказана"}</p>
                  ) : null}
                </div>
              </div>
            )
          })}
        </div>
      </CardContent>
    </Card>
  )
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
  const [tab, setTab] = useState<TabId>(statusFromQuery === "all" ? "sum" : "orders")
  const [statusFilter, setStatusFilter] = useState(statusFromQuery)
  const [assigneeFilter, setAssigneeFilter] = useState("all")
  const [query, setQuery] = useState("")
  const [pageIndex, setPageIndex] = useState(0)
  const [statusQuerySeen, setStatusQuerySeen] = useState(statusFromQuery)
  const [selectedOrder, setSelectedOrder] = useState<string | null>(null)
  const [selectedPart, setSelectedPart] = useState<string | null>(null)
  const [selectedPerson, setSelectedPerson] = useState<string | null>(null)
  const [selectedProject, setSelectedProject] = useState<string | null>(null)
  const [panel, setPanel] = useState<Panel>(null)
  const [chartPick, setChartPick] = useState<ChartPick>(null)
  const [tick, setTick] = useState(() => Date.now())
  if (statusFromQuery !== statusQuerySeen) {
    setStatusQuerySeen(statusFromQuery)
    setStatusFilter(statusFromQuery)
    setPageIndex(0)
    if (statusFromQuery !== "all") setTab("orders")
  }

  const allOrdersQuery = useQuery({
    queryKey: ["accounting-all"],
    // На сервері лічильник стає на перерву, тож відкрита сторінка має про це дізнатися.
    refetchInterval: 60_000,
    refetchOnWindowFocus: true,
    queryFn: () => fetchAllOrders(token),
  })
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
  const historyQuery = useQuery({
    queryKey: ["accounting-history"],
    queryFn: () => apiJson<HistoryRow[]>("/api/accounting/history", { headers: authHeaders(token) }),
  })

  const allOrders = useMemo(() => allOrdersQuery.data ?? [], [allOrdersQuery.data])
  const now = Math.max(tick, allOrdersQuery.dataUpdatedAt)
  useEffect(() => {
    const timer = window.setInterval(() => {
      if (allOrders.some(isOpen)) {
        setTick(Date.now())
      }
    }, 15000)
    return () => window.clearInterval(timer)
  }, [allOrders])
  const rows = ordersQuery.data?.items ?? []
  const total = ordersQuery.data?.total ?? 0
  const pageCount = Math.max(1, Math.ceil(total / PAGE_SIZE))
  const from = total === 0 ? 0 : pageIndex * PAGE_SIZE + 1
  const to = Math.min(total, (pageIndex + 1) * PAGE_SIZE)
  const parts = useMemo(() => aggregateParts(allOrders), [allOrders])
  const people = useMemo(() => aggregatePeople(allOrders, now), [allOrders, now])
  const projects = useMemo(() => aggregateProjects(allOrders), [allOrders])
  const openOrders = allOrders.filter(isOpen).sort((left, right) => orderPercent(right) - orderPercent(left))
  const live = useLiveOrders(token).data
  const attention = attentionItems(allOrders, now, live)
  const selectedOrderRow =
    allOrders.find((order) => order.number === selectedOrder) ??
    rows.find((order) => order.number === selectedOrder) ??
    null
  const selectedPartRow =
    parts.find((part) => part.code === selectedPart) ??
    (panel?.kind === "part"
      ? {
          code: panel.code,
          name: panel.name,
          orders: [],
          qty: 0,
          scrap: 0,
          good: 0,
          done: 0,
          doing: 0,
          cancelled: 0,
        }
      : null)
  const selectedPersonRow =
    people.find((person) => person.name === selectedPerson) ??
    (panel?.kind === "person"
      ? { name: panel.name, closed: 0, doing: 0, assigned: 0, ahead: 0, scrap: 0, work: 0, steps: [] }
      : null)
  const selectedProjectRow = projects.find((project) => project.name === selectedProject) ?? null
  const readinessBuckets = useMemo(() => groupOpenByReadiness(allOrders), [allOrders])
  const dominantOpen = dominantCount(readinessBuckets.map((bucket) => bucket.orders.length))
  const dominantBucket = readinessBuckets.find((bucket) => bucket.orders.length === dominantOpen) ?? null
  const panelOpen = panel != null
  const pickedOrders =
    chartPick?.kind === "bucket"
      ? (readinessBuckets.find((bucket) => bucket.key === chartPick.key)?.orders ?? [])
      : chartPick?.kind === "project"
        ? (projects.find((project) => project.name === chartPick.name)?.orders ?? [])
        : chartPick?.kind === "status"
          ? allOrders.filter((order) =>
              chartPick.status === "open"
                ? isOpen(order)
                : chartPick.status === "done"
                  ? order.status === "done"
                  : order.status === "cancelled",
            )
          : []
  const pickedTitle =
    chartPick?.kind === "bucket"
      ? `Наряди готовності ${readinessBuckets.find((bucket) => bucket.key === chartPick.key)?.label ?? ""}`
      : chartPick?.kind === "project"
        ? "Наряди проєкту"
        : chartPick?.kind === "status"
          ? chartPick.status === "open"
            ? "Наряди в роботі"
            : chartPick.status === "done"
              ? "Закриті наряди"
              : "Скасовані наряди"
          : ""

  function openOrder(number: string) {
    setSelectedOrder(number)
    setPanel({ kind: "order", number })
  }

  function openPart(code: string, name = "") {
    setSelectedPart(code)
    setPanel({ kind: "part", code, name: name || code })
  }

  function openPerson(name: string) {
    setSelectedPerson(name)
    setPanel({ kind: "person", name })
  }

  function openProject(name: string) {
    setSelectedProject(name)
    setPanel({ kind: "project", name })
  }

  const orderColumns = useMemo<ColumnDef<Order>[]>(
    () => [
      { accessorKey: "number", header: "Завдання" },
      {
        id: "part",
        header: "Деталь",
        cell: ({ row }) => `${row.original.part_code} · ${row.original.part_name}`,
      },
      { accessorKey: "project", header: "Проєкт" },
      { accessorKey: "quantity", header: "К-сть" },
      {
        id: "qty",
        header: "Придатні / брак",
        cell: ({ row }) => `${remainingGood(row.original)} / ${row.original.qty_scrap}`,
      },
      {
        id: "ready",
        header: "Готовність",
        cell: ({ row }) => `${orderPercent(row.original)}%`,
      },
      {
        id: "started",
        header: "Запущено",
        cell: ({ row }) => formatWhen(row.original.created_at),
      },
      {
        id: "status",
        header: "Стан",
        cell: ({ row }) => <Badge variant="secondary">{orderStatusLabel[row.original.status]}</Badge>,
      },
    ],
    [],
  )
  const partColumns = useMemo<ColumnDef<PartAgg>[]>(
    () => [
      { id: "part", header: "Деталь", cell: ({ row }) => `${row.original.code} · ${row.original.name}` },
      { id: "orders", header: "Наряди", cell: ({ row }) => row.original.orders.length },
      { accessorKey: "done", header: "Закрито" },
      { accessorKey: "doing", header: "Робиться" },
      { accessorKey: "cancelled", header: "Скасовано" },
      { accessorKey: "qty", header: "К-сть" },
      { accessorKey: "good", header: "Придатні" },
      { accessorKey: "scrap", header: "Брак" },
      {
        id: "ready",
        header: "Готовність відкритих",
        cell: ({ row }) => {
          const value = openPercent(row.original.orders)
          return value == null ? "—" : `${value}%`
        },
      },
    ],
    [],
  )
  const personColumns = useMemo<ColumnDef<PersonAgg>[]>(
    () => [
      { accessorKey: "name", header: "Виконавець" },
      { accessorKey: "closed", header: "Закрив операцій" },
      { accessorKey: "doing", header: "Робить" },
      { accessorKey: "assigned", header: "Призначено" },
      { accessorKey: "ahead", header: "Далі в черзі" },
      { accessorKey: "scrap", header: "Брак, шт" },
      { accessorKey: "work", header: "Робота, хв" },
    ],
    [],
  )
  const projectColumns = useMemo<ColumnDef<ProjectAgg>[]>(
    () => [
      { accessorKey: "name", header: "Проєкт" },
      { id: "orders", header: "Наряди", cell: ({ row }) => row.original.orders.length },
      { accessorKey: "done", header: "Закрито" },
      { accessorKey: "doing", header: "Робиться" },
      { accessorKey: "cancelled", header: "Скасовано" },
      { accessorKey: "qty", header: "К-сть" },
      { accessorKey: "scrap", header: "Брак" },
      {
        id: "ready",
        header: "Готовність відкритих",
        cell: ({ row }) => {
          const value = openPercent(row.original.orders)
          return value == null ? "—" : `${value}%`
        },
      },
    ],
    [],
  )

  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-4 px-4 py-4 sm:px-6">
      <PageHeading title={page.title} />
      <Tabs
        value={tab}
        onValueChange={(value) => {
          setTab(value as TabId)
          setPanel(null)
          setChartPick(null)
        }}
      >
        <TabsList className="flex h-auto w-full flex-wrap justify-start">
          <TabsTrigger value="sum">Зведення</TabsTrigger>
          <TabsTrigger value="orders">Наряди</TabsTrigger>
          <TabsTrigger value="parts">Деталі</TabsTrigger>
          <TabsTrigger value="people">Виконавці</TabsTrigger>
          <TabsTrigger value="projects">Проєкти</TabsTrigger>
          <TabsTrigger value="time">Час</TabsTrigger>
          <TabsTrigger value="history">Історія</TabsTrigger>
        </TabsList>
      </Tabs>

      {allOrdersQuery.isLoading ? (
        <div className="grid gap-3">
          <Skeleton className="h-8 w-full" />
          <Skeleton className="h-24 w-full" />
        </div>
      ) : allOrdersQuery.isError ? (
        <p className="text-destructive text-sm">{allOrdersQuery.error.message || "Не вдалося завантажити облік."}</p>
      ) : null}

      {tab === "time" ? <TimeReport token={token} /> : null}

      {tab === "sum" ? (
        <div className="grid gap-2 min-[481px]:grid-cols-[repeat(auto-fit,minmax(300px,1fr))]">
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4 min-[481px]:col-span-full">
            <Card size="sm" className="hover:bg-chart-hover">
              <CardHeader>
                <CardTitle className="text-muted-foreground">Готовність відкритих</CardTitle>
              </CardHeader>
              <CardContent className="text-2xl font-medium tabular-nums">
                {openPercentExact(allOrders) == null ? "—" : formatChartPercent(openPercentExact(allOrders) as number)}
              </CardContent>
            </Card>
            <Card size="sm" className="hover:bg-chart-hover">
              <CardHeader>
                <CardTitle className="text-muted-foreground">У роботі</CardTitle>
              </CardHeader>
              <CardContent className="text-2xl font-medium tabular-nums">{allOrders.filter(isOpen).length}</CardContent>
            </Card>
            <Card size="sm" className="hover:bg-chart-hover">
              <CardHeader>
                <CardTitle className="text-muted-foreground">Закрито</CardTitle>
              </CardHeader>
              <CardContent className="text-2xl font-medium tabular-nums">
                {allOrders.filter((order) => order.status === "done").length}
              </CardContent>
            </Card>
            <Card size="sm" className="hover:bg-chart-hover">
              <CardHeader>
                <CardTitle className="text-muted-foreground">Брак, шт</CardTitle>
              </CardHeader>
              <CardContent className="text-2xl font-medium tabular-nums">
                {allOrders.reduce((sum, order) => sum + order.qty_scrap, 0)}
              </CardContent>
            </Card>
          </div>
          <Card size="sm" className="chart-card">
            <CardHeader>
              <CardTitle>Стан нарядів</CardTitle>
              <CardDescription>Скільки нарядів у роботі, закрито і скасовано.</CardDescription>
            </CardHeader>
            <CardContent>
              {allOrders.length === 0 ? (
                <p className="text-sm">Даних немає</p>
              ) : (
                <div className="grid grid-cols-3 gap-2">
                  {(
                    [
                      ["open", "У роботі", allOrders.filter(isOpen).length, "bg-chart-fill"],
                      ["done", "Закрито", allOrders.filter((order) => order.status === "done").length, "bg-chart-done"],
                      [
                        "cancelled",
                        "Скасовано",
                        allOrders.filter((order) => order.status === "cancelled").length,
                        "bg-chart-cancel",
                      ],
                    ] as const
                  ).map(([status, label, count, tone]) => (
                    <Button
                      key={status}
                      type="button"
                      variant="ghost"
                      aria-pressed={chartPick?.kind === "status" && chartPick.status === status}
                      aria-label={`${label}: ${count}`}
                      className="h-auto flex-col items-start rounded-md px-2 py-1 text-left font-normal"
                      onClick={() =>
                        setChartPick((current) =>
                          current?.kind === "status" && current.status === status ? null : { kind: "status", status },
                        )
                      }
                    >
                      <span className="text-2xl font-semibold tabular-nums text-foreground">{count}</span>
                      <span className="text-sm font-normal">
                        <span className={cn("mr-1.5 inline-block size-2 rounded-[2px]", tone)} aria-hidden="true" />
                        {label}
                      </span>
                    </Button>
                  ))}
                </div>
              )}
              {chartPick?.kind === "status" ? (
                <OrderPickList title={pickedTitle} orders={pickedOrders} onPick={openOrder} />
              ) : null}
            </CardContent>
          </Card>
          <Card size="sm">
            <CardHeader>
              <CardTitle>Потребує уваги</CardTitle>
            </CardHeader>
            <CardContent className="grid gap-2">
              {attention.length === 0 ? (
                <p className="text-muted-foreground text-sm">Немає нарядів, що потребують уваги.</p>
              ) : (
                attention.map((item) => (
                  <Button
                    key={item.key}
                    type="button"
                    variant="ghost"
                    className={rowButtonClass}
                    onClick={() => openOrder(item.orderNumber)}
                  >
                    <span>
                      <Badge variant={item.tone === "bad" ? "destructive" : "secondary"}>{item.tone === "bad" ? "Брак" : "Увага"}</Badge>{" "}
                      {item.text}
                    </span>
                  </Button>
                ))
              )}
            </CardContent>
          </Card>
          <Card size="sm" className="chart-card min-[481px]:col-span-full">
            <CardHeader>
              <CardTitle>Відкриті наряди, відсоток готовності</CardTitle>
              <CardDescription>Стовпчик показує, скільки відкритих нарядів у цьому відсотку.</CardDescription>
            </CardHeader>
            <CardContent>
              {openOrders.length === 0 ? (
                <p className="text-sm">Даних немає</p>
              ) : (
                <>
                  {dominantOpen != null && dominantBucket != null ? (
                    <p className="mb-3 text-3xl font-semibold tabular-nums">
                      {dominantOpen}
                      <span className="ml-2 text-sm font-normal text-muted-foreground">{dominantBucket.label}</span>
                    </p>
                  ) : null}
                  <div className="grid grid-cols-3 gap-2 sm:grid-cols-6">
                    {readinessBuckets.map((bucket, index) => {
                      const max = Math.max(1, ...readinessBuckets.map((row) => row.orders.length))
                      const height = chartBarHeight(bucket.orders.length, max, 72)
                      const share = (100 * bucket.orders.length) / openOrders.length
                      const label = `${bucket.label}: ${bucket.orders.length} ${ordersWord(bucket.orders.length)}, ${formatChartPercent(share)}`
                      return (
                        <Tooltip key={bucket.key}>
                          <TooltipTrigger asChild>
                            <Button
                              type="button"
                              variant="ghost"
                              aria-label={label}
                              aria-pressed={chartPick?.kind === "bucket" && chartPick.key === bucket.key}
                              className="grid h-auto justify-items-center gap-1 rounded-md px-1 py-1 text-center font-normal"
                              onClick={() =>
                                setChartPick((current) =>
                                  current?.kind === "bucket" && current.key === bucket.key
                                    ? null
                                    : { kind: "bucket", key: bucket.key },
                                )
                              }
                            >
                              <span className="flex h-[72px] w-full max-w-12 items-end justify-center bg-chart-empty">
                                {height > 0 ? (
                                  <span
                                    className={cn("block w-full rounded-t-[4px]", chartGroupClass[index])}
                                    style={{ height: `${height}px` }}
                                  />
                                ) : null}
                              </span>
                              <span className="text-xs text-foreground">{bucket.label}</span>
                              <span className="text-xs tabular-nums text-foreground">{bucket.orders.length}</span>
                            </Button>
                          </TooltipTrigger>
                          <TooltipContent>{label}</TooltipContent>
                        </Tooltip>
                      )
                    })}
                  </div>
                </>
              )}
              {chartPick?.kind === "bucket" ? (
                <OrderPickList title={pickedTitle} orders={pickedOrders} onPick={openOrder} />
              ) : null}
            </CardContent>
          </Card>
          <Card size="sm" className="chart-card min-[481px]:col-span-full">
            <CardHeader>
              <CardTitle>Проєкти: зроблено і робиться</CardTitle>
              <CardDescription>Смуга показує частку закритих нарядів проєкту.</CardDescription>
            </CardHeader>
            <CardContent className="grid gap-2">
              {projects.length === 0 ? (
                <p className="text-sm">Даних немає</p>
              ) : (
                projects.map((project) => {
                  const total = project.orders.length
                  const share = total === 0 ? 0 : (100 * project.done) / total
                  const label = `${project.name}: ${project.done}/${total}, ${formatChartPercent(share)}`
                  return (
                    <Tooltip key={project.name}>
                      <TooltipTrigger asChild>
                        <Button
                          type="button"
                          variant="ghost"
                          aria-label={label}
                          aria-pressed={chartPick?.kind === "project" && chartPick.name === project.name}
                          className="grid h-auto w-full grid-cols-1 items-center gap-2 rounded-md px-1 py-1 text-left text-sm font-normal min-[481px]:grid-cols-[minmax(8rem,16rem)_1fr_auto]"
                          onClick={() =>
                            setChartPick((current) =>
                              current?.kind === "project" && current.name === project.name
                                ? null
                                : { kind: "project", name: project.name },
                            )
                          }
                        >
                          <span className="break-words min-[481px]:truncate" title={project.name}>
                            {project.name}
                          </span>
                          <ProgressBar value={share} label={label} />
                          <span className="tabular-nums text-foreground">
                            {project.done}/{total} · {formatChartPercent(share)}
                          </span>
                        </Button>
                      </TooltipTrigger>
                      <TooltipContent>{label}</TooltipContent>
                    </Tooltip>
                  )
                })
              )}
              {chartPick?.kind === "project" ? (
                <OrderPickList title={pickedTitle} orders={pickedOrders} onPick={openOrder} />
              ) : null}
            </CardContent>
          </Card>
        </div>
      ) : null}

      {tab === "orders" ? (
        <div className="grid gap-4">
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
            <p className="text-muted-foreground text-sm">
              {total === 0 ? "Нічого не знайдено" : `Показано ${from}–${to} з ${total}`}
            </p>
          </div>
          <Card className="py-0">
            <CardContent className="px-0">
              {ordersQuery.isLoading ? (
                <div className="grid gap-3 p-4">
                  <Skeleton className="h-8 w-full" />
                  <Skeleton className="h-8 w-full" />
                </div>
              ) : ordersQuery.isError ? (
                <p className="text-destructive p-4 text-sm">{ordersQuery.error.message || "Не вдалося завантажити облік."}</p>
              ) : (
                <DataTable
                  columns={orderColumns}
                  data={rows}
                  emptyMessage="Записів немає."
                  isRowSelected={(row) => row.original.number === selectedOrder}
                  onRowClick={(row) => openOrder(row.original.number)}
                />
              )}
            </CardContent>
          </Card>
          {total > PAGE_SIZE ? (
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="text-muted-foreground text-sm">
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
                      className={pageIndex + 1 >= pageCount ? "pointer-events-none opacity-50" : undefined}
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
      ) : null}

      {tab === "parts" ? (
        <div className="grid gap-4">
          <Card className="py-0">
            <CardContent className="px-0">
              <DataTable
                columns={partColumns}
                data={parts}
                emptyMessage="Деталей немає."
                isRowSelected={(row) => row.original.code === selectedPart}
                onRowClick={(row) => openPart(row.original.code, row.original.name)}
              />
            </CardContent>
          </Card>
        </div>
      ) : null}

      {tab === "people" ? (
        <div className="grid gap-4">
          <Card className="py-0">
            <CardContent className="px-0">
              <DataTable
                columns={personColumns}
                data={people}
                emptyMessage="Виконавців немає."
                isRowSelected={(row) => row.original.name === selectedPerson}
                onRowClick={(row) => openPerson(row.original.name)}
              />
            </CardContent>
          </Card>
        </div>
      ) : null}

      {tab === "projects" ? (
        <div className="grid gap-4">
          <Card size="sm">
            <CardHeader>
              <CardTitle>Готовність проєктів</CardTitle>
            </CardHeader>
            <CardContent className="grid gap-2">
              {projects.length === 0 ? (
                <p className="text-sm">Даних немає</p>
              ) : (
                projects.map((project) => {
                  const total = project.orders.length
                  const share = total === 0 ? 0 : (100 * project.done) / total
                  const label = `${project.name}: ${project.done}/${total}, ${formatChartPercent(share)}`
                  return (
                    <Button
                      key={project.name}
                      type="button"
                      variant="ghost"
                      aria-label={label}
                      className="grid h-auto w-full grid-cols-1 items-center gap-2 rounded-md px-1 py-1 text-left text-sm font-normal min-[481px]:grid-cols-[minmax(8rem,16rem)_1fr_auto]"
                      onClick={() => openProject(project.name)}
                    >
                      <span className="truncate" title={project.name}>
                        {project.name}
                      </span>
                      <ProgressBar value={share} label={label} />
                      <span className="tabular-nums">
                        {project.done}/{total} · {formatChartPercent(share)}
                      </span>
                    </Button>
                  )
                })
              )}
            </CardContent>
          </Card>
          <Card className="py-0">
            <CardContent className="px-0">
              <DataTable
                columns={projectColumns}
                data={projects}
                emptyMessage="Проєктів немає."
                isRowSelected={(row) => row.original.name === selectedProject}
                onRowClick={(row) => openProject(row.original.name)}
              />
            </CardContent>
          </Card>
        </div>
      ) : null}

      {tab === "history" ? (
        <div className="grid gap-4">
          <Card>
            <CardHeader>
              <CardTitle>Журнал за два дні</CardTitle>
                  <CardDescription>Натисніть рядок, щоб відкрити наряд, деталь, виконавця або побачити, що картки немає.</CardDescription>
            </CardHeader>
            <CardContent className="grid gap-2">
              {historyQuery.isLoading ? <Skeleton className="h-8 w-full" /> : null}
              {historyQuery.isError ? (
                <p className="text-destructive text-sm">{historyQuery.error.message || "Не вдалося завантажити журнал."}</p>
              ) : null}
              {(historyQuery.data ?? []).length === 0 && historyQuery.isSuccess ? (
                <p className="text-muted-foreground text-sm">За два дні змін немає.</p>
              ) : null}
              {(historyQuery.data ?? []).map((row) => (
                <Button
                  key={row.id}
                  type="button"
                  variant="outline"
                  className="h-auto w-full flex-col items-start whitespace-normal px-3 py-2 text-left text-sm font-normal"
                  onClick={() => {
                    if (row.order_number) {
                      openOrder(row.order_number)
                      return
                    }
                    if (row.part_code || row.part_id) {
                      openPart(row.part_code || String(row.part_id), row.part_name || "")
                      return
                    }
                    if (row.user_name || row.user_id) {
                      openPerson(row.user_name || `Людина ${row.user_id}`)
                      return
                    }
                    setPanel({ kind: "none" })
                  }}
                >
                  <span className="text-muted-foreground">{formatWhen(row.created_at)}</span>
                  <span className="mt-1 block font-medium">{row.title}</span>
                  <span className="text-muted-foreground block">{row.detail}</span>
                </Button>
              ))}
            </CardContent>
          </Card>
        </div>
      ) : null}

      <Sheet open={panelOpen} onOpenChange={(open) => !open && setPanel(null)}>
        <SheetContent
          side="right"
          className="flex h-full flex-col gap-0 overflow-y-auto data-[side=right]:w-full data-[side=right]:max-w-none data-[side=right]:sm:max-w-3xl"
        >
          <SheetHeader className="border-border shrink-0 border-b">
            <SheetTitle>
              {panel?.kind === "order" && selectedOrderRow
                ? `${selectedOrderRow.number} · ${selectedOrderRow.part_code} · ${selectedOrderRow.part_name}`
                : panel?.kind === "part" && selectedPartRow
                  ? `${selectedPartRow.code} · ${selectedPartRow.name}`
                  : panel?.kind === "person" && selectedPersonRow
                    ? selectedPersonRow.name
                    : panel?.kind === "project" && selectedProjectRow
                      ? selectedProjectRow.name
                      : "Облік"}
            </SheetTitle>
            <SheetDescription>
              {panel?.kind === "order"
                ? "Повні дані наряду."
                : panel?.kind === "part"
                  ? "Наряди цієї деталі."
                  : panel?.kind === "person"
                    ? "Операції цього виконавця."
                    : panel?.kind === "project"
                      ? "Наряди цього проєкту."
                      : panel?.kind === "none"
                        ? "Для цього рядка картки немає."
                        : "Дані обліку."}
            </SheetDescription>
          </SheetHeader>
          <div className="grid gap-3 p-4">
            {panel?.kind === "none" ? (
              <p className="text-muted-foreground text-sm">Для цього рядка картки немає.</p>
            ) : null}
            {panel?.kind === "order" && selectedOrderRow ? <OrderDetail token={token} order={selectedOrderRow} now={now} /> : null}
            {panel?.kind === "order" && !selectedOrderRow ? (
              <p className="text-muted-foreground text-sm">Наряд не знайдено.</p>
            ) : null}
            {panel?.kind === "part" && selectedPartRow ? (
              <>
                <Card>
                  <CardHeader>
                    <CardTitle>
                      {selectedPartRow.code} · {selectedPartRow.name}
                    </CardTitle>
                    <CardDescription>
                      {selectedPartRow.orders.length} нарядів · закрито {selectedPartRow.done} · робиться {selectedPartRow.doing} ·
                      скасовано {selectedPartRow.cancelled}
                    </CardDescription>
                  </CardHeader>
                  <CardContent className="grid gap-3 sm:grid-cols-2">
                    <Meta label="Кількість разом" value={`${selectedPartRow.qty} шт`} />
                    <Meta label="Придатні" value={`${selectedPartRow.good} шт`} />
                    <Meta label="Брак разом" value={`${selectedPartRow.scrap} шт`} />
                    <Meta
                      label="Готовність відкритих"
                      value={openPercent(selectedPartRow.orders) == null ? "відкритих немає" : `${openPercent(selectedPartRow.orders)}%`}
                    />
                  </CardContent>
                </Card>
                <p className="text-sm font-medium">Наряди деталі</p>
                {selectedPartRow.orders.length === 0 ? (
                  <p className="text-muted-foreground text-sm">Нарядів немає.</p>
                ) : (
                  selectedPartRow.orders.map((order) => (
                    <Button
                      key={order.id}
                      type="button"
                      variant="outline"
                      className="h-auto w-full flex-col items-start whitespace-normal px-3 py-2 text-left text-sm font-normal"
                      onClick={() => openOrder(order.number)}
                    >
                      <span>
                        {order.number} · {order.part_code} · {order.part_name}
                        <span className="text-muted-foreground block">
                          {orderStatusLabel[order.status]} · {orderPercent(order)}%
                        </span>
                      </span>
                    </Button>
                  ))
                )}
              </>
            ) : null}
            {panel?.kind === "person" && selectedPersonRow ? (
              <>
                <p className="text-muted-foreground text-sm">
                  Закрив {selectedPersonRow.closed} · робить {selectedPersonRow.doing} · призначено {selectedPersonRow.assigned}
                </p>
                {selectedPersonRow.steps.length === 0 ? (
                  <p className="text-muted-foreground text-sm">Призначень немає.</p>
                ) : null}
                {(
                  [
                    ["Закрив", selectedPersonRow.steps.filter((row) => row.step.status === "done")],
                    ["Робить зараз", selectedPersonRow.steps.filter((row) => row.step.status === "in_progress")],
                    ["Призначено, ще не взяв", selectedPersonRow.steps.filter((row) => row.step.status === "assigned")],
                    [
                      "Попереду по маршруту",
                      selectedPersonRow.steps.filter(
                        (row) => (row.step.status === "waiting" || row.step.status === "queued") && isOpen(row.order),
                      ),
                    ],
                  ] as const
                ).map(([title, list]) => (
                  <div key={title} className="grid gap-2">
                    <p className="font-medium">
                      <span>{title}</span>
                      <span className="text-muted-foreground"> · {list.length}</span>
                    </p>
                    {list.length === 0 ? (
                      <p className="text-muted-foreground text-sm">Немає.</p>
                    ) : (
                      list.map(({ order, step }) => (
                        <Button
                          key={`${order.number}-${step.id}`}
                          type="button"
                          variant="outline"
                          className="h-auto w-full flex-col items-start whitespace-normal px-3 py-2 text-left text-sm font-normal"
                          onClick={() => openOrder(order.number)}
                        >
                          <span>
                            {order.number} · {order.part_code} · операція {step.step_no} · {step.operation_name}
                            <span className="text-muted-foreground block">
                              план {step.planned_minutes ?? "—"} хв · факт {stepWorkMinutes(step, now)} хв · брак {step.qty_scrap ?? 0}
                              {step.scrap_note ? ` · ${step.scrap_note}` : ""} · проєкт {order.project || "—"}
                            </span>
                          </span>
                        </Button>
                      ))
                    )}
                  </div>
                ))}
              </>
            ) : null}
            {panel?.kind === "project" && selectedProjectRow ? (
              <>
                <Card>
                  <CardHeader>
                    <CardTitle>{selectedProjectRow.name}</CardTitle>
                    <CardDescription>
                      Закрито {selectedProjectRow.done} · робиться {selectedProjectRow.doing} · скасовано{" "}
                      {selectedProjectRow.cancelled}
                    </CardDescription>
                  </CardHeader>
                  <CardContent className="grid gap-3">
                    <div className="grid gap-3 sm:grid-cols-2">
                      <Meta label="Кількість" value={`${selectedProjectRow.qty} шт`} />
                      <Meta label="Брак" value={`${selectedProjectRow.scrap} шт`} />
                      <Meta
                        label="Готовність відкритих"
                        value={
                          openPercent(selectedProjectRow.orders) == null
                            ? "відкритих немає"
                            : `${openPercent(selectedProjectRow.orders)}%`
                        }
                      />
                      <Meta
                        label="Матеріали"
                        value={
                          [...new Set(selectedProjectRow.orders.map((order) => order.material).filter(Boolean))].join(", ") ||
                          "не вказано"
                        }
                      />
                    </div>
                    <ProgressBar
                      value={
                        selectedProjectRow.orders.length === 0
                          ? 0
                          : (100 * selectedProjectRow.done) / selectedProjectRow.orders.length
                      }
                      label={`${selectedProjectRow.name}: ${selectedProjectRow.done}/${selectedProjectRow.orders.length}`}
                    />
                  </CardContent>
                </Card>
                <p className="text-sm font-medium">Наряди проєкту</p>
                {selectedProjectRow.orders.map((order) => (
                  <Button
                    key={order.id}
                    type="button"
                    variant="outline"
                    className="h-auto w-full flex-col items-start whitespace-normal px-3 py-2 text-left text-sm font-normal"
                    onClick={() => openOrder(order.number)}
                  >
                    <span>
                      {order.number} · {order.part_code} · {order.part_name}
                      <span className="text-muted-foreground block">
                        {orderStatusLabel[order.status]} · {orderPercent(order)}%
                      </span>
                    </span>
                  </Button>
                ))}
              </>
            ) : null}
          </div>
        </SheetContent>
      </Sheet>
    </div>
  )
}
