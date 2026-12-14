import { FormEvent, useEffect, useState } from "react"

import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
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
import { Label } from "@/components/ui/label"
import { TextField } from "@/fields"
import { PageFrame } from "@/pages/frame"
import type { Operation, PageProps, Part } from "@/types"

function authHeaders(token: string) {
  return { Authorization: `Bearer ${token}` }
}

async function readError(response: Response) {
  const body = (await response.json()) as { detail?: string }
  return body.detail ?? "Не вдалося зберегти операцію."
}

export function OperationsPage({ token, ...props }: PageProps) {
  const [operations, setOperations] = useState<Operation[]>([])
  const [parts, setParts] = useState<Part[]>([])
  const [name, setName] = useState("")
  const [complexity, setComplexity] = useState("1")
  const [norm, setNorm] = useState("")
  const [error, setError] = useState("")
  const [partName, setPartName] = useState("")
  const [operationId, setOperationId] = useState("")
  const [draft, setDraft] = useState<Operation[]>([])
  const [partError, setPartError] = useState("")

  useEffect(() => {
    void fetch("/api/operations", { headers: authHeaders(token) }).then(async (response) => {
      if (!response.ok) return
      const body = (await response.json()) as Operation[]
      if (Array.isArray(body)) setOperations(body)
    })
    void fetch("/api/parts", { headers: authHeaders(token) }).then(async (response) => {
      if (!response.ok) return
      const body = (await response.json()) as Part[]
      if (Array.isArray(body)) setParts(body)
    })
  }, [token])

  async function onSubmit(event: FormEvent) {
    event.preventDefault()
    setError("")
    const response = await fetch("/api/operations", {
      method: "POST",
      headers: { "Content-Type": "application/json", ...authHeaders(token) },
      body: JSON.stringify({
        name,
        complexity: Number(complexity),
        norm_seconds: Number(norm),
      }),
    })
    if (!response.ok) {
      setError(await readError(response))
      return
    }
    const created = (await response.json()) as Operation
    setOperations((current) => [...current, created])
    setName("")
    setNorm("")
  }

  function addToPart() {
    const operation = operations.find((item) => String(item.id) === operationId)
    if (!operation) return
    setDraft((current) => [...current, operation])
  }

  async function onSavePart(event: FormEvent) {
    event.preventDefault()
    setPartError("")
    const response = await fetch("/api/parts", {
      method: "POST",
      headers: { "Content-Type": "application/json", ...authHeaders(token) },
      body: JSON.stringify({
        name: partName,
        operation_ids: draft.map((item) => item.id),
      }),
    })
    if (!response.ok) {
      setPartError(await readError(response))
      return
    }
    const created = (await response.json()) as Part
    setParts((current) => [...current, created])
    setPartName("")
    setDraft([])
  }

  return (
    <PageFrame token={token} {...props}>
      <section className="grid gap-4">
        <h2 className="font-heading text-lg font-medium">Довідник операцій</h2>
        <Card>
          <CardContent>
            <form onSubmit={onSubmit} className="grid gap-4 sm:grid-cols-2">
              <TextField label="Назва" value={name} onChange={(event) => setName(event.target.value)} />
              <div className="grid gap-2">
                <Label htmlFor="complexity">Складність</Label>
                <Select value={complexity} onValueChange={setComplexity}>
                  <SelectTrigger id="complexity" aria-label="Складність" className="w-full">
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
              </div>
              <TextField
                label="Норма"
                inputMode="numeric"
                value={norm}
                onChange={(event) => setNorm(event.target.value)}
              />
              <div className="sm:col-span-2">
                <Button type="submit">Додати</Button>
              </div>
              {error ? (
                <p role="alert" className="text-sm text-destructive sm:col-span-2">
                  {error}
                </p>
              ) : null}
            </form>
          </CardContent>
        </Card>
        <Card className="py-0">
          <CardContent className="px-0">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Назва</TableHead>
                  <TableHead>Складність</TableHead>
                  <TableHead>Норма</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {operations.map((operation) => (
                  <TableRow key={operation.id}>
                    <TableCell>{operation.name}</TableCell>
                    <TableCell>{operation.complexity}</TableCell>
                    <TableCell>{operation.norm_seconds}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      </section>
      <section className="grid gap-4">
        <h2 className="font-heading text-lg font-medium">Склад деталі</h2>
        <Card>
          <CardContent>
            <form onSubmit={onSavePart} className="grid gap-4">
              <TextField
                label="Деталь"
                value={partName}
                onChange={(event) => setPartName(event.target.value)}
              />
              <div className="grid gap-2">
                <Label htmlFor="part-operation">Операція</Label>
                <Select value={operationId || undefined} onValueChange={setOperationId}>
                  <SelectTrigger id="part-operation" aria-label="Операція" className="w-full">
                    <SelectValue placeholder="Операція" />
                  </SelectTrigger>
                  <SelectContent>
                    {operations.map((operation) => (
                      <SelectItem key={operation.id} value={String(operation.id)}>
                        {operation.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div>
                <Button type="button" variant="outline" onClick={addToPart}>
                  Додати операцію
                </Button>
              </div>
              <ul aria-label="Склад" className="grid gap-1 text-sm">
                {draft.map((operation, index) => (
                  <li key={`${operation.id}-${index}`}>{operation.name}</li>
                ))}
              </ul>
              <div>
                <Button type="submit">Зберегти</Button>
              </div>
              {partError ? (
                <p role="alert" className="text-sm text-destructive">
                  {partError}
                </p>
              ) : null}
            </form>
          </CardContent>
        </Card>
        <Card className="py-0">
          <CardContent className="px-0">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Деталь</TableHead>
                  <TableHead>Операції</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {parts.map((part) => (
                  <TableRow key={part.id}>
                    <TableCell>{part.name}</TableCell>
                    <TableCell>{part.operations.map((operation) => operation.name).join(", ")}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      </section>
    </PageFrame>
  )
}
