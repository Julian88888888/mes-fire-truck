export type ChainGroup<T> = {
  items: T[]
  indexes: number[]
}

export function groupConsecutive<T>(
  items: T[],
  assigneeId: (item: T) => number | null,
): ChainGroup<T>[] {
  const groups: ChainGroup<T>[] = []
  items.forEach((item, index) => {
    const id = assigneeId(item)
    const last = groups[groups.length - 1]
    const lastId = last ? assigneeId(last.items[last.items.length - 1]!) : null
    if (last && id != null && lastId === id) {
      last.items.push(item)
      last.indexes.push(index)
      return
    }
    groups.push({ items: [item], indexes: [index] })
  })
  return groups
}

export function groupConsecutiveAssignees<T extends { assigneeId: number | null }>(steps: T[]) {
  return groupConsecutive(steps, (step) => step.assigneeId)
}
