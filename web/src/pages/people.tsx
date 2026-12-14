import { FormEvent, useEffect, useState } from "react"

import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { Checkbox } from "@/components/ui/checkbox"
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
import type { Operation, PageProps, Person, Role } from "@/types"

const statusLabel = { active: "Активний", disabled: "Вимкнений" }

async function readError(response: Response) {
  const body = (await response.json()) as { detail?: string }
  return body.detail ?? "Не вдалося зберегти людину."
}

function authHeaders(token: string) {
  return { Authorization: `Bearer ${token}` }
}

export function PeoplePage({ token, me, onLogout }: PageProps) {
  const [roles, setRoles] = useState<Role[]>([])
  const [operations, setOperations] = useState<Operation[]>([])
  const [people, setPeople] = useState<Person[]>([])
  const [surname, setSurname] = useState("")
  const [name, setName] = useState("")
  const [phone, setPhone] = useState("")
  const [roleId, setRoleId] = useState("")
  const [grade, setGrade] = useState("")
  const [skillIds, setSkillIds] = useState<number[]>([])
  const [status, setStatus] = useState<"active" | "disabled">("active")
  const [error, setError] = useState("")
  const executor = roles.find((role) => String(role.id) === roleId)?.name === "Виконавець"

  useEffect(() => {
    void Promise.all([
      fetch("/api/roles", { headers: authHeaders(token) }).then((response) => response.json()),
      fetch("/api/users", { headers: authHeaders(token) }).then((response) => response.json()),
      fetch("/api/operations", { headers: authHeaders(token) }).then(async (response) => {
        if (!response.ok) return []
        const body = (await response.json()) as Operation[]
        return Array.isArray(body) ? body : []
      }),
    ]).then(([nextRoles, nextPeople, nextOperations]: [Role[], Person[], Operation[]]) => {
      setRoles(nextRoles)
      setPeople(nextPeople)
      setOperations(nextOperations)
      setRoleId(String(nextRoles[3]?.id ?? nextRoles[0]?.id ?? ""))
    })
  }, [token])

  async function onSubmit(event: FormEvent) {
    event.preventDefault()
    setError("")
    const canonical = canonicalPhone(phone)
    if (!canonical) {
      setError("Вкажіть телефон у форматі +380.")
      return
    }
    if (executor && !grade) {
      setError("Вкажіть розряд.")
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
        ...(executor ? { grade: Number(grade), operation_ids: skillIds } : {}),
      }),
    })
    if (!response.ok) {
      setError(await readError(response))
      return
    }
    const created = (await response.json()) as Person
    setPeople((current) => [created, ...current])
    setSurname("")
    setName("")
    setPhone("")
    setGrade("")
    setSkillIds([])
  }

  async function remove(person: Person) {
    setError("")
    const response = await fetch(`/api/users/${person.id}`, {
      method: "DELETE",
      headers: authHeaders(token),
    })
    if (!response.ok) {
      setError(await readError(response))
      return
    }
    setPeople((current) => current.filter((item) => item.id !== person.id))
  }

  return (
    <main className="mx-auto flex max-w-5xl flex-col gap-8 px-6 py-10">
      <div className="flex items-center justify-between gap-4">
        <h1 className="font-heading text-2xl font-medium tracking-tight">Люди</h1>
        <div className="flex items-center gap-3 text-sm">
          <span>{[me.surname, me.name].filter(Boolean).join(" ")}</span>
          <Button type="button" variant="outline" onClick={onLogout}>
            Вийти
          </Button>
        </div>
      </div>
      <Card>
        <CardContent>
          <form onSubmit={onSubmit} className="grid gap-4 sm:grid-cols-2">
            <TextField label="Фамілія" value={surname} onChange={(event) => setSurname(event.target.value)} />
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
            {executor ? (
              <div className="grid gap-2">
                <Label htmlFor="grade">Розряд</Label>
                <Select value={grade || undefined} onValueChange={setGrade}>
                  <SelectTrigger id="grade" aria-label="Розряд" className="w-full">
                    <SelectValue placeholder="Розряд" />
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
            ) : null}
            {executor
              ? operations.map((operation) => (
                  <div key={operation.id} className="flex items-center gap-2">
                    <Checkbox
                      id={`skill-${operation.id}`}
                      checked={skillIds.includes(operation.id)}
                      onCheckedChange={(checked) =>
                        setSkillIds((current) =>
                          checked
                            ? [...current, operation.id]
                            : current.filter((id) => id !== operation.id),
                        )
                      }
                    />
                    <Label htmlFor={`skill-${operation.id}`}>{operation.name}</Label>
                  </div>
                ))
              : null}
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
      <Card className="py-0">
        <CardContent className="px-0">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Фамілія</TableHead>
                <TableHead>Ім’я</TableHead>
                <TableHead>Телефон</TableHead>
                <TableHead>Роль</TableHead>
                <TableHead>Розряд</TableHead>
                <TableHead>Операції</TableHead>
                <TableHead>Стан</TableHead>
                <TableHead />
              </TableRow>
            </TableHeader>
            <TableBody>
              {people.map((person) => (
                <TableRow key={person.id}>
                  <TableCell>{person.surname}</TableCell>
                  <TableCell>{person.name}</TableCell>
                  <TableCell>{formatPhone(person.phone)}</TableCell>
                  <TableCell>{person.role_name}</TableCell>
                  <TableCell>{person.grade ?? ""}</TableCell>
                  <TableCell>{(person.operations ?? []).map((item) => item.name).join(", ")}</TableCell>
                  <TableCell>{statusLabel[person.status]}</TableCell>
                  <TableCell className="text-right">
                    {person.id === me.id ? null : (
                      <Button type="button" variant="destructive" size="sm" onClick={() => void remove(person)}>
                        Видалити
                      </Button>
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
    </main>
  )
}
