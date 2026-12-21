export type OrderPasteItem = { code: string; quantity: number }

export type OrderPasteResult = {
  items: OrderPasteItem[]
  errors: string[]
}

function stripMark(label: string) {
  return label.replace(/\s*\{X\}\s*$/i, "").trim()
}

function codeFromLabel(label: string) {
  const clean = stripMark(label)
  if (!clean) return ""
  const cut = clean.indexOf("_")
  if (cut === -1) return clean
  return clean.slice(0, cut).trim()
}

function parseLine(line: string): OrderPasteItem | null {
  const tabParts = line.split("\t").map((part) => part.trim()).filter(Boolean)
  let label = ""
  let quantityText = ""
  if (tabParts.length >= 2) {
    quantityText = tabParts[tabParts.length - 1]
    label = tabParts.slice(0, -1).join(" ")
  } else {
    const match = line.trim().match(/^(.*\S)\s+(\d+)$/)
    if (!match) return null
    label = match[1]
    quantityText = match[2]
  }
  if (!/^\d+$/.test(quantityText)) return null
  const quantity = Number(quantityText)
  const code = codeFromLabel(label)
  if (!code || quantity < 1) return null
  return { code, quantity }
}

export function parseOrderPaste(text: string): OrderPasteResult {
  const items: OrderPasteItem[] = []
  const errors: string[] = []
  const indexByCode = new Map<string, number>()
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim()
    if (!line) continue
    const parsed = parseLine(line)
    if (!parsed) {
      errors.push(line)
      continue
    }
    const seen = indexByCode.get(parsed.code)
    if (seen == null) {
      indexByCode.set(parsed.code, items.length)
      items.push(parsed)
    } else {
      items[seen] = { code: parsed.code, quantity: items[seen].quantity + parsed.quantity }
    }
  }
  return { items, errors }
}
