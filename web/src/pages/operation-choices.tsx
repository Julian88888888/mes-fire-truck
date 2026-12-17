import { useState } from "react"

import { Checkbox } from "@/components/ui/checkbox"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
type OperationChoice = { id: number; code: string; name: string }

export function assignmentPayload(operationIds: number[]) {
  return operationIds.map((operationId) => ({ operation_id: operationId }))
}

export function OperationChoices({
  id,
  operations,
  selected,
  onChange,
}: {
  id: string
  operations: OperationChoice[]
  selected: number[]
  onChange: (selected: number[]) => void
}) {
  const [query, setQuery] = useState("")
  const needle = query.trim().toLowerCase()
  const visible = operations.filter((operation) => {
    if (!needle) return true
    return operation.name.toLowerCase().includes(needle) || operation.code.toLowerCase().includes(needle)
  })

  function toggle(operationId: number, checked: boolean) {
    if (checked) {
      onChange(selected.includes(operationId) ? selected : [...selected, operationId])
      return
    }
    onChange(selected.filter((item) => item !== operationId))
  }

  return (
    <div className="grid gap-3">
      <div className="grid gap-2">
        <Label htmlFor={id}>Пошук</Label>
        <Input id={id} aria-label="Пошук" value={query} onChange={(event) => setQuery(event.target.value)} />
      </div>
      <div className="grid max-h-80 gap-3 overflow-y-auto">
        {visible.map((operation) => (
          <div key={operation.id} className="flex items-center gap-3">
            <Checkbox
              checked={selected.includes(operation.id)}
              aria-label={operation.name}
              onCheckedChange={(value) => toggle(operation.id, value === true)}
            />
            <span className="min-w-0 flex-1 text-sm">
              {operation.code} {operation.name}
            </span>
          </div>
        ))}
      </div>
    </div>
  )
}
