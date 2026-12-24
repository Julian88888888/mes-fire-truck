import { FormEvent, useEffect, useState } from "react"

import { queryClient } from "@/api/query-client"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import {
  Dialog,
  DialogContent,
  DialogDescription,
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
import { Textarea } from "@/components/ui/textarea"
import { TextField } from "@/fields"
import type { Operation, PageProps } from "@/types"

import { PageHeading } from "./heading"

type SortKey = "code" | "name"

function authHeaders(token: string) {
  return { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }
}

async function readError(response: Response) {
  const body = (await response.json()) as { detail?: string }
  return body.detail ?? "Не вдалося зберегти операцію."
}

export function OperationsPage({ token, page }: PageProps) {
  const [rows, setRows] = useState<Operation[]>([])
  const [query, setQuery] = useState("")
  const [active, setActive] = useState("true")
  const [sort, setSort] = useState<SortKey>("code")
  const [order, setOrder] = useState<"asc" | "desc">("asc")
  const [editing, setEditing] = useState<Operation | null>(null)
  const [creating, setCreating] = useState(false)
  const [removing, setRemoving] = useState<Operation | null>(null)
  const [name, setName] = useState("")
  const [description, setDescription] = useState("")
  const [isActive, setIsActive] = useState(true)
  const [error, setError] = useState("")

  useEffect(() => {
    const params = new URLSearchParams({ q: query, active, sort, order })
    void fetch(`/api/operations?${params}`, {
      headers: { Authorization: `Bearer ${token}` },
    })
      .then((response) => response.json())
      .then((body: Operation[]) => setRows(Array.isArray(body) ? body : []))
  }, [token, query, active, sort, order])

  function toggleSort(next: SortKey) {
    if (sort === next) {
      setOrder((current) => (current === "asc" ? "desc" : "asc"))
      return
    }
    setSort(next)
    setOrder("asc")
  }

  function openCreate() {
    setError("")
    setEditing(null)
    setCreating(true)
    setName("")
    setDescription("")
    setIsActive(true)
  }

  function openEdit(operation: Operation) {
    setError("")
    setCreating(false)
    setEditing(operation)
    setName(operation.name)
    setDescription(operation.description)
    setIsActive(operation.is_active)
  }

  function closeForm() {
    setCreating(false)
    setEditing(null)
  }

  async function reload() {
    const params = new URLSearchParams({ q: query, active, sort, order })
    const response = await fetch(`/api/operations?${params}`, {
      headers: { Authorization: `Bearer ${token}` },
    })
    setRows((await response.json()) as Operation[])
  }

  async function onSubmit(event: FormEvent) {
    event.preventDefault()
    setError("")
    const payload = editing ? { name, description, is_active: isActive } : { name, description }
    const response = await fetch(editing ? `/api/operations/${editing.id}` : "/api/operations", {
      method: editing ? "PUT" : "POST",
      headers: authHeaders(token),
      body: JSON.stringify(payload),
    })
    if (!response.ok) {
      setError(await readError(response))
      return
    }
    closeForm()
    await queryClient.invalidateQueries({ queryKey: ["accounting-history"] })
    await reload()
  }

  async function onDelete() {
    if (!removing) return
    setError("")
    const response = await fetch(`/api/operations/${removing.id}`, {
      method: "DELETE",
      headers: { Authorization: `Bearer ${token}` },
    })
    if (!response.ok) {
      setError(await readError(response))
      return
    }
    setRemoving(null)
    await queryClient.invalidateQueries({ queryKey: ["accounting-history"] })
    await reload()
  }

  const formOpen = creating || editing !== null

  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-4 px-4 py-4 sm:px-6">
      <PageHeading title={page.title} />
      <div className="flex flex-wrap items-end gap-3">
        <div className="grid min-w-56 gap-2">
          <Label htmlFor="operation-search">Пошук</Label>
          <Input
            id="operation-search"
            aria-label="Пошук"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
        </div>
        <div className="grid gap-2">
          <Label htmlFor="operation-state">Стан</Label>
          <Select value={active} onValueChange={setActive}>
            <SelectTrigger id="operation-state" aria-label="Стан" className="w-40">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="true">Активні</SelectItem>
              <SelectItem value="false">Вимкнені</SelectItem>
              <SelectItem value="all">Усі</SelectItem>
            </SelectContent>
          </Select>
        </div>
        <Button type="button" onClick={openCreate}>
          Додати
        </Button>
      </div>
      <Card className="py-0">
        <CardContent className="px-0">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>
                  <Button type="button" variant="ghost" size="sm" onClick={() => toggleSort("code")}>
                    Код
                  </Button>
                </TableHead>
                <TableHead>
                  <Button type="button" variant="ghost" size="sm" onClick={() => toggleSort("name")}>
                    Назва
                  </Button>
                </TableHead>
                <TableHead>Стан</TableHead>
                <TableHead />
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((operation) => (
                <TableRow key={operation.id}>
                  <TableCell>{operation.code}</TableCell>
                  <TableCell>{operation.name}</TableCell>
                  <TableCell>
                    <Badge variant={operation.is_active ? "secondary" : "outline"}>
                      {operation.is_active ? "Активна" : "Вимкнена"}
                    </Badge>
                  </TableCell>
                  <TableCell className="text-right">
                    <div className="flex justify-end gap-2">
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        aria-label={`Редагувати ${operation.name}`}
                        onClick={() => openEdit(operation)}
                      >
                        Редагувати
                      </Button>
                      {operation.is_active ? (
                        <Button
                          type="button"
                          variant="destructive"
                          size="sm"
                          aria-label={`Видалити ${operation.name}`}
                          onClick={() => {
                            setError("")
                            setRemoving(operation)
                          }}
                        >
                          Видалити
                        </Button>
                      ) : null}
                    </div>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
      <Dialog open={formOpen} onOpenChange={(open) => { if (!open) closeForm() }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{editing ? "Редагувати" : "Нова операція"}</DialogTitle>
            <DialogDescription>
              {editing ? `Код ${editing.code}.` : "Код поставить сервер."}
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={onSubmit} className="grid gap-4">
            <TextField label="Назва" value={name} onChange={(event) => setName(event.target.value)} />
            <div className="grid gap-2">
              <Label htmlFor="operation-description">Опис</Label>
              <Textarea
                id="operation-description"
                aria-label="Опис"
                value={description}
                onChange={(event) => setDescription(event.target.value)}
              />
            </div>
            {editing ? (
              <div className="grid gap-2">
                <Label htmlFor="operation-active">Стан</Label>
                <Select value={isActive ? "true" : "false"} onValueChange={(value) => setIsActive(value === "true")}>
                  <SelectTrigger id="operation-active" aria-label="Стан операції" className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="true">Активна</SelectItem>
                    <SelectItem value="false">Вимкнена</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            ) : null}
            {error ? (
              <p role="alert" className="text-sm text-destructive">
                {error}
              </p>
            ) : null}
            <DialogFooter>
              <Button type="submit">Зберегти</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
      <Dialog open={removing !== null} onOpenChange={(open) => { if (!open) setRemoving(null) }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Видалити {removing?.name}?</DialogTitle>
            <DialogDescription>Операція лишиться в довіднику як вимкнена.</DialogDescription>
          </DialogHeader>
          {error ? (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          ) : null}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setRemoving(null)}>
              Скасувати
            </Button>
            <Button type="button" variant="destructive" onClick={() => void onDelete()}>
              Видалити
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
