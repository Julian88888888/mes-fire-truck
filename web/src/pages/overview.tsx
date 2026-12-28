import { useQuery } from "@tanstack/react-query"
import { Link } from "react-router-dom"

import { apiJson, authHeaders } from "@/api/client"
import type { components } from "@/api/schema"
import { Badge } from "@/components/ui/badge"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Skeleton } from "@/components/ui/skeleton"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { cn } from "@/lib/utils"
import type { PageProps } from "@/types"

import { formatChartPercent, stepsWord } from "./chart-format"
import { PageHeading } from "./heading"

type PartList = components["schemas"]["PartListOut"]
type OrderList = components["schemas"]["OrderListOut"]
type LoadRow = components["schemas"]["ExecutorLoadOut"]

const absenceLabel = {
  none: "На роботі",
  vacation: "Відпустка",
  sick: "Лікарняний",
} as const

function personName(row: { surname: string; name: string }) {
  return [row.surname, row.name].filter(Boolean).join(" ")
}

function formatMinutes(value: string | number | null | undefined) {
  if (value == null || value === "") return "—"
  const text = String(value)
  if (!text.includes(".")) return text
  return text.replace(/\.?0+$/, "") || "0"
}

function countText(value: number | undefined) {
  return value == null ? "—" : String(value)
}

async function fetchTotal(url: string, token: string) {
  const data = await apiJson<PartList | OrderList>(url, { headers: authHeaders(token) })
  return data.total
}

function KpiValue({ value, failed }: { value: string; failed: boolean }) {
  if (!failed && value === "—") return <Skeleton className="h-8 w-16" />
  return value
}

function KpiLink({
  to,
  label,
  value,
  hint,
  failed = false,
  tone = "default",
}: {
  /** Без адреси картка лишається звичайним лічильником. */
  to?: string
  label: string
  value: string
  hint: string
  failed?: boolean
  tone?: "default" | "danger"
}) {
  if (!to) return <KpiStat label={label} value={value} hint={hint} failed={failed} tone={tone} />
  return (
    <Link to={to} aria-label={`${label}: ${value}`} className="block h-full">
      <Card size="sm" className="h-full transition-colors hover:bg-chart-hover">
        <CardHeader>
          <CardTitle className="text-muted-foreground">{label}</CardTitle>
          <CardDescription>{hint}</CardDescription>
        </CardHeader>
        <CardContent
          className={cn("text-2xl font-medium tracking-tight", tone === "danger" && value !== "0" && value !== "—" && "text-destructive")}
        >
          <KpiValue value={value} failed={failed} />
        </CardContent>
      </Card>
    </Link>
  )
}

function KpiStat({
  label,
  value,
  hint,
  failed = false,
  tone = "default",
}: {
  label: string
  value: string
  hint: string
  failed?: boolean
  tone?: "default" | "danger"
}) {
  return (
    <Card size="sm" className="h-full">
      <CardHeader>
        <CardTitle className="text-muted-foreground">{label}</CardTitle>
        <CardDescription>{hint}</CardDescription>
      </CardHeader>
      <CardContent
        className={cn("text-2xl font-medium tracking-tight", tone === "danger" && value !== "0" && value !== "—" && "text-destructive")}
      >
        <KpiValue value={value} failed={failed} />
        <span className="sr-only">
          {label}: {value}
        </span>
      </CardContent>
    </Card>
  )
}

export function OverviewPage({ token, page, sessionPages }: PageProps) {
  // parts.list є і без сторінки «Деталі», тому дивимося на саму сторінку.
  const partsLink = (path: string) => (sessionPages.includes("parts") ? path : undefined)
  const headers = { headers: authHeaders(token) }
  const withRouteQuery = useQuery({
    queryKey: ["overview", "parts", "true"],
    queryFn: () => fetchTotal("/api/parts?active=true&has_route=true&limit=1", token),
  })
  const withoutRouteQuery = useQuery({
    queryKey: ["overview", "parts", "false"],
    queryFn: () => fetchTotal("/api/parts?active=true&has_route=false&limit=1", token),
  })
  const partsTotalQuery = useQuery({
    queryKey: ["overview", "parts", "all"],
    queryFn: () => fetchTotal("/api/parts?active=true&has_route=all&limit=1", token),
  })
  const inProgressQuery = useQuery({
    queryKey: ["overview", "orders", "in_progress"],
    queryFn: () => fetchTotal("/api/orders?status=in_progress&limit=1", token),
  })
  const pausedQuery = useQuery({
    queryKey: ["overview", "orders", "paused"],
    queryFn: () => fetchTotal("/api/orders?status=paused&limit=1", token),
  })
  const unassignedQuery = useQuery({
    queryKey: ["overview", "orders", "unassigned"],
    queryFn: () => fetchTotal("/api/orders?unassigned=true&limit=1", token),
  })
  const loadQuery = useQuery({
    queryKey: ["orders-load"],
    queryFn: () => apiJson<LoadRow[]>("/api/orders/load", headers),
  })

  const withRoute = withRouteQuery.data
  const withoutRoute = withoutRouteQuery.data
  const partsTotal = partsTotalQuery.data
  const loadRows = [...(loadQuery.data ?? [])].sort(
    (left, right) => Number(right.open_minutes) - Number(left.open_minutes),
  )
  const capacity = loadRows[0]?.capacity_minutes ?? 960
  const onDuty = loadRows.filter((row) => row.absence === "none")
  const freePeople = onDuty.filter((row) => Number(row.open_minutes) === 0).length
  const overPeople = loadRows.filter((row) => Number(row.open_minutes) > row.capacity_minutes).length
  const busyPeople = onDuty.filter((row) => Number(row.open_minutes) > 0).length
  const avgMinutes =
    onDuty.length === 0
      ? 0
      : onDuty.reduce((sum, row) => sum + Number(row.open_minutes), 0) / onDuty.length
  const avgShare = capacity > 0 ? Math.min(100, (avgMinutes / capacity) * 100) : 0
  const failed = [
    withRouteQuery,
    withoutRouteQuery,
    partsTotalQuery,
    inProgressQuery,
    pausedQuery,
    unassignedQuery,
    loadQuery,
  ].some((query) => query.isError)

  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-4 px-4 py-4 sm:px-6">
      <PageHeading title={page.title} />
      {failed ? <p className="text-sm text-destructive">Не вдалося завантажити огляд.</p> : null}

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <KpiLink
          to={partsLink("/parts?has_route=true")}
          label="З маршрутом"
          value={countText(withRoute)}
          hint="Активні деталі з операціями"
          failed={withRouteQuery.isError}
        />
        <KpiLink
          to={partsLink("/parts?has_route=false")}
          label="Без маршруту"
          value={countText(withoutRoute)}
          hint="Ще без техпроцесу"
          tone="danger"
          failed={withoutRouteQuery.isError}
        />
        <KpiLink
          to={partsLink("/parts")}
          label="Деталі"
          value={countText(partsTotal)}
          hint="Усі активні в довіднику"
          failed={partsTotalQuery.isError}
        />
        <KpiLink
          to="/orders?status=in_progress"
          label="У роботі"
          value={countText(inProgressQuery.data)}
          hint="Запущені завдання"
          failed={inProgressQuery.isError}
        />
        <KpiLink
          to="/accounting?status=paused"
          label="На паузі"
          value={countText(pausedQuery.data)}
          hint="Призупинені завдання"
          failed={pausedQuery.isError}
        />
        <KpiLink
          to="/orders?unassigned=true"
          label="Без виконавця"
          value={countText(unassignedQuery.data)}
          hint="Чекають людину на операції"
          tone="danger"
          failed={unassignedQuery.isError}
        />
        <KpiStat
          label="Вільні"
          value={loadQuery.isSuccess ? String(freePeople) : "—"}
          hint="На роботі й без відкритих хвилин"
          failed={loadQuery.isError}
        />
        <KpiStat
          label={`Понад ${capacity}`}
          value={loadQuery.isSuccess ? String(overPeople) : "—"}
          hint="Люди з перевищенням ліміту"
          tone="danger"
          failed={loadQuery.isError}
        />
      </div>

      <Card size="sm" className="chart-card">
        <CardHeader>
          <CardTitle>Цех зараз</CardTitle>
          <CardDescription>Середнє навантаження людей на роботі</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4">
          <div className="flex items-end justify-between gap-3">
            <p className="text-2xl font-medium tracking-tight tabular-nums">
              {loadQuery.isSuccess ? formatChartPercent(avgShare) : "—"}
            </p>
            <p className="text-sm text-muted-foreground">
              {loadQuery.isSuccess ? `${formatMinutes(avgMinutes.toFixed(1))} з ${capacity} хв` : "—"}
            </p>
          </div>
          <div className="h-2.5 overflow-hidden rounded-[5px] bg-chart-empty">
            {loadQuery.isSuccess && avgShare > 0 ? (
              <div className="h-full rounded-[5px] bg-chart-fill" style={{ width: `${avgShare}%`, minWidth: 3 }} />
            ) : null}
          </div>
          <div className="grid grid-cols-3 gap-2 text-sm">
            <div>
              <p className="text-muted-foreground">На роботі</p>
              <p className="font-medium">{loadQuery.isSuccess ? onDuty.length : "—"}</p>
            </div>
            <div>
              <p className="text-muted-foreground">Зайняті</p>
              <p className="font-medium">{loadQuery.isSuccess ? busyPeople : "—"}</p>
            </div>
            <div>
              <p className="text-muted-foreground">Відсутні</p>
              <p className="font-medium">
                {loadQuery.isSuccess ? loadRows.length - onDuty.length : "—"}
              </p>
            </div>
          </div>
        </CardContent>
      </Card>

      <Card size="sm" className="chart-card">
        <CardHeader>
          <CardTitle>Завантаженість</CardTitle>
          <CardDescription>Відкриті хвилини відносно {capacity}. Спочатку найбільше навантаження.</CardDescription>
        </CardHeader>
        <CardContent>
          {loadRows.length === 0 ? (
            <p className="text-sm">{loadQuery.isSuccess ? "Даних немає" : "—"}</p>
          ) : (
            <ul className="grid gap-2">
              {loadRows.map((row) => {
                const minutes = Number(row.open_minutes)
                const over = minutes > row.capacity_minutes
                const width =
                  row.capacity_minutes > 0 ? (minutes / row.capacity_minutes) * 100 : 0
                const name = personName(row)
                const hint = `${name}: ${formatMinutes(row.open_minutes)} хв, ${row.open_steps} ${stepsWord(row.open_steps)}, ${formatChartPercent(width)}`
                return (
                  <Tooltip key={row.id}>
                    <TooltipTrigger asChild>
                      <li
                        tabIndex={0}
                        className="grid min-w-0 grid-cols-1 items-center gap-2 rounded-md px-2 py-1.5 text-sm hover:bg-chart-hover focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none min-[481px]:grid-cols-[minmax(6rem,8.5rem)_minmax(0,1fr)_auto]"
                      >
                        <span className="flex min-w-0 items-center gap-1">
                          <span className="break-words font-medium min-[481px]:truncate" title={name}>
                            {name}
                          </span>
                          {row.absence !== "none" ? (
                            <Badge variant="outline">{absenceLabel[row.absence]}</Badge>
                          ) : null}
                        </span>
                        <div
                          className="h-2.5 overflow-hidden rounded-[5px] bg-chart-empty"
                          role="img"
                          aria-label={hint}
                        >
                          {minutes > 0 ? (
                            <div
                              className={cn("h-full rounded-[5px]", over ? "bg-destructive" : "bg-chart-fill")}
                              style={{ width: `${Math.min(100, width)}%`, minWidth: 3 }}
                            />
                          ) : null}
                        </div>
                        <span
                          className={cn(
                            "flex items-center gap-1 whitespace-nowrap text-xs tabular-nums text-foreground",
                            over ? "text-destructive" : "",
                          )}
                        >
                          {formatMinutes(row.open_minutes)} / {row.capacity_minutes}
                          {over ? <span>Понад ліміт</span> : null}
                        </span>
                      </li>
                    </TooltipTrigger>
                    <TooltipContent>{hint}</TooltipContent>
                  </Tooltip>
                )
              })}
            </ul>
          )}
        </CardContent>
      </Card>
    </div>
  )
}
