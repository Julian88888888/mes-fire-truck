import type { TaskPart } from "./types"

function escapeHtml(value: string) {
  return value.replace(/[&<>"']/g, (char) => {
    const map: Record<string, string> = {
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#39;",
    }
    return map[char] ?? char
  })
}

export function routeSheetsHtml(parts: TaskPart[]) {
  const body = parts
    .map((part) => {
      const rows = part.steps
        .map(
          (step, index) =>
            `<tr><td>${step.no ?? index + 1}</td><td>${escapeHtml(step.worker)}</td><td>${step.norm}</td><td>${
              step.status === 2 ? step.accrued : ""
            }</td><td>${step.status === 2 ? (step.qtyScrap ?? 0) : ""}</td><td></td></tr>`,
        )
        .join("")
      const qty =
        part.launched && part.qtyCurrent !== part.qty
          ? `${part.qtyCurrent} з ${part.qty}`
          : String(part.qty)
      return `<section><h2>Маршрутний лист${part.hot ? " — ТЕРМІНОВО" : ""}</h2><p><b>${escapeHtml(
        part.name,
      )}</b> · ${qty} шт<br>Проєкт: ${escapeHtml(part.project)} · Матеріал: ${escapeHtml(
        part.material,
      )}</p><table><thead><tr><th>№</th><th>Виконавець</th><th>Норма, хв</th><th>Факт, хв</th><th>Брак, шт</th><th>Підпис</th></tr></thead><tbody>${rows}</tbody></table></section>`
    })
    .join("")
  return `<!DOCTYPE html><html lang="uk"><head><meta charset="utf-8"><title>Маршрутні листи</title><style>body{font:13px sans-serif;margin:12mm}table{border-collapse:collapse;width:100%}td,th{border:1px solid #000;padding:6px;text-align:left}section{break-inside:avoid;margin-bottom:10mm}h2{font-size:16px}</style></head><body>${body}</body></html>`
}

export function printRouteSheets(parts: TaskPart[]) {
  const frame = document.createElement("iframe")
  frame.setAttribute("aria-hidden", "true")
  frame.style.position = "fixed"
  frame.style.right = "0"
  frame.style.bottom = "0"
  frame.style.width = "0"
  frame.style.height = "0"
  frame.style.border = "0"
  document.body.appendChild(frame)
  const doc = frame.contentDocument
  const win = frame.contentWindow
  if (!doc || !win) {
    frame.remove()
    window.print()
    return
  }
  doc.open()
  doc.write(routeSheetsHtml(parts))
  doc.close()
  win.focus()
  win.print()
  window.setTimeout(() => frame.remove(), 1000)
}
