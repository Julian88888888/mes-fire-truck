import { Fragment, type KeyboardEvent, type MouseEvent, type ReactNode } from "react"
import {
  flexRender,
  getCoreRowModel,
  useReactTable,
  type ColumnDef,
  type Row,
} from "@tanstack/react-table"

import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import { cn } from "@/lib/utils"

type DataTableProps<TData, TValue> = {
  columns: ColumnDef<TData, TValue>[]
  data: TData[]
  emptyMessage?: string
  /** Рядок-заголовок перед першим рядком кожної групи; дані мають бути вже впорядковані. */
  getGroup?: (row: Row<TData>) => { key: string; label: string }
  getRowClassName?: (row: Row<TData>) => string | undefined
  isRowSelected?: (row: Row<TData>) => boolean
  onRowClick?: (row: Row<TData>) => void
  renderAfterRow?: (row: Row<TData>) => ReactNode
}

export function DataTable<TData, TValue>({
  columns,
  data,
  emptyMessage = "Немає рядків.",
  getGroup,
  getRowClassName,
  isRowSelected,
  onRowClick,
  renderAfterRow,
}: DataTableProps<TData, TValue>) {
  const table = useReactTable({
    data,
    columns,
    getCoreRowModel: getCoreRowModel(),
  })

  return (
    <Table>
      <TableHeader>
        {table.getHeaderGroups().map((headerGroup) => (
          <TableRow key={headerGroup.id}>
            {headerGroup.headers.map((header) => (
              <TableHead key={header.id}>
                {header.isPlaceholder
                  ? null
                  : flexRender(header.column.columnDef.header, header.getContext())}
              </TableHead>
            ))}
          </TableRow>
        ))}
      </TableHeader>
      <TableBody>
        {table.getRowModel().rows.length ? (
          table.getRowModel().rows.map((row, index, rows) => {
            const group = getGroup?.(row)
            const startsGroup =
              group !== undefined && (index === 0 || getGroup?.(rows[index - 1]).key !== group.key)
            const groupRow = startsGroup ? (
              <TableRow className="bg-muted/50 hover:bg-muted/50">
                <TableCell colSpan={columns.length} className="py-1.5 text-xs font-medium">
                  {group.label}
                </TableCell>
              </TableRow>
            ) : null
            const selected = isRowSelected?.(row) ?? false
            const extra = renderAfterRow?.(row)
            const rowClass = cn(
              onRowClick
                ? "cursor-pointer focus-visible:bg-muted/70 focus-visible:outline-none"
                : undefined,
              selected ? "bg-muted/70" : undefined,
              getRowClassName?.(row),
              extra ? "border-b-0" : undefined,
            )
            const openRow = onRowClick
              ? (event: MouseEvent<HTMLTableRowElement> | KeyboardEvent<HTMLTableRowElement>) => {
                  if ("key" in event) {
                    if (event.target !== event.currentTarget) return
                    if (event.key !== "Enter" && event.key !== " ") return
                    event.preventDefault()
                  }
                  onRowClick(row)
                }
              : undefined
            const mainRow = (
              <TableRow
                key={row.id}
                data-state={selected ? "selected" : undefined}
                tabIndex={onRowClick ? 0 : undefined}
                className={rowClass}
                onClick={openRow}
                onKeyDown={openRow}
              >
                {row.getVisibleCells().map((cell) => (
                  <TableCell key={cell.id}>
                    {flexRender(cell.column.columnDef.cell, cell.getContext())}
                  </TableCell>
                ))}
              </TableRow>
            )
            if (!extra && !groupRow) return mainRow
            return (
              <Fragment key={row.id}>
                {groupRow}
                {mainRow}
                {extra ? (
                  <TableRow
                    data-state={selected ? "selected" : undefined}
                    className={cn(rowClass, "border-b")}
                    onClick={openRow}
                  >
                    <TableCell colSpan={columns.length} className="pt-0 pb-4 whitespace-normal">
                      {extra}
                    </TableCell>
                  </TableRow>
                ) : null}
              </Fragment>
            )
          })
        ) : (
          <TableRow>
            <TableCell colSpan={columns.length} className="text-muted-foreground h-24 text-center">
              {emptyMessage}
            </TableCell>
          </TableRow>
        )}
      </TableBody>
    </Table>
  )
}
