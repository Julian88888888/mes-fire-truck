import { useState } from "react"

import { Checkbox } from "@/components/ui/checkbox"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"

import { type PersonRef, personName } from "./timesheet-api"

export function PeoplePicker({
  people,
  value,
  onChange,
}: {
  people: PersonRef[]
  value: number[]
  onChange: (ids: number[]) => void
}) {
  const [search, setSearch] = useState("")
  const needle = search.trim().toLocaleLowerCase("uk-UA")
  const visible = people.filter((row) =>
    personName(row).toLocaleLowerCase("uk-UA").includes(needle),
  )
  return (
    <fieldset className="grid gap-2">
      <legend className="mb-2 text-sm font-medium">
        Люди{value.length > 0 ? ` · вибрано ${value.length}` : ""}
      </legend>
      <Input
        aria-label="Пошук людини"
        placeholder="Прізвище"
        value={search}
        onChange={(event) => setSearch(event.target.value)}
      />
      <div className="border-border grid max-h-44 gap-2 overflow-y-auto rounded-lg border p-2.5">
        {visible.map((row) => (
          <Label key={row.id} className="font-normal">
            <Checkbox
              checked={value.includes(row.id)}
              onCheckedChange={(checked) =>
                onChange(
                  checked === true ? [...value, row.id] : value.filter((id) => id !== row.id),
                )
              }
            />
            {personName(row)}
          </Label>
        ))}
        {visible.length === 0 ? (
          <p className="text-muted-foreground text-sm">Нікого не знайдено.</p>
        ) : null}
      </div>
    </fieldset>
  )
}
