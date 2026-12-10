export function nationalDigits(raw: string): string {
  let digits = raw.replace(/\D/g, "")
  if (digits.startsWith("380")) digits = digits.slice(3)
  else if (digits.startsWith("0")) digits = digits.slice(1)
  return digits.slice(0, 9)
}

export function formatPhone(raw: string): string {
  const digits = nationalDigits(raw)
  const parts = [digits.slice(0, 2), digits.slice(2, 5), digits.slice(5, 7), digits.slice(7, 9)].filter(
    (part) => part.length > 0,
  )
  return parts.length > 0 ? `+380 ${parts.join(" ")}` : "+380 "
}

export function canonicalPhone(raw: string): string | null {
  const digits = nationalDigits(raw)
  if (digits.length !== 9) return null
  return `+380${digits}`
}
