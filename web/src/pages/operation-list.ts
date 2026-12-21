type OperationChoice = { id: number; code: string; name: string }

function tokensOf(operation: OperationChoice) {
  return [operation.name, operation.code, `${operation.code} ${operation.name}`]
}

function isBoundary(text: string, index: number) {
  if (index >= text.length) return true
  const char = text[index]
  return char === "," || char === ";" || char === "\n" || /\s/.test(char)
}

function startsWithToken(text: string, index: number, token: string, fold: boolean) {
  const slice = text.slice(index, index + token.length)
  const left = fold ? slice.toLowerCase() : slice
  const right = fold ? token.toLowerCase() : token
  return left === right && isBoundary(text, index + token.length)
}

function findAt(text: string, index: number, operations: OperationChoice[]) {
  const exact = operations
    .flatMap((operation) => tokensOf(operation).map((token) => ({ operation, token })))
    .filter((item) => startsWithToken(text, index, item.token, false))
    .sort((left, right) => right.token.length - left.token.length)
  if (exact[0]) return { operation: exact[0].operation, length: exact[0].token.length }

  const loose = operations
    .flatMap((operation) => tokensOf(operation).map((token) => ({ operation, token })))
    .filter((item) => startsWithToken(text, index, item.token, true))
    .sort((left, right) => right.token.length - left.token.length)
  const best = loose[0]
  if (!best) return undefined
  const sameLength = loose.filter((item) => item.token.length === best.token.length)
  const uniqueIds = new Set(sameLength.map((item) => item.operation.id))
  if (uniqueIds.size !== 1) return undefined
  return { operation: best.operation, length: best.token.length }
}

export function matchOperationList(text: string, operations: OperationChoice[]) {
  const matched: OperationChoice[] = []
  const missing: string[] = []
  const seen = new Set<number>()
  let index = 0
  while (index < text.length) {
    while (
      index < text.length &&
      (/\s/.test(text[index]) || text[index] === "," || text[index] === ";" || text[index] === "\n")
    ) {
      index += 1
    }
    if (index >= text.length) break
    const found = findAt(text, index, operations)
    if (found) {
      if (!seen.has(found.operation.id)) {
        seen.add(found.operation.id)
        matched.push(found.operation)
      }
      index += found.length
      continue
    }
    const start = index
    while (index < text.length && text[index] !== "," && text[index] !== ";" && text[index] !== "\n") {
      index += 1
    }
    const token = text.slice(start, index).trim()
    if (token) missing.push(token)
  }
  return { matched, missing }
}
