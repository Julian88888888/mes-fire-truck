import { FormEvent, useEffect, useState } from "react"
import { BrowserRouter, Navigate, useInRouterContext, useLocation } from "react-router"

import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { PhoneField } from "@/fields"
import { pageComponents } from "@/pages"
import { MissingPage } from "@/pages/missing"
import { canonicalPhone } from "@/phone"
import type { AppPage, Person } from "@/types"

async function readError(response: Response) {
  const body = (await response.json()) as { detail?: string }
  return body.detail ?? "Не вдалося зберегти людину."
}

function authHeaders(token: string) {
  return { Authorization: `Bearer ${token}` }
}

function readPages(body: { pages?: AppPage[] }): AppPage[] {
  return Array.isArray(body.pages) ? body.pages : []
}

export default function App() {
  const routed = <Session />
  if (useInRouterContext()) return routed
  return <BrowserRouter>{routed}</BrowserRouter>
}

function Session() {
  const [ready, setReady] = useState(false)
  const [token, setToken] = useState<string | null>(null)
  const [me, setMe] = useState<Person | null>(null)
  const [pages, setPages] = useState<AppPage[]>([])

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
      const body = (await response.json()) as Person & { pages?: AppPage[] }
      setToken(saved)
      setMe(body)
      setPages(readPages(body))
      setReady(true)
    })
  }, [])

  function enter(nextToken: string, user: Person, nextPages: AppPage[]) {
    sessionStorage.setItem("mes-token", nextToken)
    setToken(nextToken)
    setMe(user)
    setPages(nextPages)
  }

  function logout() {
    sessionStorage.removeItem("mes-token")
    setToken(null)
    setMe(null)
    setPages([])
  }

  if (!ready) return <main />
  if (!me || !token) return <Login onEnter={enter} />
  if (pages.length === 0) return <MissingPage person={me} onLogout={logout} />
  return <Authed token={token} me={me} pages={pages} onLogout={logout} />
}

function Authed({
  token,
  me,
  pages,
  onLogout,
}: {
  token: string
  me: Person
  pages: AppPage[]
  onLogout: () => void
}) {
  const location = useLocation()
  const page = [...pages]
    .filter((item) => location.pathname === item.path || location.pathname.startsWith(`${item.path}/`))
    .sort((left, right) => right.path.length - left.path.length)[0]
  if (!page) return <Navigate to={pages[0].path} replace />
  const Page = pageComponents[page.id]
  if (!Page) return <MissingPage person={me} onLogout={onLogout} />
  return <Page token={token} me={me} page={page} pages={pages} onLogout={onLogout} />
}

function Login({ onEnter }: { onEnter: (token: string, user: Person, pages: AppPage[]) => void }) {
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
    const body = (await response.json()) as { token: string; user: Person; pages?: AppPage[] }
    onEnter(body.token, body.user, readPages(body))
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
