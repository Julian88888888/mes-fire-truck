import type { ReactNode, RefObject } from "react"
import {
  ArrowLeft,
  Box,
  CircleCheck,
  CirclePlay,
  Clock,
  Folder,
  Hourglass,
  Info,
  Layers,
  OctagonPause,
  TriangleAlert,
  UserPlus,
  Zap,
} from "lucide-react"

import type { Tint } from "@/components/tint"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet"
import { IconTile, Meter, PersonAvatar, StatCard, TintBadge } from "@/components/visuals"
import { cn } from "@/lib/utils"
import { duration } from "@/tasks/live"
import { idleLabel } from "@/tasks/stops"

import { orderStatusLook, rowButtonClass, stepStatusLook } from "./accounting-look"
import { OrderRows, StatusBadge } from "./accounting-rows"
import {
  closedSteps,
  isOpen,
  openPercent,
  orderPercent,
  ordersWord,
  remainingGood,
  type Order,
  type OrderStep,
  type PartAgg,
  type PersonAgg,
  type ProjectAgg,
} from "./accounting-stats"
import { TimeSubjectIcon, type TimeRow, type TimeSubject } from "./accounting-time"
import { operationGroup } from "./operation-groups"
import { batchLabel, FamilyNote } from "./order-family"
import { orderSpanMinutes, stepWorkMinutes, stepWorkPace } from "./order-time"
import { idleReasons, planText, useOrderTime, type StepTime } from "./order-time-data"
import { OrderTimeStrip } from "./order-time-strip"
import { PaceBadge } from "./time-bar"
import { timeKinds, type TimeParts } from "./time-kinds"

export type Selection =
  | { kind: "order"; number: string }
  | { kind: "part"; code: string; name: string }
  | { kind: "person"; name: string }
  | { kind: "project"; name: string }
  | { kind: "time"; subject: TimeSubject; row: TimeRow }
  | { kind: "none" }

type Card = { icon: ReactNode; title: string; description: string; body: ReactNode }

function Section({
  title,
  count,
  children,
}: {
  title: string
  count?: number
  children: ReactNode
}) {
  return (
    <section className="grid gap-2">
      <h3 className="text-sm font-semibold">
        {title}
        {count == null ? null : (
          <span className="text-muted-foreground font-normal"> · {count}</span>
        )}
      </h3>
      {children}
    </section>
  )
}

const Rows = ({ children }: { children: ReactNode }) => (
  <div className="border-border overflow-hidden rounded-xl border">{children}</div>
)

function Meta({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-0">
      <dt className="text-muted-foreground text-xs">{label}</dt>
      <dd className="break-words">{value}</dd>
    </div>
  )
}

function Readiness({ value, label, tint }: { value: number; label: string; tint?: Tint }) {
  return (
    <div className="grid gap-1.5">
      <p className="flex justify-between gap-3 text-sm">
        <span className="text-muted-foreground">{label}</span>
        <span className="font-semibold tabular-nums">{Math.round(value)}%</span>
      </p>
      <Meter value={value} tint={tint ?? (value === 100 ? "green" : "blue")} />
    </div>
  )
}

/** Робота проти норми: колір каже, чи вклалися. */
function WorkBadge({ step, now }: { step: OrderStep; now: number }) {
  const planned = step.planned_minutes == null ? null : Math.round(Number(step.planned_minutes))
  const work = stepWorkMinutes(step, now)
  if (work === 0 && step.status !== "in_progress" && step.status !== "done") {
    return (
      <TintBadge tint="gray" icon={Clock}>
        {planned == null ? "норми немає" : `норма ${duration(planned)}`}
      </TintBadge>
    )
  }
  const pace = stepWorkPace(step, step.planned_minutes, now)
  return (
    <TintBadge tint={pace === "late" ? "red" : pace === "on_time" ? "green" : "blue"} icon={Clock}>
      {duration(work)}
      {planned == null ? ", норми немає" : ` з ${duration(planned)}`}
      {pace === "late" ? ", довше норми" : pace === "on_time" ? ", у нормі" : ""}
    </TintBadge>
  )
}

function RouteStep({
  step,
  time,
  now,
  last,
}: {
  step: OrderStep
  time: StepTime | undefined
  now: number
  last: boolean
}) {
  const look = step.broken
    ? {
        icon: OctagonPause,
        tint: "amber" as const,
        label: idleLabel(step.stop_reason).toLocaleLowerCase("uk-UA"),
      }
    : stepStatusLook[step.status]
  const queue = time?.total.queue_minutes ?? 0
  const scrap = step.qty_scrap ?? 0
  const plan = time ? planText(time) : null
  return (
    <li className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3">
      <span className="flex flex-col items-center">
        <IconTile icon={look.icon} tint={look.tint} size="sm" />
        {last ? null : <span aria-hidden="true" className="bg-border my-1 min-h-3 w-0.5 flex-1" />}
      </span>
      <div className={cn("grid gap-1.5", !last && "pb-4")}>
        <div>
          <p className="font-medium">
            {step.step_no}. {step.operation_name}
          </p>
          <p className="text-muted-foreground text-xs">
            {[step.assignee_name, look.label, plan].filter(Boolean).join(" · ")}
          </p>
        </div>
        <div className="flex flex-wrap gap-1">
          <WorkBadge step={step} now={now} />
          {queue > 0 ? (
            <TintBadge tint="amber" icon={Hourglass}>
              черга {duration(queue)}
            </TintBadge>
          ) : null}
          {idleReasons(time?.total.idle_reasons).map((reason) => (
            <TintBadge key={reason} tint="red" icon={OctagonPause}>
              {reason}
            </TintBadge>
          ))}
          {scrap > 0 ? (
            <TintBadge tint="red" icon={TriangleAlert} className="h-auto whitespace-normal">
              брак {scrap} шт · {step.scrap_note || "причина не вказана"}
            </TintBadge>
          ) : null}
        </div>
      </div>
    </li>
  )
}

function OrderBody({ token, order, now }: { token: string; order: Order; now: number }) {
  const time = useOrderTime(token, order.id)
  const span = orderSpanMinutes(order.created_at, order.status, order.steps, now)
  return (
    <>
      <div className="flex flex-wrap gap-1.5">
        <StatusBadge status={order.status} />
        {order.batch_kind ? (
          <Badge variant="secondary">{batchLabel[order.batch_kind]}</Badge>
        ) : null}
        {order.hot ? (
          <TintBadge tint="red" icon={Zap}>
            терміново
          </TintBadge>
        ) : null}
        {order.qty_scrap > 0 ? (
          <TintBadge tint="red" icon={TriangleAlert}>
            брак {order.qty_scrap} шт
          </TintBadge>
        ) : null}
      </div>
      {order.family ? <FamilyNote family={order.family} /> : null}
      <Readiness
        value={orderPercent(order)}
        label={`Готовність · ${closedSteps(order)} з ${order.steps.length} операцій`}
      />
      <dl className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-3">
        <Meta label="Придатні" value={`${remainingGood(order)} з ${order.quantity} шт`} />
        <Meta label="Проєкт" value={order.project || "—"} />
        <Meta label="Матеріал" value={order.material || "—"} />
        <Meta label="Від запуску, за календарем" value={span == null ? "—" : duration(span)} />
      </dl>
      <Section title="На що пішов час">
        <OrderTimeStrip token={token} orderId={order.id} withSteps={false} />
      </Section>
      <Section title="Маршрут" count={order.steps.length}>
        {order.steps.length === 0 ? (
          <p className="text-muted-foreground text-sm">Операцій немає.</p>
        ) : (
          <ol className="text-sm">
            {order.steps.map((step, index) => (
              <RouteStep
                key={step.id}
                step={step}
                time={time.data?.steps?.find((row) => row.step_id === step.id)}
                now={now}
                last={index === order.steps.length - 1}
              />
            ))}
          </ol>
        )}
      </Section>
    </>
  )
}

function OpenReadiness({ orders }: { orders: Order[] }) {
  const value = openPercent(orders)
  return value == null ? (
    <p className="text-muted-foreground text-sm">Відкритих нарядів немає.</p>
  ) : (
    <Readiness value={value} label="Готовність відкритих" />
  )
}

function OrdersSection({
  title,
  orders,
  onOpen,
}: {
  title: string
  orders: Order[]
  onOpen: (selection: Selection) => void
}) {
  return (
    <Section title={title} count={orders.length}>
      <Rows>
        <OrderRows orders={orders} onPick={(number) => onOpen({ kind: "order", number })} />
      </Rows>
    </Section>
  )
}

function PersonBody({
  person,
  now,
  onOpen,
}: {
  person: PersonAgg
  now: number
  onOpen: (selection: Selection) => void
}) {
  const groups = [
    ["Робить зараз", person.steps.filter(({ step }) => step.status === "in_progress")],
    ["Призначено, ще не взято", person.steps.filter(({ step }) => step.status === "assigned")],
    [
      "Попереду по маршруту",
      person.steps.filter(
        ({ order, step }) =>
          (step.status === "waiting" || step.status === "queued") && isOpen(order),
      ),
    ],
    ["Закрито", person.steps.filter(({ step }) => step.status === "done")],
  ] as const
  return (
    <>
      <div className="grid grid-cols-2 gap-2">
        <StatCard icon={CirclePlay} tint="blue" label="Робить" value={String(person.doing)} />
        <StatCard
          icon={UserPlus}
          tint="violet"
          label="Призначено"
          value={String(person.assigned)}
        />
        <StatCard icon={CircleCheck} tint="green" label="Закрито" value={String(person.closed)} />
        <StatCard
          icon={TriangleAlert}
          tint={person.scrap > 0 ? "red" : "gray"}
          label="Брак, шт"
          value={String(person.scrap)}
        />
      </div>
      {person.steps.length === 0 ? (
        <p className="text-muted-foreground text-sm">Призначень немає.</p>
      ) : null}
      {groups.map(([title, rows]) =>
        rows.length === 0 ? null : (
          <Section key={title} title={title} count={rows.length}>
            <Rows>
              <div className="grid gap-1 p-1">
                {rows.map(({ order, step }) => {
                  const { icon, tint } = operationGroup(step.operation_name)
                  return (
                    <Button
                      key={step.id}
                      type="button"
                      variant="ghost"
                      className={cn(rowButtonClass, "gap-3")}
                      onClick={() => onOpen({ kind: "order", number: order.number })}
                    >
                      <IconTile icon={icon} tint={tint} size="sm" />
                      <span className="min-w-0 flex-1">
                        <span className="block font-medium break-words">{step.operation_name}</span>
                        <span className="text-muted-foreground block text-xs break-words">
                          {order.number} · операція {step.step_no} · {order.part_code} ·{" "}
                          {order.part_name}
                          {order.project ? ` · ${order.project}` : ""}
                        </span>
                        <span className="mt-1 flex flex-wrap gap-1">
                          <WorkBadge step={step} now={now} />
                          {(step.qty_scrap ?? 0) > 0 ? (
                            <TintBadge
                              tint="red"
                              icon={TriangleAlert}
                              className="h-auto whitespace-normal"
                            >
                              брак {step.qty_scrap} шт
                              {step.scrap_note ? ` · ${step.scrap_note}` : ""}
                            </TintBadge>
                          ) : null}
                        </span>
                      </span>
                    </Button>
                  )
                })}
              </div>
            </Rows>
          </Section>
        ),
      )}
    </>
  )
}

function TimeBody({ row }: { row: TimeRow }) {
  const norm = Math.round(Number(row.norm_minutes))
  const lines = [
    { label: "Норма роботи", minutes: norm, tint: "gray" as Tint },
    ...timeKinds
      .filter(({ key }) => key !== "break_minutes")
      .map(({ key, label, tint }) => ({ label, minutes: (row as TimeParts)[key] ?? 0, tint })),
  ]
  const max = Math.max(1, ...lines.map((line) => line.minutes))
  const reasons = idleReasons(row.idle_reasons)
  return (
    <>
      <div>
        <PaceBadge norm={norm} work={row.work_minutes} />
      </div>
      <dl className="grid gap-3 text-sm">
        {lines.map(({ label, minutes, tint }) => (
          <div key={label} className="grid gap-1.5">
            <div className="flex justify-between gap-3">
              <dt>{label}</dt>
              <dd className="font-semibold tabular-nums">{duration(minutes)}</dd>
            </div>
            <Meter value={(100 * minutes) / max} tint={tint} />
          </div>
        ))}
      </dl>
      {reasons.length > 0 ? (
        <Section title="Чому стояло">
          <div className="flex flex-wrap gap-1.5">
            {reasons.map((reason) => (
              <TintBadge key={reason} tint="red" icon={OctagonPause}>
                {reason}
              </TintBadge>
            ))}
          </div>
        </Section>
      ) : null}
    </>
  )
}

type PanelData = {
  token: string
  now: number
  orders: Order[]
  parts: PartAgg[]
  people: PersonAgg[]
  projects: ProjectAgg[]
  onOpen: (selection: Selection) => void
}

const countText = (row: { orders: Order[]; done: number; doing: number; cancelled: number }) =>
  `${row.orders.length} ${ordersWord(row.orders.length)} · закрито ${row.done} · робиться ${row.doing} · скасовано ${row.cancelled}`

function cardFor(selection: Selection | undefined, data: PanelData): Card {
  const missing = (title: string, text: string): Card => ({
    icon: <IconTile icon={Info} tint="gray" />,
    title,
    description: text,
    body: null,
  })
  if (selection?.kind === "order") {
    const order = data.orders.find((row) => row.number === selection.number)
    if (!order) return missing(selection.number, "Наряд не знайдено.")
    const { icon, tint } = orderStatusLook[order.status]
    return {
      icon: <IconTile icon={icon} tint={tint} />,
      title: `${order.number} · ${order.part_name}`,
      description: order.part_code,
      body: <OrderBody token={data.token} order={order} now={data.now} />,
    }
  }
  if (selection?.kind === "part") {
    const part = data.parts.find((row) => row.code === selection.code)
    return {
      icon: <IconTile icon={Box} tint="violet" />,
      title: part?.name ?? selection.name,
      description: part ? `${selection.code} · ${countText(part)}` : selection.code,
      body: part ? (
        <>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
            <StatCard icon={Layers} tint="blue" label="Разом, шт" value={String(part.qty)} />
            <StatCard
              icon={CircleCheck}
              tint="green"
              label="Придатні, шт"
              value={String(part.good)}
            />
            <StatCard
              icon={TriangleAlert}
              tint={part.scrap > 0 ? "red" : "gray"}
              label="Брак, шт"
              value={String(part.scrap)}
            />
          </div>
          <OpenReadiness orders={part.orders} />
          <OrdersSection title="Наряди деталі" orders={part.orders} onOpen={data.onOpen} />
        </>
      ) : (
        <p className="text-muted-foreground text-sm">Нарядів немає.</p>
      ),
    }
  }
  if (selection?.kind === "person") {
    const person = data.people.find((row) => row.name === selection.name)
    return {
      icon: <PersonAvatar id={person?.steps[0]?.step.assignee_id ?? 0} name={selection.name} />,
      title: selection.name,
      description: person
        ? `${duration(person.work)} роботи в закритих операціях`
        : "Операцій у нарядах немає.",
      body: person ? <PersonBody person={person} now={data.now} onOpen={data.onOpen} /> : null,
    }
  }
  if (selection?.kind === "project") {
    const project = data.projects.find((row) => row.name === selection.name)
    if (!project) return missing(selection.name, "Проєкт не знайдено.")
    const materials = [...new Set(project.orders.map((order) => order.material).filter(Boolean))]
    return {
      icon: <IconTile icon={Folder} tint="teal" />,
      title: project.name,
      description: countText(project),
      body: (
        <>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
            <StatCard icon={Layers} tint="blue" label="Разом, шт" value={String(project.qty)} />
            <StatCard
              icon={TriangleAlert}
              tint={project.scrap > 0 ? "red" : "gray"}
              label="Брак, шт"
              value={String(project.scrap)}
            />
          </div>
          <Readiness
            value={(100 * project.done) / project.orders.length}
            label={`Закрито ${project.done} з ${project.orders.length}`}
            tint="green"
          />
          <OpenReadiness orders={project.orders} />
          <dl className="text-sm">
            <Meta label="Матеріали" value={materials.join(", ") || "не вказано"} />
          </dl>
          <OrdersSection title="Наряди проєкту" orders={project.orders} onOpen={data.onOpen} />
        </>
      ),
    }
  }
  if (selection?.kind === "time") {
    return {
      icon: <TimeSubjectIcon subject={selection.subject} row={selection.row} />,
      title: selection.row.name,
      description: `Закритих операцій за період: ${selection.row.count}`,
      body: <TimeBody row={selection.row} />,
    }
  }
  return missing("Облік", "Для цього рядка картки немає.")
}

/** Картка збоку. Остання у стосі — та, яку видно; «Назад» повертає попередню. */
export function AccountingPanel({
  panels,
  opener,
  onBack,
  onClose,
  ...data
}: PanelData & {
  panels: Selection[]
  opener: RefObject<HTMLElement | null>
  onBack: () => void
  onClose: () => void
}) {
  const card = cardFor(panels.at(-1), data)
  return (
    <Sheet open={panels.length > 0} onOpenChange={(open) => !open && onClose()}>
      <SheetContent
        side="right"
        className="flex h-full flex-col gap-0 data-[side=right]:w-full data-[side=right]:max-w-none data-[side=right]:sm:max-w-xl"
        onCloseAutoFocus={(event) => {
          event.preventDefault()
          opener.current?.focus()
        }}
      >
        <SheetHeader className="border-border shrink-0 flex-row items-center gap-3 border-b pr-12">
          {panels.length > 1 ? (
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              aria-label="Назад"
              onClick={onBack}
            >
              <ArrowLeft aria-hidden="true" />
            </Button>
          ) : null}
          {card.icon}
          <div className="min-w-0">
            <SheetTitle className="break-words">{card.title}</SheetTitle>
            <SheetDescription className="break-words">{card.description}</SheetDescription>
          </div>
        </SheetHeader>
        <div
          key={panels.length}
          className="grid min-h-0 flex-1 content-start gap-4 overflow-y-auto p-4"
        >
          {card.body}
        </div>
      </SheetContent>
    </Sheet>
  )
}
