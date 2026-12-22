import { useQuery } from "@tanstack/react-query"
import { Link } from "react-router-dom"

import { apiJson, authHeaders } from "@/api/client"
import type { components } from "@/api/schema"
import { Badge } from "@/components/ui/badge"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Skeleton } from "@/components/ui/skeleton"
import { cn } from "@/lib/utils"
import type { PageProps } from "@/types"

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
  to: string
  label: string
  value: string
  hint: string
  failed?: boolean
  tone?: "default" | "danger"
}) {
  return (
    <Link to={to} aria-label={`${label}: ${value}`} className="block h-full">
      <Card size="sm" className="h-full transition-colors hover:bg-muted/50">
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

export function OverviewPage({ token, page }: PageProps) {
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
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-5 px-6 py-6">
      <PageHeading title={page.title} />
      {failed ? <p className="text-sm text-destructive">Не вдалося завантажити огляд.</p> : null}

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <KpiLink
          to="/parts?has_route=true"
          label="З маршрутом"
          value={countText(withRoute)}
          hint="Активні деталі з кроками"
          failed={withRouteQuery.isError}
        />
        <KpiLink
          to="/parts?has_route=false"
          label="Без маршруту"
          value={countText(withoutRoute)}
          hint="Ще без техпроцесу"
          tone="danger"
          failed={withoutRouteQuery.isError}
        />
        <KpiLink
          to="/parts"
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
          hint="Чекають людину на кроці"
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

      <Card size="sm">
        <CardHeader>
          <CardTitle>Цех зараз</CardTitle>
          <CardDescription>Середнє навантаження людей на роботі</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4">
          <div className="flex items-end justify-between gap-3">
            <p className="text-2xl font-medium tracking-tight">
              {loadQuery.isSuccess ? `${Math.round(avgShare)}%` : "—"}
            </p>
            <p className="text-sm text-muted-foreground">
              {loadQuery.isSuccess ? `${formatMinutes(avgMinutes.toFixed(1))} з ${capacity} хв` : "—"}
            </p>
          </div>
          <div className="h-2.5 overflow-hidden rounded-full bg-muted">
            <div className="h-full bg-primary" style={{ width: `${loadQuery.isSuccess ? avgShare : 0}%` }} />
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

      <Card size="sm">
        <CardHeader>
          <CardTitle>Завантаженість</CardTitle>
          <CardDescription>Відкриті хвилини відносно {capacity}. Спочатку найбільше навантаження.</CardDescription>
        </CardHeader>
        <CardContent>
          {loadRows.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              {loadQuery.isSuccess ? "Виконавців немає." : "—"}
            </p>
          ) : (
            <ul className="grid gap-2 md:grid-cols-2">
              {loadRows.map((row) => {
                const minutes = Number(row.open_minutes)
                const over = minutes > row.capacity_minutes
                const width = Math.min(
                  100,
                  row.capacity_minutes > 0 ? (minutes / row.capacity_minutes) * 100 : 0,
                )
                const name = personName(row)
                return (
                  <li
                    key={row.id}
                    className="grid grid-cols-[minmax(6rem,8.5rem)_1fr_auto] items-center gap-2 rounded-lg bg-muted/40 px-2 py-1.5 text-sm"
                  >
                    <span className="flex min-w-0 items-center gap-1 truncate">
                      <span className="truncate font-medium">{name}</span>
                      {row.absence !== "none" ? (
                        <Badge variant="outline">{absenceLabel[row.absence]}</Badge>
                      ) : null}
                    </span>
                    <div
                      className="h-2 overflow-hidden rounded-full bg-background"
                      role="img"
                      aria-label={`${name}: ${formatMinutes(row.open_minutes)} з ${row.capacity_minutes} хв`}
                    >
                      <div
                        className={cn("h-full rounded-full", over ? "bg-destructive" : "bg-primary")}
                        style={{ width: `${width}%` }}
                      />
                    </div>
                    <span
                      className={cn(
                        "flex items-center gap-1 whitespace-nowrap text-xs",
                        over ? "text-destructive" : "text-muted-foreground",
                      )}
                    >
                      {formatMinutes(row.open_minutes)} / {row.capacity_minutes}
                      {over ? <span>Понад ліміт</span> : null}
                    </span>
                  </li>
                )
              })}
            </ul>
          )}
        </CardContent>
      </Card>
    </div>
  )
}
