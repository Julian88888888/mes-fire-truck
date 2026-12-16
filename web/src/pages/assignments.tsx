import { useEffect, useState } from "react"

import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import type { Assignment, Executor, Operation, PageProps } from "@/types"

import { PageHeading } from "./heading"
import { assignmentPayload, OperationChoices } from "./operation-choices"

const statusLabel = { active: "Активний", disabled: "Вимкнений" }

function authHeaders(token: string) {
  return { Authorization: `Bearer ${token}` }
}

async function readError(response: Response) {
  const body = (await response.json()) as { detail?: string }
  return body.detail ?? "Не вдалося зберегти призначення."
}

export function AssignmentsPage({ token, me, page, onLogout }: PageProps) {
  const [executors, setExecutors] = useState<Executor[]>([])
  const [operations, setOperations] = useState<Operation[]>([])
  const [person, setPerson] = useState<Executor | null>(null)
  const [selected, setSelected] = useState<number[]>([])
  const [error, setError] = useState("")

  useEffect(() => {
    void fetch("/api/executors", { headers: authHeaders(token) })
      .then((response) => response.json())
      .then((body: Executor[]) => setExecutors(Array.isArray(body) ? body : []))
  }, [token])

  async function openPerson(executor: Executor) {
    setError("")
    setPerson(executor)
    const [catalogResponse, assignedResponse] = await Promise.all([
      fetch("/api/operations?active=true&sort=name&order=asc", { headers: authHeaders(token) }),
      fetch(`/api/users/${executor.id}/operations`, { headers: authHeaders(token) }),
    ])
    const catalog = (await catalogResponse.json()) as Operation[]
    const assigned = (await assignedResponse.json()) as Assignment[]
    setOperations(Array.isArray(catalog) ? catalog : [])
    setSelected(Array.isArray(assigned) ? assigned.map((row) => row.operation_id) : [])
  }

  async function onSave() {
    if (!person) return
    setError("")
    const response = await fetch(`/api/users/${person.id}/operations`, {
      method: "PUT",
      headers: { ...authHeaders(token), "Content-Type": "application/json" },
      body: JSON.stringify(assignmentPayload(selected)),
    })
    if (!response.ok) {
      setError(await readError(response))
      return
    }
    setPerson(null)
  }

  return (
    <main className="mx-auto flex max-w-6xl flex-col gap-8 px-6 py-10">
      <PageHeading title={page.title} me={me} onLogout={onLogout} />
      <Card className="py-0">
        <CardContent className="px-0">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Прізвище</TableHead>
                <TableHead>Ім’я</TableHead>
                <TableHead>Код</TableHead>
                <TableHead>Рівень кваліфікації</TableHead>
                <TableHead>Стан</TableHead>
                <TableHead />
              </TableRow>
            </TableHeader>
            <TableBody>
              {executors.map((executor) => (
                <TableRow key={executor.id}>
                  <TableCell>{executor.surname}</TableCell>
                  <TableCell>{executor.name}</TableCell>
                  <TableCell>{executor.employee_code}</TableCell>
                  <TableCell>{executor.qualification_level ?? ""}</TableCell>
                  <TableCell>{statusLabel[executor.status]}</TableCell>
                  <TableCell className="text-right">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => void openPerson(executor)}
                    >
                      Операції
                    </Button>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
      <Dialog open={person !== null} onOpenChange={(open) => { if (!open) setPerson(null) }}>
        <DialogContent className="max-h-[85svh] overflow-y-auto sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>
              {person ? [person.surname, person.name].filter(Boolean).join(" ") : "Операції"}
            </DialogTitle>
          </DialogHeader>
          <div className="grid gap-3">
            <p className="text-sm">
              {person?.qualification_level
                ? `Рівень кваліфікації: ${person.qualification_level}`
                : "Рівень кваліфікації не задано."}
            </p>
            <OperationChoices
              key={person?.id ?? "assignments"}
              id="assignment-search"
              operations={operations}
              selected={selected}
              onChange={setSelected}
            />
            {error ? (
              <p role="alert" className="text-sm text-destructive">
                {error}
              </p>
            ) : null}
          </div>
          <DialogFooter>
            <Button type="button" onClick={() => void onSave()}>
              Зберегти
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </main>
  )
}
