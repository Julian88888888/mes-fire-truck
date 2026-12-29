import { FormEvent, useEffect, useState } from "react"
import { QueryClientProvider } from "@tanstack/react-query"
import { BrowserRouter, useLocation } from "react-router-dom"
import { toast } from "sonner"

import { useLiveUpdates } from "@/api/live-updates"
import { queryClient } from "@/api/query-client"
import { AppShell } from "@/components/app-shell"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { Toaster } from "@/components/ui/sonner"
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
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <Session />
        <Toaster richColors closeButton />
      </BrowserRouter>
    </QueryClientProvider>
  )
}

function Session() {
  const location = useLocation()
  const [token, setToken] = useState<string | null>(() => sessionStorage.getItem("mes-token"))
  const [ready, setReady] = useState(() => sessionStorage.getItem("mes-token") === null)
  const [me, setMe] = useState<Person | null>(null)
  const [pages, setPages] = useState<AppPage[]>([])
  const offline = useLiveUpdates(me ? token : null, () => {
    logout()
    toast.error("Вхід закінчився. Увійдіть ще раз.")
  })

  useEffect(() => {
    if (!token || me) return
    let cancelled = false
    void fetch("/api/me", { headers: authHeaders(token) }).then(async (response) => {
      if (cancelled) return
      if (!response.ok) {
        queryClient.clear()
        sessionStorage.removeItem("mes-token")
        setToken(null)
        setReady(true)
        return
      }
      const body = (await response.json()) as Person & { pages?: AppPage[] }
      setMe(body)
      setPages(readPages(body))
      setReady(true)
    })
    return () => {
      cancelled = true
    }
  }, [token, me])

  function enter(nextToken: string, user: Person, nextPages: AppPage[]) {
    // Кеш спільний для вкладки: дані попередньої людини новій не показуємо.
    queryClient.clear()
    sessionStorage.setItem("mes-token", nextToken)
    setToken(nextToken)
    setMe(user)
    setPages(nextPages)
    setReady(true)
  }

  function logout() {
    queryClient.clear()
    sessionStorage.removeItem("mes-token")
    setToken(null)
    setMe(null)
    setPages([])
    setReady(true)
  }

  if (!ready) return <main />
  if (!me || !token) return <Login onEnter={enter} />
  const page = pages.find((item) => item.path === location.pathname) ?? pages[0]
  const Page = page ? pageComponents[page.id] : undefined
  if (!page || !Page) return <MissingPage person={me} onLogout={logout} />
  return (
    <AppShell pages={pages} page={page} me={me} onLogout={logout}>
      {offline ? (
        <p role="status" className="bg-state-break text-state-break-fg px-4 py-2 text-sm">
          Немає зв’язку із сервером. Дані можуть бути застарілі.
        </p>
      ) : null}
      <Page
        token={token}
        me={me}
        page={page}
        sessionRoutes={pages.flatMap((item) => item.routes ?? [])}
        sessionPages={pages.map((item) => item.id)}
        onLogout={logout}
      />
    </AppShell>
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
        <h1 className="font-heading text-[18px] font-medium tracking-tight">Вхід</h1>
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
