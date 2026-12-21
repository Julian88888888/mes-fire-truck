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
  getRowClassName?: (row: Row<TData>) => string | undefined
  isRowSelected?: (row: Row<TData>) => boolean
  onRowClick?: (row: Row<TData>) => void
  renderAfterRow?: (row: Row<TData>) => ReactNode
}

export function DataTable<TData, TValue>({
  columns,
  data,
  emptyMessage = "Немає рядків.",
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
          table.getRowModel().rows.map((row) => {
            const selected = isRowSelected?.(row) ?? false
            const extra = renderAfterRow?.(row)
            const rowClass = cn(
              onRowClick ? "cursor-pointer focus-visible:bg-muted/70 focus-visible:outline-none" : undefined,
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
            if (!extra) return mainRow
            return (
              <Fragment key={row.id}>
                {mainRow}
                <TableRow
                  data-state={selected ? "selected" : undefined}
                  className={cn(rowClass, "border-b")}
                  onClick={openRow}
                >
                  <TableCell colSpan={columns.length} className="whitespace-normal pt-0 pb-4">
                    {extra}
                  </TableCell>
                </TableRow>
              </Fragment>
            )
          })
        ) : (
          <TableRow>
            <TableCell colSpan={columns.length} className="h-24 text-center text-muted-foreground">
              {emptyMessage}
            </TableCell>
          </TableRow>
        )}
      </TableBody>
    </Table>
  )
}
