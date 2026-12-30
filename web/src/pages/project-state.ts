import type { components } from "@/api/schema"
import type { Tint } from "@/components/tint"

import { momentLabel } from "./project-chart"

export type Project = components["schemas"]["ProjectOut"]

const plural = new Intl.PluralRules("uk-UA")

function counted(count: number, one: string, few: string, many: string) {
  const form = plural.select(count)
  return `${count} ${form === "one" ? one : form === "few" ? few : many}`
}

export const daysText = (count: number) => counted(count, "день", "дні", "днів")
export const ordersText = (count: number) => counted(count, "наряд", "наряди", "нарядів")

export const isFinished = (project: Project) =>
  project.orders_total > 0 && project.orders_done === project.orders_total

/** Коли буде готово. Якщо частина нарядів без дати, це лише нижня межа. */
export function readyLabel(project: Project) {
  if (project.orders_total === 0) return "—"
  if (isFinished(project)) {
    return project.finished_at ? `Готово ${momentLabel(project.finished_at)}` : "Готово"
  }
  if (!project.ready_at) return "Дати немає"
  const when = momentLabel(project.ready_at)
  if (project.undated_orders > 0) return `Не раніше ${when}`
  return project.approximate ? `Приблизно ${when}` : when
}

export function dueState(project: Project): { tint: Tint; text: string } {
  if (project.orders_total === 0) return { tint: "gray", text: "Нарядів ще немає" }
  if (!project.due_on || project.reserve_days === null) {
    return isFinished(project)
      ? { tint: "green", text: "Усі наряди закрито" }
      : { tint: "gray", text: "Строк не вказано" }
  }
  const reserve = project.reserve_days
  if (reserve < 0) return { tint: "red", text: `Запізнення ${daysText(-reserve)}` }
  if (isFinished(project)) return { tint: "green", text: "Закінчено вчасно" }
  if (project.undated_orders > 0) return { tint: "amber", text: "Не всі дати відомі" }
  if (reserve === 0) return { tint: "amber", text: "Без запасу" }
  return { tint: "green", text: `Запас ${daysText(reserve)}` }
}

export const problemText = {
  draft: "не запущено",
  paused: "на паузі",
  stopped: "операцію зупинено",
  unassigned: "немає виконавця",
  away: "виконавця немає на роботі",
} as const
