import {
  BadgeCheck,
  Ban,
  Box,
  CircleCheck,
  CirclePlay,
  CirclePlus,
  CircleX,
  Clock,
  Hourglass,
  OctagonPause,
  Pause,
  PencilLine,
  Route,
  Trash2,
  TriangleAlert,
  Undo2,
  Upload,
  UserPlus,
  UserRound,
  UserX,
  Wrench,
  Zap,
  type LucideIcon,
} from "lucide-react"

import type { components } from "@/api/schema"
import type { Tint } from "@/components/tint"

import type { AttentionItem, Order, OrderStep } from "./accounting-stats"

type HistoryRow = components["schemas"]["AccountingHistoryOut"]

export const rowButtonClass =
  "h-auto w-full justify-start whitespace-normal rounded-md px-2 py-1.5 text-left text-sm font-normal"

export type Look = { icon: LucideIcon; tint: Tint }

export const orderStatusLook: Record<Order["status"], Look> = {
  draft: { icon: PencilLine, tint: "gray" },
  in_progress: { icon: CirclePlay, tint: "blue" },
  paused: { icon: Pause, tint: "amber" },
  done: { icon: CircleCheck, tint: "green" },
  cancelled: { icon: CircleX, tint: "gray" },
}

export const stepStatusLook: Record<OrderStep["status"], Look & { label: string }> = {
  waiting: { icon: Clock, tint: "gray", label: "очікує" },
  queued: { icon: UserX, tint: "gray", label: "без виконавця" },
  assigned: { icon: UserPlus, tint: "violet", label: "призначено, ще не взято" },
  in_progress: { icon: CirclePlay, tint: "blue", label: "у роботі" },
  done: { icon: CircleCheck, tint: "green", label: "закрито" },
  skipped: { icon: CircleCheck, tint: "gray", label: "пропущено" },
}

export const attentionLook: Record<AttentionItem["kind"], Look> = {
  scrap: { icon: TriangleAlert, tint: "red" },
  stop: { icon: OctagonPause, tint: "amber" },
  late: { icon: Clock, tint: "amber" },
  wait: { icon: UserX, tint: "amber" },
  idle: { icon: Hourglass, tint: "gray" },
}

const actionLook: Record<string, Look> = {
  started: { icon: CirclePlay, tint: "blue" },
  finished: { icon: CircleCheck, tint: "green" },
  scrap: { icon: TriangleAlert, tint: "red" },
  imported: { icon: Upload, tint: "teal" },
  order_created: { icon: CirclePlus, tint: "violet" },
  order_deleted: { icon: Trash2, tint: "gray" },
  order_launched: { icon: CirclePlay, tint: "blue" },
  order_status: { icon: BadgeCheck, tint: "violet" },
  order_hot: { icon: Zap, tint: "red" },
  order_assignee: { icon: UserPlus, tint: "violet" },
  order_released: { icon: Undo2, tint: "amber" },
  order_scrap: { icon: TriangleAlert, tint: "red" },
  order_scrap_returned: { icon: Undo2, tint: "amber" },
  order_stopped: { icon: OctagonPause, tint: "amber" },
  order_broken: { icon: Ban, tint: "red" },
  order_repaired: { icon: CirclePlay, tint: "blue" },
  part_route: { icon: Route, tint: "teal" },
}

const kindLook: Record<HistoryRow["kind"], Look> = {
  order: { icon: PencilLine, tint: "gray" },
  step: { icon: Wrench, tint: "gray" },
  user: { icon: UserRound, tint: "pink" },
  part: { icon: Box, tint: "violet" },
  operation: { icon: Wrench, tint: "teal" },
  import: { icon: Upload, tint: "teal" },
}

/** Невідома дія лишається з виглядом свого виду, тож новий запис сервера сторінку не зламає. */
export function historyLook(row: Pick<HistoryRow, "action" | "kind">): Look {
  return actionLook[row.action] ?? kindLook[row.kind] ?? { icon: PencilLine, tint: "gray" }
}

const KYIV = { timeZone: "Europe/Kyiv" } as const
const dayOf = (moment: Date) => moment.toLocaleDateString("uk-UA", KYIV)

export const historyTime = (value: string) =>
  new Date(value).toLocaleTimeString("uk-UA", { ...KYIV, hour: "2-digit", minute: "2-digit" })

/** Журнал за днями; порядок рядків лишається серверним. */
export function historyDays<T extends { created_at: string }>(rows: T[], now = new Date()) {
  const today = dayOf(now)
  const yesterday = dayOf(new Date(now.getTime() - 86_400_000))
  const days: { label: string; rows: T[] }[] = []
  for (const row of rows) {
    const day = dayOf(new Date(row.created_at))
    const label = day === today ? "Сьогодні" : day === yesterday ? "Учора" : day
    const last = days.at(-1)
    if (last?.label === label) last.rows.push(row)
    else days.push({ label, rows: [row] })
  }
  return days
}
