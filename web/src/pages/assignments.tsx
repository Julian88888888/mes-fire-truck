import { useEffect, useState } from "react"

import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { Checkbox } from "@/components/ui/checkbox"
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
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
  const [skills, setSkills] = useState<Record<number, number>>({})
  const [query, setQuery] = useState("")
  const [error, setError] = useState("")

  useEffect(() => {
    void fetch("/api/executors", { headers: authHeaders(token) })
      .then((response) => response.json())
      .then((body: Executor[]) => setExecutors(Array.isArray(body) ? body : []))
  }, [token])

  async function openPerson(executor: Executor) {
    setError("")
    setQuery("")
    setPerson(executor)
    const [catalogResponse, assignedResponse] = await Promise.all([
      fetch("/api/operations?active=true&sort=name&order=asc", { headers: authHeaders(token) }),
      fetch(`/api/users/${executor.id}/operations`, { headers: authHeaders(token) }),
    ])
    const catalog = (await catalogResponse.json()) as Operation[]
    const assigned = (await assignedResponse.json()) as Assignment[]
    setOperations(Array.isArray(catalog) ? catalog : [])
    const next: Record<number, number> = {}
    for (const row of Array.isArray(assigned) ? assigned : []) next[row.operation_id] = row.skill_level
    setSkills(next)
  }

  function toggle(operationId: number, checked: boolean) {
    setSkills((current) => {
      const next = { ...current }
      if (checked) next[operationId] = next[operationId] ?? 1
      else delete next[operationId]
      return next
    })
  }

  async function onSave() {
    if (!person) return
    setError("")
    const response = await fetch(`/api/users/${person.id}/operations`, {
      method: "PUT",
      headers: { ...authHeaders(token), "Content-Type": "application/json" },
      body: JSON.stringify(
        Object.entries(skills).map(([operationId, skill]) => ({
          operation_id: Number(operationId),
          skill_level: skill,
        })),
      ),
    })
    if (!response.ok) {
      setError(await readError(response))
      return
    }
    setPerson(null)
  }

  const visible = operations.filter((operation) => {
    const needle = query.trim().toLowerCase()
    if (!needle) return true
    return (
      operation.name.toLowerCase().includes(needle) || operation.code.toLowerCase().includes(needle)
    )
  })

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
            <div className="grid gap-2">
              <Label htmlFor="assignment-search">Пошук</Label>
              <Input
                id="assignment-search"
                aria-label="Пошук"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
              />
            </div>
            <div className="grid max-h-80 gap-3 overflow-y-auto">
              {visible.map((operation) => {
                const checked = operation.id in skills
                return (
                  <div key={operation.id} className="flex items-center gap-3">
                    <Checkbox
                      checked={checked}
                      aria-label={operation.name}
                      onCheckedChange={(value) => toggle(operation.id, value === true)}
                    />
                    <span className="min-w-0 flex-1 text-sm">
                      {operation.code} {operation.name}
                    </span>
                    {checked ? (
                      <Select
                        value={String(skills[operation.id])}
                        onValueChange={(value) =>
                          setSkills((current) => ({ ...current, [operation.id]: Number(value) }))
                        }
                      >
                        <SelectTrigger aria-label={`Рівень ${operation.name}`} className="w-20">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {["1", "2", "3", "4", "5"].map((level) => (
                            <SelectItem key={level} value={level}>
                              {level}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    ) : null}
                  </div>
                )
              })}
            </div>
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
