import { useState } from "react"
import { useQuery } from "@tanstack/react-query"
import { CirclePlay, Hourglass, OctagonPause, Target } from "lucide-react"

import { apiJson, authHeaders } from "@/api/client"
import type { components } from "@/api/schema"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Skeleton } from "@/components/ui/skeleton"
import { IconTile, Panel, PersonAvatar, StatCard } from "@/components/visuals"
import { cn } from "@/lib/utils"
import { duration } from "@/tasks/live"

import { rowButtonClass } from "./accounting-look"
import { operationGroup } from "./operation-groups"
import { PaceBadge, TimeBar, TimeLegend } from "./time-bar"
import { shownKinds, type TimeParts } from "./time-kinds"
import { addDays, shopToday } from "./timesheet-dates"

type Report = components["schemas"]["TimeReportOut"]
export type TimeRow = components["schemas"]["TimeReportRowOut"]
export type TimeSubject = "operation" | "person"

const periods = [
  { days: 1, label: "Сьогодні" },
  { days: 7, label: "7 днів" },
  { days: 30, label: "30 днів" },
] as const

const norm = (row: TimeRow) => Math.round(Number(row.norm_minutes))
const spent = (row: TimeRow) => row.work_minutes + row.queue_minutes + row.idle_minutes
const total = (rows: TimeRow[], value: (row: TimeRow) => number) =>
  rows.reduce((sum, row) => sum + value(row), 0)

export function TimeSubjectIcon({ subject, row }: { subject: TimeSubject; row: TimeRow }) {
  if (subject === "person") return <PersonAvatar id={row.id} name={row.name} />
  const { icon, tint } = operationGroup(row.name)
  return <IconTile icon={icon} tint={tint} />
}

function TimeRows({
  title,
  subject,
  rows,
  onPick,
}: {
  title: string
  subject: TimeSubject
  rows: TimeRow[]
  onPick: (subject: TimeSubject, row: TimeRow) => void
}) {
  // Одна шкала на весь список: довжину смуг можна порівнювати.
  const max = Math.max(1, ...rows.map((row) => Math.max(norm(row), spent(row))))
  return (
    <Panel title={title}>
      {rows.length === 0 ? (
        <p className="text-muted-foreground text-sm">За цей період закритих операцій немає.</p>
      ) : (
        <div className="grid gap-1">
          {rows.map((row) => (
            <Button
              key={row.id}
              type="button"
              variant="ghost"
              className={cn(rowButtonClass, "grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1")}
              onClick={() => onPick(subject, row)}
            >
              <TimeSubjectIcon subject={subject} row={row} />
              <span className="grid min-w-0 gap-1">
                <span className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
                  <span className="min-w-0 font-medium">{row.name}</span>
                  <PaceBadge norm={norm(row)} work={row.work_minutes} />
                </span>
                <TimeBar total={row} norm={norm(row)} max={max} />
                <span className="text-muted-foreground text-xs">
                  Операцій {row.count}
                  {shownKinds(row)
                    .map(
                      ({ key, label }) =>
                        ` · ${label.toLocaleLowerCase("uk-UA")} ${duration((row as TimeParts)[key] ?? 0)}`,
                    )
                    .join("")}
                </span>
              </span>
            </Button>
          ))}
        </div>
      )}
    </Panel>
  )
}

function Totals({ rows }: { rows: TimeRow[] | undefined }) {
  // Без норми порівнювати нема з чим, тож такі рядки в різницю не входять.
  const known = rows?.filter((row) => norm(row) > 0) ?? []
  const over = total(known, (row) => row.work_minutes) - total(known, norm)
  const sum = (value: (row: TimeRow) => number) => rows && duration(total(rows, value))
  return (
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
      <StatCard
        icon={CirclePlay}
        tint="blue"
        label="Робота"
        value={sum((row) => row.work_minutes)}
      />
      <StatCard
        icon={Hourglass}
        tint="amber"
        label="Черга"
        value={sum((row) => row.queue_minutes)}
      />
      <StatCard
        icon={OctagonPause}
        tint="red"
        label="Простій"
        value={sum((row) => row.idle_minutes)}
      />
      <StatCard
        icon={Target}
        tint="teal"
        label={over > 0 ? "Понад норму" : over < 0 ? "Менше норми" : "Проти норми"}
        value={
          rows && (known.length === 0 ? "—" : over === 0 ? "у нормі" : duration(Math.abs(over)))
        }
      />
    </div>
  )
}

export function TimeReport({
  token,
  onPick,
}: {
  token: string
  onPick: (subject: TimeSubject, row: TimeRow) => void
}) {
  const [to, setTo] = useState(shopToday)
  const [from, setFrom] = useState(() => addDays(shopToday(), -29))
  const query = useQuery({
    queryKey: ["accounting", "time", from, to],
    queryFn: () =>
      apiJson<Report>(`/api/accounting/time?date_from=${from}&date_to=${to}`, {
        headers: authHeaders(token),
      }),
  })
  const today = shopToday()
  return (
    <div className="grid gap-4">
      <div className="flex flex-wrap items-center gap-2">
        {periods.map(({ days, label }) => {
          const start = addDays(today, 1 - days)
          return (
            <Button
              key={days}
              type="button"
              variant="outline"
              size="sm"
              aria-pressed={from === start && to === today}
              className="aria-pressed:border-ring aria-pressed:bg-state-work aria-pressed:text-state-work-fg rounded-full"
              onClick={() => {
                setFrom(start)
                setTo(today)
              }}
            >
              {label}
            </Button>
          )
        })}
        <Label htmlFor="time-from">З</Label>
        <Input
          id="time-from"
          type="date"
          className="w-38"
          value={from}
          max={to}
          onChange={(event) => event.target.value && setFrom(event.target.value)}
        />
        <Label htmlFor="time-to">до</Label>
        <Input
          id="time-to"
          type="date"
          className="w-38"
          value={to}
          min={from}
          onChange={(event) => event.target.value && setTo(event.target.value)}
        />
      </div>
      {query.isLoadingError ? (
        <p role="alert" className="text-destructive text-sm">
          {query.error.message}
        </p>
      ) : (
        <>
          <Totals rows={query.data?.operations} />
          <div className="grid gap-1">
            <TimeLegend />
            <p className="text-muted-foreground text-sm">
              Лише операції, закриті за ці дні. Згори ті, де найбільше черги й простою.
            </p>
          </div>
          {query.data ? (
            <div className="grid items-start gap-4 lg:grid-cols-2">
              <TimeRows
                title="За операціями"
                subject="operation"
                rows={query.data.operations}
                onPick={onPick}
              />
              <div className="grid gap-2">
                <TimeRows
                  title="За виконавцями"
                  subject="person"
                  rows={query.data.people}
                  onPick={onPick}
                />
                <p className="text-muted-foreground text-sm">
                  Якщо операцію передали іншому, увесь її час записано останньому виконавцю.
                </p>
              </div>
            </div>
          ) : (
            <Skeleton className="h-64 w-full" />
          )}
        </>
      )}
    </div>
  )
}
