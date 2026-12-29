import { useId, useState } from "react"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { toast } from "sonner"

import { apiJson, authHeaders } from "@/api/client"
import type { components } from "@/api/schema"
import { QuantityStepper } from "@/components/quantity-stepper"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Label } from "@/components/ui/label"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Skeleton } from "@/components/ui/skeleton"
import { momentText } from "@/tasks/live"

type Scrap = components["schemas"]["ScrapOut"]
type Decision = components["schemas"]["ScrapDecisionIn"]

/** Скільки переробити й замінити; решту браку списують. */
function DecisionForm({
  scrap,
  busy,
  onDecide,
}: {
  scrap: Scrap
  busy: boolean
  onDecide: (decision: Decision) => void
}) {
  const [rework, setRework] = useState(0)
  const [replace, setReplace] = useState(0)
  const [from, setFrom] = useState(scrap.step_no)
  const stepId = useId()
  const writeoff = scrap.qty - rework - replace
  return (
    <form
      className="grid gap-3"
      onSubmit={(event) => {
        event.preventDefault()
        onDecide({ rework, replace, writeoff, rework_step_no: rework > 0 ? from : null })
      }}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span>Переробити</span>
        <QuantityStepper
          label="Переробити"
          value={rework}
          max={scrap.qty - replace}
          onChange={setRework}
        />
      </div>
      {rework > 0 ? (
        <div className="grid gap-2">
          <Label htmlFor={stepId}>Переробляти з операції</Label>
          <Select value={String(from)} onValueChange={(value) => setFrom(Number(value))}>
            <SelectTrigger id={stepId} className="min-h-11 w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {scrap.steps.map((step) => (
                <SelectItem key={step.step_no} value={String(step.step_no)}>
                  {step.step_no}. {step.operation_name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      ) : null}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span>Виготовити заміну</span>
        <QuantityStepper
          label="Виготовити заміну"
          value={replace}
          max={scrap.qty - rework}
          onChange={setReplace}
        />
      </div>
      <p>
        Списати: <b>{writeoff} шт</b>
      </p>
      <Button type="submit" className="min-h-12 text-base" disabled={busy}>
        {rework + replace > 0 ? "Розділити маршрут" : `Списати ${writeoff} шт`}
      </Button>
    </form>
  )
}

function decisionText(scrap: Scrap) {
  return [
    scrap.rework > 0 ? `переробити ${scrap.rework} шт` : "",
    scrap.replace > 0 ? `замінити ${scrap.replace} шт` : "",
    scrap.writeoff > 0 ? `списати ${scrap.writeoff} шт` : "",
  ]
    .filter(Boolean)
    .join(", ")
}

/** Брак від виконавців. Рішення приймає лише майстер, інші бачать його для відома. */
export function ScrapSection({ token, canDecide }: { token: string; canDecide: boolean }) {
  const queryClient = useQueryClient()
  const query = useQuery({
    queryKey: ["scraps"],
    refetchInterval: 15_000,
    queryFn: () => apiJson<Scrap[]>("/api/scraps", { headers: authHeaders(token) }),
  })
  const refresh = () =>
    Promise.all(
      [
        "scraps",
        "overview",
        "orders",
        "orders-load",
        "accounting-all",
        "accounting",
        "accounting-history",
        "operator-queue",
        "operator-executors",
      ].map((key) => queryClient.invalidateQueries({ queryKey: [key] })),
    )
  const onError = (error: Error) => {
    toast.error(error.message)
    void refresh()
  }
  const decide = useMutation({
    mutationFn: ({ id, decision }: { id: number; decision: Decision }) =>
      apiJson<unknown>(`/api/scraps/${id}/decide`, {
        method: "POST",
        headers: authHeaders(token, true),
        body: JSON.stringify(decision),
      }),
    onSuccess: async () => {
      toast.success("Рішення записано")
      await refresh()
    },
    onError,
  })
  const reopen = useMutation({
    mutationFn: (id: number) =>
      apiJson<unknown>(`/api/scraps/${id}/reopen`, { method: "POST", headers: authHeaders(token) }),
    onSuccess: async () => {
      toast.success("Рішення скасовано")
      await refresh()
    },
    onError,
  })
  const busy = decide.isPending || reopen.isPending
  const waiting = (query.data ?? []).filter((scrap) => !scrap.decided_at)
  const decided = (query.data ?? []).filter((scrap) => scrap.decided_at)
  return (
    <section className="grid gap-3">
      <h2 className="font-heading text-lg font-medium">Брак на рішенні</h2>
      {query.data ? (
        waiting.length === 0 ? (
          <p className="text-muted-foreground text-sm">Браку на рішенні немає.</p>
        ) : (
          <div className="grid items-start gap-4 md:grid-cols-2">
            {waiting.map((scrap) => (
              <Card key={scrap.id}>
                <CardHeader>
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge variant="destructive">Брак {scrap.qty} шт</Badge>
                    {scrap.hot ? <Badge variant="destructive">Терміново</Badge> : null}
                    <span className="text-muted-foreground text-sm">
                      {momentText(scrap.created_at)}
                    </span>
                  </div>
                  <CardTitle className="text-base">
                    {scrap.order_number} · {scrap.part_code} {scrap.part_name}
                  </CardTitle>
                </CardHeader>
                <CardContent className="grid gap-3 text-sm">
                  <div>
                    <p>
                      Від кого: <b>{scrap.worker ?? scrap.who ?? "—"}</b>
                      {scrap.who && scrap.worker && scrap.who !== scrap.worker
                        ? ` · записав ${scrap.who}`
                        : ""}
                    </p>
                    <p className="text-muted-foreground">
                      Операція {scrap.step_no} · {scrap.operation_name} · {scrap.reason}
                    </p>
                  </div>
                  {scrap.returned_from ? (
                    <p className="bg-state-break text-state-break-fg rounded-lg p-3">
                      Повернулося зі скасованої {scrap.returned_from}.
                      {scrap.returned_from.includes("/З")
                        ? " Деталі заміни могли ще не вирізати."
                        : ""}
                    </p>
                  ) : null}
                  {canDecide ? (
                    <DecisionForm
                      // Після виправлення кількості рахуємо спочатку.
                      key={scrap.qty}
                      scrap={scrap}
                      busy={busy}
                      onDecide={(decision) => decide.mutate({ id: scrap.id, decision })}
                    />
                  ) : (
                    <p className="text-muted-foreground">Вирішує майстер.</p>
                  )}
                </CardContent>
              </Card>
            ))}
          </div>
        )
      ) : query.isLoadingError ? (
        <p className="text-destructive text-sm">
          {query.error.message || "Не вдалося завантажити брак."}
        </p>
      ) : (
        <Skeleton className="h-24 w-full" />
      )}
      {decided.length > 0 ? (
        <details className="border-border rounded-lg border">
          <summary className="min-h-12 cursor-pointer p-3 font-medium">
            Вирішено за останні дні: {decided.length}
          </summary>
          <ul className="divide-border divide-y border-t text-sm">
            {decided.map((scrap) => (
              <li key={scrap.id} className="flex flex-wrap items-center gap-2 p-3">
                <div className="min-w-0 flex-1">
                  <p className="font-medium">
                    {scrap.order_number} · {scrap.part_code} {scrap.part_name}
                  </p>
                  <p className="text-muted-foreground">
                    Брак {scrap.qty} шт: {decisionText(scrap)}
                    {scrap.batches.length > 0 ? ` · ${scrap.batches.join(", ")}` : ""}
                  </p>
                </div>
                {scrap.can_reopen ? (
                  <Button
                    type="button"
                    variant="outline"
                    className="min-h-11"
                    disabled={busy}
                    onClick={() => reopen.mutate(scrap.id)}
                  >
                    Скасувати рішення
                  </Button>
                ) : null}
              </li>
            ))}
          </ul>
        </details>
      ) : null}
    </section>
  )
}
