import { type ComponentProps, FormEvent, useEffect, useId, useState } from "react"

import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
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
import { canonicalPhone, formatPhone, nationalDigits } from "@/phone"

type Role = { id: number; name: string }
type Person = {
  id: number
  surname: string
  name: string
  phones: string[]
  role_id: number
  role_name: string
  status: "active" | "disabled"
}

const statusLabel = { active: "Активний", disabled: "Вимкнений" }

async function readError(response: Response) {
  const body = (await response.json()) as { detail?: string }
  return body.detail ?? "Не вдалося зберегти людину."
}

function authHeaders(token: string) {
  return { Authorization: `Bearer ${token}` }
}

export default function App() {
  const [ready, setReady] = useState(false)
  const [token, setToken] = useState<string | null>(null)
  const [me, setMe] = useState<Person | null>(null)

  useEffect(() => {
    const saved = sessionStorage.getItem("mes-token")
    if (!saved) {
      setReady(true)
      return
    }
    void fetch("/api/me", { headers: authHeaders(saved) }).then(async (response) => {
      if (!response.ok) {
        sessionStorage.removeItem("mes-token")
        setReady(true)
        return
      }
      setToken(saved)
      setMe((await response.json()) as Person)
      setReady(true)
    })
  }, [])

  function enter(nextToken: string, user: Person) {
    sessionStorage.setItem("mes-token", nextToken)
    setToken(nextToken)
    setMe(user)
  }

  function logout() {
    sessionStorage.removeItem("mes-token")
    setToken(null)
    setMe(null)
  }

  if (!ready) return <main />
  if (!me || !token) return <Login onEnter={enter} />
  if (me.role_name !== "Адмін") return <Entered person={me} onLogout={logout} />
  return <Dashboard token={token} me={me} onLogout={logout} />
}

function Login({ onEnter }: { onEnter: (token: string, user: Person) => void }) {
  const [phone, setPhone] = useState("")
  const [error, setError] = useState("")

  async function onSubmit(event: FormEvent) {
    event.preventDefault()
    setError("")
    const canonical = canonicalPhone(phone)
    if (!canonical) {
      setError("Вкажіть телефон у форматі +380.")
      return
    }
    const response = await fetch("/api/auth/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ phone: canonical }),
    })
    if (!response.ok) {
      setError(await readError(response))
      return
    }
    const body = (await response.json()) as { token: string; user: Person }
    onEnter(body.token, body.user)
  }

  return (
    <main className="mx-auto flex min-h-svh max-w-md flex-col justify-center gap-6 px-6 py-16">
      <div className="grid gap-2">
        <h1 className="font-heading text-2xl font-medium tracking-tight">Вхід</h1>
        <p className="text-sm text-muted-foreground">Введіть один номер, який уже є в списку.</p>
      </div>
      <Card>
        <CardContent>
          <form onSubmit={onSubmit} className="grid gap-4">
            <PhoneField value={phone} onChange={setPhone} />
            <Button type="submit">Увійти</Button>
            {error ? (
              <p role="alert" className="text-sm text-destructive">
                {error}
              </p>
            ) : null}
          </form>
        </CardContent>
      </Card>
    </main>
  )
}

function Entered({ person, onLogout }: { person: Person; onLogout: () => void }) {
  return (
    <main className="mx-auto flex min-h-svh max-w-md flex-col justify-center gap-4 px-6 py-16">
      <h1 className="font-heading text-2xl font-medium tracking-tight">
        {[person.surname, person.name].filter(Boolean).join(" ")}
      </h1>
      <p className="text-sm text-muted-foreground">{person.role_name}</p>
      <Button type="button" variant="outline" onClick={onLogout}>
        Вийти
      </Button>
    </main>
  )
}

function Dashboard({ token, me, onLogout }: { token: string; me: Person; onLogout: () => void }) {
  const [roles, setRoles] = useState<Role[]>([])
  const [people, setPeople] = useState<Person[]>([])
  const [surname, setSurname] = useState("")
  const [name, setName] = useState("")
  const [phones, setPhones] = useState<string[]>([""])
  const [roleId, setRoleId] = useState("")
  const [status, setStatus] = useState<"active" | "disabled">("active")
  const [error, setError] = useState("")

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

  async function onSubmit(event: FormEvent) {
    event.preventDefault()
    setError("")
    const canonicals: string[] = []
    for (const item of phones) {
      const canonical = canonicalPhone(item)
      if (!canonical) {
        setError("Вкажіть телефон у форматі +380.")
        return
      }
      canonicals.push(canonical)
    }
    const response = await fetch("/api/users", {
      method: "POST",
      headers: { "Content-Type": "application/json", ...authHeaders(token) },
      body: JSON.stringify({
        surname,
        name,
        phones: canonicals,
        role_id: Number(roleId),
        status,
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
    setPhones([""])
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
            <div className="grid gap-2 sm:col-span-2">
              {phones.map((item, index) => (
                <div key={index} className="flex items-end gap-2">
                  <div className="min-w-0 flex-1">
                    <PhoneField
                      label={index === 0 ? "Телефон" : `Телефон ${index + 1}`}
                      value={item}
                      onChange={(digits) =>
                        setPhones((current) =>
                          current.map((phone, phoneIndex) => (phoneIndex === index ? digits : phone)),
                        )
                      }
                    />
                  </div>
                  {phones.length > 1 ? (
                    <Button
                      type="button"
                      variant="ghost"
                      onClick={() => setPhones((current) => current.filter((_, phoneIndex) => phoneIndex !== index))}
                    >
                      Прибрати
                    </Button>
                  ) : null}
                </div>
              ))}
              <Button
                type="button"
                variant="link"
                className="justify-self-start px-0"
                onClick={() => setPhones((current) => [...current, ""])}
              >
                Ще номер
              </Button>
            </div>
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
                <TableHead>Стан</TableHead>
                <TableHead />
              </TableRow>
            </TableHeader>
            <TableBody>
              {people.map((person) => (
                <TableRow key={person.id}>
                  <TableCell>{person.surname}</TableCell>
                  <TableCell>{person.name}</TableCell>
                  <TableCell>{person.phones.map((item) => formatPhone(item)).join(", ")}</TableCell>
                  <TableCell>{person.role_name}</TableCell>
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

function TextField({ label, ...props }: { label: string } & ComponentProps<typeof Input>) {
  const id = useId()
  return (
    <div className="grid gap-2">
      <Label htmlFor={id}>{label}</Label>
      <Input aria-label={label} {...props} id={id} />
    </div>
  )
}

function PhoneField({
  label = "Телефон",
  value,
  onChange,
}: {
  label?: string
  value: string
  onChange: (digits: string) => void
}) {
  return (
    <TextField
      label={label}
      inputMode="numeric"
      autoComplete="tel"
      value={formatPhone(value)}
      onChange={(event) => onChange(nationalDigits(event.target.value))}
    />
  )
}
