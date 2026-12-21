import { useId, useState } from "react"
import { ChevronsUpDownIcon, XIcon } from "lucide-react"

import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command"
import { Label } from "@/components/ui/label"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { Textarea } from "@/components/ui/textarea"

import { matchOperationList } from "./operation-list"

type OperationChoice = {
  id: number
  code: string
  name: string
  description?: string
  is_active?: boolean
}

export function withAssignedOperations<T extends OperationChoice>(
  catalog: T[],
  assigned: Array<{ operation_id: number; code: string; name: string; is_active?: boolean }>,
) {
  const known = new Set(catalog.map((operation) => operation.id))
  const extra = assigned
    .filter((row) => !known.has(row.operation_id))
    .map((row) => ({
      id: row.operation_id,
      code: row.code,
      name: row.name,
      description: "",
      is_active: false,
    }))
  return [...catalog, ...extra]
}

export function assignmentPayload(operationIds: number[]) {
  return operationIds.map((operationId) => ({ operation_id: operationId }))
}

function emptyMessage(operationsCount: number, availableCount: number) {
  if (operationsCount === 0) return "Немає операцій."
  if (availableCount === 0) return "Усі операції додано."
  return "Нічого не знайдено."
}

function matchesQuery(operation: OperationChoice, query: string) {
  const needle = query.trim().toLowerCase()
  if (!needle) return true
  return `${operation.code} ${operation.name}`.toLowerCase().includes(needle)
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
  const listId = useId()
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState("")
  const [picked, setPicked] = useState<number[]>([])
  const [paste, setPaste] = useState("")
  const [pasteNote, setPasteNote] = useState("")

  const selectedOps = operations.filter((operation) => selected.includes(operation.id))
  const available = operations.filter(
    (operation) => !selected.includes(operation.id) && operation.is_active !== false,
  )
  const visible = available.filter((operation) => matchesQuery(operation, query))

  function toggle(operationId: number) {
    setPicked((current) =>
      current.includes(operationId)
        ? current.filter((item) => item !== operationId)
        : [...current, operationId],
    )
  }

  function pickVisible() {
    setPicked((current) => {
      const next = new Set(current)
      for (const operation of visible) next.add(operation.id)
      return [...next]
    })
  }

  function addPicked() {
    if (picked.length === 0) return
    const next = [...selected]
    for (const operationId of picked) {
      if (!next.includes(operationId)) next.push(operationId)
    }
    onChange(next)
    setPicked([])
    setQuery("")
  }

  function addFromList() {
    const { matched, missing } = matchOperationList(
      paste,
      operations.filter((operation) => operation.is_active !== false),
    )
    const next = [...selected]
    let added = 0
    for (const operation of matched) {
      if (!next.includes(operation.id)) {
        next.push(operation.id)
        added += 1
      }
    }
    onChange(next)
    setPaste("")
    const addedNote = added === 0 ? "Нових операцій немає." : `Додано ${added}.`
    if (missing.length > 0) {
      setPasteNote(`${addedNote} Не знайдено: ${missing.join(", ")}.`)
      return
    }
    setPasteNote(addedNote)
  }

  function remove(operationId: number) {
    onChange(selected.filter((item) => item !== operationId))
  }

  function resetPicker() {
    setQuery("")
    setPicked([])
  }

  return (
    <div className="grid gap-3">
      {selectedOps.length > 0 ? (
        <div className="flex flex-wrap gap-2">
          {selectedOps.map((operation) => (
            <Badge key={operation.id} variant="secondary" className="gap-1 pr-0.5">
              <span>
                {operation.code} {operation.name}
                {operation.is_active === false ? " · вимкнена" : ""}
              </span>
              <Button
                type="button"
                variant="ghost"
                size="icon-xs"
                className="size-5 rounded-full"
                aria-label={`Прибрати ${operation.name}`}
                onClick={() => remove(operation.id)}
              >
                <XIcon />
              </Button>
            </Badge>
          ))}
        </div>
      ) : null}
      <div className="grid gap-2">
        <Label htmlFor={`${id}-list`}>Список операцій</Label>
        <Textarea
          id={`${id}-list`}
          value={paste}
          placeholder="Зачищення, Розмітка, Свердлувальна"
          onChange={(event) => {
            setPaste(event.target.value)
            setPasteNote("")
          }}
        />
        <Button type="button" variant="outline" disabled={!paste.trim()} onClick={addFromList}>
          Додати зі списку
        </Button>
        {pasteNote ? <p className="text-sm text-muted-foreground">{pasteNote}</p> : null}
      </div>
      <div className="grid gap-2">
        <Label htmlFor={id}>Операції</Label>
        <Popover
          open={open}
          onOpenChange={(next) => {
            setOpen(next)
            if (!next) resetPicker()
          }}
          modal={false}
        >
          <PopoverTrigger asChild>
            <Button
              id={id}
              type="button"
              variant="outline"
              role="combobox"
              aria-expanded={open}
              aria-controls={listId}
              className="w-full justify-between font-normal"
            >
              <span className="truncate text-muted-foreground">Обрати операції</span>
              <ChevronsUpDownIcon className="size-4 opacity-50" />
            </Button>
          </PopoverTrigger>
          <PopoverContent
            align="start"
            className="w-[var(--radix-popover-trigger-width)] p-0"
            onCloseAutoFocus={(event) => event.preventDefault()}
          >
            <Command shouldFilter={false}>
              <CommandInput
                aria-label="Пошук операції"
                placeholder="Код або назва"
                value={query}
                onValueChange={setQuery}
              />
              <CommandList id={listId}>
                <CommandEmpty>{emptyMessage(operations.length, available.length)}</CommandEmpty>
                <CommandGroup>
                  {visible.map((operation) => {
                    const checked = picked.includes(operation.id)
                    return (
                      <CommandItem
                        key={operation.id}
                        value={`${operation.code} ${operation.name}`}
                        data-checked={checked}
                        className="[&>svg:last-child]:hidden"
                        onSelect={() => toggle(operation.id)}
                      >
                        <Checkbox
                          checked={checked}
                          tabIndex={-1}
                          aria-hidden
                          className="pointer-events-none"
                        />
                        {operation.code} {operation.name}
                      </CommandItem>
                    )
                  })}
                </CommandGroup>
              </CommandList>
              {available.length > 0 ? (
                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border p-2">
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    disabled={visible.length === 0}
                    onClick={pickVisible}
                  >
                    Вибрати всі
                  </Button>
                  <Button type="button" size="sm" disabled={picked.length === 0} onClick={addPicked}>
                    Додати вибрані
                  </Button>
                </div>
              ) : null}
            </Command>
          </PopoverContent>
        </Popover>
      </div>
    </div>
  )
}
