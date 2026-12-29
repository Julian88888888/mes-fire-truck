import { useState } from "react"
import { useMutation, useQueryClient } from "@tanstack/react-query"
import { type ColumnDef } from "@tanstack/react-table"
import { X } from "lucide-react"
import { toast } from "sonner"

import { shortDate, shortTime } from "@/absence"
import { RowAction } from "@/components/row-action"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"

import { ConfirmDialog } from "./confirm-dialog"
import { PeoplePicker } from "./people-picker"
import { QueryCard } from "./query-card"
import {
  type PersonRef,
  personName,
  refreshPresence,
  type Schedule,
  type ScheduleVersion,
  send,
  type UserSchedule,
  useAssignments,
  useSchedules,
} from "./timesheet-api"
import { hours, shopToday } from "./timesheet-dates"

const range = (row: { start_time: string; end_time: string }) =>
  `${shortTime(row.start_time)}–${shortTime(row.end_time)}`

const versionText = (version: ScheduleVersion) =>
  `${range(version)} · ${hours(version.minutes)} год`

/** Дія з графіком: повідомлення й оновлення списків однакові для всіх. */
function useScheduleAction(token: string, onDone?: () => void) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (request: { method: string; path: string; body?: unknown; message: string }) =>
      send(token, request.method, request.path, request.body),
    onSuccess: async (_result, { message }) => {
      toast.success(message)
      onDone?.()
      await refreshPresence(queryClient)
    },
  })
}

export function SchedulesTab({
  token,
  people,
  canEdit,
}: {
  token: string
  people: PersonRef[]
  canEdit: boolean
}) {
  const schedulesQuery = useSchedules(token)
  const assignmentsQuery = useAssignments(token)
  const [editing, setEditing] = useState<Schedule | "new" | null>(null)
  const [assigning, setAssigning] = useState(false)
  const [ending, setEnding] = useState<UserSchedule | null>(null)
  const [removing, setRemoving] = useState<UserSchedule | null>(null)
  const action = useScheduleAction(token, () => setRemoving(null))
  const showError = { onError: (error: Error) => toast.error(error.message) }
  const assignable = (schedulesQuery.data ?? []).filter((row) => row.is_active && !row.is_default)

  const scheduleColumns: ColumnDef<Schedule>[] = [
    {
      id: "name",
      header: "Графік",
      cell: ({ row }) => (
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-medium">{row.original.name}</span>
          {row.original.is_default ? <Badge variant="secondary">Для всіх</Badge> : null}
          {row.original.is_active ? null : <Badge variant="outline">Вимкнений</Badge>}
        </div>
      ),
    },
    {
      id: "time",
      header: "Час",
      cell: ({ row }) => (
        <>
          <p>{versionText(row.original.current)}</p>
          {row.original.upcoming.map((version) => (
            <p key={version.valid_from} className="text-muted-foreground text-xs">
              з {shortDate(version.valid_from)}: {versionText(version)}
            </p>
          ))}
        </>
      ),
    },
    {
      id: "breaks",
      header: "Перерви",
      cell: ({ row }) => (
        <p className="min-w-40 whitespace-normal">
          {row.original.current.breaks.map(range).join(", ") || "—"}
        </p>
      ),
    },
    ...(canEdit
      ? [
          {
            id: "actions",
            header: () => <span className="sr-only">Дії</span>,
            cell: ({ row }) => {
              const { id, name, is_active: active, is_default: main } = row.original
              return (
                <div className="flex justify-end gap-1">
                  <RowAction action="edit" target={name} onClick={() => setEditing(row.original)} />
                  {main ? null : (
                    <RowAction
                      action={active ? "disable" : "enable"}
                      target={name}
                      disabled={action.isPending}
                      onClick={() =>
                        action.mutate(
                          {
                            method: "PUT",
                            path: `/schedules/${id}/status`,
                            body: { is_active: !active },
                            message: active ? "Графік вимкнено." : "Графік увімкнено.",
                          },
                          showError,
                        )
                      }
                    />
                  )}
                </div>
              )
            },
          } satisfies ColumnDef<Schedule>,
        ]
      : []),
  ]

  const assignmentColumns: ColumnDef<UserSchedule>[] = [
    {
      id: "person",
      header: "Людина",
      cell: ({ row }) => <span className="font-medium">{personName(row.original.person)}</span>,
    },
    { accessorKey: "schedule_name", header: "Графік" },
    {
      id: "dates",
      header: "Дні",
      cell: ({ row }) =>
        `${shortDate(row.original.date_from)} – ${row.original.date_to ? shortDate(row.original.date_to) : "без кінця"}`,
    },
    ...(canEdit
      ? [
          {
            id: "actions",
            header: () => <span className="sr-only">Дії</span>,
            cell: ({ row }) => {
              const target = `${personName(row.original.person)}, ${row.original.schedule_name}`
              return (
                <div className="flex justify-end gap-1">
                  <RowAction
                    action="edit"
                    target={target}
                    onClick={() => setEnding(row.original)}
                  />
                  <RowAction
                    action="delete"
                    target={target}
                    onClick={() => setRemoving(row.original)}
                  />
                </div>
              )
            },
          } satisfies ColumnDef<UserSchedule>,
        ]
      : []),
  ]

  return (
    <div className="grid gap-6">
      <section className="grid gap-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-medium">Графіки роботи</h2>
          {canEdit ? (
            <Button type="button" onClick={() => setEditing("new")}>
              Новий графік
            </Button>
          ) : null}
        </div>
        <QueryCard query={schedulesQuery}>
          {(rows) => <DataTable columns={scheduleColumns} data={rows} />}
        </QueryCard>
      </section>
      <section className="grid gap-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="font-medium">Хто працює за іншим графіком</h2>
            <p className="text-muted-foreground text-sm">
              Решта людей працює за основним, з понеділка по п’ятницю.
            </p>
          </div>
          {canEdit ? (
            <Button
              type="button"
              variant="outline"
              disabled={assignable.length === 0}
              onClick={() => setAssigning(true)}
            >
              Призначити графік
            </Button>
          ) : null}
        </div>
        <QueryCard query={assignmentsQuery}>
          {(rows) => (
            <DataTable
              columns={assignmentColumns}
              data={rows}
              emptyMessage="Усі працюють за основним графіком."
            />
          )}
        </QueryCard>
      </section>
      {editing ? (
        <ScheduleDialog
          token={token}
          schedule={editing === "new" ? undefined : editing}
          onClose={() => setEditing(null)}
        />
      ) : null}
      {assigning ? (
        <AssignDialog
          token={token}
          people={people}
          schedules={assignable}
          onClose={() => setAssigning(false)}
        />
      ) : null}
      {ending ? (
        <EndDialog token={token} assignment={ending} onClose={() => setEnding(null)} />
      ) : null}
      <ConfirmDialog
        open={removing !== null}
        title="Видалити призначення?"
        text={
          removing
            ? `${personName(removing.person)} на всі ці дні повернеться до основного графіка, разом із минулими.`
            : ""
        }
        busy={action.isPending}
        onConfirm={() =>
          removing &&
          action.mutate(
            {
              method: "DELETE",
              path: `/assignments/${removing.id}`,
              message: "Призначення видалено.",
            },
            showError,
          )
        }
        onClose={() => setRemoving(null)}
      />
    </div>
  )
}

type BreakRow = { start_time: string; end_time: string }

function ScheduleDialog({
  token,
  schedule,
  onClose,
}: {
  token: string
  schedule?: Schedule
  onClose: () => void
}) {
  const today = shopToday()
  // Якщо нові години вже заплановано, далі правимо саме їх.
  const latest = schedule?.upcoming.at(-1) ?? schedule?.current
  const [name, setName] = useState(schedule?.name ?? "")
  const [start, setStart] = useState(shortTime(latest?.start_time ?? "08:00"))
  const [end, setEnd] = useState(shortTime(latest?.end_time ?? "17:00"))
  const [breaks, setBreaks] = useState<BreakRow[]>(
    (latest?.breaks ?? []).map((row) => ({
      start_time: shortTime(row.start_time),
      end_time: shortTime(row.end_time),
    })),
  )
  const [validFrom, setValidFrom] = useState(
    latest && latest.valid_from > today ? latest.valid_from : today,
  )
  const action = useScheduleAction(token, onClose)

  const changeBreak = (index: number, change: Partial<BreakRow>) =>
    setBreaks((current) =>
      current.map((row, position) => (position === index ? { ...row, ...change } : row)),
    )

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[92svh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{schedule ? "Змінити графік" : "Новий графік"}</DialogTitle>
          <DialogDescription>
            {schedule
              ? "Новий час діє з обраного дня. Попередні дні не перераховуються."
              : "Після збереження графік можна призначити людям."}
          </DialogDescription>
        </DialogHeader>
        <form
          className="grid gap-4"
          onSubmit={(event) => {
            event.preventDefault()
            action.mutate({
              method: schedule ? "PUT" : "POST",
              path: schedule ? `/schedules/${schedule.id}` : "/schedules",
              body: {
                name,
                start_time: start,
                end_time: end,
                breaks,
                ...(schedule ? { valid_from: validFrom } : {}),
              },
              message: "Графік збережено.",
            })
          }}
        >
          <div className="grid gap-2">
            <Label htmlFor="schedule-name">Назва</Label>
            <Input
              id="schedule-name"
              required
              maxLength={200}
              value={name}
              onChange={(event) => setName(event.target.value)}
            />
          </div>
          <div className="grid gap-4 sm:grid-cols-3">
            <div className="grid gap-2">
              <Label htmlFor="schedule-start">Початок</Label>
              <Input
                id="schedule-start"
                type="time"
                required
                value={start}
                onChange={(event) => setStart(event.target.value)}
              />
            </div>
            <div className="grid gap-2">
              <Label htmlFor="schedule-end">Кінець</Label>
              <Input
                id="schedule-end"
                type="time"
                required
                value={end}
                onChange={(event) => setEnd(event.target.value)}
              />
            </div>
            {schedule ? (
              <div className="grid gap-2">
                <Label htmlFor="schedule-from">Діє з</Label>
                <Input
                  id="schedule-from"
                  type="date"
                  required
                  min={today}
                  value={validFrom}
                  onChange={(event) => setValidFrom(event.target.value)}
                />
              </div>
            ) : null}
          </div>
          <fieldset className="grid gap-2">
            <legend className="mb-2 text-sm font-medium">Перерви</legend>
            {breaks.map((row, index) => (
              <div key={index} className="flex items-center gap-2">
                <Input
                  type="time"
                  required
                  className="w-28"
                  aria-label={`Початок перерви ${index + 1}`}
                  value={row.start_time}
                  onChange={(event) => changeBreak(index, { start_time: event.target.value })}
                />
                –
                <Input
                  type="time"
                  required
                  className="w-28"
                  aria-label={`Кінець перерви ${index + 1}`}
                  value={row.end_time}
                  onChange={(event) => changeBreak(index, { end_time: event.target.value })}
                />
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  aria-label={`Прибрати перерву ${index + 1}`}
                  onClick={() =>
                    setBreaks((current) => current.filter((_, position) => position !== index))
                  }
                >
                  <X />
                </Button>
              </div>
            ))}
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="justify-self-start"
              onClick={() => setBreaks((current) => [...current, { start_time: "", end_time: "" }])}
            >
              Додати перерву
            </Button>
          </fieldset>
          <FormEnd action={action} onClose={onClose} />
        </form>
      </DialogContent>
    </Dialog>
  )
}

function AssignDialog({
  token,
  people,
  schedules,
  onClose,
}: {
  token: string
  people: PersonRef[]
  schedules: Schedule[]
  onClose: () => void
}) {
  const [ids, setIds] = useState<number[]>([])
  const [scheduleId, setScheduleId] = useState(String(schedules[0]?.id ?? ""))
  const [first, setFirst] = useState(shopToday)
  const [last, setLast] = useState("")
  const action = useScheduleAction(token, onClose)
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[92svh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Призначити графік</DialogTitle>
          <DialogDescription>
            У ці дні людина працює за обраним графіком замість основного.
          </DialogDescription>
        </DialogHeader>
        <form
          className="grid gap-4"
          onSubmit={(event) => {
            event.preventDefault()
            action.mutate({
              method: "POST",
              path: "/assignments",
              body: {
                user_ids: ids,
                schedule_id: Number(scheduleId),
                date_from: first,
                date_to: last || null,
              },
              message: "Графік призначено.",
            })
          }}
        >
          <div className="grid gap-2">
            <Label>Графік</Label>
            <Select value={scheduleId} onValueChange={setScheduleId}>
              <SelectTrigger className="w-full" aria-label="Графік">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {schedules.map((row) => (
                  <SelectItem key={row.id} value={String(row.id)}>
                    {row.name}, {range(row.current)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="grid gap-2">
              <Label htmlFor="assign-from">Перший день</Label>
              <Input
                id="assign-from"
                type="date"
                required
                value={first}
                onChange={(event) => setFirst(event.target.value)}
              />
            </div>
            <div className="grid gap-2">
              <Label htmlFor="assign-to">Останній день, якщо відомий</Label>
              <Input
                id="assign-to"
                type="date"
                min={first}
                value={last}
                onChange={(event) => setLast(event.target.value)}
              />
            </div>
          </div>
          <PeoplePicker people={people} value={ids} onChange={setIds} />
          <FormEnd action={action} disabled={ids.length === 0} onClose={onClose} />
        </form>
      </DialogContent>
    </Dialog>
  )
}

function EndDialog({
  token,
  assignment,
  onClose,
}: {
  token: string
  assignment: UserSchedule
  onClose: () => void
}) {
  const [last, setLast] = useState(assignment.date_to ?? "")
  const action = useScheduleAction(token, onClose)
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Останній день за графіком</DialogTitle>
          <DialogDescription>
            {personName(assignment.person)}, «{assignment.schedule_name}» з{" "}
            {shortDate(assignment.date_from)}. Далі людина працює за основним.
          </DialogDescription>
        </DialogHeader>
        <form
          className="grid gap-4"
          onSubmit={(event) => {
            event.preventDefault()
            action.mutate({
              method: "PATCH",
              path: `/assignments/${assignment.id}`,
              body: { date_to: last },
              message: "Дату змінено.",
            })
          }}
        >
          <div className="grid gap-2">
            <Label htmlFor="assign-end">Останній день</Label>
            <Input
              id="assign-end"
              type="date"
              required
              min={assignment.date_from}
              max={assignment.date_to ?? undefined}
              value={last}
              onChange={(event) => setLast(event.target.value)}
            />
          </div>
          <FormEnd action={action} onClose={onClose} />
        </form>
      </DialogContent>
    </Dialog>
  )
}

function FormEnd({
  action,
  disabled = false,
  onClose,
}: {
  action: ReturnType<typeof useScheduleAction>
  disabled?: boolean
  onClose: () => void
}) {
  return (
    <>
      {action.isError ? (
        <p role="alert" className="text-destructive text-sm">
          {action.error.message}
        </p>
      ) : null}
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onClose}>
          Скасувати
        </Button>
        <Button type="submit" disabled={disabled || action.isPending}>
          Зберегти
        </Button>
      </DialogFooter>
    </>
  )
}
