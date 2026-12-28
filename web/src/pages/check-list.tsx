import { Checkbox } from "@/components/ui/checkbox"
import { cn } from "@/lib/utils"

/** Кілька значень галочками: дільниці майстра або майстри дільниці. */
export function CheckList({
  legend,
  options,
  selected,
  emptyMessage,
  onChange,
}: {
  legend: string
  options: { id: number; label: string }[]
  selected: number[]
  emptyMessage: string
  onChange: (ids: number[]) => void
}) {
  return (
    <fieldset className="grid content-start gap-2">
      <legend className="mb-2 text-sm font-medium">{legend}</legend>
      {options.length === 0 ? (
        <p className="text-muted-foreground text-sm">{emptyMessage}</p>
      ) : (
        <div className={cn("grid gap-2 p-1", options.length > 6 && "max-h-48 overflow-y-auto")}>
          {options.map((option) => (
            <label key={option.id} className="flex items-center gap-2 text-sm">
              <Checkbox
                checked={selected.includes(option.id)}
                onCheckedChange={(checked) =>
                  onChange(
                    checked === true
                      ? [...selected, option.id].sort((left, right) => left - right)
                      : selected.filter((id) => id !== option.id),
                  )
                }
              />
              {option.label}
            </label>
          ))}
        </div>
      )}
    </fieldset>
  )
}
