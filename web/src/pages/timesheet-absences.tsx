import { useState } from "react"
import { useMutation, useQueryClient } from "@tanstack/react-query"
import { type ColumnDef } from "@tanstack/react-table"
import { toast } from "sonner"

import { kinds, partText, shortDate } from "@/absence"
import { RowAction } from "@/components/row-action"
import { Badge } from "@/components/ui/badge"
import { DataTable } from "@/components/ui/data-table"

import { AbsenceDialog } from "./absence-dialog"
import { ConfirmDialog } from "./confirm-dialog"
import { PeriodBar } from "./period-bar"
import { QueryCard } from "./query-card"
import {
  type Absence,
  type PersonRef,
  personName,
  refreshPresence,
  send,
  useAbsences,
} from "./timesheet-api"
import { type Period, periodRange, shopToday } from "./timesheet-dates"

function when(row: Absence) {
  const part = partText(row)
  if (part) return `${shortDate(row.date_from)}, немає ${part}`
  if (row.date_to === row.date_from) return shortDate(row.date_from)
  return `${shortDate(row.date_from)} – ${row.date_to ? shortDate(row.date_to) : "ще не закрито"}`
}

export function AbsencesTab({
  token,
  people,
  canEdit,
}: {
  token: string
  people: PersonRef[]
  canEdit: boolean
}) {
  const queryClient = useQueryClient()
  const today = shopToday()
  const [period, setPeriod] = useState<Period>({ mode: "month", date: today })
  const [editing, setEditing] = useState<Absence | null>(null)
  const [removing, setRemoving] = useState<Absence | null>(null)
  const { from, to } = periodRange(period)
  const query = useAbsences(token, from, to)

  const deleteMutation = useMutation({
    mutationFn: (row: Absence) => send<void>(token, "DELETE", `/absences/${row.id}`),
    onSuccess: () => toast.success("Запис видалено."),
    onError: (error: Error) => toast.error(error.message),
    onSettled: () => {
      setRemoving(null)
      return refreshPresence(queryClient)
    },
  })

  const columns: ColumnDef<Absence>[] = [
    {
      id: "person",
      header: "Людина",
      cell: ({ row }) => (
        <div className="min-w-44 whitespace-normal">
          <p className="font-medium">{personName(row.original.person)}</p>
          <p className="text-muted-foreground text-xs">
            {row.original.person.profession_name ?? "Без професії"}
          </p>
        </div>
      ),
    },
    { id: "kind", header: "Причина", cell: ({ row }) => kinds[row.original.kind].label },
    {
      id: "when",
      header: "Коли",
      cell: ({ row }) => {
        const { date_from: first, date_to: last } = row.original
        return (
          <div className="flex items-center gap-2">
            {when(row.original)}
            {first > today ? (
              <Badge variant="outline">Попереду</Badge>
            ) : last === null || last >= today ? (
              <Badge variant="secondary">Сьогодні</Badge>
            ) : null}
          </div>
        )
      },
    },
    {
      id: "note",
      header: "Примітка",
      cell: ({ row }) => <p className="min-w-32 whitespace-normal">{row.original.note || "—"}</p>,
    },
    ...(canEdit
      ? [
          {
            id: "actions",
            header: () => <span className="sr-only">Дії</span>,
            cell: ({ row }) => {
              const target = `${personName(row.original.person)}, ${when(row.original)}`
              return (
                <div className="flex justify-end gap-1">
                  <RowAction
                    action="edit"
                    target={target}
                    onClick={() => setEditing(row.original)}
                  />
                  <RowAction
                    action="delete"
                    target={target}
                    onClick={() => setRemoving(row.original)}
                  />
                </div>
              )
            },
          } satisfies ColumnDef<Absence>,
        ]
      : []),
  ]

  return (
    <div className="grid gap-4">
      <PeriodBar period={period} onChange={setPeriod} />
      <QueryCard query={query}>
        {(rows) => (
          <DataTable
            columns={columns}
            data={rows}
            emptyMessage="За цей період відсутностей не записано."
          />
        )}
      </QueryCard>
      {editing ? (
        <AbsenceDialog
          token={token}
          people={people}
          absence={editing}
          onClose={() => setEditing(null)}
        />
      ) : null}
      <ConfirmDialog
        open={removing !== null}
        title="Видалити запис?"
        text={
          removing
            ? `${personName(removing.person)}: ${kinds[removing.kind].label}, ${when(removing)}. Ці дні знову рахуватимуться робочими.`
            : ""
        }
        busy={deleteMutation.isPending}
        onConfirm={() => removing && deleteMutation.mutate(removing)}
        onClose={() => setRemoving(null)}
      />
    </div>
  )
}
