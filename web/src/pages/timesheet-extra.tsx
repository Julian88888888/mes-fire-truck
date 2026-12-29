import { useState } from "react"
import { useMutation, useQueryClient } from "@tanstack/react-query"
import { type ColumnDef } from "@tanstack/react-table"
import { FileText } from "lucide-react"
import { toast } from "sonner"

import { shortDate, shortTime } from "@/absence"
import { RowAction } from "@/components/row-action"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { DataTable } from "@/components/ui/data-table"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"

import { ConfirmDialog } from "./confirm-dialog"
import { MemoDialog } from "./memo-dialog"
import { PeoplePicker } from "./people-picker"
import { QueryCard } from "./query-card"
import {
  type ExtraWork,
  type PersonRef,
  personName,
  refreshPresence,
  send,
  type Shifts,
  useExtraWork,
} from "./timesheet-api"
import { hours, nextSaturday, shopToday } from "./timesheet-dates"
import { type ExtraGroup, groupExtra, groupTitle } from "./timesheet-extra-groups"

export function ExtraTab({
  token,
  people,
  canEdit,
  canApprove,
}: {
  token: string
  people: PersonRef[]
  canEdit: boolean
  canApprove: boolean
}) {
  const queryClient = useQueryClient()
  const [day, setDay] = useState("")
  const [adding, setAdding] = useState(false)
  const [editing, setEditing] = useState<ExtraWork | null>(null)
  const [removing, setRemoving] = useState<ExtraWork | null>(null)
  const [memo, setMemo] = useState<ExtraGroup | null>(null)
  const query = useExtraWork(token, day)

  const statusMutation = useMutation({
    mutationFn: (body: { ids: number[]; status: "draft" | "approved" }) =>
      send<Shifts>(token, "PUT", "/extra/status", body),
    onSuccess: async (result, { status }) => {
      toast.success(status === "approved" ? "Час погоджено." : "Повернуто в чернетки.", {
        description: shiftNote(result),
      })
      await refreshPresence(queryClient)
    },
    onError: (error: Error) => toast.error(error.message),
  })
  const deleteMutation = useMutation({
    mutationFn: (row: ExtraWork) => send<void>(token, "DELETE", `/extra/${row.id}`),
    onSuccess: () => toast.success("Запис видалено."),
    onError: (error: Error) => toast.error(error.message),
    onSettled: () => {
      setRemoving(null)
      return refreshPresence(queryClient)
    },
  })

  const columns: ColumnDef<ExtraWork>[] = [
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
    {
      id: "note",
      header: "Вид роботи",
      cell: ({ row }) => (
        <p className="min-w-32 whitespace-normal">{row.original.work_note || "—"}</p>
      ),
    },
    {
      id: "time",
      header: "Години",
      cell: ({ row }) => hours(row.original.minutes),
    },
    {
      id: "status",
      header: "Стан",
      cell: ({ row }) =>
        row.original.status === "approved" ? (
          <Badge
            className="bg-state-done text-state-done-fg"
            title={
              row.original.approved_by_name
                ? `Погодив: ${row.original.approved_by_name}`
                : undefined
            }
          >
            Погоджено
          </Badge>
        ) : (
          <Badge variant="outline">Чекає погодження</Badge>
        ),
    },
    ...(canEdit
      ? [
          {
            id: "actions",
            header: () => <span className="sr-only">Дії</span>,
            cell: ({ row }) => {
              const approved = row.original.status === "approved"
              const target = describe(row.original)
              return (
                <div className="flex justify-end gap-1">
                  {canApprove ? (
                    <RowAction
                      action={approved ? "reopen" : "approve"}
                      target={target}
                      disabled={statusMutation.isPending}
                      onClick={() =>
                        statusMutation.mutate({
                          ids: [row.original.id],
                          status: approved ? "draft" : "approved",
                        })
                      }
                    />
                  ) : null}
                  {canApprove || !approved ? (
                    <>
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
                    </>
                  ) : null}
                </div>
              )
            },
          } satisfies ColumnDef<ExtraWork>,
        ]
      : []),
  ]

  return (
    <div className="grid gap-4">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <Label htmlFor="extra-filter">День</Label>
          <Input
            id="extra-filter"
            type="date"
            className="w-38"
            value={day}
            onChange={(event) => setDay(event.target.value)}
          />
          {day ? (
            <Button type="button" variant="ghost" size="sm" onClick={() => setDay("")}>
              Усі дні
            </Button>
          ) : null}
        </div>
        {canEdit ? (
          <Button type="button" onClick={() => setAdding(true)}>
            Додати час
          </Button>
        ) : null}
      </div>
      {query.data?.length ? (
        groupExtra(query.data).map((group) => {
          const drafts = group.rows.filter((row) => row.status === "draft")
          return (
            <Card key={group.key} className="gap-0 py-0">
              <CardContent className="px-0">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b p-3">
                  <h3 className="font-medium">{groupTitle(group)}</h3>
                  <div className="flex gap-2">
                    {canApprove && drafts.length > 0 ? (
                      <Button
                        type="button"
                        size="sm"
                        variant="secondary"
                        disabled={statusMutation.isPending}
                        onClick={() =>
                          statusMutation.mutate({
                            ids: drafts.map((row) => row.id),
                            status: "approved",
                          })
                        }
                      >
                        Погодити всіх ({drafts.length})
                      </Button>
                    ) : null}
                    {canEdit ? (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        aria-label={`Службова у Word: ${groupTitle(group)}`}
                        onClick={() => setMemo(group)}
                      >
                        <FileText aria-hidden />
                        Word
                      </Button>
                    ) : null}
                  </div>
                </div>
                <DataTable columns={columns} data={group.rows} />
              </CardContent>
            </Card>
          )
        })
      ) : (
        <QueryCard query={query}>
          {() => (
            <p className="text-muted-foreground p-8 text-center">
              {day ? "На цей день додаткового часу немає." : "Додаткового часу ще немає."}
            </p>
          )}
        </QueryCard>
      )}
      {adding || editing ? (
        <ExtraDialog
          token={token}
          people={people}
          row={editing}
          onClose={() => {
            setAdding(false)
            setEditing(null)
          }}
        />
      ) : null}
      {memo ? <MemoDialog token={token} group={memo} onClose={() => setMemo(null)} /> : null}
      <ConfirmDialog
        open={removing !== null}
        title="Видалити додатковий час?"
        text={removing ? describe(removing) : ""}
        busy={deleteMutation.isPending}
        onConfirm={() => removing && deleteMutation.mutate(removing)}
        onClose={() => setRemoving(null)}
      />
    </div>
  )
}

/** Коротко для сповіщення: які наряди зміняться. */
function shiftNote({ shifted = [] }: Shifts) {
  if (shifted.length === 0) return undefined
  const names = shifted.slice(0, 3).map((row) => row.order_number)
  const rest = shifted.length - names.length
  return `Змінилася дата готовності: ${names.join(", ")}${rest > 0 ? ` і ще ${rest}` : ""}.`
}

function describe(row: ExtraWork) {
  return `${personName(row.person)}, ${shortDate(row.work_date)}`
}

const presets = [
  { label: "До 19:00", start: "17:00", end: "19:00", saturday: false },
  { label: "До 20:00", start: "17:00", end: "20:00", saturday: false },
  { label: "Субота 8:00–17:00", start: "08:00", end: "17:00", saturday: true },
]

export function ExtraDialog({
  token,
  people,
  row,
  initial,
  onClose,
}: {
  token: string
  people: PersonRef[]
  /** Запис, який змінюють; без нього — новий для кількох людей. */
  row: ExtraWork | null
  /** Людина й день, з клітинки яких відкрито форму. */
  initial?: { personId: number; day: string }
  onClose: () => void
}) {
  const queryClient = useQueryClient()
  const [ids, setIds] = useState<number[]>(() => (initial ? [initial.personId] : []))
  const [day, setDay] = useState(() => row?.work_date ?? initial?.day ?? shopToday())
  const [start, setStart] = useState(() => shortTime(row?.start_time ?? "17:00"))
  const [end, setEnd] = useState(() => shortTime(row?.end_time ?? "20:00"))
  const [note, setNote] = useState(row?.work_note ?? "")
  // Окремий вид роботи людини; порожній — спільний.
  const [notes, setNotes] = useState<Record<number, string>>({})

  const saveMutation = useMutation({
    mutationFn: () =>
      row
        ? send<unknown>(token, "PATCH", `/extra/${row.id}`, {
            work_date: day,
            start_time: start,
            end_time: end,
            work_note: note,
          })
        : send<unknown>(token, "POST", "/extra", {
            user_ids: ids,
            work_date: day,
            start_time: start,
            end_time: end,
            work_note: note,
            notes: Object.fromEntries(
              ids.flatMap((id) => (notes[id]?.trim() ? [[id, notes[id].trim()]] : [])),
            ),
          }),
    onSuccess: async () => {
      toast.success(row ? "Запис змінено." : "Записано. Час зарахується після погодження.")
      onClose()
      await refreshPresence(queryClient)
    },
  })

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[92svh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Додатковий час</DialogTitle>
          <DialogDescription>
            {row
              ? `${describe(row)}. ${row.status === "approved" ? "Погоджений запис лишиться погодженим." : "Запис чекає погодження."}`
              : "У табель потрапляє лише погоджений час. Перерви віднімаються самі."}
          </DialogDescription>
        </DialogHeader>
        <form
          className="grid gap-4"
          onSubmit={(event) => {
            event.preventDefault()
            saveMutation.mutate()
          }}
        >
          <div className="flex flex-wrap gap-2">
            {presets.map((preset) => (
              <Button
                key={preset.label}
                type="button"
                variant="outline"
                size="sm"
                onClick={() => {
                  setStart(preset.start)
                  setEnd(preset.end)
                  if (preset.saturday) setDay(nextSaturday(day))
                }}
              >
                {preset.label}
              </Button>
            ))}
          </div>
          <div className="grid gap-4 sm:grid-cols-3">
            <div className="grid gap-2">
              <Label htmlFor="extra-day">День</Label>
              <Input
                id="extra-day"
                type="date"
                required
                value={day}
                onChange={(event) => setDay(event.target.value)}
              />
            </div>
            <div className="grid gap-2">
              <Label htmlFor="extra-start">Початок</Label>
              <Input
                id="extra-start"
                type="time"
                required
                value={start}
                onChange={(event) => setStart(event.target.value)}
              />
            </div>
            <div className="grid gap-2">
              <Label htmlFor="extra-end">Кінець</Label>
              <Input
                id="extra-end"
                type="time"
                required
                value={end}
                onChange={(event) => setEnd(event.target.value)}
              />
            </div>
          </div>
          {row ? null : <PeoplePicker people={people} value={ids} onChange={setIds} />}
          <div className="grid gap-2">
            <Label htmlFor="extra-note">
              {ids.length > 1 ? "Вид роботи для всіх" : "Вид роботи"}
            </Label>
            <Input
              id="extra-note"
              maxLength={500}
              value={note}
              onChange={(event) => setNote(event.target.value)}
            />
          </div>
          {ids.length > 1 ? (
            <details className="border-border rounded-lg border p-3">
              <summary className="cursor-pointer text-sm font-medium">
                Окремий вид роботи для кожного
              </summary>
              <div className="mt-3 grid max-h-52 gap-2 overflow-y-auto">
                {people
                  .filter((person) => ids.includes(person.id))
                  .map((person) => (
                    <div key={person.id} className="grid items-center gap-1 sm:grid-cols-2">
                      <Label htmlFor={`extra-note-${person.id}`} className="font-normal">
                        {personName(person)}
                      </Label>
                      <Input
                        id={`extra-note-${person.id}`}
                        maxLength={500}
                        placeholder={note || "як у всіх"}
                        value={notes[person.id] ?? ""}
                        onChange={(event) =>
                          setNotes((current) => ({ ...current, [person.id]: event.target.value }))
                        }
                      />
                    </div>
                  ))}
              </div>
            </details>
          ) : null}
          {saveMutation.isError ? (
            <p role="alert" className="text-destructive text-sm">
              {saveMutation.error.message}
            </p>
          ) : null}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              Скасувати
            </Button>
            <Button type="submit" disabled={(!row && ids.length === 0) || saveMutation.isPending}>
              Записати
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
