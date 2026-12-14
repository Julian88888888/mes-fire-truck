import { useEffect, useState } from "react"

import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import { PageFrame } from "@/pages/frame"
import type { PageProps } from "@/types"

type WorkRow = {
  id: number
  part_name: string
  quantity: number
  operation_name: string
  complexity: number
  norm_seconds: number
  appeared_at: string
  finished_at: string | null
}

function authHeaders(token: string) {
  return { Authorization: `Bearer ${token}` }
}

function formatWhen(value: string | null) {
  if (!value) return "—"
  return new Intl.DateTimeFormat("uk-UA", { dateStyle: "short", timeStyle: "short" }).format(new Date(value))
}

export function ExecutorPage({ token, ...props }: PageProps) {
  const [rows, setRows] = useState<WorkRow[]>([])
  const [error, setError] = useState("")

  useEffect(() => {
    void fetch("/api/work", { headers: authHeaders(token) }).then(async (response) => {
      if (!response.ok) return
      const body = (await response.json()) as WorkRow[]
      if (Array.isArray(body)) setRows(body)
    })
  }, [token])

  async function finish(row: WorkRow) {
    setError("")
    const response = await fetch(`/api/work/${row.id}/finish`, {
      method: "POST",
      headers: authHeaders(token),
    })
    if (!response.ok) {
      const body = (await response.json()) as { detail?: string }
      setError(body.detail ?? "Не вдалося завершити.")
      return
    }
    const updated = (await response.json()) as WorkRow
    setRows((current) => current.map((item) => (item.id === updated.id ? updated : item)))
  }

  return (
    <PageFrame token={token} {...props}>
      <Card className="py-0">
        <CardContent className="px-0">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Деталь</TableHead>
                <TableHead>Кількість</TableHead>
                <TableHead>Операція</TableHead>
                <TableHead>Складність</TableHead>
                <TableHead>Норма</TableHead>
                <TableHead>З’явилось</TableHead>
                <TableHead>Закінчено</TableHead>
                <TableHead />
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((row) => (
                <TableRow key={row.id}>
                  <TableCell>{row.part_name}</TableCell>
                  <TableCell>{row.quantity}</TableCell>
                  <TableCell>{row.operation_name}</TableCell>
                  <TableCell>{row.complexity}</TableCell>
                  <TableCell>{row.norm_seconds}</TableCell>
                  <TableCell>{formatWhen(row.appeared_at)}</TableCell>
                  <TableCell>{formatWhen(row.finished_at)}</TableCell>
                  <TableCell className="text-right">
                    {row.finished_at ? null : (
                      <Button type="button" size="sm" onClick={() => void finish(row)}>
                        Завершити
                      </Button>
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
      {error ? (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      ) : null}
    </PageFrame>
  )
}
