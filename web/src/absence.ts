import type { components } from "@/api/schema"

export type AbsenceState = components["schemas"]["UserOut"]["absence"]
export type AbsenceKind = components["schemas"]["AbsenceOut"]["kind"]

/** Стан людини зараз. Його ставить сервер за записами табеля. */
export const absenceLabel: Record<AbsenceState, string> = {
  none: "На роботі",
  vacation: "Відпустка",
  sick: "Лікарняний",
  unpaid: "Власний кошт",
  no_show: "Не прийшов",
  coming: "Ще прийде",
  left: "Уже пішов",
}

/** Причина запису в табелі та її позначка в клітинці. */
export const kinds: Record<AbsenceKind, { label: string; code: string }> = {
  no_show: { label: "Не прийшов", code: "НП" },
  sick: { label: "Лікарняний", code: "Л" },
  vacation: { label: "Відпустка", code: "В" },
  unpaid: { label: "Власний кошт", code: "ВК" },
  late: { label: "Запізнення", code: "ЗП" },
}

/** Кому можна передати роботу: хто запізнюється, візьметься за неї, коли прийде. */
export function takesWork(state: AbsenceState) {
  return state === "none" || state === "coming"
}

export function shortTime(value: string) {
  return value.slice(0, 5)
}

export function shortDate(value: string) {
  const [year, month, day] = value.split("-")
  return `${day}.${month}.${year}`
}

/** «Відпустка до 10.01.2027», «Лікарняний, ще не закрито», «З 14:00», «До 12:00». */
export function absenceText(person: {
  absence: AbsenceState
  absence_until?: string | null
  absence_time?: string | null
}) {
  const { absence, absence_until: until, absence_time: clock } = person
  if (absence === "coming") return clock ? `З ${shortTime(clock)}` : absenceLabel.coming
  if (absence === "left") return clock ? `До ${shortTime(clock)}` : absenceLabel.left
  if (absence === "none" || absence === "no_show") return absenceLabel[absence]
  return until
    ? `${absenceLabel[absence]} до ${shortDate(until)}`
    : `${absenceLabel[absence]}, ще не закрито`
}

/** Коли людини немає: «до 14:00», «з 12:00». Порожньо — увесь день. */
export function partText(row: { time_from: string | null; time_to: string | null }) {
  return [
    row.time_from ? `з ${shortTime(row.time_from)}` : "",
    row.time_to ? `до ${shortTime(row.time_to)}` : "",
  ]
    .filter(Boolean)
    .join(" ")
}
