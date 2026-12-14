import { FormEvent, useEffect, useState } from "react"
import { Link, useLocation } from "react-router"

import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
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
import { TextField } from "@/fields"
import { PageFrame } from "@/pages/frame"
import type { PageProps } from "@/types"

type Assignee = { id: number; surname: string; name: string; grade: number }
type ChainStep = {
  id: number
  operation_name: string
  complexity: number
  norm_seconds: number
  assignee: Assignee | null
  appeared_at: string
  finished_at: string | null
}
type Chain = {
  id: number
  part_name: string
  quantity: number
  appeared_at: string
  steps: ChainStep[]
}
type Executor = { id: number; surname: string; name: string; grade: number; load_minutes: number }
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
type PartOption = { id: number; name: string }

function authHeaders(token: string) {
  return { Authorization: `Bearer ${token}` }
}

function formatWhen(value: string | null) {
  if (!value) return "—"
  return new Intl.DateTimeFormat("uk-UA", { dateStyle: "short", timeStyle: "short" }).format(new Date(value))
}

async function readJson<T>(response: Response): Promise<T | null> {
  if (!response.ok) return null
  const body = (await response.json()) as T
  return body
}

export function DistributionPage({ token, ...props }: PageProps) {
  const location = useLocation()
  const executorMatch = location.pathname.match(/^\/distribution\/executors\/(\d+)$/)
  const executorId = executorMatch ? Number(executorMatch[1]) : null
  const [parts, setParts] = useState<PartOption[]>([])
  const [partId, setPartId] = useState("")
  const [quantity, setQuantity] = useState("")
  const [chains, setChains] = useState<Chain[]>([])
  const [executors, setExecutors] = useState<Executor[]>([])
  const [rows, setRows] = useState<WorkRow[]>([])
  const [error, setError] = useState("")

  useEffect(() => {
    void fetch("/api/parts", { headers: authHeaders(token) })
      .then((response) => readJson<PartOption[]>(response))
      .then((body) => {
        if (Array.isArray(body)) setParts(body)
      })
    void fetch("/api/batches", { headers: authHeaders(token) })
      .then((response) => readJson<Chain[]>(response))
      .then((body) => {
        if (Array.isArray(body)) setChains(body)
      })
    void fetch("/api/executors", { headers: authHeaders(token) })
      .then((response) => readJson<Executor[]>(response))
      .then((body) => {
        if (Array.isArray(body)) setExecutors(body)
      })
  }, [token])

  useEffect(() => {
    if (executorId === null) return
    void fetch(`/api/executors/${executorId}/steps`, { headers: authHeaders(token) })
      .then((response) => readJson<WorkRow[]>(response))
      .then((body) => {
        if (Array.isArray(body)) setRows(body)
      })
  }, [token, executorId])

  async function onSubmit(event: FormEvent) {
    event.preventDefault()
    setError("")
    const response = await fetch("/api/batches", {
      method: "POST",
      headers: { "Content-Type": "application/json", ...authHeaders(token) },
      body: JSON.stringify({ part_id: Number(partId), quantity: Number(quantity) }),
    })
    if (!response.ok) {
      const body = (await response.json()) as { detail?: string }
      setError(body.detail ?? "Не вдалося запустити партію.")
      return
    }
    const created = (await response.json()) as Chain
    setChains((current) => [...current, created])
    setQuantity("")
    const listed = await fetch("/api/executors", { headers: authHeaders(token) })
    const people = await readJson<Executor[]>(listed)
    if (Array.isArray(people)) setExecutors(people)
  }

  const opened = executors.find((person) => person.id === executorId)

  return (
    <PageFrame token={token} {...props}>
      {executorId === null ? (
        <>
          <Card>
            <CardContent>
              <form onSubmit={onSubmit} className="grid gap-4 sm:grid-cols-2">
                <div className="grid gap-2">
                  <Label htmlFor="batch-part">Деталь</Label>
                  <Select value={partId || undefined} onValueChange={setPartId}>
                    <SelectTrigger id="batch-part" aria-label="Деталь" className="w-full">
                      <SelectValue placeholder="Деталь" />
                    </SelectTrigger>
                    <SelectContent>
                      {parts.map((part) => (
                        <SelectItem key={part.id} value={String(part.id)}>
                          {part.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <TextField
                  label="Кількість"
                  inputMode="numeric"
                  value={quantity}
                  onChange={(event) => setQuantity(event.target.value)}
                />
                <div className="sm:col-span-2">
                  <Button type="submit">Запустити</Button>
                </div>
                {error ? (
                  <p role="alert" className="text-sm text-destructive sm:col-span-2">
                    {error}
                  </p>
                ) : null}
              </form>
            </CardContent>
          </Card>
          {chains.map((chain) => (
            <section key={chain.id} className="grid gap-3">
              <h2 className="font-heading text-lg font-medium">
                {chain.part_name}, {chain.quantity} шт
              </h2>
              <Card className="py-0">
                <CardContent className="px-0">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Операція</TableHead>
                        <TableHead>Складність</TableHead>
                        <TableHead>Норма</TableHead>
                        <TableHead>Виконавець</TableHead>
                        <TableHead>Розряд</TableHead>
                        <TableHead>З’явилось</TableHead>
                        <TableHead>Закінчено</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {chain.steps.map((step) => (
                        <TableRow key={step.id}>
                          <TableCell>{step.operation_name}</TableCell>
                          <TableCell>{step.complexity}</TableCell>
                          <TableCell>{step.norm_seconds}</TableCell>
                          <TableCell>{step.assignee?.surname ?? "—"}</TableCell>
                          <TableCell>{step.assignee?.grade ?? "—"}</TableCell>
                          <TableCell>{formatWhen(step.appeared_at)}</TableCell>
                          <TableCell>{formatWhen(step.finished_at)}</TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </CardContent>
              </Card>
            </section>
          ))}
          <Card className="py-0">
            <CardContent className="px-0">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Виконавець</TableHead>
                    <TableHead>Розряд</TableHead>
                    <TableHead>Завантаження</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {executors.map((person) => (
                    <TableRow key={person.id}>
                      <TableCell>
                        <Button variant="link" asChild>
                          <Link to={`/distribution/executors/${person.id}`}>
                            {person.surname} {person.name}
                          </Link>
                        </Button>
                      </TableCell>
                      <TableCell>{person.grade}</TableCell>
                      <TableCell>{person.load_minutes}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </CardContent>
          </Card>
        </>
      ) : (
        <section className="grid gap-3">
          <h2 className="font-heading text-lg font-medium">
            {opened ? `${opened.surname} ${opened.name}` : "Виконавець"}
          </h2>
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
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </CardContent>
          </Card>
        </section>
      )}
    </PageFrame>
  )
}
