import type { components } from "@/api/schema"

type Part = components["schemas"]["PartOut"]

function cleanLabel(needle: string) {
  return needle.replace(/\s*\{X\}\s*$/i, "").trim()
}

function matchExact(parts: Part[], needle: string) {
  const value = needle.trim().toLowerCase()
  if (!value) return { error: "немає назви" as const }
  const byCode = parts.filter((part) => part.code.toLowerCase() === value)
  if (byCode.length === 1) return { part: byCode[0]!, error: "" }
  const byName = parts.filter((part) => part.name.toLowerCase() === value)
  if (byName.length === 1) return { part: byName[0]!, error: "" }
  const combined = parts.filter((part) => {
    const spaced = `${part.code} ${part.name}`.toLowerCase()
    const underscored = `${part.code}_${part.name}`.toLowerCase()
    return spaced === value || underscored === value
  })
  if (combined.length === 1) return { part: combined[0]!, error: "" }
  if (byCode.length + byName.length + combined.length > 1) {
    return { error: "кілька деталей з такою назвою" }
  }
  return { error: "немає в довіднику" }
}

export function matchCatalogPart(parts: Part[], needle: string) {
  const clean = cleanLabel(needle)
  const direct = matchExact(parts, clean)
  if (direct.part || direct.error === "кілька деталей з такою назвою") return direct
  const cut = clean.indexOf("_")
  if (cut > 0) {
    const byCode = matchExact(parts, clean.slice(0, cut))
    if (byCode.part || byCode.error === "кілька деталей з такою назвою") return byCode
  }
  return direct.error === "немає назви" ? direct : { error: "немає в довіднику" }
}
