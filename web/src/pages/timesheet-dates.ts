/** Дати табеля — рядки РРРР-ММ-ДД, щоб часовий пояс браузера їх не зсував. */
export type PeriodMode = "day" | "week" | "month"
export type Period = { mode: PeriodMode; date: string }

const DAY_MS = 86_400_000

const asDate = (iso: string) => new Date(`${iso}T00:00:00Z`)
const asIso = (date: Date) => date.toISOString().slice(0, 10)
const format = (iso: string, options: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat("uk-UA", { ...options, timeZone: "UTC" }).format(asDate(iso))

function shopNow(options: Intl.DateTimeFormatOptions) {
  return new Intl.DateTimeFormat("sv-SE", { ...options, timeZone: "Europe/Kyiv" }).format(
    new Date(),
  )
}

export const shopToday = () => shopNow({ year: "numeric", month: "2-digit", day: "2-digit" })
export const shopClock = () => shopNow({ hour: "2-digit", minute: "2-digit" })

export function addDays(iso: string, days: number) {
  return asIso(new Date(asDate(iso).getTime() + days * DAY_MS))
}

/** 0 — понеділок, 6 — неділя. */
export function weekday(iso: string) {
  return (asDate(iso).getUTCDay() + 6) % 7
}

export const isWeekend = (iso: string) => weekday(iso) > 4
export const nextSaturday = (iso: string) => addDays(iso, (12 - weekday(iso)) % 7)
export const weekdayName = (iso: string) => ["Пн", "Вт", "Ср", "Чт", "Пт", "Сб", "Нд"][weekday(iso)]

export function periodRange({ mode, date }: Period) {
  if (mode === "day") return { from: date, to: date }
  if (mode === "week") {
    const from = addDays(date, -weekday(date))
    return { from, to: addDays(from, 6) }
  }
  const from = `${date.slice(0, 7)}-01`
  return { from, to: addDays(shiftMonth(from, 1), -1) }
}

function shiftMonth(firstDay: string, step: number) {
  const date = asDate(firstDay)
  date.setUTCMonth(date.getUTCMonth() + step)
  return asIso(date)
}

export function movePeriod(period: Period, step: number): Period {
  if (period.mode === "month") {
    return { ...period, date: shiftMonth(`${period.date.slice(0, 7)}-01`, step) }
  }
  return { ...period, date: addDays(period.date, period.mode === "week" ? step * 7 : step) }
}

export function periodTitle(period: Period) {
  const { from, to } = periodRange(period)
  if (period.mode === "day") {
    return format(from, { weekday: "long", day: "numeric", month: "long", year: "numeric" })
  }
  if (period.mode === "month") return format(from, { month: "long", year: "numeric" })
  const day = { day: "2-digit", month: "2-digit" } as const
  return `${format(from, day)} – ${format(to, { ...day, year: "numeric" })}`
}

export function hours(minutes: number) {
  return (minutes / 60).toLocaleString("uk-UA", { maximumFractionDigits: 2 })
}

export function clockOf(minutes: number) {
  const pad = (value: number) => String(value).padStart(2, "0")
  return `${pad(Math.floor(minutes / 60))}:${pad(minutes % 60)}`
}
