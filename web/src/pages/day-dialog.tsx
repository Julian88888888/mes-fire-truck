import { shortDate, shortTime } from "@/absence"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"

import {
  type ExtraWork,
  personName,
  type TimesheetDay,
  type TimesheetPerson,
  useExtraWork,
} from "./timesheet-api"
import { dayHint } from "./timesheet-list"

export type PickedDay = { person: TimesheetPerson; day: TimesheetDay }

/** Клітинка табеля: що записано в цей день і що можна записати. */
export function DayDialog({
  token,
  person,
  day,
  canApprove,
  onAbsence,
  onExtra,
  onClose,
}: PickedDay & {
  token: string
  canApprove: boolean
  onAbsence: () => void
  /** Без запису — новий додатковий час. */
  onExtra: (row: ExtraWork | null) => void
  onClose: () => void
}) {
  const query = useExtraWork(token, day.date)
  const rows = (query.data ?? []).filter(
    (row) => row.person.id === person.id && row.work_date === day.date,
  )
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>
            {personName(person)}, {shortDate(day.date)}
          </DialogTitle>
          <DialogDescription>Зараз: {dayHint(day)}.</DialogDescription>
        </DialogHeader>
        <div className="grid gap-2">
          <Button type="button" variant="outline" className="min-h-11" onClick={onAbsence}>
            Відсутність або запізнення
          </Button>
          {rows.map((row) => (
            <Button
              key={row.id}
              type="button"
              variant="outline"
              className="min-h-11"
              // Погоджене змінює лише той, хто погоджує.
              disabled={row.status === "approved" && !canApprove}
              onClick={() => onExtra(row)}
            >
              Змінити додатковий час {shortTime(row.start_time)}–{shortTime(row.end_time)}
            </Button>
          ))}
          <Button
            type="button"
            variant="outline"
            className="min-h-11"
            onClick={() => onExtra(null)}
          >
            Додати додатковий час
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}
