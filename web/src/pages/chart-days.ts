/** «2026-12-29» → «вт», «29.12». Дату беремо як календарну, без зсуву поясу. */
export function dayLabels(day: string) {
  const date = new Date(`${day}T00:00:00Z`)
  return {
    weekday: date.toLocaleDateString("uk-UA", { weekday: "short", timeZone: "UTC" }),
    date: `${day.slice(8, 10)}.${day.slice(5, 7)}`,
  }
}

/** «1 операцію», «3 операції», «11 операцій» — для «закрито …». */
export function finishedWord(count: number) {
  const tens = count % 100
  const ones = count % 10
  if (ones === 1 && tens !== 11) return "операцію"
  if (ones >= 2 && ones <= 4 && (tens < 12 || tens > 14)) return "операції"
  return "операцій"
}
