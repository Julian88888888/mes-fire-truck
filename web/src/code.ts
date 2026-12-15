const codePattern = /^[A-Z0-9]{6,9}$/

export function canonicalCode(value: string) {
  const code = value.trim().toUpperCase()
  return codePattern.test(code) ? code : ""
}
