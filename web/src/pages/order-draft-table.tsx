import type { ClipboardEvent } from "react"

import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Input } from "@/components/ui/input"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import { cn } from "@/lib/utils"
import { emptyDraft, type DraftRow } from "@/tasks/parse"

export type DraftView = DraftRow & {
  error: string
  partId: number
}

const cellInput =
  "h-8 rounded-none border-0 bg-transparent px-2 shadow-none focus-visible:ring-1 focus-visible:ring-ring"

export function OrderDraftTable({
  rows,
  loading,
  onChange,
  onPasteRows,
}: {
  rows: DraftView[]
  loading: boolean
  onChange: (rows: DraftRow[]) => void
  onPasteRows: (text: string, rowIndex: number) => void
}) {
  function patch(index: number, partial: Partial<DraftRow>) {
    onChange(rows.map((row, current) => (current === index ? { ...row, ...partial } : row)))
  }

  function pasteInto(event: ClipboardEvent<HTMLInputElement>, index: number) {
    const text = event.clipboardData.getData("text")
    if (!text.includes("\t") && !text.includes("\n")) return
    event.preventDefault()
    onPasteRows(text, index)
  }

  return (
    <div
      data-slot="order-draft-table"
      className="mt-2 max-w-full min-w-0 overflow-x-auto rounded-sm border border-border"
    >
      <Table className="min-w-[52rem] border-collapse text-xs">
        <TableHeader>
          <TableRow className="bg-muted hover:bg-muted">
            <TableHead className="h-8 w-10 border border-border bg-muted px-2 text-center">№</TableHead>
            <TableHead className="h-8 min-w-64 border border-border bg-muted px-2">Назва</TableHead>
            <TableHead className="h-8 w-16 border border-border bg-muted px-2">Шт</TableHead>
            <TableHead className="h-8 min-w-28 border border-border bg-muted px-2">Проєкт</TableHead>
            <TableHead className="h-8 min-w-28 border border-border bg-muted px-2">Матеріал</TableHead>
            <TableHead className="h-8 w-24 border border-border bg-muted px-2">Терміново</TableHead>
            <TableHead className="h-8 min-w-32 border border-border bg-muted px-2">Перевірка</TableHead>
            <TableHead className="h-8 w-10 border border-border bg-muted px-2" />
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((row, index) => (
            <TableRow
              key={index}
              className={cn("hover:bg-transparent", row.hot && "bg-state-sel text-state-sel-fg")}
            >
              <TableCell className="border border-border bg-muted/60 p-0 text-center text-muted-foreground">
                {index + 1}
              </TableCell>
              <TableCell className="border border-border p-0">
                <Input
                  aria-label={`Назва рядка ${index + 1}`}
                  className={cellInput}
                  value={row.name}
                  onChange={(event) => patch(index, { name: event.target.value })}
                  onPaste={(event) => pasteInto(event, index)}
                />
              </TableCell>
              <TableCell className="border border-border p-0">
                <Input
                  aria-label={`Кількість рядка ${index + 1}`}
                  className={cellInput}
                  inputMode="numeric"
                  value={row.qty}
                  onChange={(event) => patch(index, { qty: event.target.value })}
                  onPaste={(event) => pasteInto(event, index)}
                />
              </TableCell>
              <TableCell className="border border-border p-0">
                <Input
                  aria-label={`Проєкт рядка ${index + 1}`}
                  className={cellInput}
                  value={row.project}
                  onChange={(event) => patch(index, { project: event.target.value })}
                  onPaste={(event) => pasteInto(event, index)}
                />
              </TableCell>
              <TableCell className="border border-border p-0">
                <Input
                  aria-label={`Матеріал рядка ${index + 1}`}
                  className={cellInput}
                  value={row.material}
                  onChange={(event) => patch(index, { material: event.target.value })}
                  onPaste={(event) => pasteInto(event, index)}
                />
              </TableCell>
              <TableCell className="border border-border p-0 text-center">
                <Checkbox
                  aria-label={`Терміново рядок ${index + 1}`}
                  checked={row.hot}
                  onCheckedChange={(value) => patch(index, { hot: value === true })}
                />
              </TableCell>
              <TableCell
                className={cn(
                  "border border-border px-2",
                  row.error ? "text-state-bad-fg" : "text-state-done-fg",
                )}
              >
                {loading && (row.name || row.qty)
                  ? "перевірка…"
                  : row.error || (row.name || row.qty ? (row.hot ? "ок, терміново" : "ок") : "")}
              </TableCell>
              <TableCell className="border border-border p-0">
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="h-8 rounded-none"
                  aria-label={`Прибрати рядок ${index + 1}`}
                  onClick={() => {
                    const next = rows.filter((_, current) => current !== index).map(stripView)
                    onChange(next.length ? next : [emptyDraft()])
                  }}
                >
                  ×
                </Button>
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  )
}

function stripView(row: DraftView): DraftRow {
  return {
    name: row.name,
    qty: row.qty,
    project: row.project,
    material: row.material,
    hot: row.hot,
  }
}
