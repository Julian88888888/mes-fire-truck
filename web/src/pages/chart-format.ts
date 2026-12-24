export function formatChartPercent(value: number) {
  return `${value.toFixed(1).replace(".", ",")}%`
}

export function chartBarHeight(count: number, max: number, height: number) {
  if (count <= 0) return 0
  return Math.max(3, Math.round((count / Math.max(1, max)) * height))
}

export function dominantCount(counts: number[]) {
  if (counts.length === 0) return null
  const sorted = [...counts].sort((left, right) => right - left)
  const top = sorted[0] ?? 0
  const next = sorted[1] ?? 0
  if (top < 50) return null
  if (next === 0 || top >= next * 50) return top
  return null
}

export function stepsWord(count: number) {
  const mod10 = count % 10
  const mod100 = count % 100
  if (mod10 === 1 && mod100 !== 11) return "операція"
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return "операції"
  return "операцій"
}
