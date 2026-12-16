import { FormEvent, useEffect, useState } from "react"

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
import type { Assignment, Operation, PageProps, Person, Role } from "@/types"

import { assignmentPayload, OperationChoices } from "./operation-choices"

const catalogUrl = "/api/operations?active=true&sort=name&order=asc"

const statusLabel = { active: "Активний", disabled: "Вимкнений" }
const absenceLabel = { none: "На роботі", vacation: "Відпустка", sick: "Лікарняний" }

async function readError(response: Response) {
  const body = (await response.json()) as { detail?: string }
  return body.detail ?? "Не вдалося зберегти людину."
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

export function PeoplePage({ token, me, page, sessionRoutes, onLogout }: PageProps) {
  const routes = page.routes ?? []
  const canCreate = routes.includes("users.create")
  const canUpdate = routes.includes("users.update")
  const canDelete = routes.includes("users.delete")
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

  function roleCode(id: string | number) {
    return roles.find((role) => String(role.id) === String(id))?.code
  }

  const createExecutor = canCreate && roleCode(roleId) === "executor"
  const editExecutor = editing !== null && roleCode(editing.role_id) === "executor"
  const showCreateChoices = createExecutor && canAssign
  const showEditChoices = editExecutor && editReady && canAssign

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
        setError(await readError(saved))
        return
      }
    }
    setPeople((current) => [created, ...current])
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
  }

  async function changeRole(person: Person, nextRoleId: number) {
    if (canAssign && roleCode(person.role_id) === "executor" && roleCode(nextRoleId) !== "executor") {
      const cleared = await fetch(`/api/users/${person.id}/operations`, {
        method: "PUT",
        headers: { "Content-Type": "application/json", ...authHeaders(token) },
        body: JSON.stringify([]),
      })
      if (!cleared.ok) {
        setError(await readError(cleared))
        return
      }
    }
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
    const [catalogResponse, assignedResponse] = await Promise.all([
      fetch(catalogUrl, { headers: authHeaders(token) }),
      fetch(`/api/users/${person.id}/operations`, { headers: authHeaders(token) }),
    ])
    const nextCatalog = (await catalogResponse.json()) as Operation[]
    const assigned = (await assignedResponse.json()) as Assignment[]
    setCatalog(Array.isArray(nextCatalog) ? nextCatalog : [])
    setCatalogReady(true)
    setEditOperations(Array.isArray(assigned) ? assigned.map((row) => row.operation_id) : [])
    setEditReady(true)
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
        setError(await readError(saved))
        return
      }
    }
    setPeople((current) => current.map((item) => (item.id === updated.id ? updated : item)))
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
    setRemoving(null)
  }

  return (
    <main className="mx-auto flex max-w-6xl flex-col gap-8 px-6 py-10">
      <div className="flex items-center justify-between gap-4">
        <h1 className="font-heading text-2xl font-medium tracking-tight">Люди</h1>
        <div className="flex items-center gap-3 text-sm">
          <span>{[me.surname, me.name].filter(Boolean).join(" ")}</span>
          <Button type="button" variant="outline" onClick={onLogout}>
            Вийти
          </Button>
        </div>
      </div>
      {canCreate ? (
      <Card>
        <CardContent>
          <form onSubmit={onSubmit} className="grid gap-4 sm:grid-cols-2">
            <TextField label="Прізвище" value={surname} onChange={(event) => setSurname(event.target.value)} />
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
                    <TableCell>{person.qualification_level ?? ""}</TableCell>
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
    </main>
  )
}
