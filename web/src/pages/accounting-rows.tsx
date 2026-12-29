import { Box, CirclePlay, Folder, Layers, TriangleAlert, Users, Zap } from "lucide-react"

import { Button } from "@/components/ui/button"
import {
  IconTile,
  liftClass,
  Meter,
  Panel,
  PersonAvatar,
  StatCard,
  TintBadge,
} from "@/components/visuals"
import { cn } from "@/lib/utils"
import { duration } from "@/tasks/live"

import { orderStatusLook, rowButtonClass } from "./accounting-look"
import {
  orderPercent,
  orderStatusLabel,
  ordersWord,
  remainingGood,
  type Order,
  type PartAgg,
  type PersonAgg,
  type ProjectAgg,
} from "./accounting-stats"
import { formatWhen } from "./order-time"

const muted = "text-muted-foreground text-xs"
const share = (row: { done: number; orders: Order[] }) =>
  row.orders.length === 0 ? 0 : (100 * row.done) / row.orders.length

export function StatusBadge({ status }: { status: Order["status"] }) {
  const { icon, tint } = orderStatusLook[status]
  return (
    <TintBadge tint={tint} icon={icon}>
      {orderStatusLabel[status]}
    </TintBadge>
  )
}

function ScrapBadge({ value }: { value: number }) {
  return value > 0 ? (
    <TintBadge tint="red" icon={TriangleAlert}>
      брак {value} шт
    </TintBadge>
  ) : null
}

/** Рядки нарядів: на вкладці й у картках деталі та проєкту. */
export function OrderRows({
  orders,
  onPick,
}: {
  orders: Order[]
  onPick: (number: string) => void
}) {
  if (orders.length === 0)
    return <p className="text-muted-foreground p-3 text-sm">Нарядів немає.</p>
  return (
    <div className="@container grid gap-1 p-1">
      {orders.map((order) => {
        const { icon, tint } = orderStatusLook[order.status]
        const percent = orderPercent(order)
        return (
          <Button
            key={order.id}
            type="button"
            variant="ghost"
            className={cn(
              rowButtonClass,
              "grid grid-cols-[auto_minmax(0,1fr)] items-center gap-x-3 gap-y-1.5 @xl:grid-cols-[auto_minmax(0,1fr)_auto_9rem]",
            )}
            onClick={() => onPick(order.number)}
          >
            <IconTile icon={icon} tint={tint} />
            <span className="min-w-0">
              <span className="block font-medium break-words">
                <span className="text-primary tabular-nums">{order.number}</span>
                {" · "}
                {order.part_name}
              </span>
              <span className={cn(muted, "block break-words")}>
                {orderStatusLabel[order.status]} · {order.part_code}
                {order.project ? ` · ${order.project}` : ""} · {order.quantity} шт, придатні{" "}
                {remainingGood(order)} · запущено {formatWhen(order.created_at)}
              </span>
            </span>
            <span className="col-start-2 flex flex-wrap gap-1 empty:hidden @xl:col-start-3">
              {order.hot ? (
                <TintBadge tint="red" icon={Zap}>
                  терміново
                </TintBadge>
              ) : null}
              <ScrapBadge value={order.qty_scrap} />
            </span>
            <span className="col-start-2 grid grid-cols-[minmax(0,1fr)_2.75rem] items-center gap-2 @xl:col-start-4">
              <Meter value={percent} tint={percent === 100 ? "green" : "blue"} />
              <span className="text-right tabular-nums">{percent}%</span>
            </span>
          </Button>
        )
      })}
    </div>
  )
}

function ClosedShare({ row }: { row: { done: number; cancelled: number; orders: Order[] } }) {
  return (
    <span className="grid gap-1">
      <Meter value={share(row)} tint="green" />
      <span className={muted}>
        закрито {row.done} з {row.orders.length}
        {row.cancelled > 0 ? `, скасовано ${row.cancelled}` : ""}
      </span>
    </span>
  )
}

const aggregateRow = cn(
  rowButtonClass,
  "grid grid-cols-[auto_minmax(0,1fr)] items-center gap-x-3 gap-y-1.5 sm:grid-cols-[auto_minmax(0,1fr)_7rem_12rem]",
)

export function PartsTab({
  parts,
  onPick,
}: {
  parts: PartAgg[]
  onPick: (code: string, name: string) => void
}) {
  const scrap = parts.reduce((sum, part) => sum + part.scrap, 0)
  return (
    <div className="grid gap-4">
      <div className="grid gap-3 sm:grid-cols-3">
        <StatCard icon={Box} tint="violet" label="Деталей у нарядах" value={String(parts.length)} />
        <StatCard
          icon={CirclePlay}
          tint="blue"
          label="З відкритими нарядами"
          value={String(parts.filter((part) => part.doing > 0).length)}
        />
        <StatCard
          icon={TriangleAlert}
          tint={scrap > 0 ? "red" : "gray"}
          label="Брак, шт"
          value={String(scrap)}
        />
      </div>
      <Panel title="Деталі" description="Смуга показує частку закритих нарядів.">
        {parts.length === 0 ? <p className="text-sm">Деталей немає.</p> : null}
        <div className="grid gap-1">
          {parts.map((part) => (
            <Button
              key={part.code}
              type="button"
              variant="ghost"
              className={aggregateRow}
              onClick={() => onPick(part.code, part.name)}
            >
              <IconTile icon={Box} tint="violet" />
              <span className="min-w-0">
                <span className="block font-medium break-words">{part.name}</span>
                <span className={cn(muted, "block break-words")}>
                  {part.code} · {part.qty} шт · придатні {part.good}
                </span>
              </span>
              <span className="col-start-2 empty:hidden sm:col-start-3">
                <ScrapBadge value={part.scrap} />
              </span>
              <span className="col-start-2 sm:col-start-4">
                <ClosedShare row={part} />
              </span>
            </Button>
          ))}
        </div>
      </Panel>
    </div>
  )
}

export function PeopleTab({
  people,
  onPick,
}: {
  people: PersonAgg[]
  onPick: (name: string) => void
}) {
  const working = people.filter((person) => person.doing > 0).length
  return (
    <div className="grid gap-4">
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        <StatCard icon={Users} tint="violet" label="Виконавців" value={String(people.length)} />
        <StatCard
          icon={CirclePlay}
          tint="blue"
          label="Мають операцію в роботі"
          value={String(working)}
        />
      </div>
      {people.length === 0 ? <p className="text-sm">Виконавців немає.</p> : null}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {people.map((person) => {
          const doing = person.steps.filter(({ step }) => step.status === "in_progress")
          return (
            <Button
              key={person.name}
              type="button"
              variant="outline"
              className={cn(
                "bg-card grid h-full grid-cols-1 content-start justify-normal gap-3 rounded-xl p-3.5 text-left text-sm font-normal whitespace-normal",
                liftClass,
              )}
              onClick={() => onPick(person.name)}
            >
              <span className="flex min-w-0 items-center gap-3">
                <PersonAvatar id={person.steps[0]?.step.assignee_id ?? 0} name={person.name} />
                <span className="min-w-0">
                  <span className="block font-medium break-words">{person.name}</span>
                  <span className={muted}>{duration(person.work)} роботи в закритих операціях</span>
                </span>
              </span>
              <span className="flex flex-wrap gap-1">
                {doing[0] ? (
                  <TintBadge tint="blue" icon={CirclePlay} className="h-auto whitespace-normal">
                    {doing[0].step.operation_name} · {doing[0].order.number}
                    {doing.length > 1 ? ` і ще ${doing.length - 1}` : ""}
                  </TintBadge>
                ) : (
                  <TintBadge tint="gray">немає операції в роботі</TintBadge>
                )}
                <ScrapBadge value={person.scrap} />
              </span>
              <span className="flex flex-wrap gap-x-4 gap-y-1">
                {(
                  [
                    [person.closed, "закрито"],
                    [person.assigned, "призначено"],
                    [person.ahead, "попереду"],
                  ] as const
                ).map(([value, label]) => (
                  <span key={label}>
                    <span className="font-semibold tabular-nums">{value}</span>{" "}
                    <span className={muted}>{label}</span>
                  </span>
                ))}
              </span>
            </Button>
          )
        })}
      </div>
    </div>
  )
}

export function ProjectsTab({
  projects,
  onPick,
}: {
  projects: ProjectAgg[]
  onPick: (name: string) => void
}) {
  return (
    <Panel title="Проєкти" description="Смуга показує частку закритих нарядів.">
      {projects.length === 0 ? <p className="text-sm">Проєктів немає.</p> : null}
      <div className="grid gap-1">
        {projects.map((project) => (
          <Button
            key={project.name}
            type="button"
            variant="ghost"
            className={aggregateRow}
            onClick={() => onPick(project.name)}
          >
            <IconTile icon={project.name === "Без проєкту" ? Layers : Folder} tint="teal" />
            <span className="min-w-0">
              <span className="block font-medium break-words">{project.name}</span>
              <span className={cn(muted, "block")}>
                {project.orders.length} {ordersWord(project.orders.length)} · {project.qty} шт
              </span>
            </span>
            <span className="col-start-2 empty:hidden sm:col-start-3">
              <ScrapBadge value={project.scrap} />
            </span>
            <span className="col-start-2 sm:col-start-4">
              <ClosedShare row={project} />
            </span>
          </Button>
        ))}
      </div>
    </Panel>
  )
}
