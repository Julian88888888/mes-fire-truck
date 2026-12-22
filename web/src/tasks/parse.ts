import type { PasteRow } from "./types"

function splitLine(line: string) {
  return line.split(line.includes("\t") ? "\t" : ";").map((cell) => cell.trim())
}

function isHot(value: string) {
  return /^(так|1|\+)$/i.test(value)
}

function isHeader(cells: string[]) {
  return /^(назва|код|name)$/i.test(cells[0] ?? "")
}

export type DraftRow = {
  name: string
  qty: string
  project: string
  material: string
  hot: boolean
}

export function emptyDraft(): DraftRow {
  return { name: "", qty: "", project: "", material: "", hot: false }
}

export function draftFilled(row: DraftRow) {
  return Boolean(row.name || row.qty || row.project || row.material || row.hot)
}

export function draftsFromPaste(text: string): DraftRow[] {
  return text
    .split(/\r?\n/)
    .map((line) => splitLine(line))
    .filter((cells) => cells.some((cell) => cell) && !isHeader(cells))
    .map((cells) => ({
      name: cells[0] ?? "",
      qty: cells[1] ?? "",
      project: cells[2] ?? "",
      material: cells[3] ?? "",
      hot: isHot(cells[4] ?? "") || isHot(cells[5] ?? ""),
    }))
}

export function parsePaste(text: string): PasteRow[] {
  return draftsFromPaste(text).map((row) => {
    const qty = Number(row.qty)
    const error = !row.name
      ? "немає назви"
      : !Number.isInteger(qty) || qty < 1
        ? "кількість не число"
        : ""
    return { ...row, qty, error }
  })
}
