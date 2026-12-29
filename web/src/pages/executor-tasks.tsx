import { type ReactNode, useEffect, useState } from "react"
import type { UseMutationResult } from "@tanstack/react-query"

import type { components } from "@/api/schema"
import { QuantityStepper } from "@/components/quantity-stepper"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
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
import { cn } from "@/lib/utils"
import { momentText } from "@/tasks/live"
import { idleLabel } from "@/tasks/stops"
import { SCRAP_REASONS } from "@/tasks/types"

import { formatStepWork } from "./order-time"

export type PerformerQueue = components["schemas"]["PerformerQueueOut"]
export type PerformerTask = components["schemas"]["PerformerTaskOut"]
type PerformerDone = components["schemas"]["PerformerDoneOut"]
export type StartInput = { stepId: number; note?: string }

const BIG = "min-h-12 max-[481px]:h-[76px] max-[481px]:text-2xl"
// На телефоні головна кнопка на всю ширину, дві інші — під нею навпіл.
const MAIN = `${BIG} max-[481px]:w-full`
const HALF = `${BIG} max-[481px]:flex-1`
export const taskTitle = (task: PerformerTask) =>
  `${task.order_number} · ${task.part_code} ${task.part_name}`

function formatMinutes(value: string | number | null | undefined) {
  if (value == null || value === "") return "—"
  const text = String(value)
  return text.includes(".") ? text.replace(/\.?0+$/, "") || "0" : text
}

/** Чому зараз час не рахується. */
export function timeNote(queue: PerformerQueue) {
  const until = queue.time_until ? momentText(queue.time_until) : ""
  if (queue.time_kind === "work") return ""
  if (queue.time_kind === "break") {
    return `Перерва${until ? ` до ${until.replace(/^о /, "")}` : ""}. Час операції не рахується.`
  }
  if (queue.time_kind === "draft") {
    return "Додатковий час ще не погоджено. Коли погодять, відпрацьоване зарахується."
  }
  if (queue.time_kind === "away") return "За табелем вас зараз немає. Час операції не рахується."
  return `Зараз поза графіком, час операції не рахується.${until ? ` Робочий час почнеться ${until}.` : ""}`
}

function TaskCard({
  task,
  label,
  children,
}: {
  task: PerformerTask
  label: string
  children?: ReactNode
}) {
  const running = task.status === "in_progress" && !task.broken
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!running) return
    const timer = window.setInterval(() => setNow(Date.now()), 15_000)
    return () => window.clearInterval(timer)
  }, [running])
  return (
    <Card
      className={cn(
        "max-[481px]:rounded-[14px] max-[481px]:py-3.5",
        task.hot && !running && "hot-blink",
      )}
    >
      <CardHeader>
        <CardTitle className="text-base">{taskTitle(task)}</CardTitle>
      </CardHeader>
      <CardContent className="grid gap-3 text-sm max-[481px]:px-3.5 max-[481px]:text-base">
        <p>
          Операція {task.step_no} · {task.operation_name}
        </p>
        {running ? (
          <p className="text-[40px] leading-none font-bold">{formatStepWork(task, now)}</p>
        ) : null}
        <div className="flex flex-wrap gap-2">
          <Badge variant="secondary">{label}</Badge>
          {task.hot ? (
            <Badge
              variant={running ? "destructive" : "outline"}
              className={running ? undefined : "border-current text-inherit"}
            >
              Терміново
            </Badge>
          ) : null}
          <Badge variant="outline" className="text-inherit">
            {task.qty_in ?? "—"} шт
          </Badge>
          <Badge variant="outline" className="text-inherit">
            норма {formatMinutes(task.planned_minutes)} хв
          </Badge>
          {task.scrap_recorded ? (
            <Badge variant="outline" className="text-inherit">
              брак {task.scrap_recorded} шт
            </Badge>
          ) : null}
          {!running && task.started && task.spent_minutes > 0 ? (
            <Badge variant="outline" className="text-inherit">
              уже {task.spent_minutes} хв
            </Badge>
          ) : null}
        </div>
        {task.start_at && task.end_at ? (
          <p className="text-muted-foreground">
            {running ? "" : `Почати ${momentText(task.start_at)}, `}
            {running ? "Закінчити" : "закінчити"} до {momentText(task.end_at).replace(/^о /, "")}
          </p>
        ) : null}
        {children ? <div className="flex flex-wrap gap-2">{children}</div> : null}
      </CardContent>
    </Card>
  )
}

function Block({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="grid gap-2">
      <h3 className="font-medium">{title}</h3>
      {children}
    </section>
  )
}

/** Зупинку й поломку людина може зняти сама; перервану термінова поверне без неї. */
const canResume = (task: PerformerTask) => task.broken && task.stop_reason !== "urgent"

function DoneToday({ rows }: { rows: PerformerDone[] }) {
  if (rows.length === 0) return null
  return (
    <details className="border-border rounded-lg border">
      <summary className="min-h-12 cursor-pointer p-3 font-medium">
        Зроблено сьогодні: {rows.length}
      </summary>
      <ul className="divide-border divide-y border-t text-sm">
        {rows.map((row) => (
          <li key={row.step_id} className="flex items-center gap-2 p-3">
            <div className="min-w-0 flex-1">
              <p className="font-medium">
                {row.order_number} · {row.part_code} {row.part_name}
              </p>
              <p className="text-muted-foreground">{row.operation_name}</p>
            </div>
            <span>
              {row.qty_good} шт{row.qty_scrap > 0 ? `, брак ${row.qty_scrap}` : ""}
            </span>
          </li>
        ))}
      </ul>
    </details>
  )
}

/** Одна робота зараз, одна наступна, решта — коротким списком. */
export function ExecutorTasks({
  queue,
  routes,
  start,
  resume,
  onFinish,
  onScrap,
  onStop,
  stopping,
}: {
  queue: PerformerQueue
  routes: string[]
  start: UseMutationResult<unknown, Error, StartInput>
  resume: UseMutationResult<unknown, Error, number>
  onFinish: (task: PerformerTask) => void
  onScrap: (task: PerformerTask) => void
  onStop: (task: PerformerTask, reason: "breakdown" | "unknown") => void
  stopping: boolean
}) {
  const [other, setOther] = useState<PerformerTask | null>(null)
  const { now, next } = queue
  const later = queue.later ?? []
  const stopped = (queue.blocked ?? []).filter(canResume)
  const blocked = (queue.blocked ?? []).filter((task) => !canResume(task))
  const canStop = routes.includes("order_steps.stop_own")
  const empty = !now && !next && later.length + stopped.length + blocked.length === 0
  return (
    <div className="grid gap-5">
      {empty ? <p className="text-muted-foreground text-sm">Завдань немає.</p> : null}
      {now ? (
        <Block title="Зараз">
          <TaskCard task={now} label="У роботі">
            <Button type="button" className={MAIN} onClick={() => onFinish(now)}>
              Зробив
            </Button>
            {routes.includes("order_steps.scrap_own") ? (
              <Button
                type="button"
                variant="outline"
                className={MAIN}
                onClick={() => onScrap(now)}
              >
                Брак
              </Button>
            ) : null}
            {canStop ? (
              <>
                <Button
                  type="button"
                  variant="outline"
                  className={HALF}
                  disabled={stopping}
                  onClick={() => onStop(now, "breakdown")}
                >
                  Поломка
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  className={HALF}
                  disabled={stopping}
                  onClick={() => onStop(now, "unknown")}
                >
                  Зупинка
                </Button>
              </>
            ) : null}
          </TaskCard>
        </Block>
      ) : null}
      {next ? (
        <Block title="Наступна">
          {queue.hint ? (
            <p role="status" className="bg-state-break text-state-break-fg rounded-lg p-3 text-sm">
              {queue.hint}
            </p>
          ) : null}
          <TaskCard task={next} label={next.started ? "Продовжити" : "Призначено"}>
            {now ? null : (
              <Button
                type="button"
                className={MAIN}
                disabled={start.isPending}
                onClick={() => start.mutate({ stepId: next.step_id })}
              >
                Взяв
              </Button>
            )}
          </TaskCard>
        </Block>
      ) : null}
      {later.length > 0 ? (
        <Block title="Потім">
          <ol className="border-border divide-border divide-y rounded-lg border">
            {later.map((task) => (
              <li
                key={task.step_id}
                className={cn(
                  "flex flex-wrap items-center gap-2 p-3 text-sm",
                  task.hot && "hot-blink",
                )}
              >
                <div className="min-w-0 flex-1">
                  <p className="font-medium">{taskTitle(task)}</p>
                  <p className="text-muted-foreground">
                    {task.hot ? "Терміново · " : ""}
                    {task.operation_name} · {formatMinutes(task.planned_minutes)} хв
                    {task.start_at ? ` · орієнтовно ${momentText(task.start_at)}` : ""}
                  </p>
                </div>
                {now ? null : (
                  <Button
                    type="button"
                    variant="outline"
                    className="text-foreground min-h-11"
                    onClick={() => setOther(task)}
                  >
                    Взяти цю
                  </Button>
                )}
              </li>
            ))}
          </ol>
        </Block>
      ) : null}
      {stopped.length > 0 ? (
        <Block title="Зупинено">
          <ul className="border-border divide-border divide-y rounded-lg border">
            {stopped.map((task) => (
              <li key={task.step_id} className="flex flex-wrap items-center gap-2 p-3 text-sm">
                <div className="min-w-0 flex-1">
                  <p className="font-medium">{taskTitle(task)}</p>
                  <p className="text-muted-foreground">
                    Час стоїть ·{" "}
                    <span>
                      {task.stop_reason === "unknown"
                        ? "причину ще не записано"
                        : idleLabel(task.stop_reason ?? "breakdown")}
                    </span>
                  </p>
                </div>
                {canStop ? (
                  <Button
                    type="button"
                    variant="outline"
                    className="min-h-11"
                    disabled={resume.isPending}
                    onClick={() => resume.mutate(task.step_id)}
                  >
                    Продовжити
                  </Button>
                ) : null}
              </li>
            ))}
          </ul>
        </Block>
      ) : null}
      {blocked.length > 0 ? (
        <Block title="Поки не можна">
          <ul className="border-border divide-border divide-y rounded-lg border">
            {blocked.map((task) => (
              <li key={task.step_id} className="flex flex-wrap items-center gap-2 p-3 text-sm">
                <div className="min-w-0 flex-1">
                  <p className="font-medium">{taskTitle(task)}</p>
                  <p className="text-muted-foreground">
                    {task.operation_name} · <span>{task.blocked}</span>
                  </p>
                </div>
              </li>
            ))}
          </ul>
        </Block>
      ) : null}
      <DoneToday rows={queue.done_today ?? []} />
      {other && next ? (
        <OtherTaskDialog task={other} next={next} start={start} onClose={() => setOther(null)} />
      ) : null}
    </div>
  )
}

function OtherTaskDialog({
  task,
  next,
  start,
  onClose,
}: {
  task: PerformerTask
  next: PerformerTask
  start: UseMutationResult<unknown, Error, StartInput>
  onClose: () => void
}) {
  const [note, setNote] = useState("")
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Взяти іншу деталь?</DialogTitle>
          <DialogDescription>
            За чергою зараз {taskTitle(next)}. Причину побачить майстер.
          </DialogDescription>
        </DialogHeader>
        <form
          className="grid gap-4"
          onSubmit={(event) => {
            event.preventDefault()
            start.mutate({ stepId: task.step_id, note: note.trim() }, { onSuccess: onClose })
          }}
        >
          <div className="grid gap-2">
            <Label htmlFor="other-note">Чому саме {taskTitle(task)}</Label>
            <Input
              id="other-note"
              required
              maxLength={200}
              value={note}
              onChange={(event) => setNote(event.target.value)}
            />
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              Скасувати
            </Button>
            <Button type="submit" disabled={!note.trim() || start.isPending}>
              Взяти в роботу
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

/** Брак під час роботи: скільки й чому. Решта деталей лишається в роботі. */
export function ScrapDialog({
  task,
  busy,
  onSave,
  onClose,
}: {
  task: PerformerTask
  busy: boolean
  onSave: (input: { qty: number; reason: string }) => void
  onClose: () => void
}) {
  const left = Math.max(1, (task.qty_in ?? 1) - (task.scrap_recorded ?? 0))
  const [qty, setQty] = useState(1)
  const [reason, setReason] = useState("")
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Брак</DialogTitle>
          <DialogDescription>
            {qty < left
              ? `${taskTitle(task)}. Решта ${left - qty} шт лишається в роботі.`
              : `${taskTitle(task)}. Придатних не лишиться, операцію буде закрито.`}
          </DialogDescription>
        </DialogHeader>
        <form
          className="grid gap-4"
          onSubmit={(event) => {
            event.preventDefault()
            onSave({ qty, reason })
          }}
        >
          <div className="flex justify-center">
            <QuantityStepper
              label="Кількість браку"
              value={qty}
              min={1}
              max={left}
              onChange={setQty}
            />
          </div>
          <div className="flex flex-wrap gap-2" role="group" aria-label="Причина браку">
            {SCRAP_REASONS.map((name) => (
              <Button
                key={name}
                type="button"
                variant={reason === name ? "default" : "outline"}
                aria-pressed={reason === name}
                className="min-h-12"
                onClick={() => setReason(name)}
              >
                {name}
              </Button>
            ))}
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" className="min-h-12" onClick={onClose}>
              Скасувати
            </Button>
            <Button type="submit" className="min-h-12" disabled={!reason || busy}>
              Записати брак
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

/** «Працюю додатково»: чернетка на сьогодні, яку погоджує керівник. */
export function ExtraDialog({
  busy,
  onAsk,
  onClose,
}: {
  busy: boolean
  onAsk: (until: string) => void
  onClose: () => void
}) {
  const [until, setUntil] = useState("20:00")
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Працюю додатково</DialogTitle>
          <DialogDescription>
            Час зарахується, коли його погодить начальник цеху або заступник.
          </DialogDescription>
        </DialogHeader>
        <form
          className="grid gap-4"
          onSubmit={(event) => {
            event.preventDefault()
            onAsk(until)
          }}
        >
          <div className="grid gap-2">
            <Label htmlFor="extra-until">Сьогодні до</Label>
            <Input
              id="extra-until"
              type="time"
              required
              className="w-32"
              value={until}
              onChange={(event) => setUntil(event.target.value)}
            />
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              Скасувати
            </Button>
            <Button type="submit" disabled={busy}>
              Записати
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
