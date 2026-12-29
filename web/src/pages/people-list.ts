import { absenceText } from "@/absence"
import { nationalDigits } from "@/phone"
import type { Person } from "@/types"

export const statusLabel = { active: "Активний", disabled: "Вимкнений" } as const

export type PeopleView =
  "all" | "present" | "absent" | "noProfession" | "noName" | "noPhone" | "disabled"
export type PeopleSort = { key: "surname" | "role" | "today"; descending: boolean }

export type PeopleGroup = "profession" | "section" | "none"

export const NO_PROFESSION = "Без професії"
export const NO_SECTION = "Без дільниці"

/** Майстрам ставлять перелік дільниць, решті людей — одну. */
export const isMasterRole = (code: string | undefined) => code?.startsWith("master_") ?? false

/** Номери з першого переліку, яких немає в другому: з них складаємо «додати» і «прибрати». */
export const without = (ids: number[], other: number[]) => ids.filter((id) => !other.includes(id))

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

/** «1 людина», «3 людини», «5 людей». */
export function peopleWord(count: number) {
  const mod10 = count % 10
  const mod100 = count % 100
  if (mod10 === 1 && mod100 !== 11) return "людина"
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return "людини"
  return "людей"
}

export function fullName(person: Person) {
  return [person.surname, person.name, person.patronymic].filter(Boolean).join(" ")
}

/** Група рядка: спершу назви за абеткою, далі майстри, наприкінці ті, кому нічого не вказано. */
export function groupOf(person: Person, groupBy: Exclude<PeopleGroup, "none">) {
  if (groupBy === "profession") {
    return person.profession_id
      ? { key: String(person.profession_id), label: person.profession_name ?? "", order: 0 }
      : { key: "none", label: NO_PROFESSION, order: 2 }
  }
  if (person.is_master) return { key: "masters", label: "Майстри", order: 1 }
  return person.section_id
    ? { key: String(person.section_id), label: person.section_name ?? "", order: 0 }
    : { key: "none", label: NO_SECTION, order: 2 }
}

function onSection(person: Person, sectionId: string) {
  const ids = person.is_master
    ? person.led_sections.map((section) => section.id)
    : person.section_id
      ? [person.section_id]
      : []
  return sectionId === "none" ? ids.length === 0 : ids.includes(Number(sectionId))
}

export function codeLabel(person: Person) {
  return person.employee_code ?? "—"
}

export function todayLabel(person: Person) {
  return active(person) ? absenceText(person) : statusLabel.disabled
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
    sectionId: string
    sort: PeopleSort
    groupBy: PeopleGroup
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
        (options.sectionId === "all" || onSection(person, options.sectionId)) &&
        text(person).toLocaleLowerCase("uk-UA").includes(needle),
    )
    .sort((left, right) => {
      if (options.groupBy !== "none") {
        const first = groupOf(left, options.groupBy)
        const second = groupOf(right, options.groupBy)
        if (first.key !== second.key) {
          return first.order - second.order || compare(first.label, second.label)
        }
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
