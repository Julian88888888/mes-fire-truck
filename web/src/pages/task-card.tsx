import { useEffect, useState } from "react"
import { zodResolver } from "@hookform/resolvers/zod"
import { useForm, useWatch } from "react-hook-form"
import { ArrowLeftRight, CircleX, Clock, Flame, Pause, Play, Trash2, Undo2, Wrench, X, Zap } from "lucide-react"
import { z } from "zod"

import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { Form, FormControl, FormField, FormItem, FormMessage } from "@/components/ui/form"
import { Input } from "@/components/ui/input"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { cn } from "@/lib/utils"
import {
  cardQtyLabel,
  partCurrent,
  partDone,
  stepCanCorrect,
  stepMinutes,
  stepOverNorm,
} from "@/tasks/time"
import { groupConsecutiveAssignees } from "@/tasks/chain"
import { liveNow, type OrderLive, readyText } from "@/tasks/live"
import { idleLabel } from "@/tasks/stops"
import {
  SCRAP_REASONS,
  VISIBLE_STEPS,
  type ScrapReason,
  type TaskPart,
  type TaskStep,
} from "@/tasks/types"

import { batchLabel, FamilyNote } from "./order-family"
import { OrderTimeStrip } from "./order-time-strip"

const scrapSchema = z
  .object({
    qty_scrap: z.string().regex(/^\d+$/, "Вкажіть кількість."),
    why: z.string(),
    // Стільки браку вже записано зі своїми причинами.
    known: z.number(),
  })
  .superRefine((values, ctx) => {
    if (
      Number(values.qty_scrap) > values.known &&
      !(SCRAP_REASONS as readonly string[]).includes(values.why)
    ) {
      ctx.addIssue({ code: "custom", path: ["why"], message: "Вкажіть причину браку." })
    }
  })

const transferSchema = z
  .object({
    from: z.string().min(1, "Оберіть виконавця."),
    to: z.string().min(1, "Оберіть виконавця."),
  })
  .refine((values) => values.from !== values.to, {
    path: ["to"],
    message: "Оберіть іншого виконавця.",
  })

type ScrapValues = z.infer<typeof scrapSchema>
type TransferValues = z.infer<typeof transferSchema>

type ScrapForm = {
  kind: "scrap"
  /** Операція, для якої форму відкрили: поки її заповнюють, наряд може піти далі. */
  stepId: number
  qtyScrap: number
  why: ScrapReason
}

type CorrectForm = {
  kind: "correct"
  stepIndex: number
  qtyScrap: number
  why: ScrapReason | ""
}

type TransferForm = {
  kind: "transfer"
  stepId: number
  from: string
  to: string
}

export type CardForm = ScrapForm | CorrectForm | TransferForm | null

export type TransferCandidate = {
  id: number
  name: string
  canAssign: boolean
}

function stepLines(step: TaskStep, current: boolean, now: number) {
  const minutes = stepMinutes(step, now)
  if (step.broken && current) {
    return { top: step.worker, sub: "продовжити?", mark: "break" as const }
  }
  if (current) {
    return {
      top: step.worker,
      sub: step.status
        ? `${minutes}/${step.norm} хв`
        : step.apiStatus === "queued"
          ? "без виконавця"
          : "взяти",
      mark: step.status ? ("done" as const) : ("play" as const),
    }
  }
  if (step.status === 2) {
    return {
      top: step.worker,
      sub: stepOverNorm(step, now) ? `+${step.accrued - step.norm} хв` : "у нормі",
      mark: "done" as const,
    }
  }
  return { top: step.worker, sub: `${step.norm} хв`, mark: null }
}

function groupTone(steps: TaskStep[], now: number, finishedCard: boolean) {
  if (steps.some((step) => step.broken)) return "bg-state-break text-state-break-fg"
  if (steps.some((step) => stepOverNorm(step, now))) return "bg-state-bad text-state-bad-fg"
  if (steps.every((step) => step.status === 2)) {
    return finishedCard ? "bg-card text-state-done-fg" : "bg-state-done text-state-done-fg"
  }
  if (steps.some((step) => step.status === 1)) return "bg-state-work text-state-work-fg"
  return "bg-state-wait text-state-wait-fg"
}

function groupLines(steps: TaskStep[], currentIndex: number, indexes: number[], now: number) {
  const currentAt = indexes.indexOf(currentIndex)
  if (currentAt >= 0) {
    const lines = stepLines(steps[currentAt]!, true, now)
    return { ...lines, top: steps[0]!.worker }
  }
  if (steps.every((step) => step.status === 2)) {
    const over = steps.reduce((sum, step) => sum + Math.max(0, step.accrued - step.norm), 0)
    return {
      top: steps[0]!.worker,
      sub: over > 0 ? `+${over} хв` : "у нормі",
      mark: "done" as const,
    }
  }
  const norm = steps.reduce((sum, step) => sum + step.norm, 0)
  return { top: steps[0]!.worker, sub: `${norm} хв`, mark: null }
}

const liveTone = {
  plain: "text-muted-foreground",
  wait: "text-state-break-fg",
  stop: "text-state-bad-fg",
} as const

/** Що з нарядом зараз, коли буде готово і чому дата змінилася. */
function LiveNote({ live }: { live: OrderLive }) {
  const now = liveNow(live)
  return (
    <>
      {now ? <span className={cn("font-medium", liveTone[now.tone])}>{now.text}</span> : null}
      <span>{readyText(live)}</span>
      {live.shift ? (
        <span className="text-muted-foreground">
          Було {live.shift.before}, стало {live.shift.after}: {live.shift.reason}
        </span>
      ) : null}
    </>
  )
}

export function TaskCard({
  part,
  now,
  selected,
  expanded,
  arming,
  armingCancel,
  openStep,
  form,
  candidates,
  onSelect,
  onToggleHot,
  onLaunch,
  onScrap,
  live,
  token,
  canInterrupt,
  onStop,
  onInterrupt,
  onRelease,
  onTransfer,
  onPause,
  onResume,
  onCancel,
  onDelete,
  onStep,
  onToggleWide,
  onScrapSave,
  onCorrect,
  onCorrectSave,
  onTransferSave,
  onCloseForm,
}: {
  part: TaskPart
  now: number
  selected: boolean
  expanded: boolean
  arming: boolean
  armingCancel: boolean
  openStep: number | null
  form: CardForm
  candidates: TransferCandidate[]
  onSelect: (checked: boolean) => void
  onToggleHot: () => void
  onLaunch: () => void
  onScrap: () => void
  live?: OrderLive
  token: string
  /** Виконавець зайнятий звичайною роботою, яку можна перервати. */
  canInterrupt: boolean
  onStop: () => void
  onInterrupt: () => void
  onRelease: () => void
  onTransfer: () => void
  onPause: () => void
  onResume: () => void
  onCancel: () => void
  /** Немає — видаляти наряди людина не має права. */
  onDelete?: () => void
  onStep: (index: number) => void
  onToggleWide: () => void
  onScrapSave: (values: ScrapValues) => void
  onCorrect: (index: number) => void
  onCorrectSave: (values: ScrapValues) => void
  onTransferSave: (from: string, to: string) => void
  onCloseForm: () => void
}) {
  const [showTime, setShowTime] = useState(false)
  const current = partCurrent(part)
  const step = current >= 0 ? part.steps[current] : undefined
  const taken = Boolean(part.status === "in_progress" && step && step.apiStatus === "in_progress")
  const inWork = Boolean(taken && !step?.broken)
  const finished = partDone(part.steps) || part.status === "done"
  const groups = groupConsecutiveAssignees(part.steps)
  const count = groups.length
  const currentGroup = groups.findIndex((group) => group.indexes.includes(current))
  const from =
    expanded || count <= VISIBLE_STEPS
      ? 0
      : Math.max(0, Math.min((currentGroup < 0 ? count : currentGroup) - 2, count - VISIBLE_STEPS))
  const to = expanded ? count : Math.min(count, from + VISIBLE_STEPS)
  const hiddenLeft = from
  const hiddenRight = count - to
  const lastHandoff = part.handoffs[part.handoffs.length - 1]
  const inspected = openStep != null ? part.steps[openStep] : undefined

  const scrapForm = useForm<ScrapValues>({
    resolver: zodResolver(scrapSchema),
    defaultValues: { qty_scrap: "1", why: "Розмір", known: 0 },
  })
  const correctForm = useForm<ScrapValues>({
    resolver: zodResolver(scrapSchema),
    defaultValues: { qty_scrap: "0", why: "", known: 0 },
  })
  const transferForm = useForm<TransferValues>({
    resolver: zodResolver(transferSchema),
    defaultValues: { from: "", to: "" },
  })
  const transferFrom = useWatch({ control: transferForm.control, name: "from" })
  const transferTo = useWatch({ control: transferForm.control, name: "to" })
  const transferReceivers = candidates.filter((person) => String(person.id) !== transferFrom)

  useEffect(() => {
    if (form?.kind === "scrap") {
      scrapForm.reset({
        qty_scrap: String(form.qtyScrap),
        why: form.why,
        known: 0,
      })
    }
    if (form?.kind === "correct") {
      correctForm.reset({
        qty_scrap: String(form.qtyScrap),
        why: form.why,
        known: form.qtyScrap,
      })
    }
    if (form?.kind === "transfer") {
      transferForm.reset({ from: form.from, to: form.to })
    }
  }, [form, scrapForm, correctForm, transferForm])

  useEffect(() => {
    if (transferFrom && transferTo === transferFrom) {
      transferForm.setValue("to", "")
    }
  }, [transferFrom, transferTo, transferForm])

  return (
    <article
      className={cn(
        "tasks-card bg-card w-full min-w-0 rounded-none border border-border border-l-4 px-2 py-[5px]",
        part.hot && "border-[3px] border-state-hot",
        finished && "bg-state-done",
        finished && !part.hot && "border-state-done-fg",
        !part.launched && !part.dispatchNote && "bg-state-break",
        !part.launched && Boolean(part.dispatchNote) && "bg-state-bad",
        selected && "bg-state-sel text-state-sel-fg",
      )}
    >
      <div className="flex flex-wrap items-center gap-2">
        <Checkbox
          checked={selected}
          aria-label={`Вибрати ${part.name}`}
          onCheckedChange={(value) => onSelect(value === true)}
        />
        <b className="min-w-36 flex-1">
          {part.name} · {cardQtyLabel(part)}
        </b>
        {part.batchKind ? (
          <Badge variant="secondary">
            {batchLabel[part.batchKind]} {part.number}
          </Badge>
        ) : null}
        <span className={cn("text-muted-foreground", finished && "text-state-done-fg")}>
          {part.project} · {part.material}
        </span>
        <Button
          type="button"
          size="sm"
          variant="outline"
          aria-pressed={part.hot}
          className={cn(part.hot && "border-state-hot text-state-hot")}
          onClick={onToggleHot}
        >
          <Flame aria-hidden="true" />
          Терміново
        </Button>
        {canInterrupt ? (
          <Button type="button" size="sm" variant="outline" onClick={onInterrupt}>
            <Zap aria-hidden="true" />
            Перервати зараз
          </Button>
        ) : null}
        {part.launched ? null : (
          <Button
            type="button"
            size="sm"
            className="bg-primary text-primary-foreground hover:bg-primary/90"
            onClick={onLaunch}
          >
            <Play aria-hidden="true" />
            Запустити
          </Button>
        )}
        {inWork ? (
          <>
            <Button type="button" size="sm" variant="outline" onClick={onScrap}>
              <X aria-hidden="true" />
              Брак
            </Button>
            <Button type="button" size="sm" variant="outline" onClick={onStop}>
              <Wrench aria-hidden="true" />
              Зупинити
            </Button>
          </>
        ) : null}
        {taken ? (
          <Button type="button" size="sm" variant="outline" onClick={onRelease}>
            <Undo2 aria-hidden="true" />
            Зняти
          </Button>
        ) : null}
        {part.status === "in_progress" && step && !taken ? (
          <Button type="button" size="sm" variant="outline" onClick={onTransfer}>
            <ArrowLeftRight aria-hidden="true" />
            Передати
          </Button>
        ) : null}
        {part.status === "in_progress" ? (
          <Button type="button" size="sm" variant="outline" onClick={onPause}>
            <Pause aria-hidden="true" />
            Призупинити
          </Button>
        ) : null}
        {part.status === "paused" ? (
          <Button type="button" size="sm" variant="outline" onClick={onResume}>
            <Play aria-hidden="true" />
            Відновити
          </Button>
        ) : null}
        {part.status === "in_progress" ||
        part.status === "paused" ||
        (part.status === "draft" && part.batchKind) ? (
          <Button
            type="button"
            size="sm"
            variant="outline"
            className={cn(armingCancel && "bg-state-bad text-state-bad-fg")}
            onClick={onCancel}
          >
            <CircleX aria-hidden="true" />
            {armingCancel ? "Точно скасувати?" : "Скасувати"}
          </Button>
        ) : null}
        {/* Партію після браку лише скасовують: її деталі повертаються майстру. */}
        {part.batchKind || !onDelete ? null : (
          <Button
            type="button"
            size="sm"
            variant="outline"
            className={cn(arming && "bg-state-bad text-state-bad-fg")}
            onClick={onDelete}
          >
            <Trash2 aria-hidden="true" />
            {arming ? "Точно видалити?" : "Видалити"}
          </Button>
        )}
      </div>

      <div
        className={cn(
          "mt-1 flex min-w-0 gap-0.5 overflow-x-auto",
          expanded && "flex-wrap overflow-x-visible",
        )}
      >
        {hiddenLeft > 0 ? (
          <Button
            type="button"
            variant="secondary"
            className="h-9 w-10 shrink-0 rounded-sm px-1 font-semibold"
            aria-label={`Показати всі ${part.steps.length} операцій`}
            onClick={onToggleWide}
          >
            ‹ +{hiddenLeft}
          </Button>
        ) : null}
        {groups.map((group, groupIndex) => {
          if (groupIndex < from || groupIndex >= to) return null
          const first = group.indexes[0]!
          const last = group.indexes[group.indexes.length - 1]!
          const isCurrent = group.indexes.includes(current) && part.status === "in_progress"
          const lines = groupLines(group.items, current, group.indexes, now)
          const clickIndex = isCurrent ? current : first
          const worker = group.items[0]!.worker
          const hint = group.indexes
            .map(
              (index) =>
                `${index + 1}. ${part.steps[index]!.worker}, ${stepMinutes(part.steps[index]!, now)} хв, ${part.name}`,
            )
            .join(" · ")
          const label =
            first === last
              ? `Операція ${first + 1}: ${worker}`
              : `Операції ${first + 1}–${last + 1}: ${worker}`
          return (
            <Tooltip key={`${part.id}-${group.items[0]!.id}`}>
              <TooltipTrigger asChild>
                <Button
                  type="button"
                  variant="ghost"
                  aria-label={label}
                  aria-current={isCurrent ? "step" : undefined}
                  className={cn(
                    "tasks-step h-9 min-w-0 flex-col items-stretch gap-0 rounded-none px-2 text-left text-xs leading-tight hover:bg-chart-hover",
                    expanded ? "basis-[calc(20%-2px)]" : "flex-1",
                    groupTone(group.items, now, finished),
                    isCurrent && "font-semibold shadow-[inset_0_-2px_currentColor]",
                    groupIndex === 0 ? "tasks-step-first" : "",
                  )}
                  onClick={() => onStep(clickIndex)}
                >
                  <span className="flex min-w-0 items-center gap-1 truncate">
                    {lines.mark === "break" ? (
                      <Wrench aria-hidden="true" className="size-3 shrink-0" />
                    ) : null}
                    {lines.mark === "play" ? (
                      <Play aria-hidden="true" className="size-3 shrink-0" />
                    ) : null}
                    {lines.mark === "done" ? <span aria-hidden="true">✓</span> : null}
                    <span className="truncate">{lines.top}</span>
                  </span>
                  <span className="block truncate">{lines.sub}</span>
                </Button>
              </TooltipTrigger>
              <TooltipContent>{hint}</TooltipContent>
            </Tooltip>
          )
        })}
        {hiddenRight > 0 ? (
          <Button
            type="button"
            variant="secondary"
            className="h-9 w-10 shrink-0 rounded-sm px-1 font-semibold"
            aria-label={`Показати всі ${part.steps.length} операцій`}
            onClick={onToggleWide}
          >
            › +{hiddenRight}
          </Button>
        ) : null}
      </div>

      {count > VISIBLE_STEPS ? (
        <Button
          type="button"
          variant="link"
          className="text-muted-foreground h-auto px-0"
          onClick={onToggleWide}
        >
          {expanded
            ? "Згорнути"
            : `Операція ${current < 0 ? part.steps.length : current + 1} з ${part.steps.length} · показати всі`}
        </Button>
      ) : null}

      <div className="mt-1 flex flex-wrap items-center gap-2 text-sm">
        {live ? <LiveNote live={live} /> : null}
        {part.launched && part.status !== "cancelled" ? (
          <Button
            type="button"
            variant="link"
            className="text-muted-foreground h-auto px-0"
            aria-expanded={showTime}
            onClick={() => setShowTime((value) => !value)}
          >
            <Clock aria-hidden="true" />
            {showTime ? "Сховати час" : "На що пішов час"}
          </Button>
        ) : null}
        {!part.launched ? (
          <span
            className={cn(
              "font-medium",
              selected
                ? undefined
                : part.dispatchNote
                  ? "text-state-bad-fg"
                  : "text-state-break-fg",
            )}
          >
            Не запущено
          </span>
        ) : null}
        {part.peopleChain.length ? (
          <span className="text-muted-foreground">{part.peopleChain.join(", ")}</span>
        ) : null}
        {part.dispatchNote ? (
          <span className="text-state-bad-fg">{part.dispatchNote}</span>
        ) : null}
        {part.status === "paused" ? (
          <span className="text-muted-foreground">Призупинено</span>
        ) : null}
        {step?.broken && !live?.now ? (
          <span className="text-state-break-fg">
            {idleLabel(step.stopReason)}: {step.worker}
          </span>
        ) : null}
        {part.scrap.map((item, index) => (
          <span key={`${item.worker}-${index}`} className="text-state-bad-fg">
            Брак {item.qty} шт: {item.worker} ({item.why})
          </span>
        ))}
        {finished ? (
          <span className="text-state-done-fg">
            {part.family && !part.family.complete ? "Основну партію закрито" : "Готово"}
          </span>
        ) : null}
        {part.family ? <FamilyNote family={part.family} /> : null}
        {inspected && openStep != null ? (
          <span className="text-muted-foreground">
            {inspected.no ?? openStep + 1}. {inspected.worker} · {inspected.operation} · норма {inspected.norm} хв ·{" "}
            {inspected.status === 2
              ? `${
                  stepOverNorm(inspected, now)
                    ? `понад норму +${inspected.accrued - inspected.norm} хв`
                    : "у нормі"
                } · придатні ${inspected.qtyGood ?? 0} · брак ${inspected.qtyScrap ?? 0}`
              : "не виконано"}
          </span>
        ) : null}
        {inspected && openStep != null && stepCanCorrect(part, openStep) ? (
          <Button type="button" size="sm" variant="outline" onClick={() => onCorrect(openStep)}>
            Виправити брак
          </Button>
        ) : null}
        {lastHandoff ? (
          <span className="text-muted-foreground">
            Операція {lastHandoff.step + 1}: {lastHandoff.from} → {lastHandoff.to}
          </span>
        ) : null}
      </div>

      {showTime ? <OrderTimeStrip token={token} orderId={part.orderId} /> : null}

      {form?.kind === "transfer" && step ? (
        <Form {...transferForm}>
          <form
            className="mt-1 flex flex-wrap items-center gap-2"
            onSubmit={transferForm.handleSubmit((values) => onTransferSave(values.from, values.to))}
          >
            <span>Передати від</span>
            <FormField
              control={transferForm.control}
              name="from"
              render={({ field }) => (
                <FormItem>
                  <Select value={field.value} onValueChange={field.onChange}>
                    <FormControl>
                      <SelectTrigger aria-label="Від кого передати" className="w-56">
                        <SelectValue placeholder="від кого" />
                      </SelectTrigger>
                    </FormControl>
                    <SelectContent>
                      {(step.assigneeId != null
                        ? [
                            {
                              id: step.assigneeId,
                              name:
                                step.team.find((person) => person.id === step.assigneeId)?.name ||
                                step.worker,
                            },
                          ]
                        : step.team.slice(0, 1)
                      ).map((person) => (
                        <SelectItem key={person.id} value={String(person.id)}>
                          {person.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <FormMessage />
                </FormItem>
              )}
            />
            <span>→</span>
            <FormField
              control={transferForm.control}
              name="to"
              render={({ field }) => (
                <FormItem>
                  <Select value={field.value} onValueChange={field.onChange}>
                    <FormControl>
                      <SelectTrigger aria-label="Кому передати" className="w-56">
                        <SelectValue placeholder="кому" />
                      </SelectTrigger>
                    </FormControl>
                    <SelectContent>
                      {transferReceivers.map((person) => (
                        <SelectItem
                          key={person.id}
                          value={String(person.id)}
                          disabled={!person.canAssign}
                        >
                          {person.name}
                          {person.canAssign ? "" : " · відсутній"}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <FormMessage />
                </FormItem>
              )}
            />
            <Button type="submit" size="sm">
              Передати
            </Button>
            <Button type="button" size="sm" variant="outline" onClick={onCloseForm}>
              Закрити
            </Button>
          </form>
        </Form>
      ) : null}

      {form?.kind === "scrap" ? (
        <Form {...scrapForm}>
          <form
            className="mt-1 flex flex-wrap items-end gap-2"
            onSubmit={scrapForm.handleSubmit(onScrapSave)}
          >
            <span className="pb-1">Брак від {part.steps.find((row) => row.id === form.stepId)?.worker}</span>
            <FormField
              control={scrapForm.control}
              name="qty_scrap"
              render={({ field }) => (
                <FormItem>
                  <FormControl>
                    <Input
                      {...field}
                      type="number"
                      min={1}
                      className="w-20"
                      aria-label="Кількість браку"
                    />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
            <FormField
              control={scrapForm.control}
              name="why"
              render={({ field }) => (
                <FormItem>
                  <Select value={field.value} onValueChange={field.onChange}>
                    <FormControl>
                      <SelectTrigger aria-label="Причина браку" className="w-36">
                        <SelectValue />
                      </SelectTrigger>
                    </FormControl>
                    <SelectContent>
                      {SCRAP_REASONS.map((reason) => (
                        <SelectItem key={reason} value={reason}>
                          {reason}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <FormMessage />
                </FormItem>
              )}
            />
            <Button type="submit" size="sm">
              Записати
            </Button>
            <Button type="button" size="sm" variant="outline" onClick={onCloseForm}>
              Закрити
            </Button>
          </form>
        </Form>
      ) : null}

      {form?.kind === "correct" ? (
        <Form {...correctForm}>
          <form
            className="mt-1 flex flex-wrap items-end gap-2"
            onSubmit={correctForm.handleSubmit(onCorrectSave)}
          >
            <span className="pb-1">Виправити брак операції {part.steps[form.stepIndex]?.no ?? form.stepIndex + 1}</span>
            <FormField
              control={correctForm.control}
              name="qty_scrap"
              render={({ field }) => (
                <FormItem>
                  <FormControl>
                    <Input
                      {...field}
                      type="number"
                      min={0}
                      className="w-20"
                      aria-label="Кількість браку"
                    />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
            <FormField
              control={correctForm.control}
              name="why"
              render={({ field }) => (
                <FormItem>
                  <Select value={field.value || undefined} onValueChange={field.onChange}>
                    <FormControl>
                      <SelectTrigger aria-label="Причина браку" className="w-36">
                        <SelectValue placeholder="причина" />
                      </SelectTrigger>
                    </FormControl>
                    <SelectContent>
                      {SCRAP_REASONS.map((reason) => (
                        <SelectItem key={reason} value={reason}>
                          {reason}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <FormMessage />
                </FormItem>
              )}
            />
            <Button type="submit" size="sm">
              Зберегти
            </Button>
            <Button type="button" size="sm" variant="outline" onClick={onCloseForm}>
              Закрити
            </Button>
          </form>
        </Form>
      ) : null}
    </article>
  )
}
