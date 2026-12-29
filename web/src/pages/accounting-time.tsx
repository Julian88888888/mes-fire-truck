import { useState } from "react"
import { useQuery } from "@tanstack/react-query"
import { type ColumnDef } from "@tanstack/react-table"

import { apiJson, authHeaders } from "@/api/client"
import type { components } from "@/api/schema"
import { DataTable } from "@/components/ui/data-table"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { cn } from "@/lib/utils"
import { duration } from "@/tasks/live"
import { idleLabel } from "@/tasks/stops"

import { QueryCard } from "./query-card"
import { addDays, shopToday } from "./timesheet-dates"

type Report = components["schemas"]["TimeReportOut"]
type Row = components["schemas"]["TimeReportRowOut"]

function columnsFor(name: string): ColumnDef<Row>[] {
  return [
    {
      id: "name",
      header: name,
      cell: ({ row }) => <span className="font-medium">{row.original.name}</span>,
    },
    { id: "count", header: "Операцій", cell: ({ row }) => row.original.count },
    {
      id: "norm",
      header: "Норма",
      cell: ({ row }) => duration(Math.round(Number(row.original.norm_minutes))),
    },
    { id: "work", header: "Робота", cell: ({ row }) => duration(row.original.work_minutes) },
    {
      id: "difference",
      header: "Проти норми",
      cell: ({ row }) => {
        const norm = Math.round(Number(row.original.norm_minutes))
        if (norm === 0) return "норми немає"
        const over = row.original.work_minutes - norm
        if (over === 0) return "у нормі"
        return (
          <span className={cn(over > 0 && "text-state-bad-fg")}>
            {duration(Math.abs(over))} {over > 0 ? "понад" : "менше"}
          </span>
        )
      },
    },
    { id: "queue", header: "Черга", cell: ({ row }) => duration(row.original.queue_minutes) },
    {
      id: "idle",
      header: "Простій",
      cell: ({ row }) => (
        <div className="whitespace-normal">
          <p>{duration(row.original.idle_minutes)}</p>
          {Object.entries(row.original.idle_reasons)
            .filter(([, minutes]) => minutes > 0)
            .map(([reason, minutes]) => (
              <p key={reason} className="text-muted-foreground text-xs">
                {idleLabel(reason)} {duration(minutes)}
              </p>
            ))}
        </div>
      ),
    },
  ]
}

const operationColumns = columnsFor("Операція")
const peopleColumns = columnsFor("Виконавець")

export function TimeReport({ token }: { token: string }) {
  const [to, setTo] = useState(shopToday)
  const [from, setFrom] = useState(() => addDays(shopToday(), -29))
  const query = useQuery({
    queryKey: ["accounting", "time", from, to],
    queryFn: () =>
      apiJson<Report>(`/api/accounting/time?date_from=${from}&date_to=${to}`, {
        headers: authHeaders(token),
      }),
  })
  const empty = "За цей період закритих операцій немає."
  return (
    <div className="grid gap-4">
      <div className="flex flex-wrap items-center gap-2">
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
        <p className="text-muted-foreground text-sm">
          Лише операції, закриті за ці дні. Згори ті, де найбільше черги й простою.
        </p>
      </div>
      <QueryCard query={query}>
        {(report) => (
          <DataTable columns={operationColumns} data={report.operations} emptyMessage={empty} />
        )}
      </QueryCard>
      <p className="text-muted-foreground text-sm">
        Якщо операцію передали іншому, увесь її час записано останньому виконавцю.
      </p>
      <QueryCard query={query}>
        {(report) => (
          <DataTable columns={peopleColumns} data={report.people} emptyMessage={empty} />
        )}
      </QueryCard>
    </div>
  )
}
