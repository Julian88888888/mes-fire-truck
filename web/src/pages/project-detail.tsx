import { useState } from "react"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { CalendarCheck, ClipboardCheck, Clock, Plus, TriangleAlert } from "lucide-react"
import { toast } from "sonner"

import { apiJson, authHeaders } from "@/api/client"
import type { components } from "@/api/schema"
import { RowAction } from "@/components/row-action"
import { tintClass } from "@/components/tint"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { Meter, Panel, StatCard, TintBadge } from "@/components/visuals"
import { cn } from "@/lib/utils"
import { duration } from "@/tasks/live"

import { ConfirmDialog } from "./confirm-dialog"
import {
  buildAxis,
  closedByDay,
  duePlace,
  momentLabel,
  openOrders,
  place,
  shortDay,
  workLeft,
  type Axis,
  type ProjectOrder,
} from "./project-chart"
import { AddPartDialog, ProjectDialog } from "./project-dialogs"
import { dueState, isFinished, ordersText, problemText, readyLabel } from "./project-state"

type Detail = components["schemas"]["ProjectDetailOut"]
type Project = components["schemas"]["ProjectOut"]

const SHOWN_ORDERS = 15
const SHOWN_OPERATIONS = 8

/** На телефоні вміщається три підписи днів. */
const onPhone = (index: number, days: string[]) =>
  index % Math.ceil(days.length / 3) === 0 ? "" : "max-sm:invisible"

const orderState = (order: ProjectOrder) =>
  order.ready_at
    ? `${order.approximate ? "приблизно " : ""}${momentLabel(order.ready_at)}`
    : `дати немає: ${order.problem ? problemText[order.problem] : "прогноз ще рахується"}`

function LegendMark({ className, children }: { className: string; children: string }) {
  return (
    <li className="flex items-center gap-1.5">
      <span aria-hidden="true" className={className} />
      {children}
    </li>
  )
}

function OrdersChart({
  orders,
  axis,
  due,
  lastId,
  selectedId,
  onSelect,
}: {
  orders: ProjectOrder[]
  axis: Axis
  due: string | null
  /** Наряд, від якого залежить дата проєкту. */
  lastId: number | undefined
  selectedId: number | undefined
  onSelect: (id: number) => void
}) {
  const [all, setAll] = useState(false)
  const dueAt = duePlace(axis, due)
  const every = Math.ceil(axis.days.length / 10)
  const columns = "grid grid-cols-[9rem_minmax(0,1fr)] sm:grid-cols-[15rem_minmax(0,1fr)]"
  return (
    <div className="grid gap-2">
      <ul className="text-muted-foreground flex flex-wrap gap-x-4 gap-y-1 text-xs">
        <LegendMark className="bg-solid-blue size-2.5 rounded-[2px]">операція</LegendMark>
        <LegendMark className="bg-solid-amber size-2.5 rounded-[2px]">
          наряд, що закінчується останнім
        </LegendMark>
        {dueAt === null ? null : (
          <LegendMark className="border-solid-red h-3 border-l-2 border-dashed">строк</LegendMark>
        )}
      </ul>
      <div>
        <div aria-hidden="true" className={cn(columns, "text-muted-foreground text-xs")}>
          <span />
          <div className="flex">
            {axis.days.map((day, index) => (
              <span
                key={day}
                className={cn("min-w-0 flex-1 pl-1 whitespace-nowrap", onPhone(index, axis.days))}
              >
                {index % every === 0 ? shortDay(day) : ""}
              </span>
            ))}
          </div>
        </div>
        {(all ? orders : orders.slice(0, SHOWN_ORDERS)).map((order) => (
          <button
            key={order.id}
            type="button"
            aria-pressed={order.id === selectedId}
            aria-label={`${order.number} ${order.part_name}, ${orderState(order)}`}
            onClick={() => onSelect(order.id)}
            className={cn(
              columns,
              "hover:bg-muted/60 focus-visible:ring-ring w-full items-center rounded-md text-left focus-visible:ring-2 focus-visible:outline-none",
              order.id === selectedId && "bg-state-work hover:bg-state-work",
            )}
          >
            <span className="truncate px-1.5 text-[13px]">
              <span className="font-medium tabular-nums">{order.number}</span> {order.part_name}
            </span>
            <span className="relative block h-8">
              {axis.days.map((day, index) => (
                <span
                  key={day}
                  className="border-border absolute inset-y-0 border-l"
                  style={{ left: `${(100 * index) / axis.days.length}%` }}
                />
              ))}
              {order.steps.map((step) => {
                if (step.status === "done" || !step.start || !step.end) return null
                const left = place(axis, step.start)
                return (
                  <span
                    key={step.id}
                    title={`${step.operation_name}: ${momentLabel(step.start)} – ${momentLabel(step.end)}`}
                    className={cn(
                      "absolute top-2 h-4 rounded-[2px]",
                      order.id === lastId ? "bg-solid-amber" : "bg-solid-blue",
                    )}
                    style={{
                      left: `min(${left}%, calc(100% - 3px))`,
                      width: `max(3px, calc(${place(axis, step.end) - left}% - 2px))`,
                    }}
                  />
                )
              })}
              {order.ready_at ? null : (
                <span className="text-muted-foreground absolute inset-y-0 left-1.5 flex items-center text-xs">
                  {orderState(order)}
                </span>
              )}
              {dueAt === null ? null : (
                <span
                  className="border-solid-red absolute inset-y-0 border-l-2 border-dashed"
                  style={{ left: `calc(${dueAt}% - 1px)` }}
                />
              )}
            </span>
          </button>
        ))}
      </div>
      {orders.length > SHOWN_ORDERS ? (
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="justify-self-start"
          onClick={() => setAll(!all)}
        >
          {all ? "Згорнути" : `Показати всі: ${orders.length}`}
        </Button>
      ) : null}
    </div>
  )
}

function Chain({ order }: { order: ProjectOrder }) {
  return (
    <ol className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
      {order.steps.map((step, index) => (
        <li
          key={step.id}
          className={cn(
            "grid content-start gap-0.5 rounded-lg border p-2.5 text-xs",
            step.status === "in_progress" && "border-ring",
          )}
        >
          <div className="flex items-start justify-between gap-2">
            <p className="text-[13px] font-medium">
              {index + 1}. {step.operation_name}
            </p>
            {step.status === "done" ? <TintBadge tint="green">Готово</TintBadge> : null}
            {step.status === "in_progress" ? <TintBadge tint="blue">У роботі</TintBadge> : null}
          </div>
          <p className="text-muted-foreground tabular-nums">
            {step.start && step.end
              ? `${momentLabel(step.start)} – ${momentLabel(step.end)}`
              : step.status === "done" && step.end
                ? momentLabel(step.end)
                : "Часу ще немає"}
          </p>
          {step.status === "done" ? null : (
            <p className="text-muted-foreground">Залишилось {duration(step.left_minutes)}</p>
          )}
          {step.assignee_name ? <p>{step.assignee_name}</p> : null}
        </li>
      ))}
    </ol>
  )
}

function ClosedChart({ orders, days }: { orders: ProjectOrder[]; days: string[] }) {
  const rows = closedByDay(orders, days)
  const every = Math.ceil(rows.length / 10)
  return (
    <ol className="flex h-44 items-end gap-1.5">
      {rows.map(({ day, count }, index) => (
        <li
          key={day}
          title={`${shortDay(day)}: ${count} з ${orders.length}`}
          aria-label={`${shortDay(day)}: ${count} з ${orders.length}`}
          className="flex h-full min-w-0 flex-1 flex-col items-center justify-end gap-1 text-xs tabular-nums"
        >
          <span aria-hidden="true">{index % every === 0 ? count : ""}</span>
          <span
            aria-hidden="true"
            className="bg-solid-blue grow-y w-full max-w-6 rounded-t"
            style={{ height: `${(70 * count) / orders.length}%` }}
          />
          <span
            aria-hidden="true"
            className={cn("text-muted-foreground h-4 whitespace-nowrap", onPhone(index, days))}
          >
            {index % every === 0 ? shortDay(day) : ""}
          </span>
        </li>
      ))}
    </ol>
  )
}

function WorkChart({ rows }: { rows: ReturnType<typeof workLeft> }) {
  const rest = rows.slice(SHOWN_OPERATIONS)
  return (
    <div className="grid gap-2">
      <ul className="grid gap-2">
        {rows.slice(0, SHOWN_OPERATIONS).map(({ name, left }) => (
          <li
            key={name}
            className="grid grid-cols-[minmax(0,2fr)_minmax(0,3fr)_auto] items-center gap-3 text-[13px]"
          >
            <span className="truncate" title={name}>
              {name}
            </span>
            <Meter value={(100 * left) / rows[0].left} />
            <span className="min-w-20 text-right tabular-nums">{duration(left)}</span>
          </li>
        ))}
      </ul>
      {rest.length > 0 ? (
        <p className="text-muted-foreground text-xs">
          Решта операцій: {duration(rest.reduce((sum, row) => sum + row.left, 0))}
        </p>
      ) : null}
    </div>
  )
}

export function ProjectDetail({
  token,
  projectId,
  canEdit,
  canDelete,
  onDeleted,
}: {
  token: string
  projectId: number
  canEdit: boolean
  canDelete: boolean
  onDeleted: () => void
}) {
  const queryClient = useQueryClient()
  const [dialog, setDialog] = useState<"edit" | "add" | "delete" | null>(null)
  const [selectedId, setSelectedId] = useState<number>()
  const query = useQuery({
    queryKey: ["projects", "detail", projectId],
    refetchInterval: 60_000,
    queryFn: () => apiJson<Detail>(`/api/projects/${projectId}`, { headers: authHeaders(token) }),
  })
  const refresh = () => queryClient.invalidateQueries({ queryKey: ["projects"] })
  const stateMutation = useMutation({
    mutationFn: (status: Project["status"]) =>
      apiJson<Project>(`/api/projects/${projectId}`, {
        method: "PATCH",
        headers: authHeaders(token, true),
        body: JSON.stringify({ status }),
      }),
    onSuccess: (saved) =>
      toast.success(saved.status === "closed" ? "Проєкт закрито." : "Проєкт знову активний."),
    onError: (error: Error) => toast.error(error.message),
    onSettled: refresh,
  })
  const deleteMutation = useMutation({
    mutationFn: () =>
      apiJson<void>(`/api/projects/${projectId}`, {
        method: "DELETE",
        headers: authHeaders(token),
      }),
    onSuccess: () => {
      toast.success("Проєкт видалено.")
      onDeleted()
    },
    onError: (error: Error) => toast.error(error.message),
    onSettled: async () => {
      setDialog(null)
      await queryClient.invalidateQueries({ queryKey: ["projects"], exact: true })
    },
  })

  if (query.isPending) return <Skeleton className="h-64 rounded-xl" />
  if (query.isLoadingError) {
    return (
      <p role="alert" className="text-destructive text-sm">
        {query.error.message}
      </p>
    )
  }
  const { project, orders, now } = query.data
  const open = openOrders(orders)
  const last = open.find((order) => order.ready_at)
  const selected = open.find((order) => order.id === selectedId) ?? last ?? open[0]
  const axis = buildAxis(orders, now)
  const work = workLeft(orders)
  const due = dueState(project)
  const notes = [
    project.undated_orders > 0 && `Без дати ${ordersText(project.undated_orders)}.`,
    project.scrap_waiting > 0 && `Брак чекає рішення майстра: ${project.scrap_waiting} шт.`,
    last && project.reserve_days !== null && project.reserve_days < 0
      ? `Останнім закінчується ${last.number}.`
      : null,
  ].filter(Boolean)

  return (
    <section aria-label={project.name} className="grid gap-4">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <div className="min-w-0">
          <h2 className="text-[17px] font-semibold break-words">{project.name}</h2>
          <p className="text-muted-foreground text-sm">
            {project.due_on
              ? `Строк ${shortDay(project.due_on)}.${project.due_on.slice(0, 4)}`
              : "Строк не вказано"}
            {project.status === "closed" ? " · закритий" : ""}
          </p>
        </div>
        {canEdit ? (
          <div className="flex flex-wrap items-center gap-2">
            <RowAction action="edit" target={project.name} onClick={() => setDialog("edit")} />
            {canDelete && project.orders_total === 0 ? (
              <RowAction
                action="delete"
                target={project.name}
                onClick={() => setDialog("delete")}
              />
            ) : null}
            <Button
              type="button"
              variant="outline"
              disabled={stateMutation.isPending}
              onClick={() =>
                stateMutation.mutate(project.status === "active" ? "closed" : "active")
              }
            >
              {project.status === "active" ? "Закрити проєкт" : "Повернути в роботу"}
            </Button>
            <Button type="button" onClick={() => setDialog("add")}>
              <Plus aria-hidden="true" />
              Додати деталь
            </Button>
          </div>
        ) : null}
      </div>
      <p className={cn("rounded-lg px-3 py-2 text-sm", tintClass[due.tint])}>
        <span className="font-medium">{due.text}.</span> {notes.join(" ")}
      </p>
      {orders.length === 0 ? null : (
        <>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <StatCard
              icon={CalendarCheck}
              tint={isFinished(project) ? "green" : "blue"}
              label="Буде готово"
              value={readyLabel(project)}
            />
            <StatCard
              icon={ClipboardCheck}
              tint="green"
              label="Закрито нарядів"
              value={`${project.orders_done} з ${project.orders_total}`}
            />
            <StatCard
              icon={Clock}
              tint="blue"
              label="Залишилось роботи за нормами"
              value={duration(work.reduce((sum, row) => sum + row.left, 0))}
            />
            <StatCard
              icon={TriangleAlert}
              tint={project.late_orders > 0 ? "red" : "gray"}
              label="Не встигають до строку"
              value={project.due_on ? ordersText(project.late_orders) : "—"}
            />
          </div>
          {selected ? (
            <>
              <Panel
                title="Графік нарядів"
                description="Лише робочі години; першими — наряди без дати й ті, що закінчуються найпізніше."
              >
                <OrdersChart
                  orders={open}
                  axis={axis}
                  due={project.due_on}
                  lastId={last?.id}
                  selectedId={selected.id}
                  onSelect={setSelectedId}
                />
              </Panel>
              <Panel
                title={`Ланцюжок ${selected.number}`}
                description={`${selected.part_code} ${selected.part_name}, ${selected.quantity} шт · ${orderState(selected)}`}
              >
                <Chain order={selected} />
              </Panel>
              <div className="grid items-start gap-4 lg:grid-cols-2">
                <Panel
                  title="Готовність за днями"
                  description={`Скільки нарядів із ${orders.length} буде закрито на кінець дня`}
                >
                  <ClosedChart orders={orders} days={axis.days} />
                </Panel>
                <Panel title="Де найбільше роботи" description="Залишилось часу за операціями">
                  {work.length > 0 ? (
                    <WorkChart rows={work} />
                  ) : (
                    <p className="text-muted-foreground text-sm">Норм часу немає.</p>
                  )}
                </Panel>
              </div>
            </>
          ) : null}
        </>
      )}
      {dialog === "edit" ? (
        <ProjectDialog
          token={token}
          project={project}
          onClose={() => setDialog(null)}
          onSaved={() => setDialog(null)}
        />
      ) : null}
      {dialog === "add" ? (
        <AddPartDialog token={token} project={project} onClose={() => setDialog(null)} />
      ) : null}
      <ConfirmDialog
        open={dialog === "delete"}
        title={`Видалити ${project.name}?`}
        text="Проєкт зникне зі списку. Нарядів у ньому немає."
        busy={deleteMutation.isPending}
        onConfirm={() => deleteMutation.mutate()}
        onClose={() => setDialog(null)}
      />
    </section>
  )
}
