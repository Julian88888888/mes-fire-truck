import { useState, type ReactNode } from "react"
import { useQuery, type UseQueryResult } from "@tanstack/react-query"
import {
  ArrowRight,
  Box,
  CirclePlay,
  Gauge,
  Pause,
  Route,
  TriangleAlert,
  UserCheck,
  UserX,
  Waypoints,
  type LucideIcon,
} from "lucide-react"
import { Link } from "react-router-dom"

import { absenceLabel, takesWork } from "@/absence"
import { apiJson, authHeaders } from "@/api/client"
import type { components } from "@/api/schema"
import { solidClass, type Tint } from "@/components/tint"
import { Card, CardContent, CardDescription, CardTitle } from "@/components/ui/card"
import { Skeleton } from "@/components/ui/skeleton"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import {
  FilterChip,
  IconTile,
  liftClass,
  LiveMark,
  Meter,
  Panel,
  PersonAvatar,
  StatCard,
  TintBadge,
} from "@/components/visuals"
import { cn } from "@/lib/utils"
import type { PageProps } from "@/types"

import { formatChartPercent, stepsWord } from "./chart-format"
import { PageHeading } from "./heading"
import { useFinishedDays, useSectionLoad } from "./summary"
import { FinishedWeek, SectionsLoad } from "./summary-panels"

type PartList = components["schemas"]["PartListOut"]
type OrderList = components["schemas"]["OrderListOut"]
type LoadRow = components["schemas"]["ExecutorLoadOut"]

/** Сторінку тримають відкритою на екрані, тож цифри оновлюються самі. */
const live = { refetchInterval: 60_000, refetchOnWindowFocus: true } as const

function personName(row: { surname: string; name: string }) {
  return [row.surname, row.name].filter(Boolean).join(" ")
}

function formatMinutes(value: string | number | null | undefined) {
  if (value == null || value === "") return "—"
  const text = String(value)
  if (!text.includes(".")) return text
  return text.replace(/\.?0+$/, "") || "0"
}

/** Немає значення — ще вантажиться; риска — запит не вдався. */
function countText(query: Pick<UseQueryResult<unknown>, "isError">, value: number | undefined) {
  if (value != null) return String(value)
  return query.isError ? "—" : undefined
}

async function fetchTotal(url: string, token: string) {
  const data = await apiJson<PartList | OrderList>(url, { headers: authHeaders(token) })
  return data.total
}

/** Без адреси картка лишається звичайним лічильником. */
function CardLink({
  to,
  label,
  value,
  children,
}: {
  to?: string
  label: string
  value: string | undefined
  children: (className: string) => ReactNode
}) {
  if (!to) {
    return (
      <div className="relative h-full">
        <span className="sr-only">
          {label}: {value ?? "—"}
        </span>
        {children("")}
      </div>
    )
  }
  return (
    <Link
      to={to}
      aria-label={`${label}: ${value ?? "—"}`}
      className="group/link block h-full focus-visible:outline-none"
    >
      {children(liftClass)}
    </Link>
  )
}

function ActionCard({
  to,
  icon,
  tint,
  label,
  value,
  hint,
  action,
}: {
  to?: string
  icon: LucideIcon
  tint: Tint
  label: string
  value: string | undefined
  hint: string
  /** Куди веде картка. */
  action?: string
}) {
  // Нуль означає, що робити нічого: колір тривоги тоді лише заважає.
  const calm = value === "0" || value === "—"
  return (
    <CardLink to={to} label={label} value={value}>
      {(className) => (
        <Card className={cn("h-full rounded-xl [--card-spacing:--spacing(3.5)]", className)}>
          <CardContent className="grid h-full content-start gap-2">
            <div className="flex items-start justify-between gap-2">
              <IconTile icon={icon} tint={calm ? "gray" : tint} />
              <span
                className={cn(
                  "text-2xl leading-tight font-semibold tabular-nums",
                  calm ? "text-muted-foreground" : "text-foreground",
                )}
              >
                {value ?? <Skeleton className="h-7 w-12" />}
              </span>
            </div>
            <div>
              <CardTitle className="text-[13px] font-semibold">{label}</CardTitle>
              <CardDescription className="text-xs">{hint}</CardDescription>
            </div>
            {to && action ? (
              <span className="text-primary inline-flex items-center gap-1 text-[13px]">
                {action}
                <ArrowRight
                  aria-hidden="true"
                  className="size-3.5 transition-transform group-hover/link:translate-x-0.5"
                />
              </span>
            ) : null}
          </CardContent>
        </Card>
      )}
    </CardLink>
  )
}

function LoadRing({ share }: { share: number | undefined }) {
  const length = 2 * Math.PI * 40
  return (
    <div className="relative size-28 shrink-0">
      <svg viewBox="0 0 100 100" className="size-full -rotate-90" aria-hidden="true">
        <circle cx="50" cy="50" r="40" fill="none" strokeWidth="10" className="stroke-state-wait" />
        {share ? (
          <circle
            cx="50"
            cy="50"
            r="40"
            fill="none"
            strokeWidth="10"
            strokeLinecap="round"
            strokeDasharray={`${(share / 100) * length} ${length}`}
            className="stroke-solid-blue transition-[stroke-dasharray] duration-700 motion-reduce:transition-none"
          />
        ) : null}
      </svg>
      <span className="absolute inset-0 flex items-center justify-center text-lg font-semibold tabular-nums">
        {share == null ? "—" : formatChartPercent(share)}
      </span>
    </div>
  )
}

function RingFact({ label, value, tint }: { label: string; value: string; tint: Tint }) {
  return (
    <div className="flex items-center gap-2">
      <span aria-hidden="true" className={cn("size-2 rounded-full", solidClass[tint])} />
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="ml-auto font-semibold tabular-nums">{value}</dd>
    </div>
  )
}

type LoadView = "all" | "over" | "free"

const isOver = (row: LoadRow) => Number(row.open_minutes) > row.capacity_minutes
const isFree = (row: LoadRow) => takesWork(row.absence) && Number(row.open_minutes) === 0

function LoadList({ rows, capacity }: { rows: LoadRow[]; capacity: number }) {
  const [view, setView] = useState<LoadView>("all")
  const sets: Record<LoadView, LoadRow[]> = {
    all: rows,
    over: rows.filter(isOver),
    free: rows.filter(isFree),
  }
  return (
    <Panel
      title="Завантаженість"
      description={`Відкриті хвилини з ${capacity}`}
      action={
        <div className="flex flex-wrap justify-end gap-1.5" role="group" aria-label="Кого показати">
          {(
            [
              ["all", "Усі"],
              ["over", "Перевантажені"],
              ["free", "Без роботи"],
            ] as const
          ).map(([id, label]) => (
            <FilterChip
              key={id}
              pressed={view === id}
              count={sets[id].length}
              onClick={() => setView(id)}
            >
              {label}
            </FilterChip>
          ))}
        </div>
      }
    >
      {sets[view].length === 0 ? (
        <p className="text-muted-foreground text-sm">
          {view === "all" ? "Даних немає" : "Таких людей зараз немає."}
        </p>
      ) : (
        <ul className="grid gap-1">
          {sets[view].map((row) => {
            const minutes = Number(row.open_minutes)
            const over = isOver(row)
            const share = row.capacity_minutes > 0 ? (minutes / row.capacity_minutes) * 100 : 0
            const name = personName(row)
            const hint = `${name}: ${formatMinutes(row.open_minutes)} хв, ${row.open_steps} ${stepsWord(row.open_steps)}, ${formatChartPercent(share)}`
            return (
              <Tooltip key={row.id}>
                <TooltipTrigger asChild>
                  <li
                    tabIndex={0}
                    className="hover:bg-chart-hover focus-visible:ring-ring grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 rounded-lg px-2 py-1.5 focus-visible:ring-2 focus-visible:outline-none sm:grid-cols-[13rem_minmax(0,1fr)_11rem]"
                  >
                    <span className="flex min-w-0 items-center gap-2">
                      <PersonAvatar
                        id={row.id}
                        name={name}
                        size="sm"
                        muted={!takesWork(row.absence)}
                      />
                      <span className="truncate font-medium" title={name}>
                        {name}
                      </span>
                    </span>
                    <div className="order-last col-span-full sm:order-none sm:col-span-1">
                      <Meter value={share} label={hint} tint={over ? "red" : "blue"} />
                    </div>
                    <span className="flex items-center justify-end gap-1.5 text-xs whitespace-nowrap tabular-nums">
                      {row.absence !== "none" ? (
                        <TintBadge tint="gray">{absenceLabel[row.absence]}</TintBadge>
                      ) : null}
                      {over ? (
                        <TintBadge tint="red" icon={TriangleAlert}>
                          Понад ліміт
                        </TintBadge>
                      ) : null}
                      {isFree(row) ? (
                        <TintBadge tint="green">Вільна людина</TintBadge>
                      ) : (
                        <span>{formatMinutes(row.open_minutes)} хв</span>
                      )}
                    </span>
                  </li>
                </TooltipTrigger>
                <TooltipContent>{hint}</TooltipContent>
              </Tooltip>
            )
          })}
        </ul>
      )}
    </Panel>
  )
}

export function OverviewPage({ token, page, sessionPages }: PageProps) {
  // parts.list є і без сторінки «Деталі», тому дивимося на саму сторінку.
  const partsLink = (path: string) => (sessionPages.includes("parts") ? path : undefined)
  const withRouteQuery = useQuery({
    ...live,
    queryKey: ["overview", "parts", "true"],
    queryFn: () => fetchTotal("/api/parts?active=true&has_route=true&limit=1", token),
  })
  const withoutRouteQuery = useQuery({
    ...live,
    queryKey: ["overview", "parts", "false"],
    queryFn: () => fetchTotal("/api/parts?active=true&has_route=false&limit=1", token),
  })
  const partsTotalQuery = useQuery({
    ...live,
    queryKey: ["overview", "parts", "all"],
    queryFn: () => fetchTotal("/api/parts?active=true&has_route=all&limit=1", token),
  })
  const inProgressQuery = useQuery({
    ...live,
    queryKey: ["overview", "orders", "in_progress"],
    queryFn: () => fetchTotal("/api/orders?status=in_progress&limit=1", token),
  })
  const pausedQuery = useQuery({
    ...live,
    queryKey: ["overview", "orders", "paused"],
    queryFn: () => fetchTotal("/api/orders?status=paused&limit=1", token),
  })
  const unassignedQuery = useQuery({
    ...live,
    queryKey: ["overview", "orders", "unassigned"],
    queryFn: () => fetchTotal("/api/orders?unassigned=true&limit=1", token),
  })
  const loadQuery = useQuery({
    ...live,
    queryKey: ["orders-load"],
    queryFn: () => apiJson<LoadRow[]>("/api/orders/load", { headers: authHeaders(token) }),
  })

  const finishedQuery = useFinishedDays(token)
  const sectionsQuery = useSectionLoad(token)

  const loaded = loadQuery.data !== undefined
  const loadRows = [...(loadQuery.data ?? [])].sort(
    (left, right) => Number(right.open_minutes) - Number(left.open_minutes),
  )
  const capacity = loadRows[0]?.capacity_minutes ?? 960
  const onDuty = loadRows.filter((row) => takesWork(row.absence))
  const freePeople = loadRows.filter(isFree).length
  const overRows = loadRows.filter(isOver)
  const overPeople = overRows.length
  // Рядки вже за спаданням хвилин, тож перша людина — найбільш завантажена.
  const relieveLink =
    overRows.length > 0 && sessionPages.includes("operator")
      ? `/operator?executor=${overRows[0].id}`
      : undefined
  const avgMinutes =
    onDuty.length === 0
      ? 0
      : onDuty.reduce((sum, row) => sum + Number(row.open_minutes), 0) / onDuty.length
  const avgShare = capacity > 0 ? Math.min(100, (avgMinutes / capacity) * 100) : 0
  const queries = [
    withRouteQuery,
    withoutRouteQuery,
    partsTotalQuery,
    inProgressQuery,
    pausedQuery,
    unassignedQuery,
    loadQuery,
    finishedQuery,
    sectionsQuery,
  ]
  const failed = queries.some((query) => query.isError)
  // Чесний вік сторінки — вік найстарішої цифри на ній.
  const updatedAt = Math.min(...queries.map((query) => query.dataUpdatedAt))
  const people = (value: number) => countText(loadQuery, loaded ? value : undefined)

  const withRoute = countText(withRouteQuery, withRouteQuery.data)
  const partsTotal = countText(partsTotalQuery, partsTotalQuery.data)
  const inProgress = countText(inProgressQuery, inProgressQuery.data)

  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-4 px-4 py-4 sm:px-6">
      <PageHeading title={page.title}>
        <LiveMark updatedAt={updatedAt} failed={failed} />
      </PageHeading>
      {queries.some((query) => query.isLoadingError) ? (
        <p className="text-destructive text-sm">Не вдалося завантажити огляд.</p>
      ) : null}

      <div className="grid gap-3 lg:grid-cols-2">
        <Panel title="Цех зараз" description="Середнє навантаження людей на роботі">
          <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
            <LoadRing share={loaded ? avgShare : undefined} />
            <dl className="grid min-w-44 flex-1 gap-2">
              <RingFact label="На роботі" tint="blue" value={people(onDuty.length) ?? "—"} />
              <RingFact
                label="Зайняті"
                tint="violet"
                value={people(onDuty.length - freePeople) ?? "—"}
              />
              <RingFact
                label="Відсутні"
                tint="gray"
                value={people(loadRows.length - onDuty.length) ?? "—"}
              />
              <p className="text-muted-foreground text-xs">
                {loaded
                  ? `У середньому ${formatMinutes(avgMinutes.toFixed(1))} з ${capacity} хв`
                  : "—"}
              </p>
            </dl>
          </div>
        </Panel>
        <div className="grid grid-cols-2 gap-3">
          <CardLink to="/orders?status=in_progress" label="У роботі" value={inProgress}>
            {(className) => (
              <StatCard
                icon={CirclePlay}
                tint="blue"
                label="У роботі"
                value={inProgress}
                hint="Запущені завдання"
                className={className}
              />
            )}
          </CardLink>
          <CardLink label="Вільні" value={people(freePeople)}>
            {() => (
              <StatCard
                icon={UserCheck}
                tint="green"
                label="Вільні"
                value={people(freePeople)}
                hint="На роботі, без відкритих хвилин"
              />
            )}
          </CardLink>
          <CardLink to={partsLink("/parts")} label="Деталі" value={partsTotal}>
            {(className) => (
              <StatCard
                icon={Box}
                tint="violet"
                label="Деталі"
                value={partsTotal}
                hint="Усі активні в довіднику"
                className={className}
              />
            )}
          </CardLink>
          <CardLink to={partsLink("/parts?has_route=true")} label="З маршрутом" value={withRoute}>
            {(className) => (
              <StatCard
                icon={Route}
                tint="teal"
                label="З маршрутом"
                value={withRoute}
                hint="Активні деталі з операціями"
                className={className}
              />
            )}
          </CardLink>
        </div>
      </div>

      <section className="grid gap-2" aria-labelledby="overview-action">
        <h2 id="overview-action" className="text-[14px] font-semibold">
          Потребує дії
        </h2>
        <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
          <ActionCard
            to="/orders?unassigned=true"
            icon={UserX}
            tint="red"
            label="Без виконавця"
            value={countText(unassignedQuery, unassignedQuery.data)}
            hint="Чекають людину на операції"
            action="Призначити"
          />
          <ActionCard
            to={relieveLink}
            icon={Gauge}
            tint="red"
            label={`Понад ${capacity}`}
            value={people(overPeople)}
            hint="Люди з перевищенням ліміту хвилин"
            action="Розвантажити"
          />
          <ActionCard
            to="/accounting?status=paused"
            icon={Pause}
            tint="amber"
            label="На паузі"
            value={countText(pausedQuery, pausedQuery.data)}
            hint="Призупинені завдання"
            action="Переглянути"
          />
          <ActionCard
            to={partsLink("/parts?has_route=false")}
            icon={Waypoints}
            tint="violet"
            label="Без маршруту"
            value={countText(withoutRouteQuery, withoutRouteQuery.data)}
            hint="Ще без техпроцесу"
            action="До деталей"
          />
        </div>
      </section>

      <div className="grid gap-3 lg:grid-cols-2">
        {finishedQuery.data || !finishedQuery.isError ? (
          <FinishedWeek days={finishedQuery.data} />
        ) : null}
        {sectionsQuery.data || !sectionsQuery.isError ? (
          <SectionsLoad rows={sectionsQuery.data} />
        ) : null}
      </div>

      {loaded ? (
        <LoadList rows={loadRows} capacity={capacity} />
      ) : loadQuery.isError ? null : (
        <Skeleton className="h-48 w-full rounded-xl" />
      )}
    </div>
  )
}
