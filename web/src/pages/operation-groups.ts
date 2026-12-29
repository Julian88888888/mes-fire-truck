import {
  CogIcon,
  Disc3Icon,
  DrillIcon,
  DropletsIcon,
  FlameIcon,
  FlaskConicalIcon,
  HammerIcon,
  LayersIcon,
  ScissorsIcon,
  Settings2Icon,
  SparklesIcon,
  ZapIcon,
  type LucideIcon,
} from "lucide-react"

import type { components } from "@/api/schema"
import type { Tint } from "@/components/tint"

export type OperationGroupId = components["schemas"]["OperationOut"]["group_code"]
export type OperationGroup = { id: OperationGroupId; label: string; icon: LucideIcon; tint: Tint }

/** Порядок показу. Перелік той самий, що в `api/app/operation_groups.py`. */
export const operationGroups = [
  { id: "turning", label: "Токарні", icon: Disc3Icon, tint: "blue" },
  { id: "drilling", label: "Свердлувальні", icon: DrillIcon, tint: "teal" },
  { id: "milling", label: "Фрезерні", icon: LayersIcon, tint: "violet" },
  { id: "gears", label: "Зубчасті й шліцьові", icon: CogIcon, tint: "pink" },
  { id: "grinding", label: "Шліфування й полірування", icon: SparklesIcon, tint: "teal" },
  { id: "cutting", label: "Різання й заготівля", icon: ScissorsIcon, tint: "amber" },
  { id: "welding", label: "Зварювання", icon: ZapIcon, tint: "amber" },
  { id: "heat", label: "Термічні", icon: FlameIcon, tint: "red" },
  { id: "cleaning", label: "Очищення й миття", icon: DropletsIcon, tint: "blue" },
  { id: "assembly", label: "Складання й слюсарні", icon: HammerIcon, tint: "green" },
  { id: "control", label: "Контроль і випробування", icon: FlaskConicalIcon, tint: "violet" },
  { id: "other", label: "Інші", icon: Settings2Icon, tint: "gray" },
] as const satisfies readonly OperationGroup[]

/**
 * Діє перше правило, що підійшло: «Зубофрезерувальна» — зубчаста, а не фрезерна.
 * Ті самі правила має сервер для імпорту: `api/app/operation_groups.py`.
 */
const rules: [OperationGroupId, RegExp][] = [
  ["welding", /зварю|сварк/],
  ["turning", /токар|револьвер|расточ/],
  ["gears", /^зубо|шліце|протяж/],
  ["milling", /фрез/],
  ["drilling", /сверд|різ.?бо/],
  ["grinding", /шліф|полір|полиров|галт/],
  ["cutting", /відріз|отрез|різан|загот|розріз|вируб/],
  ["heat", /терм|гарт|цемент|відпуст/],
  ["cleaning", /зачищ|очищ|знежир|промив|продув|піскостр/],
  ["control", /випроб|контрол|дефект|баланс/],
  ["assembly", /склад|слюс|збир|запрес|комплект|регул|підгон|правк|рихт/],
]

const lower = (value: string) => value.trim().toLocaleLowerCase("uk-UA")

const byId = new Map<OperationGroupId, OperationGroup>(
  operationGroups.map((group) => [group.id, group]),
)

/** Група операції з бази. Невідому, з новішого сервера, показуємо серед «Інших». */
export const groupById = (id: OperationGroupId) => byId.get(id) ?? byId.get("other")!

/** Вигляд за назвою: для професій і дільниць та як підказка для нової операції. */
export function operationGroup(name: string) {
  const text = lower(name)
  return groupById(rules.find(([, pattern]) => pattern.test(text))?.[0] ?? "other")
}

/** Скільки назв у кожній групі; порожні групи лишаються з нулем. */
export function groupByOperation<T extends { group_code: OperationGroupId }>(rows: T[]) {
  const groups = new Map<OperationGroupId, T[]>(operationGroups.map((group) => [group.id, []]))
  for (const row of rows) groups.get(groupById(row.group_code).id)!.push(row)
  return operationGroups.map((group) => ({ group, rows: groups.get(group.id)! }))
}

/** Однаковий ключ мають назви, що різняться регістром, розділовими знаками чи російським написанням. */
export function similarKey(name: string) {
  return lower(name)
    .replace(/[^\p{L}\p{N}]/gu, "")
    .replace(/отрез/g, "відріз")
    .replace(/[еиіїыєэё]/g, "и")
    .replace(/[оа]/g, "а")
    .replace(/[ьъ]/g, "")
    .replace(/ая$/, "а")
}

/** Набори схожих назв, щонайменше по дві в кожному. */
export function similarNames<T extends { name: string }>(rows: T[]): T[][] {
  const sets = new Map<string, T[]>()
  for (const row of rows) {
    const key = similarKey(row.name)
    sets.set(key, [...(sets.get(key) ?? []), row])
  }
  return [...sets.values()].filter((set) => set.length > 1)
}
