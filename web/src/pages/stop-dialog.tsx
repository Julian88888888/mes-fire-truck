import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { idleLabel, type StopReason, stopReasons } from "@/tasks/stops"

/** Чому операцію не можна продовжити. Одне натискання — причина й зупинка разом. */
export function StopDialog({
  target,
  busy,
  onStop,
  onClose,
}: {
  target: string
  busy: boolean
  onStop: (reason: StopReason) => void
  onClose: () => void
}) {
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Чому не можна продовжити?</DialogTitle>
          <DialogDescription>
            {target}. Час операції зупиниться, а людина зможе взяти іншу роботу.
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-2">
          {stopReasons.map((reason) => (
            <Button
              key={reason}
              type="button"
              variant="outline"
              className="min-h-12 justify-start text-base"
              disabled={busy}
              onClick={() => onStop(reason)}
            >
              {idleLabel(reason)}
            </Button>
          ))}
        </div>
      </DialogContent>
    </Dialog>
  )
}
