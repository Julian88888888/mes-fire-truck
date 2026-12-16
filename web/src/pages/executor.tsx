import { useEffect, useState } from "react"

import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import type { Assignment, PageProps } from "@/types"

import { PageHeading } from "./heading"

function authHeaders(token: string) {
  return { Authorization: `Bearer ${token}` }
}

export function ExecutorPage({ token, me, page, onLogout }: PageProps) {
  const [rows, setRows] = useState<Assignment[]>([])

  useEffect(() => {
    void fetch("/api/me/operations", { headers: authHeaders(token) })
      .then((response) => response.json())
      .then((body: Assignment[]) => setRows(Array.isArray(body) ? body : []))
  }, [token])

  return (
    <main className="mx-auto flex max-w-6xl flex-col gap-8 px-6 py-10">
      <PageHeading title={page.title} me={me} onLogout={onLogout} />
      <section className="grid gap-3">
        <p className="text-sm">
          {me.qualification_level
            ? `Рівень кваліфікації: ${me.qualification_level}`
            : "Рівень кваліфікації не задано."}
        </p>
        <h2 className="font-heading text-lg font-medium">Поточні операції</h2>
        {rows.length === 0 ? (
          <p className="text-sm text-muted-foreground">Операцій ще немає.</p>
        ) : (
          <Card className="py-0">
            <CardContent className="px-0">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Код</TableHead>
                    <TableHead>Назва</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {rows.map((row) => (
                    <TableRow key={row.operation_id}>
                      <TableCell>{row.code}</TableCell>
                      <TableCell>{row.name}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </CardContent>
          </Card>
        )}
      </section>
      <div className="grid gap-4 sm:grid-cols-2">
        {["Мої завдання", "Сканування"].map((title) => (
          <Card key={title}>
            <CardHeader>
              <CardTitle>{title}</CardTitle>
            </CardHeader>
            <CardContent>
              <p className="text-sm text-muted-foreground">Ще не підключено.</p>
            </CardContent>
          </Card>
        ))}
      </div>
    </main>
  )
}
