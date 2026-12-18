import { useId, useState } from "react"
import { ChevronsUpDownIcon, XIcon } from "lucide-react"

import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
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

type OperationChoice = { id: number; code: string; name: string }

export function assignmentPayload(operationIds: number[]) {
  return operationIds.map((operationId) => ({ operation_id: operationId }))
}

function emptyMessage(operationsCount: number, availableCount: number) {
  if (operationsCount === 0) return "Немає операцій."
  if (availableCount === 0) return "Усі операції додано."
  return "Нічого не знайдено."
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

  const selectedOps = operations.filter((operation) => selected.includes(operation.id))
  const available = operations.filter((operation) => !selected.includes(operation.id))

  function add(operationId: number) {
    if (!selected.includes(operationId)) {
      onChange([...selected, operationId])
    }
    setQuery("")
  }

  function remove(operationId: number) {
    onChange(selected.filter((item) => item !== operationId))
  }

  return (
    <div className="grid gap-3">
      {selectedOps.length > 0 ? (
        <div className="flex flex-wrap gap-2">
          {selectedOps.map((operation) => (
            <Badge key={operation.id} variant="secondary" className="gap-1 pr-0.5">
              <span>
                {operation.code} {operation.name}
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
        <Label htmlFor={id}>Операції</Label>
        <Popover
          open={open}
          onOpenChange={(next) => {
            setOpen(next)
            if (!next) setQuery("")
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
              <span className="truncate text-muted-foreground">Додати операцію</span>
              <ChevronsUpDownIcon className="size-4 opacity-50" />
            </Button>
          </PopoverTrigger>
          <PopoverContent
            align="start"
            className="w-[var(--radix-popover-trigger-width)] p-0"
            onCloseAutoFocus={(event) => event.preventDefault()}
          >
            <Command>
              <CommandInput
                aria-label="Пошук операції"
                placeholder="Код або назва"
                value={query}
                onValueChange={setQuery}
              />
              <CommandList id={listId}>
                <CommandEmpty>{emptyMessage(operations.length, available.length)}</CommandEmpty>
                <CommandGroup>
                  {available.map((operation) => (
                    <CommandItem
                      key={operation.id}
                      value={`${operation.code} ${operation.name}`}
                      onSelect={() => add(operation.id)}
                    >
                      {operation.code} {operation.name}
                    </CommandItem>
                  ))}
                </CommandGroup>
              </CommandList>
            </Command>
          </PopoverContent>
        </Popover>
      </div>
    </div>
  )
}
