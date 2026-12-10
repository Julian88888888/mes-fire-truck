import { FormEvent, useEffect, useState } from "react"

import { Button } from "@/components/ui/button"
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
    <main className="mx-auto flex max-w-md flex-col gap-6 px-6 py-16">
      <h1 className="text-2xl font-medium">Вхід</h1>
      <p className="text-sm text-neutral-600">Введіть один номер, який уже є в списку.</p>
      <form onSubmit={onSubmit} className="grid gap-4 rounded-lg border border-neutral-200 bg-white p-5">
        <PhoneField value={phone} onChange={setPhone} />
        <Button type="submit">Увійти</Button>
        {error ? (
          <p role="alert" className="text-sm text-red-700">
            {error}
          </p>
        ) : null}
      </form>
    </main>
  )
}

function Entered({ person, onLogout }: { person: Person; onLogout: () => void }) {
  return (
    <main className="mx-auto flex max-w-md flex-col gap-4 px-6 py-16">
      <h1 className="text-2xl font-medium">
        {[person.surname, person.name].filter(Boolean).join(" ")}
      </h1>
      <p className="text-sm text-neutral-600">{person.role_name}</p>
      <Button type="button" onClick={onLogout}>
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
        <h1 className="text-2xl font-medium">Люди</h1>
        <div className="flex items-center gap-3 text-sm">
          <span>
            {[me.surname, me.name].filter(Boolean).join(" ")}
          </span>
          <Button type="button" onClick={onLogout}>
            Вийти
          </Button>
        </div>
      </div>
      <form onSubmit={onSubmit} className="grid gap-4 rounded-lg border border-neutral-200 bg-white p-5 sm:grid-cols-2">
        <label className="grid gap-1 text-sm">
          Фамілія
          <input
            aria-label="Фамілія"
            value={surname}
            onChange={(event) => setSurname(event.target.value)}
            className="h-10 rounded-md border border-neutral-300 px-3"
          />
        </label>
        <label className="grid gap-1 text-sm">
          Ім’я
          <input
            aria-label="Ім’я"
            value={name}
            onChange={(event) => setName(event.target.value)}
            className="h-10 rounded-md border border-neutral-300 px-3"
          />
        </label>
        <div className="grid gap-2 sm:col-span-2">
          {phones.map((item, index) => (
            <div key={index} className="flex items-end gap-2">
              <div className="min-w-0 flex-1">
                <PhoneField
                  label={index === 0 ? "Телефон" : `Телефон ${index + 1}`}
                  value={item}
                  onChange={(digits) =>
                    setPhones((current) => current.map((phone, phoneIndex) => (phoneIndex === index ? digits : phone)))
                  }
                />
              </div>
              {phones.length > 1 ? (
                <button
                  type="button"
                  className="h-10 px-2 text-sm text-neutral-500"
                  onClick={() => setPhones((current) => current.filter((_, phoneIndex) => phoneIndex !== index))}
                >
                  Прибрати
                </button>
              ) : null}
            </div>
          ))}
          <button
            type="button"
            className="justify-self-start text-sm text-neutral-700"
            onClick={() => setPhones((current) => [...current, ""])}
          >
            Ще номер
          </button>
        </div>
        <label className="grid gap-1 text-sm">
          Роль
          <select
            aria-label="Роль"
            value={roleId}
            onChange={(event) => setRoleId(event.target.value)}
            className="h-10 rounded-md border border-neutral-300 px-3"
          >
            {roles.map((role) => (
              <option key={role.id} value={role.id}>
                {role.name}
              </option>
            ))}
          </select>
        </label>
        <label className="grid gap-1 text-sm">
          Стан
          <select
            aria-label="Стан"
            value={status}
            onChange={(event) => setStatus(event.target.value as "active" | "disabled")}
            className="h-10 rounded-md border border-neutral-300 px-3"
          >
            <option value="active">Активний</option>
            <option value="disabled">Вимкнений</option>
          </select>
        </label>
        <div className="sm:col-span-2">
          <Button type="submit">Зареєструвати</Button>
        </div>
        {error ? (
          <p role="alert" className="text-sm text-red-700 sm:col-span-2">
            {error}
          </p>
        ) : null}
      </form>
      <table className="w-full border-collapse overflow-hidden rounded-lg bg-white text-left text-sm">
        <thead className="border-b border-neutral-200 text-neutral-500">
          <tr>
            <th className="px-3 py-2 font-medium">Фамілія</th>
            <th className="px-3 py-2 font-medium">Ім’я</th>
            <th className="px-3 py-2 font-medium">Телефон</th>
            <th className="px-3 py-2 font-medium">Роль</th>
            <th className="px-3 py-2 font-medium">Стан</th>
            <th className="px-3 py-2" />
          </tr>
        </thead>
        <tbody>
          {people.map((person) => (
            <tr key={person.id} className="border-b border-neutral-100">
              <td className="px-3 py-3">{person.surname}</td>
              <td className="px-3 py-3">{person.name}</td>
              <td className="px-3 py-3">{person.phones.map((item) => formatPhone(item)).join(", ")}</td>
              <td className="px-3 py-3">{person.role_name}</td>
              <td className="px-3 py-3">{statusLabel[person.status]}</td>
              <td className="px-3 py-3 text-right">
                {person.id === me.id ? null : (
                  <button
                    type="button"
                    className="text-sm text-red-700"
                    onClick={() => void remove(person)}
                  >
                    Видалити
                  </button>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </main>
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
    <label className="grid gap-1 text-sm">
      {label}
      <input
        aria-label={label}
        inputMode="numeric"
        autoComplete="tel"
        value={formatPhone(value)}
        onChange={(event) => onChange(nationalDigits(event.target.value))}
        className="h-10 rounded-md border border-neutral-300 px-3"
      />
    </label>
  )
}
