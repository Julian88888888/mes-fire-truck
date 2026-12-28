import { nationalDigits } from "@/phone"
import type { Person } from "@/types"

export const statusLabel = { active: "Активний", disabled: "Вимкнений" } as const
export const absenceLabel = {
  none: "На роботі",
  vacation: "Відпустка",
  sick: "Лікарняний",
} as const

export type PeopleView =
  "all" | "present" | "absent" | "noProfession" | "noName" | "noPhone" | "disabled"
export type PeopleSort = { key: "surname" | "role" | "today"; descending: boolean }

export const NO_PROFESSION = "Без професії"

const active = (person: Person) => person.status === "active"

export const peopleViews: { id: PeopleView; label: string; test: (person: Person) => boolean }[] = [
  { id: "all", label: "Усі", test: () => true },
  {
    id: "present",
    label: "На роботі",
    test: (person) => active(person) && person.absence === "none",
  },
  {
    id: "absent",
    label: "Відсутні",
    test: (person) => active(person) && person.absence !== "none",
  },
  {
    id: "noProfession",
    label: NO_PROFESSION,
    test: (person) => active(person) && !person.profession_id,
  },
  { id: "noName", label: "Без імені", test: (person) => active(person) && !person.name },
  {
    id: "noPhone",
    label: "Без телефону",
    test: (person) => active(person) && nationalDigits(person.phone) === "",
  },
  { id: "disabled", label: "Вимкнені", test: (person) => !active(person) },
]

export function fullName(person: Person) {
  return [person.surname, person.name, person.patronymic].filter(Boolean).join(" ")
}

export function codeLabel(person: Person) {
  return person.employee_code ?? "—"
}

export function todayLabel(person: Person) {
  return active(person) ? absenceLabel[person.absence] : statusLabel.disabled
}

/** Кого ще треба дозаповнити для документів: ПІБ повністю і професія. */
export function isIncomplete(person: Person) {
  return active(person) && (!person.name || !person.patronymic || !person.profession_id)
}

export function selectPeople(
  people: Person[],
  options: {
    view: PeopleView
    search: string
    roleId: string
    professionId: string
    sort: PeopleSort
    grouped: boolean
  },
) {
  const needle = options.search.trim().toLocaleLowerCase("uk-UA")
  const view = peopleViews.find((item) => item.id === options.view) ?? peopleViews[0]
  const text = (person: Person) =>
    `${fullName(person)} ${person.employee_code ?? ""} ${person.profession_name ?? ""} ${person.role_name}`
  const compare = (left: string, right: string) => left.localeCompare(right, "uk-UA")
  const sortValue = {
    surname: fullName,
    role: (person: Person) => person.role_name,
    today: todayLabel,
  }[options.sort.key]
  return people
    .filter(
      (person) =>
        view.test(person) &&
        (options.roleId === "all" || String(person.role_id) === options.roleId) &&
        (options.professionId === "all" ||
          (options.professionId === "none"
            ? !person.profession_id
            : String(person.profession_id) === options.professionId)) &&
        text(person).toLocaleLowerCase("uk-UA").includes(needle),
    )
    .sort((left, right) => {
      if (options.grouped && left.profession_id !== right.profession_id) {
        if (!left.profession_id) return 1
        if (!right.profession_id) return -1
        return compare(left.profession_name ?? "", right.profession_name ?? "")
      }
      const order = compare(sortValue(left), sortValue(right))
      return (
        (options.sort.descending ? -order : order) ||
        compare(fullName(left), fullName(right)) ||
        left.id - right.id
      )
    })
}

/** Наступна незаповнена картка в тому порядку, який видно в таблиці. */
export function nextIncomplete(visible: Person[], currentId: number) {
  const start = visible.findIndex((person) => person.id === currentId)
  return [...visible.slice(start + 1), ...visible.slice(0, Math.max(start, 0))].find(isIncomplete)
}
