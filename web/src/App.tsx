import { FormEvent, useEffect, useState } from "react"
import { BrowserRouter, Link, useLocation } from "react-router-dom"

import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { canonicalCode } from "@/code"
import { TextField } from "@/fields"
import { pageComponents } from "@/pages"
import { MissingPage } from "@/pages/missing"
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
  return (
    <BrowserRouter>
      <Session />
    </BrowserRouter>
  )
}

function Session() {
  const location = useLocation()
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
  const page = pages.find((item) => item.path === location.pathname) ?? pages[0]
  const Page = page ? pageComponents[page.id] : undefined
  if (!page || !Page) return <MissingPage person={me} onLogout={logout} />
  return (
    <>
      {pages.length > 1 ? (
        <nav className="border-b">
          <div className="mx-auto flex max-w-6xl flex-wrap gap-2 px-6 py-3">
            {pages.map((item) => (
              <Button
                key={item.path}
                variant={item.path === page.path ? "default" : "outline"}
                size="sm"
                asChild
              >
                <Link to={item.path}>{item.title}</Link>
              </Button>
            ))}
          </div>
        </nav>
      ) : null}
      <Page
        token={token}
        me={me}
        page={page}
        sessionRoutes={pages.flatMap((item) => item.routes ?? [])}
        onLogout={logout}
      />
    </>
  )
}

function Login({ onEnter }: { onEnter: (token: string, user: Person, pages: AppPage[]) => void }) {
  const [code, setCode] = useState("")
  const [error, setError] = useState("")

  async function onSubmit(event: FormEvent) {
    event.preventDefault()
    setError("")
    const canonical = canonicalCode(code)
    if (!canonical) {
      setError("Вкажіть код із 6–9 латинських літер і цифр.")
      return
    }
    const response = await fetch("/api/auth/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ employee_code: canonical }),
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
        <p className="text-sm text-muted-foreground">Введіть код працівника.</p>
      </div>
      <Card>
        <CardContent>
          <form onSubmit={onSubmit} className="grid gap-4">
            <TextField
              label="Код"
              autoComplete="off"
              value={code}
              onChange={(event) => setCode(event.target.value)}
            />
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
