import { currentStepIndex, partDone } from "./time"
import type { TaskPart } from "./types"

function cell(value: string | number) {
  let text = String(value)
  if (/^[=+\-@]/.test(text)) text = `'${text}`
  return `"${text.replace(/"/g, '""')}"`
}

export function csvFromParts(parts: TaskPart[]) {
  const rows = [
    ["Назва", "Кількість", "Проєкт", "Матеріал", "Поточний виконавець", "Брак", "Терміново"],
    ...parts.map((part) => {
      const current = currentStepIndex(part.steps)
      return [
        part.name,
        part.qty,
        part.project,
        part.material,
        partDone(part.steps) ? "Готово" : (part.steps[current]?.worker ?? ""),
        part.scrap.reduce((sum, item) => sum + item.qty, 0),
        part.hot ? "так" : "",
      ]
    }),
  ]
  return `\ufeff${rows.map((row) => row.map(cell).join(";")).join("\r\n")}`
}

export function downloadCsv(parts: TaskPart[], filename = "zavdannia.csv") {
  const blob = new Blob([csvFromParts(parts)], { type: "text/csv;charset=utf-8" })
  const url = URL.createObjectURL(blob)
  const link = document.createElement("a")
  link.href = url
  link.download = filename
  link.click()
  URL.revokeObjectURL(url)
}
