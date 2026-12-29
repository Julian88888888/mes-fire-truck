import { useEffect, useMemo, useRef, useState } from "react"
import { useQuery } from "@tanstack/react-query"
import {
  Box,
  ChartColumn,
  CircleCheck,
  CirclePlay,
  ClipboardList,
  Clock,
  Folder,
  Gauge,
  History,
  TriangleAlert,
  Users,
} from "lucide-react"
import { useSearchParams } from "react-router-dom"

import { apiJson, authHeaders } from "@/api/client"
import type { components } from "@/api/schema"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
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
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { solidClass, type Tint } from "@/components/tint"
import { IconTile, LiveMark, Meter, Panel, StatCard } from "@/components/visuals"
import { cn } from "@/lib/utils"
import { useLiveOrders } from "@/tasks/live"
import type { PageProps } from "@/types"

import { attentionLook, historyDays, historyLook, historyTime, rowButtonClass } from "./accounting-look"
import { AccountingPanel, type Selection } from "./accounting-panel"
import { OrderRows, PartsTab, PeopleTab, ProjectsTab } from "./accounting-rows"
import {
  aggregateParts,
  aggregatePeople,
  aggregateProjects,
  attentionItems,
  groupOpenByReadiness,
  isOpen,
  openPercentExact,
  orderPercent,
  orderStatusLabel,
  ordersWord,
  type Order,
  type ReadinessBucket,
} from "./accounting-stats"
import { TimeReport } from "./accounting-time"
import { chartBarHeight, dominantCount, formatChartPercent } from "./chart-format"
import { PageHeading } from "./heading"

type OrderList = components["schemas"]["OrderListOut"]
type LoadRow = components["schemas"]["ExecutorLoadOut"]
type HistoryRow = components["schemas"]["AccountingHistoryOut"]
type TabId = "sum" | "time" | "orders" | "parts" | "people" | "projects" | "history"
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

const statusParts: ["open" | "done" | "cancelled", string, Tint][] = [
  ["open", "У роботі", "blue"],
  ["done", "Закрито", "green"],
  ["cancelled", "Скасовано", "gray"],
]

const tabs = [
  ["sum", "Зведення", ChartColumn],
  ["orders", "Наряди", ClipboardList],
  ["parts", "Деталі", Box],
  ["people", "Виконавці", Users],
  ["projects", "Проєкти", Folder],
  ["time", "Час", Clock],
  ["history", "Історія", History],
] as const

/** Відкрита сторінка оновлюється сама: на сервері лічильник стає на перерву, черга рухається. */
const live60 = { refetchInterval: 60_000, refetchOnWindowFocus: true } as const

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
  // Стос відкритих карток: з деталі йдуть у наряд і повертаються назад.
  const [panels, setPanels] = useState<Selection[]>([])
  const opener = useRef<HTMLElement | null>(null)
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
    ...live60,
    queryFn: () => fetchAllOrders(token),
  })
  const ordersQuery = useQuery({
    ...live60,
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
    ...live60,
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
  const readinessBuckets = useMemo(() => groupOpenByReadiness(allOrders), [allOrders])
  const dominantOpen = dominantCount(readinessBuckets.map((bucket) => bucket.orders.length))
  const dominantBucket = readinessBuckets.find((bucket) => bucket.orders.length === dominantOpen) ?? null
  const readyExact = openPercentExact(allOrders)
  const scrapTotal = allOrders.reduce((sum, order) => sum + order.qty_scrap, 0)
  const statusCounts = {
    open: openOrders.length,
    done: allOrders.filter((order) => order.status === "done").length,
    cancelled: allOrders.filter((order) => order.status === "cancelled").length,
  }
  // Поки нарядів не отримали, нуль був би неправдою.
  const sumValue = (value: string | number) =>
    allOrdersQuery.data ? String(value) : allOrdersQuery.isError ? "—" : undefined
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

  function open(selection: Selection) {
    if (panels.length === 0) opener.current = document.activeElement as HTMLElement | null
    setPanels((current) => [...current, selection])
  }
  const openOrder = (number: string) => open({ kind: "order", number })
  const openPart = (code: string, name = "") => open({ kind: "part", code, name: name || code })
  const openPerson = (name: string) => open({ kind: "person", name })
  const openProject = (name: string) => open({ kind: "project", name })

  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-4 px-4 py-4 sm:px-6">
      <PageHeading title={page.title}>
        <LiveMark updatedAt={allOrdersQuery.dataUpdatedAt} failed={allOrdersQuery.isError} />
      </PageHeading>
      <Tabs
        value={tab}
        onValueChange={(value) => {
          setTab(value as TabId)
          setPanels([])
          setChartPick(null)
        }}
      >
        <TabsList className="flex h-auto! w-full flex-wrap justify-start">
          {tabs.map(([id, label, Icon]) => (
            <TabsTrigger key={id} value={id} className="h-7 flex-none px-3">
              <Icon aria-hidden="true" />
              {label}
            </TabsTrigger>
          ))}
        </TabsList>
      </Tabs>

      {allOrdersQuery.isLoading ? (
        <div className="grid gap-3">
          <Skeleton className="h-8 w-full" />
          <Skeleton className="h-24 w-full" />
        </div>
      ) : allOrdersQuery.isLoadingError ? (
        <p className="text-destructive text-sm">{allOrdersQuery.error.message || "Не вдалося завантажити облік."}</p>
      ) : null}

      {tab === "time" ? <TimeReport token={token} onPick={(subject, row) => open({ kind: "time", subject, row })} /> : null}

      {tab === "sum" ? (
        <div className="grid gap-3 lg:grid-cols-2">
          <div className="grid grid-cols-2 gap-3 lg:col-span-full lg:grid-cols-4">
            <StatCard
              icon={Gauge}
              tint="teal"
              label="Готовність відкритих"
              value={sumValue(readyExact == null ? "—" : formatChartPercent(readyExact))}
            />
            <StatCard icon={CirclePlay} tint="blue" label="У роботі" value={sumValue(statusCounts.open)} />
            <StatCard icon={CircleCheck} tint="green" label="Закрито" value={sumValue(statusCounts.done)} />
            <StatCard
              icon={TriangleAlert}
              tint={scrapTotal > 0 ? "red" : "gray"}
              label="Брак, шт"
              value={sumValue(scrapTotal)}
            />
          </div>
          <div className="grid content-start gap-3">
          <Panel
            title="Відкриті наряди, відсоток готовності"
            description="Стовпчик показує, скільки відкритих нарядів у цьому відсотку. Натисніть, щоб побачити список."
          >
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
                    const height = chartBarHeight(bucket.orders.length, max, 96)
                    const share = (100 * bucket.orders.length) / openOrders.length
                    const label = `${bucket.label}: ${bucket.orders.length} ${ordersWord(bucket.orders.length)}, ${formatChartPercent(share)}`
                    const picked = chartPick?.kind === "bucket" && chartPick.key === bucket.key
                    return (
                      <Tooltip key={bucket.key}>
                        <TooltipTrigger asChild>
                          <Button
                            type="button"
                            variant="ghost"
                            aria-label={label}
                            aria-pressed={picked}
                            className={cn(
                              "grid h-auto grid-cols-1 justify-items-center gap-1 rounded-lg px-1 py-1.5 text-center font-normal",
                              picked && "bg-state-work text-state-work-fg hover:bg-state-work hover:text-state-work-fg",
                            )}
                            onClick={() =>
                              setChartPick((current) =>
                                current?.kind === "bucket" && current.key === bucket.key
                                  ? null
                                  : { kind: "bucket", key: bucket.key },
                              )
                            }
                          >
                            <span className="font-semibold tabular-nums">{bucket.orders.length}</span>
                            <span className="flex h-24 w-full max-w-14 items-end border-b border-border">
                              {height > 0 ? (
                                <span
                                  className={cn("grow-y block w-full rounded-t-md", chartGroupClass[index])}
                                  style={{ height: `${height}px` }}
                                />
                              ) : null}
                            </span>
                            <span className="text-xs">{bucket.label}</span>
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
          </Panel>
          <Panel title="Стан нарядів" description="Скільки нарядів у роботі, закрито і скасовано.">
            {allOrders.length === 0 ? (
              <p className="text-sm">Даних немає</p>
            ) : (
              <div className="grid gap-3">
                <div className="flex h-3.5 gap-0.5 overflow-hidden rounded-full" aria-hidden="true">
                  {statusParts.map(([status, , tint]) =>
                    statusCounts[status] > 0 ? (
                      <span
                        key={status}
                        className={cn("grow-x min-w-1.5", solidClass[tint])}
                        style={{ flexGrow: statusCounts[status], flexBasis: 0 }}
                      />
                    ) : null,
                  )}
                </div>
                <div className="flex flex-wrap gap-2">
                  {statusParts.map(([status, label, tint]) => (
                    <Button
                      key={status}
                      type="button"
                      variant="outline"
                      size="sm"
                      aria-pressed={chartPick?.kind === "status" && chartPick.status === status}
                      aria-label={`${label}: ${statusCounts[status]}`}
                      className="rounded-full aria-pressed:border-ring aria-pressed:bg-chart-hover"
                      onClick={() =>
                        setChartPick((current) =>
                          current?.kind === "status" && current.status === status ? null : { kind: "status", status },
                        )
                      }
                    >
                      <span aria-hidden="true" className={cn("size-2 rounded-full", solidClass[tint])} />
                      <span>{label}</span>
                      <span className="font-semibold tabular-nums">{statusCounts[status]}</span>
                    </Button>
                  ))}
                </div>
              </div>
            )}
            {chartPick?.kind === "status" ? (
              <OrderPickList title={pickedTitle} orders={pickedOrders} onPick={openOrder} />
            ) : null}
          </Panel>
          </div>
          <Panel title="Потребує уваги" description="Натисніть, щоб відкрити наряд">
            {attention.length === 0 ? (
              <p className="flex items-center gap-2 text-sm text-muted-foreground">
                <CircleCheck className="size-4" aria-hidden="true" />
                Немає нарядів, що потребують уваги.
              </p>
            ) : (
              <div className="grid gap-1">
                {attention.map((item) => {
                  const { icon, tint } = attentionLook[item.kind]
                  return (
                    <Button
                      key={item.key}
                      type="button"
                      variant="ghost"
                      className={cn(rowButtonClass, "gap-3")}
                      onClick={() => openOrder(item.orderNumber)}
                    >
                      <IconTile icon={icon} tint={tint} size="sm" />
                      <span className="min-w-0 flex-1 first-letter:uppercase">
                        {item.text.replace(`${item.orderNumber} · `, "")}
                      </span>
                      <span className="text-primary tabular-nums">{item.orderNumber}</span>
                    </Button>
                  )
                })}
              </div>
            )}
          </Panel>
          <Panel
            title="Проєкти: зроблено і робиться"
            description="Смуга показує частку закритих нарядів проєкту."
            className="lg:col-span-full"
          >
            {projects.length === 0 ? (
              <p className="text-sm">Даних немає</p>
            ) : (
              <div className="grid gap-1">
                {projects.map((project) => {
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
                          className="grid h-auto w-full grid-cols-1 items-center gap-2 rounded-lg px-2 py-1.5 text-left text-sm font-normal aria-pressed:bg-chart-hover min-[481px]:grid-cols-[minmax(8rem,16rem)_1fr_auto]"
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
                          <Meter value={share} label={label} tint="green" />
                          <span className="tabular-nums">
                            {project.done}/{total} · {formatChartPercent(share)}
                          </span>
                        </Button>
                      </TooltipTrigger>
                      <TooltipContent>{label}</TooltipContent>
                    </Tooltip>
                  )
                })}
              </div>
            )}
            {chartPick?.kind === "project" ? (
              <OrderPickList title={pickedTitle} orders={pickedOrders} onPick={openOrder} />
            ) : null}
          </Panel>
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
          <Card className="rounded-xl py-0">
            <CardContent className="px-0">
              {ordersQuery.isLoading ? (
                <div className="grid gap-3 p-4">
                  <Skeleton className="h-8 w-full" />
                  <Skeleton className="h-8 w-full" />
                </div>
              ) : ordersQuery.isLoadingError ? (
                <p className="text-destructive p-4 text-sm">{ordersQuery.error.message || "Не вдалося завантажити облік."}</p>
              ) : (
                <OrderRows orders={rows} onPick={openOrder} />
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

      {tab === "parts" && allOrdersQuery.data ? <PartsTab parts={parts} onPick={openPart} /> : null}
      {tab === "people" && allOrdersQuery.data ? <PeopleTab people={people} onPick={openPerson} /> : null}
      {tab === "projects" && allOrdersQuery.data ? (
        <ProjectsTab projects={projects} onPick={openProject} />
      ) : null}

      {tab === "history" ? (
        <div className="grid gap-4">
          <Panel
            title="Журнал за два дні"
            description="Натисніть рядок, щоб відкрити наряд, деталь, виконавця або побачити, що картки немає."
          >
            {historyQuery.isLoading ? <Skeleton className="h-8 w-full" /> : null}
            {historyQuery.isLoadingError ? (
              <p className="text-destructive text-sm">{historyQuery.error.message || "Не вдалося завантажити журнал."}</p>
            ) : null}
            {historyQuery.data?.length === 0 ? (
              <p className="text-muted-foreground text-sm">За два дні змін немає.</p>
            ) : null}
            <div className="grid gap-4">
              {historyDays(historyQuery.data ?? [], new Date(now)).map((day) => (
                <section key={day.label} className="grid gap-1" aria-label={day.label}>
                  <h3 className="text-xs font-semibold text-muted-foreground">{day.label}</h3>
                  {day.rows.map((row) => {
                    const { icon, tint } = historyLook(row)
                    return (
                      <Button
                        key={row.id}
                        type="button"
                        variant="ghost"
                        className={cn(rowButtonClass, "items-start gap-3")}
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
                          open({ kind: "none" })
                        }}
                      >
                        <span className="w-10 shrink-0 pt-1 text-muted-foreground tabular-nums">
                          {historyTime(row.created_at)}
                        </span>
                        <IconTile icon={icon} tint={tint} size="sm" />
                        <span className="min-w-0">
                          <span className="block font-medium">{row.title}</span>
                          <span className="text-muted-foreground block break-words">{row.detail}</span>
                        </span>
                      </Button>
                    )
                  })}
                </section>
              ))}
            </div>
          </Panel>
        </div>
      ) : null}

      <AccountingPanel
        token={token}
        now={now}
        panels={panels}
        orders={[...allOrders, ...rows]}
        parts={parts}
        people={people}
        projects={projects}
        opener={opener}
        onOpen={open}
        onBack={() => setPanels((current) => current.slice(0, -1))}
        onClose={() => setPanels([])}
      />
    </div>
  )
}
