import { FormEvent, useEffect, useRef, useState } from "react"

import { queryClient } from "@/api/query-client"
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
import { PhoneField, TextField } from "@/fields"
import { canonicalPhone, formatPhone } from "@/phone"
import type { Assignment, AuditEvent, Operation, PageProps, Person, Role } from "@/types"

import { assignmentPayload, OperationChoices, withAssignedOperations } from "./operation-choices"

const catalogUrl = "/api/operations?active=true&sort=name&order=asc"

const statusLabel = { active: "Активний", disabled: "Вимкнений" }
const absenceLabel = { none: "На роботі", vacation: "Відпустка", sick: "Лікарняний" }

const fieldLabel: Record<string, string> = {
  surname: "Прізвище",
  name: "Ім’я",
  phone: "Телефон",
  role_id: "Роль",
  status: "Стан",
  absence: "Відсутність",
  qualification_level: "Рівень кваліфікації",
  operations: "Операції",
}

function displayValue(field: string, value: string | null, roles: Role[] = []) {
  if (value === null || value === "") return "—"
  if (field === "status") return statusLabel[value as keyof typeof statusLabel] ?? value
  if (field === "absence") return absenceLabel[value as keyof typeof absenceLabel] ?? value
  if (field === "role_id") {
    return roles.find((role) => role.code === value)?.name ?? value
  }
  if (field === "operations") {
    try {
      const codes = JSON.parse(value) as string[]
      return codes.length ? codes.join(", ") : "немає"
    } catch {
      return value
    }
  }
  return value
}

function historyLine(event: AuditEvent, roles: Role[]) {
  if (event.action === "created") return "Створено"
  if (event.action === "deleted") {
    return event.old_value ? `Видалено (${event.old_value})` : "Видалено"
  }
  const label = fieldLabel[event.field] ?? event.field
  return `${label}: ${displayValue(event.field, event.old_value, roles)} → ${displayValue(event.field, event.new_value, roles)}`
}

function formatWhen(value: string) {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return value
  return date.toLocaleString("uk-UA", { timeZone: "Europe/Kyiv" })
}

function peopleWithSurname(people: Person[], typed: string) {
  const needle = typed.trim().toLocaleLowerCase("uk-UA")
  if (!needle) return []
  return people.filter((person) => person.surname.toLocaleLowerCase("uk-UA").startsWith(needle))
}

function personHint(person: Person) {
  const fullName = [person.surname, person.name].filter(Boolean).join(" ")
  return `${fullName} · ${person.employee_code} · ${person.role_name} · ${statusLabel[person.status]}`
}

async function readError(response: Response, fallback = "Не вдалося зберегти людину.") {
  try {
    const body = (await response.json()) as { detail?: string }
    return body.detail ?? fallback
  } catch {
    return fallback
  }
}

function authHeaders(token: string) {
  return { Authorization: `Bearer ${token}` }
}

function QualificationField({
  id,
  value,
  onChange,
}: {
  id: string
  value: string
  onChange: (value: string) => void
}) {
  return (
    <div className="grid gap-2">
      <Label htmlFor={id}>Рівень кваліфікації</Label>
      <Select value={value || undefined} onValueChange={onChange}>
        <SelectTrigger id={id} aria-label="Рівень кваліфікації" className="w-full">
          <SelectValue placeholder="Рівень кваліфікації" />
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
  )
}

export function PeoplePage({ token, me, page, sessionRoutes }: PageProps) {
  const routes = page.routes ?? []
  const canCreate = routes.includes("users.create")
  const canUpdate = routes.includes("users.update")
  const canDelete = routes.includes("users.delete")
  const canHistory = routes.includes("users.history")
  const canAssign =
    sessionRoutes.includes("operations.list") && sessionRoutes.includes("user_operations.replace")
  const [roles, setRoles] = useState<Role[]>([])
  const [people, setPeople] = useState<Person[]>([])
  const [catalog, setCatalog] = useState<Operation[]>([])
  const [catalogReady, setCatalogReady] = useState(false)
  const [surname, setSurname] = useState("")
  const [name, setName] = useState("")
  const [phone, setPhone] = useState("")
  const [roleId, setRoleId] = useState("")
  const [createOperations, setCreateOperations] = useState<number[]>([])
  const [createLevel, setCreateLevel] = useState("")
  const [status, setStatus] = useState<"active" | "disabled">("active")
  const [error, setError] = useState("")
  const [editing, setEditing] = useState<Person | null>(null)
  const [editSurname, setEditSurname] = useState("")
  const [editName, setEditName] = useState("")
  const [editPhone, setEditPhone] = useState("")
  const [editOperations, setEditOperations] = useState<number[]>([])
  const [editLevel, setEditLevel] = useState("")
  const [editReady, setEditReady] = useState(false)
  const [removing, setRemoving] = useState<Person | null>(null)
  const [historyPerson, setHistoryPerson] = useState<Person | null>(null)
  const [historyRows, setHistoryRows] = useState<AuditEvent[]>([])
  const [historyLoading, setHistoryLoading] = useState(false)
  const [historyError, setHistoryError] = useState("")
  const historyAbort = useRef<AbortController | null>(null)

  function roleCode(id: string | number) {
    return roles.find((role) => String(role.id) === String(id))?.code
  }

  const createExecutor = canCreate && roleCode(roleId) === "executor"
  const editExecutor = editing !== null && roleCode(editing.role_id) === "executor"
  const showCreateChoices = createExecutor && canAssign
  const showEditChoices = editExecutor && editReady && canAssign
  const surnameHints = peopleWithSurname(people, surname)

  useEffect(() => {
    void Promise.all([
      fetch("/api/roles", { headers: authHeaders(token) }).then((response) => response.json()),
      fetch("/api/users", { headers: authHeaders(token) }).then((response) => response.json()),
    ]).then(([nextRoles, nextPeople]: [Role[], Person[]]) => {
      setRoles(nextRoles)
      setPeople(nextPeople)
      setRoleId(String(nextRoles[3]?.id ?? nextRoles[0]?.id ?? ""))
    })
  }, [token])

  useEffect(() => {
    if (!showCreateChoices || catalogReady) return
    let ignore = false
    void fetch(catalogUrl, { headers: authHeaders(token) })
      .then((response) => response.json())
      .then((body: Operation[]) => {
        if (ignore) return
        setCatalog(Array.isArray(body) ? body : [])
        setCatalogReady(true)
      })
    return () => {
      ignore = true
    }
  }, [showCreateChoices, catalogReady, token])

  async function onSubmit(event: FormEvent) {
    event.preventDefault()
    setError("")
    const canonical = canonicalPhone(phone)
    if (!canonical) {
      setError("Вкажіть телефон у форматі +380.")
      return
    }
    if (createExecutor && !createLevel) {
      setError("Вкажіть рівень кваліфікації.")
      return
    }
    const response = await fetch("/api/users", {
      method: "POST",
      headers: { "Content-Type": "application/json", ...authHeaders(token) },
      body: JSON.stringify({
        surname,
        name,
        phone: canonical,
        role_id: Number(roleId),
        status,
        ...(createExecutor ? { qualification_level: Number(createLevel) } : {}),
      }),
    })
    if (!response.ok) {
      setError(await readError(response))
      return
    }
    const created = (await response.json()) as Person
    if (canAssign && roleCode(roleId) === "executor") {
      const saved = await fetch(`/api/users/${created.id}/operations`, {
        method: "PUT",
        headers: { "Content-Type": "application/json", ...authHeaders(token) },
        body: JSON.stringify(assignmentPayload(createOperations)),
      })
      if (!saved.ok) {
        setPeople((current) => [created, ...current])
        void queryClient.invalidateQueries({ queryKey: ["accounting-history"] })
        setError(await readError(saved))
        return
      }
    }
    setPeople((current) => [created, ...current])
    void queryClient.invalidateQueries({ queryKey: ["accounting-history"] })
    setSurname("")
    setName("")
    setPhone("")
    setCreateOperations([])
    setCreateLevel("")
  }

  async function patch(
    person: Person,
    body: { status?: Person["status"]; absence?: Person["absence"]; role_id?: number },
  ) {
    setError("")
    const response = await fetch(`/api/users/${person.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", ...authHeaders(token) },
      body: JSON.stringify(body),
    })
    if (!response.ok) {
      setError(await readError(response))
      return
    }
    const updated = (await response.json()) as Person
    setPeople((current) => current.map((item) => (item.id === updated.id ? updated : item)))
    void queryClient.invalidateQueries({ queryKey: ["accounting-history"] })
  }

  async function changeRole(person: Person, nextRoleId: number) {
    await patch(person, { role_id: nextRoleId })
  }

  async function openEdit(person: Person) {
    setError("")
    setEditReady(false)
    setEditing(person)
    setEditSurname(person.surname)
    setEditName(person.name)
    setEditPhone(person.phone)
    setEditOperations([])
    setEditLevel(person.qualification_level ? String(person.qualification_level) : "")
    if (!canAssign || roleCode(person.role_id) !== "executor") {
      setEditReady(true)
      return
    }
    try {
      const [catalogResponse, assignedResponse] = await Promise.all([
        fetch(catalogUrl, { headers: authHeaders(token) }),
        fetch(`/api/users/${person.id}/operations`, { headers: authHeaders(token) }),
      ])
      if (!catalogResponse.ok) {
        setError(await readError(catalogResponse, "Не вдалося завантажити операції."))
        return
      }
      if (!assignedResponse.ok) {
        setError(await readError(assignedResponse, "Не вдалося завантажити операції."))
        return
      }
      const nextCatalog = (await catalogResponse.json()) as unknown
      const assigned = (await assignedResponse.json()) as unknown
      if (!Array.isArray(nextCatalog) || !Array.isArray(assigned)) {
        setError("Не вдалося завантажити операції.")
        return
      }
      const assignedRows = assigned as Assignment[]
      setCatalog(withAssignedOperations(nextCatalog as Operation[], assignedRows))
      setCatalogReady(true)
      setEditOperations(assignedRows.map((row) => row.operation_id))
      setEditReady(true)
    } catch {
      setError("Не вдалося завантажити операції.")
    }
  }

  async function onEdit(event: FormEvent) {
    event.preventDefault()
    if (!editing) return
    const canonical = canonicalPhone(editPhone)
    if (!canonical) {
      setError("Вкажіть телефон у форматі +380.")
      return
    }
    if (editExecutor && !editLevel) {
      setError("Вкажіть рівень кваліфікації.")
      return
    }
    if (editExecutor && canAssign && !editReady) {
      setError("Не вдалося завантажити операції.")
      return
    }
    setError("")
    const response = await fetch(`/api/users/${editing.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", ...authHeaders(token) },
      body: JSON.stringify({
        surname: editSurname,
        name: editName,
        phone: canonical,
        ...(editExecutor ? { qualification_level: Number(editLevel) } : {}),
      }),
    })
    if (!response.ok) {
      setError(await readError(response))
      return
    }
    const updated = (await response.json()) as Person
    if (canAssign && roleCode(editing.role_id) === "executor") {
      const saved = await fetch(`/api/users/${editing.id}/operations`, {
        method: "PUT",
        headers: { "Content-Type": "application/json", ...authHeaders(token) },
        body: JSON.stringify(assignmentPayload(editOperations)),
      })
      if (!saved.ok) {
        setPeople((current) => current.map((item) => (item.id === updated.id ? updated : item)))
        void queryClient.invalidateQueries({ queryKey: ["accounting-history"] })
        setError(await readError(saved))
        return
      }
    }
    setPeople((current) => current.map((item) => (item.id === updated.id ? updated : item)))
    void queryClient.invalidateQueries({ queryKey: ["accounting-history"] })
    setEditing(null)
  }

  async function onDelete() {
    if (!removing) return
    setError("")
    const response = await fetch(`/api/users/${removing.id}`, {
      method: "DELETE",
      headers: authHeaders(token),
    })
    if (!response.ok) {
      setError(await readError(response))
      return
    }
    setPeople((current) => current.filter((item) => item.id !== removing.id))
    void queryClient.invalidateQueries({ queryKey: ["accounting-history"] })
    setRemoving(null)
  }

  async function openHistory(person: Person) {
    historyAbort.current?.abort()
    const controller = new AbortController()
    historyAbort.current = controller
    setHistoryError("")
    setHistoryPerson(person)
    setHistoryRows([])
    setHistoryLoading(true)
    try {
      const response = await fetch(`/api/users/${person.id}/history`, {
        headers: authHeaders(token),
        signal: controller.signal,
      })
      if (!response.ok) {
        setHistoryLoading(false)
        setHistoryError(await readError(response))
        return
      }
      const body = (await response.json()) as AuditEvent[]
      setHistoryRows(Array.isArray(body) ? body : [])
      setHistoryLoading(false)
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") return
      setHistoryLoading(false)
      setHistoryError("Не вдалося завантажити історію.")
    }
  }

  function closeHistory() {
    historyAbort.current?.abort()
    historyAbort.current = null
    setHistoryPerson(null)
    setHistoryRows([])
    setHistoryError("")
    setHistoryLoading(false)
  }

  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-4 px-4 py-4 sm:px-6">
      <h1 className="font-heading text-[18px] font-medium tracking-tight">Люди</h1>
      {canCreate ? (
      <Card>
        <CardContent>
          <form onSubmit={onSubmit} className="grid gap-4 sm:grid-cols-2">
            <div className="grid gap-2">
              <TextField label="Прізвище" value={surname} onChange={(event) => setSurname(event.target.value)} />
              {surnameHints.length > 0 ? (
                <div className="rounded-lg border border-border bg-muted/40 p-2 text-sm">
                  <p className="text-muted-foreground">Уже є з таким прізвищем:</p>
                  <ul className="mt-1 grid max-h-32 gap-1 overflow-y-auto">
                    {surnameHints.map((person) => (
                      <li key={person.id}>{personHint(person)}</li>
                    ))}
                  </ul>
                </div>
              ) : null}
            </div>
            <TextField label="Ім’я" value={name} onChange={(event) => setName(event.target.value)} />
            <PhoneField value={phone} onChange={setPhone} />
            <div className="grid gap-2">
              <Label htmlFor="role">Роль</Label>
              {roleId ? (
                <Select value={roleId} onValueChange={setRoleId}>
                  <SelectTrigger id="role" aria-label="Роль" className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {roles.map((role) => (
                      <SelectItem key={role.id} value={String(role.id)}>
                        {role.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              ) : (
                <Input id="role" aria-label="Роль" disabled placeholder="Роль" />
              )}
            </div>
            {createExecutor ? (
              <QualificationField id="register-qualification" value={createLevel} onChange={setCreateLevel} />
            ) : null}
            {showCreateChoices ? (
              <div className="sm:col-span-2">
                <OperationChoices
                  id="register-operation-search"
                  operations={catalog}
                  selected={createOperations}
                  onChange={setCreateOperations}
                />
              </div>
            ) : null}
            <div className="grid gap-2">
              <Label htmlFor="status">Стан</Label>
              <Select value={status} onValueChange={(value) => setStatus(value as "active" | "disabled")}>
                <SelectTrigger id="status" aria-label="Стан" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="active">Активний</SelectItem>
                  <SelectItem value="disabled">Вимкнений</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="sm:col-span-2">
              <Button type="submit">Зареєструвати</Button>
            </div>
            {error ? (
              <p role="alert" className="text-sm text-destructive sm:col-span-2">
                {error}
              </p>
            ) : null}
          </form>
        </CardContent>
      </Card>
      ) : null}
      <Card className="py-0">
        <CardContent className="px-0">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Прізвище</TableHead>
                <TableHead>Ім’я</TableHead>
                <TableHead>Телефон</TableHead>
                <TableHead>Код</TableHead>
                <TableHead>Роль</TableHead>
                <TableHead>Рівень кваліфікації</TableHead>
                <TableHead>Стан</TableHead>
                <TableHead>Відсутність</TableHead>
                <TableHead />
              </TableRow>
            </TableHeader>
            <TableBody>
              {people.map((person) => {
                const active = person.status === "active"
                const mine = person.id === me.id
                return (
                  <TableRow key={person.id}>
                    <TableCell>{person.surname}</TableCell>
                    <TableCell>{person.name}</TableCell>
                    <TableCell>{formatPhone(person.phone)}</TableCell>
                    <TableCell>{person.employee_code}</TableCell>
                    <TableCell>
                      {canUpdate && active && !mine ? (
                        <Select
                          value={String(person.role_id)}
                          onValueChange={(value) => void changeRole(person, Number(value))}
                        >
                          <SelectTrigger aria-label={`Роль ${person.surname}`} className="w-full">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            {roles.map((role) => (
                              <SelectItem key={role.id} value={String(role.id)}>
                                {role.name}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      ) : (
                        person.role_name
                      )}
                    </TableCell>
                    <TableCell>
                      {roleCode(person.role_id) === "executor" ? (person.qualification_level ?? "") : ""}
                    </TableCell>
                    <TableCell>
                      {!canUpdate || mine ? (
                        statusLabel[person.status]
                      ) : (
                        <Select
                          value={person.status}
                          onValueChange={(value) => void patch(person, { status: value as Person["status"] })}
                        >
                          <SelectTrigger aria-label={`Стан ${person.surname}`} className="w-full">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="active">Активний</SelectItem>
                            <SelectItem value="disabled">Вимкнений</SelectItem>
                          </SelectContent>
                        </Select>
                      )}
                    </TableCell>
                    <TableCell>
                      {canUpdate && active ? (
                        <Select
                          value={person.absence}
                          onValueChange={(value) =>
                            void patch(person, { absence: value as Person["absence"] })
                          }
                        >
                          <SelectTrigger aria-label={`Відсутність ${person.surname}`} className="w-full">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="none">На роботі</SelectItem>
                            <SelectItem value="vacation">Відпустка</SelectItem>
                            <SelectItem value="sick">Лікарняний</SelectItem>
                          </SelectContent>
                        </Select>
                      ) : (
                        absenceLabel[person.absence]
                      )}
                    </TableCell>
                    <TableCell className="text-right">
                      <div className="flex justify-end gap-2">
                        {canHistory ? (
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            aria-label={`Історія ${person.surname}`}
                            onClick={() => void openHistory(person)}
                          >
                            Історія
                          </Button>
                        ) : null}
                        {canUpdate ? (
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          aria-label={`Редагувати ${person.surname}`}
                          onClick={() => openEdit(person)}
                        >
                          Редагувати
                        </Button>
                        ) : null}
                        {canDelete && !mine ? (
                          <Button
                            type="button"
                            variant="destructive"
                            size="sm"
                            aria-label={`Видалити ${person.surname}`}
                            onClick={() => {
                              setError("")
                              setRemoving(person)
                            }}
                          >
                            Видалити
                          </Button>
                        ) : null}
                      </div>
                    </TableCell>
                  </TableRow>
                )
              })}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
      <Dialog open={editing !== null} onOpenChange={(open) => { if (!open) setEditing(null) }}>
        <DialogContent className="max-h-[85svh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Редагувати</DialogTitle>
            <DialogDescription>Код {editing?.employee_code} лишається тим самим.</DialogDescription>
          </DialogHeader>
          <form onSubmit={onEdit} className="grid gap-4">
            <TextField label="Прізвище" value={editSurname} onChange={(event) => setEditSurname(event.target.value)} />
            <TextField label="Ім’я" value={editName} onChange={(event) => setEditName(event.target.value)} />
            <PhoneField value={editPhone} onChange={setEditPhone} />
            {editExecutor ? (
              <QualificationField id="edit-qualification" value={editLevel} onChange={setEditLevel} />
            ) : null}
            {showEditChoices ? (
              <OperationChoices
                key={editing?.id ?? "edit"}
                id="edit-operation-search"
                operations={catalog}
                selected={editOperations}
                onChange={setEditOperations}
              />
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
            <DialogTitle>Видалити {removing?.surname}?</DialogTitle>
            <DialogDescription>Рядок зникне зі списку. Так прибирають людину, додану випадково.</DialogDescription>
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
      <Dialog
        open={historyPerson !== null}
        onOpenChange={(open) => {
          if (!open) closeHistory()
        }}
      >
        <DialogContent className="max-h-[85svh] overflow-y-auto sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Історія {historyPerson?.surname}</DialogTitle>
            <DialogDescription>Зміни картки людини від новіших до старіших.</DialogDescription>
          </DialogHeader>
          {historyLoading ? (
            <p className="text-sm text-muted-foreground">Завантаження…</p>
          ) : historyError ? (
            <p role="alert" className="text-sm text-destructive">
              {historyError}
            </p>
          ) : historyRows.length === 0 ? (
            <p className="text-sm text-muted-foreground">Подій ще немає.</p>
          ) : (
            <ul className="grid gap-3">
              {historyRows.map((event) => (
                <li key={event.id} className="border-b border-border pb-3 last:border-0 last:pb-0">
                  <p className="text-sm font-medium">{historyLine(event, roles)}</p>
                  <p className="text-xs text-muted-foreground">
                    {formatWhen(event.created_at)}
                    {event.actor_name ? ` · ${event.actor_name}` : ""}
                  </p>
                </li>
              ))}
            </ul>
          )}
        </DialogContent>
      </Dialog>
    </div>
  )
}
