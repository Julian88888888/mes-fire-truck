import { kinds } from "@/absence"

import { personName, type TimesheetDay, type TimesheetPerson } from "./timesheet-api"
import { clockOf, hours } from "./timesheet-dates"
import { peopleWord } from "./timesheet-extra-groups"

export type Attendance = "all" | "absent" | "extra"

export function selectRows(
  people: TimesheetPerson[],
  options: { search: string; profession: string; attendance: Attendance },
) {
  const needle = options.search.trim().toLocaleLowerCase("uk-UA")
  return people.filter(
    (person) =>
      personName(person).toLocaleLowerCase("uk-UA").includes(needle) &&
      (options.profession === "all" ||
        String(person.profession_id ?? "none") === options.profession) &&
      (options.attendance === "all" ||
        (options.attendance === "absent" ? isAbsent(person) : hasExtra(person))),
  )
}

export type Grouping = "none" | "profession" | "section"
export type Section = {
  key: string
  /** Без заголовка — просто перші рядки таблиці. */
  title: string | null
  people: TimesheetPerson[]
  startsOpen: boolean
}

/** Стільки однакових рядків ще зручно показати без згортання. */
const FEW = 5

/** «Бойко І. М.»: повне ім'я — у підказці. */
export function shortName(person: { surname: string; name: string; patronymic: string }) {
  const initials = [person.name, person.patronymic]
    .filter(Boolean)
    .map((part) => `${part[0]}.`)
    .join(" ")
  return [person.surname, initials].filter(Boolean).join(" ")
}

const isAbsent = (person: TimesheetPerson) => person.days.some((day) => day.absence !== null)
const hasExtra = (person: TimesheetPerson) =>
  person.days.some((day) => day.extra_minutes + day.draft_minutes > 0)

/** Скільки людей під кожною кнопкою-фільтром. */
export function countPeople(people: TimesheetPerson[]) {
  return {
    all: people.length,
    absent: people.filter(isAbsent).length,
    extra: people.filter(hasExtra).length,
  }
}

function peopleBy(people: TimesheetPerson[], name: (person: TimesheetPerson) => string) {
  const groups = new Map<string, TimesheetPerson[]>()
  for (const person of people) {
    const key = name(person)
    groups.set(key, [...(groups.get(key) ?? []), person])
  }
  return groups
}

/** Як день іде за графіком; null — на рядок варто подивитися. */
function regularDay(person: TimesheetPerson) {
  const day = person.days[0]
  if (!day || !day.employed || day.absence || day.extra_minutes || day.draft_minutes) return null
  if (day.segments.length === 0) return "Вихідний"
  const start = Math.min(...day.segments.map((row) => row[0]))
  const end = Math.max(...day.segments.map((row) => row[1]))
  return `За графіком ${clockOf(start)}–${clockOf(end)}`
}

/** Рядки таблиці: за групами або спершу винятки, а однакові рядки згорнуто. */
export function buildSections(
  people: TimesheetPerson[],
  options: { grouping: Grouping; foldRegular: boolean },
): Section[] {
  if (options.grouping !== "none") {
    const empty = options.grouping === "profession" ? "Без професії" : "Без дільниці"
    const name = (person: TimesheetPerson) =>
      (options.grouping === "profession" ? person.profession_name : person.section_name) ?? empty
    return [...peopleBy(people, name)]
      .sort(
        ([left], [right]) =>
          Number(left === empty) - Number(right === empty) || left.localeCompare(right, "uk-UA"),
      )
      .map(([key, rows]) => {
        const absent = rows.filter(isAbsent).length
        return {
          key,
          title: `${key} · ${rows.length}${absent > 0 ? `, відсутніх ${absent}` : ""}`,
          people: rows,
          startsOpen: true,
        }
      })
  }
  if (!options.foldRegular) return [{ key: "all", title: null, people, startsOpen: true }]
  const shown = people.filter((person) => regularDay(person) === null)
  const regular = peopleBy(
    people.filter((person) => regularDay(person) !== null),
    (person) => regularDay(person) ?? "",
  )
  return [
    { key: "exceptions", title: null, people: shown, startsOpen: true },
    ...[...regular].map(([key, rows]) => ({
      key,
      title: `${key} · ${rows.length} ${peopleWord(rows.length)}`,
      people: rows,
      startsOpen: rows.length <= FEW,
    })),
  ].filter((section) => section.people.length > 0)
}

/** Дні після сьогодні — ще план, у відпрацьоване вони не йдуть. */
export function sumDays(days: TimesheetDay[], today: string) {
  const sum = { worked: 0, ahead: 0, extra: 0, draft: 0, absent: 0 }
  for (const day of days) {
    if (day.date <= today) {
      sum.worked += day.base_minutes
      sum.extra += day.extra_minutes
    } else {
      sum.ahead += day.base_minutes + day.extra_minutes
    }
    sum.draft += day.draft_minutes
    if (day.absence !== null) sum.absent += 1
  }
  return sum
}

export function sumPeople(people: TimesheetPerson[], today: string) {
  const sum = { people: people.length, worked: 0, ahead: 0, extra: 0, draft: 0, absent: 0 }
  for (const person of people) {
    const row = sumDays(person.days, today)
    sum.worked += row.worked
    sum.ahead += row.ahead
    sum.extra += row.extra
    sum.draft += row.draft
    if (row.absent > 0) sum.absent += 1
  }
  return sum
}

export type Sort = { by: "name" | "hours"; descending: boolean }

/** За годинами рахується й заплановане попереду, щоб майбутній місяць теж сортувався. */
export function sortPeople(people: TimesheetPerson[], sort: Sort, today: string) {
  const byName = (left: TimesheetPerson, right: TimesheetPerson) =>
    personName(left).localeCompare(personName(right), "uk-UA")
  const total = new Map(
    people.map((person) => {
      const sum = sumDays(person.days, today)
      return [person.id, sum.worked + sum.extra + sum.ahead]
    }),
  )
  const side = sort.descending ? -1 : 1
  return [...people].sort((left, right) =>
    sort.by === "name"
      ? side * byName(left, right)
      : side * ((total.get(left.id) ?? 0) - (total.get(right.id) ?? 0)) || byName(left, right),
  )
}

/** Скільки людей працює (або працюватиме) кожного дня. */
export function workingPerDay(people: TimesheetPerson[]) {
  const counts = new Map<string, number>()
  for (const day of people.flatMap((person) => person.days)) {
    const works = day.employed && day.base_minutes + day.extra_minutes > 0
    counts.set(day.date, (counts.get(day.date) ?? 0) + Number(works))
  }
  return counts
}

/** Текст клітинки: «7,5», «Л», «2,75 · ВК», «7,5 +3». */
export function dayText(day: TimesheetDay) {
  if (!day.employed) return ""
  const extra = day.extra_minutes ? `+${hours(day.extra_minutes)}` : ""
  if (day.absence) {
    const code = kinds[day.absence].code
    return [day.whole_day ? code : `${hours(day.base_minutes)} · ${code}`, extra]
      .filter(Boolean)
      .join(" ")
  }
  return [day.base_minutes ? hours(day.base_minutes) : "", extra].filter(Boolean).join(" ")
}

export function dayHint(day: TimesheetDay) {
  if (!day.employed) return "не працює в цеху"
  const parts = [
    day.absence
      ? `${kinds[day.absence].label}${day.whole_day ? "" : `, ${hours(day.base_minutes)} год`}`
      : day.planned_minutes
        ? `${hours(day.base_minutes)} год`
        : "вихідний",
  ]
  if (day.extra_minutes) parts.push(`додатково ${hours(day.extra_minutes)} год`)
  if (day.draft_minutes) parts.push(`чекає погодження ${hours(day.draft_minutes)} год`)
  return parts.join(", ")
}
