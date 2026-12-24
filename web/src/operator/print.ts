import type { GroupedRow } from "./types"
import { executorLabel } from "./queue"

export function printOperatorSheet(
  executor: { surname: string; name: string },
  rows: GroupedRow[],
) {
  const printable = rows.filter((row) => row.group !== 0)
  const date = new Date().toLocaleDateString("uk-UA")
  const body = printable
    .map((row, index) => {
      const hot = row.hot ? " (терміново)" : ""
      return `<tr><td>${index + 1}</td><td>${escapeHtml(row.project)}</td><td>${escapeHtml(row.part_name)}${hot}</td><td>${row.quantity}</td><td>${Number(row.planned_minutes ?? row.norm_minutes)}</td><td></td></tr>`
    })
    .join("")
  const html = `<!DOCTYPE html><html lang="uk"><head><meta charset="utf-8"><title>Завдання: ${escapeHtml(executorLabel(executor))}</title>
<style>body{font:12px sans-serif;margin:10mm}table{border-collapse:collapse;width:100%}td,th{border:1px solid #000;padding:4px;text-align:left}</style>
</head><body>
<h2>Виконавець: ${escapeHtml(executorLabel(executor))}</h2>
<p>${date}</p>
<table><thead><tr><th>№</th><th>Проєкт</th><th>Деталь</th><th>Шт</th><th>Норма</th><th>Підпис</th></tr></thead>
<tbody>${body}</tbody></table>
</body></html>`
  const popup = window.open("", "_blank")
  if (!popup) {
    window.print()
    return
  }
  popup.document.write(html)
  popup.document.close()
  popup.focus()
  popup.print()
}

function escapeHtml(value: string) {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
}
