import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"

import { type Shift, ShiftList } from "./shift-list"

/** Підтвердження термінової роботи: що зрушить або що доведеться перервати. */
export function UrgentDialog({
  title,
  text,
  confirm,
  shifts = [],
  busy,
  onConfirm,
  onClose,
}: {
  title: string
  text: string
  confirm: string
  shifts?: Shift[]
  busy: boolean
  onConfirm: () => void
  onClose: () => void
}) {
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{text}</DialogDescription>
        </DialogHeader>
        <ShiftList shifts={shifts} />
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose}>
            Скасувати
          </Button>
          <Button type="button" disabled={busy} onClick={onConfirm}>
            {confirm}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
