import { useState } from "react"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { toast } from "sonner"

import { apiJson, authHeaders } from "@/api/client"
import type { components } from "@/api/schema"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Skeleton } from "@/components/ui/skeleton"
import { momentText } from "@/tasks/live"
import { type FixReason, fixReasons, idleLabel } from "@/tasks/stops"
import type { PageProps } from "@/types"

import { PageHeading } from "./heading"
import { ScrapSection } from "./scraps"

type Stop = components["schemas"]["StopOut"]
type ReasonInput = { id: number; reason: FixReason; note: string }

function StopCard({
  stop,
  busy,
  onReason,
  onFix,
}: {
  stop: Stop
  busy: boolean
  onReason: (input: ReasonInput) => void
  onFix: () => void
}) {
  const [other, setOther] = useState(false)
  const [note, setNote] = useState(stop.note)
  const unknown = stop.reason === "unknown"
  const standing = stop.ended_at === null
  const noteId = `stop-note-${stop.id}`
  return (
    <Card>
      <CardHeader>
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant={stop.reason === "breakdown" ? "destructive" : "secondary"}>
            {stop.reason === "breakdown" ? "Поломка" : "Зупинка"}
          </Badge>
          {stop.hot ? <Badge variant="destructive">Терміново</Badge> : null}
          <span className="text-muted-foreground text-sm">{momentText(stop.started_at)}</span>
        </div>
        <CardTitle className="text-base">
          {stop.order_number} · {stop.part_code} {stop.part_name}
        </CardTitle>
      </CardHeader>
      <CardContent className="grid gap-3 text-sm">
        <div>
          <p>
            Від кого: <span className="font-medium">{stop.who ?? "невідомо"}</span>
          </p>
          <p className="text-muted-foreground">
            Операція {stop.step_no} · {stop.operation_name} ·{" "}
            {standing ? "час стоїть" : "робота вже йде, бракує причини"}
          </p>
        </div>
        <div className="flex flex-wrap gap-2" role="group" aria-label="Причина">
          {fixReasons.map((reason) => (
            <Button
              key={reason}
              type="button"
              variant={stop.reason === reason ? "default" : "outline"}
              aria-pressed={stop.reason === reason}
              className="min-h-11"
              disabled={busy}
              onClick={() => {
                if (reason === "other") return setOther(true)
                setOther(false)
                if (reason !== stop.reason) onReason({ id: stop.id, reason, note: "" })
              }}
            >
              {idleLabel(reason)}
            </Button>
          ))}
        </div>
        {other ? (
          <form
            className="grid gap-2"
            onSubmit={(event) => {
              event.preventDefault()
              onReason({ id: stop.id, reason: "other", note: note.trim() })
              setOther(false)
            }}
          >
            <Label htmlFor={noteId}>Що сталося</Label>
            <div className="flex gap-2">
              <Input
                id={noteId}
                required
                maxLength={200}
                className="min-h-11"
                value={note}
                onChange={(event) => setNote(event.target.value)}
              />
              <Button type="submit" className="min-h-11" disabled={busy || !note.trim()}>
                Записати
              </Button>
            </div>
          </form>
        ) : stop.note ? (
          <p>{stop.note}</p>
        ) : null}
        {standing ? (
          <div className="grid gap-1">
            <Button
              type="button"
              className="min-h-12 text-base"
              disabled={busy || unknown}
              onClick={onFix}
            >
              Усунено
            </Button>
            {unknown ? (
              <p className="text-muted-foreground">Спершу оберіть причину.</p>
            ) : null}
          </div>
        ) : null}
      </CardContent>
    </Card>
  )
}

/** Поломки й зупинки від виконавців: механік або майстер записує причину й усуває. */
export function StopsPage({ token, page }: PageProps) {
  const queryClient = useQueryClient()
  const query = useQuery({
    queryKey: ["stops"],
    refetchInterval: 15_000,
    queryFn: () => apiJson<Stop[]>("/api/stops", { headers: authHeaders(token) }),
  })
  const refresh = () =>
    Promise.all(
      ["stops", "overview", "orders", "orders-load", "operator-queue", "operator-executors"].map(
        (key) => queryClient.invalidateQueries({ queryKey: [key] }),
      ),
    )
  const onError = (error: Error) => {
    toast.error(error.message)
    void refresh()
  }
  const reason = useMutation({
    mutationFn: ({ id, ...body }: ReasonInput) =>
      apiJson<unknown>(`/api/stops/${id}/reason`, {
        method: "PUT",
        headers: authHeaders(token, true),
        body: JSON.stringify(body),
      }),
    onSuccess: async () => {
      toast.success("Причину записано")
      await refresh()
    },
    onError,
  })
  const fix = useMutation({
    mutationFn: (id: number) =>
      apiJson<unknown>(`/api/stops/${id}/fix`, { method: "POST", headers: authHeaders(token) }),
    onSuccess: async () => {
      toast.success("Усунено")
      await refresh()
    },
    onError,
  })
  const rows = query.data
  const routes = page.routes ?? []
  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-4 px-4 py-4 max-[481px]:text-base sm:px-6">
      <PageHeading title={page.title} />
      {rows ? (
        rows.length === 0 ? (
          <p className="text-muted-foreground text-sm">Поломок і зупинок немає.</p>
        ) : (
          <div className="grid items-start gap-4 md:grid-cols-2">
            {rows.map((stop) => (
              <StopCard
                key={stop.id}
                stop={stop}
                busy={reason.isPending || fix.isPending}
                onReason={(input) => reason.mutate(input)}
                onFix={() => fix.mutate(stop.id)}
              />
            ))}
          </div>
        )
      ) : query.isLoadingError ? (
        <p className="text-destructive text-sm">
          {query.error.message || "Не вдалося завантажити зупинки."}
        </p>
      ) : (
        <Skeleton className="h-24 w-full" />
      )}
      {routes.includes("scraps.list") ? (
        <ScrapSection token={token} canDecide={routes.includes("scraps.decide")} />
      ) : null}
    </div>
  )
}
