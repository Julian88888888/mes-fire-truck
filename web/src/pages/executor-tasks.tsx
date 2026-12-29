import { type ReactNode, useEffect, useState } from "react"
import type { UseMutationResult } from "@tanstack/react-query"

import type { components } from "@/api/schema"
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
import { momentText } from "@/tasks/live"

import { formatStepWork } from "./order-time"

export type PerformerQueue = components["schemas"]["PerformerQueueOut"]
export type PerformerTask = components["schemas"]["PerformerTaskOut"]
export type StartInput = { stepId: number; note?: string }

const BIG = "min-h-12 max-[481px]:h-[76px] max-[481px]:text-2xl"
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
    <Card className="max-[481px]:rounded-[14px] max-[481px]:py-3.5">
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
          {task.hot ? <Badge variant="destructive">Терміново</Badge> : null}
          <Badge variant="outline">{task.qty_in ?? "—"} шт</Badge>
          <Badge variant="outline">норма {formatMinutes(task.planned_minutes)} хв</Badge>
          {!running && task.started && task.spent_minutes > 0 ? (
            <Badge variant="outline">уже {task.spent_minutes} хв</Badge>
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

/** Одна робота зараз, одна наступна, решта — коротким списком. */
export function ExecutorTasks({
  queue,
  routes,
  start,
  resume,
  onFinish,
  onStop,
}: {
  queue: PerformerQueue
  routes: string[]
  start: UseMutationResult<unknown, Error, StartInput>
  resume: UseMutationResult<unknown, Error, number>
  onFinish: (task: PerformerTask) => void
  onStop: (task: PerformerTask) => void
}) {
  const [other, setOther] = useState<PerformerTask | null>(null)
  const { now, next } = queue
  const later = queue.later ?? []
  const blocked = queue.blocked ?? []
  if (!now && !next && later.length + blocked.length === 0) {
    return <p className="text-muted-foreground text-sm">Завдань немає.</p>
  }
  return (
    <div className="grid gap-5">
      {now ? (
        <Block title="Зараз">
          <TaskCard task={now} label="У роботі">
            <Button type="button" className={BIG} onClick={() => onFinish(now)}>
              Зробив
            </Button>
            {routes.includes("order_steps.stop_own") ? (
              <Button type="button" variant="outline" className={BIG} onClick={() => onStop(now)}>
                Не можу продовжити
              </Button>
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
                className={BIG}
                disabled={start.isPending}
                onClick={() => start.mutate({ stepId: next.step_id })}
              >
                Взяв у роботу
              </Button>
            )}
          </TaskCard>
        </Block>
      ) : null}
      {later.length > 0 ? (
        <Block title="Потім">
          <ol className="border-border divide-border divide-y rounded-lg border">
            {later.map((task) => (
              <li key={task.step_id} className="flex flex-wrap items-center gap-2 p-3 text-sm">
                <div className="min-w-0 flex-1">
                  <p className="font-medium">{taskTitle(task)}</p>
                  <p className="text-muted-foreground">
                    {task.operation_name} · {formatMinutes(task.planned_minutes)} хв
                    {task.start_at ? ` · орієнтовно ${momentText(task.start_at)}` : ""}
                  </p>
                </div>
                {now ? null : (
                  <Button type="button" variant="outline" onClick={() => setOther(task)}>
                    Взяти цю
                  </Button>
                )}
              </li>
            ))}
          </ol>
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
                {task.broken &&
                task.stop_reason !== "urgent" &&
                routes.includes("order_steps.stop_own") ? (
                  <Button
                    type="button"
                    variant="outline"
                    disabled={resume.isPending}
                    onClick={() => resume.mutate(task.step_id)}
                  >
                    Можна продовжити
                  </Button>
                ) : null}
              </li>
            ))}
          </ul>
        </Block>
      ) : null}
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
