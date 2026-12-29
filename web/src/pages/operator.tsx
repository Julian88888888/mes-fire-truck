import { useEffect, useMemo, useRef, useState } from "react"
import { useSearchParams } from "react-router-dom"
import { zodResolver } from "@hookform/resolvers/zod"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { useForm, useWatch } from "react-hook-form"
import { toast } from "sonner"
import { z } from "zod"

import { takesWork } from "@/absence"
import { apiJson, authHeaders } from "@/api/client"
import type { components } from "@/api/schema"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from "@/components/ui/form"
import { Input } from "@/components/ui/input"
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
import { cn } from "@/lib/utils"
import {
  compactPeople,
  compactStatus,
  executorLabel,
  GROUP_TITLES,
  groupQueue,
  resumeLabel,
  OPERATOR_STORAGE_KEY,
  queueSummary,
  rowTeamNames,
  rowTone,
} from "@/operator/queue"
import { printOperatorSheet } from "@/operator/print"
import type { GroupedRow, OperatorExecutor, OperatorQueue } from "@/operator/types"
import { hotShifts } from "@/tasks/live"
import { idleLabel } from "@/tasks/stops"
import { SCRAP_REASONS } from "@/tasks/types"
import type { PageProps } from "@/types"

import { PageHeading } from "./heading"
import type { Shift } from "./shift-list"
import { StopDialog } from "./stop-dialog"
import { UrgentDialog } from "./urgent-dialog"
import "./operator.css"

const finishSchema = z
  .object({
    qty_good: z.string().trim().refine((value) => /^\d+$/.test(value), "Вкажіть кількість."),
    qty_scrap: z.string().trim().refine((value) => /^\d+$/.test(value), "Вкажіть кількість."),
    scrap_note: z.string(),
    // Уже записаний брак має свою причину.
    known: z.number(),
  })
  .superRefine((values, ctx) => {
    if (Number(values.qty_scrap) > values.known && !(SCRAP_REASONS as readonly string[]).includes(values.scrap_note)) {
      ctx.addIssue({ code: "custom", path: ["scrap_note"], message: "Вкажіть причину браку." })
    }
  })

type FinishValues = z.infer<typeof finishSchema>
type StepCandidate = components["schemas"]["StepCandidateOut"]

function readSavedExecutor() {
  const raw = localStorage.getItem(OPERATOR_STORAGE_KEY)
  const id = raw ? Number(raw) : NaN
  return Number.isFinite(id) ? id : null
}

export function OperatorPage({ token, page }: PageProps) {
  const queryClient = useQueryClient()
  const [searchParams] = useSearchParams()
  // Посилання з «Огляду» відкриває чергу названої людини, інакше — останньої вибраної.
  const [executorId, setExecutorId] = useState<number | null>(
    () => Number(searchParams.get("executor")) || readSavedExecutor(),
  )
  const [menuKey, setMenuKey] = useState<string | null>(null)
  const [message, setMessage] = useState("")
  const [dropHint, setDropHint] = useState<{ stepId: number; after: boolean } | null>(null)
  const [movingId, setMovingId] = useState<number | null>(null)
  const [movedId, setMovedId] = useState<number | null>(null)
  const [finishRow, setFinishRow] = useState<GroupedRow | null>(null)
  const [stopping, setStopping] = useState<GroupedRow | null>(null)
  const [interrupting, setInterrupting] = useState<GroupedRow | null>(null)
  const [hotPreview, setHotPreview] = useState<{ row: GroupedRow; shifts: Shift[] } | null>(null)
  const [now, setNow] = useState(() => Date.now())
  const drag = useRef<{ stepId: number; group: number; target: number | null; after: boolean } | null>(
    null,
  )
  const focusGrip = useRef<number | null>(null)
  const finishForm = useForm<FinishValues>({
    resolver: zodResolver(finishSchema),
    defaultValues: { qty_good: "0", qty_scrap: "0", scrap_note: "", known: 0 },
  })
  const scrapQty = useWatch({ control: finishForm.control, name: "qty_scrap" })

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 30000)
    return () => window.clearInterval(timer)
  }, [])

  const executorsQuery = useQuery({
    queryKey: ["operator-executors"],
    queryFn: () =>
      apiJson<OperatorExecutor[]>("/api/operator/executors", { headers: authHeaders(token) }),
  })
  const executors = executorsQuery.data ?? []
  const selectedId =
    executorId && executors.some((person) => person.id === executorId)
      ? executorId
      : (executors[0]?.id ?? null)

  const queueQuery = useQuery({
    queryKey: ["operator-queue", selectedId],
    enabled: selectedId != null,
    // На сервері лічильник стає на перерву, тож відкрита сторінка має про це дізнатися.
    refetchInterval: 60_000,
    refetchOnWindowFocus: true,
    queryFn: () =>
      apiJson<OperatorQueue>(`/api/operator/queue?executor_id=${selectedId}`, {
        headers: authHeaders(token),
      }),
  })

  const selected = executors.find((person) => person.id === selectedId) ?? queueQuery.data?.executor
  const grouped = useMemo(
    () =>
      selectedId && queueQuery.data
        ? groupQueue(queueQuery.data.rows, selectedId, queueQuery.data.executor.busy, now)
        : [],
    [selectedId, now, queueQuery.data],
  )
  const summary = queueSummary(grouped)

  useEffect(() => {
    if (focusGrip.current == null) return
    const grip = document.querySelector<HTMLButtonElement>(`[data-grip="${focusGrip.current}"]`)
    grip?.focus()
    focusGrip.current = null
  }, [grouped])

  useEffect(() => {
    if (movedId == null) return
    const timer = window.setTimeout(() => setMovedId(null), 2600)
    return () => window.clearTimeout(timer)
  }, [movedId])

  useEffect(() => {
    if (!menuKey) return
    function close(event: KeyboardEvent) {
      if (event.key === "Escape") setMenuKey(null)
    }
    function closeOutside(event: PointerEvent) {
      const target = event.target
      if (!(target instanceof Node)) return
      if (target instanceof Element && target.closest(".operator-menu, .operator-dots")) return
      setMenuKey(null)
    }
    window.addEventListener("keydown", close)
    window.addEventListener("pointerdown", closeOutside)
    return () => {
      window.removeEventListener("keydown", close)
      window.removeEventListener("pointerdown", closeOutside)
    }
  }, [menuKey])

  async function refresh() {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ["operator-queue"] }),
      queryClient.invalidateQueries({ queryKey: ["operator-executors"] }),
      queryClient.invalidateQueries({ queryKey: ["orders"] }),
      queryClient.invalidateQueries({ queryKey: ["me-tasks"] }),
      queryClient.invalidateQueries({ queryKey: ["orders-load"] }),
      queryClient.invalidateQueries({ queryKey: ["overview"] }),
      queryClient.invalidateQueries({ queryKey: ["accounting-all"] }),
      queryClient.invalidateQueries({ queryKey: ["accounting"] }),
      queryClient.invalidateQueries({ queryKey: ["accounting-history"] }),
    ])
  }

  const action = useMutation({
    mutationFn: async (job: () => Promise<unknown>) => job(),
    onSuccess: refresh,
    onError: (error: Error) => toast.error(error.message),
  })

  function shiftExecutor(delta: number) {
    if (!executors.length || selectedId == null) return
    const index = executors.findIndex((person) => person.id === selectedId)
    const next = executors[(index + delta + executors.length) % executors.length]
    chooseExecutor(next.id)
  }

  async function saveOrder(stepIds: number[], moved: number, note: string) {
    if (selectedId == null) return
    // Відповідь старого запиту не має повернути рядок на попереднє місце.
    void queryClient.cancelQueries({ queryKey: ["operator-queue", selectedId] })
    queryClient.setQueryData<OperatorQueue>(["operator-queue", selectedId], (current) => {
      if (!current) return current
      const position = new Map(stepIds.map((id, index) => [id, index]))
      return {
        ...current,
        rows: current.rows.map((row) =>
          position.has(row.step_id) ? { ...row, position: position.get(row.step_id) ?? row.position } : row,
        ),
      }
    })
    setMovedId(moved)
    setMessage(note)
    focusGrip.current = moved
    try {
      await apiJson("/api/operator/queue/order", {
        method: "PUT",
        headers: authHeaders(token, true),
        body: JSON.stringify({ executor_id: selectedId, step_ids: stepIds }),
      })
      await refresh()
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Не вдалося зберегти порядок.")
      await refresh()
    }
  }

  function chooseExecutor(id: number) {
    setExecutorId(id)
    localStorage.setItem(OPERATOR_STORAGE_KEY, String(id))
    setMenuKey(null)
    setMessage("")
  }

  function moveWithinGroup(stepId: number, targetId: number, after: boolean) {
    const current = grouped.find((row) => row.step_id === stepId)
    if (!current) return
    const ids = grouped.filter((row) => row.group === current.group).map((row) => row.step_id)
    const from = ids.indexOf(stepId)
    const to = ids.indexOf(targetId)
    if (from < 0 || to < 0 || stepId === targetId) return
    ids.splice(from, 1)
    const insertAt = ids.indexOf(targetId) + (after ? 1 : 0)
    ids.splice(insertAt, 0, stepId)
    const all = grouped.map((row) => row.step_id)
    const groupIds = new Set(grouped.filter((row) => row.group === current.group).map((row) => row.step_id))
    let cursor = 0
    const next = all.map((id) => (groupIds.has(id) ? ids[cursor++] : id))
    const place = ids.indexOf(stepId) + 1
    const where = from < ids.indexOf(stepId) ? "нижче" : "вище"
    void saveOrder(next, stepId, `${current.part_name}: ${where}, місце ${place} у групі «${GROUP_TITLES[current.group]}»`)
  }

  function nudge(stepId: number, direction: -1 | 1) {
    const current = grouped.find((row) => row.step_id === stepId)
    if (!current) return
    const peers = grouped.filter((row) => row.group === current.group)
    const index = peers.findIndex((row) => row.step_id === stepId)
    const target = peers[index + direction]
    if (!target) return
    moveWithinGroup(stepId, target.step_id, direction > 0)
  }

  const headers = authHeaders(token, true)

  return (
    <div className="operator-page">
      <PageHeading title={page.title} />
      <div className="operator-bar">
        <Button type="button" variant="outline" aria-label="Попередній виконавець" onClick={() => shiftExecutor(-1)}>
          ‹
        </Button>
        <Select
          value={selectedId ? String(selectedId) : undefined}
          onValueChange={(value) => chooseExecutor(Number(value))}
        >
          <SelectTrigger aria-label="Виконавець" size="sm" className="min-w-48">
            <SelectValue placeholder="Виконавець" />
          </SelectTrigger>
          <SelectContent>
            {executors.map((person) => (
              <SelectItem key={person.id} value={String(person.id)}>
                {executorLabel(person)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Button type="button" variant="outline" aria-label="Наступний виконавець" onClick={() => shiftExecutor(1)}>
          ›
        </Button>
        <span className="operator-muted">
          У черзі: {summary.count} · {summary.minutes} хв
        </span>
        {queueQuery.data?.executor.busy ? <span className="operator-busy">Є робота в процесі</span> : null}
        <Button
          type="button"
          variant="outline"
          onClick={() => selected && printOperatorSheet(selected, grouped)}
        >
          Друк
        </Button>
        <Button
          type="button"
          variant="outline"
          aria-label="Скасувати останню дію"
          title="Скасувати останню дію"
          disabled={!queueQuery.data?.can_undo || action.isPending}
          onClick={() =>
            action.mutate(async () => {
              await apiJson("/api/operator/undo", { method: "POST", headers: authHeaders(token) })
              setMessage("")
            })
          }
        >
          ↶
        </Button>
      </div>
      {message ? (
        <p className="operator-note" role="status">
          {message}
        </p>
      ) : null}
      {executorsQuery.isLoadingError || queueQuery.isLoadingError ? (
        <p>Не вдалося завантажити чергу.</p>
      ) : executorsQuery.data && executors.length === 0 ? (
        <p className="operator-muted">Виконавців немає</p>
      ) : queueQuery.isPending ? (
        <p className="operator-muted">Завантаження черги…</p>
      ) : grouped.length === 0 ? (
        <p className="operator-muted">Для цього виконавця завдань немає</p>
      ) : (
        <div className="operator-table-wrap">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>
                  <span className="sr-only">Порядок</span>
                </TableHead>
                <TableHead>№</TableHead>
                <TableHead>Проєкт</TableHead>
                <TableHead>Деталь</TableHead>
                <TableHead>Шт</TableHead>
                <TableHead>Операція</TableHead>
                <TableHead>Виконавець</TableHead>
                <TableHead>Час</TableHead>
                <TableHead>Стан</TableHead>
                <TableHead>
                  <span className="sr-only">Дії</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {grouped.map((row, index) => {
                const key = `${row.order_id}:${row.step_id}`
                const showHead = index === 0 || grouped[index - 1].group !== row.group
                const tone = rowTone(row.kind)
                return (
                  <OperatorRows
                    key={key}
                    row={row}
                    showHead={showHead}
                    tone={tone}
                    token={token}
                    menuOpen={menuKey === key}
                    busy={Boolean(queueQuery.data?.executor.busy)}
                    pending={action.isPending}
                    moving={movingId === row.step_id}
                    moved={movedId === row.step_id}
                    onMenu={() => setMenuKey(menuKey === key ? null : key)}
                    onNudge={nudge}
                    onDragStart={() => {
                      drag.current = { stepId: row.step_id, group: row.group, target: null, after: false }
                      setMovingId(row.step_id)
                    }}
                    dropHint={dropHint}
                    onDropHint={(target, after) => {
                      if (!drag.current) return
                      const targetRow = grouped.find((item) => item.step_id === target)
                      if (!targetRow || targetRow.group !== drag.current.group || target === drag.current.stepId) {
                        drag.current.target = null
                        setDropHint(null)
                        return
                      }
                      drag.current.target = target
                      drag.current.after = after
                      setDropHint({ stepId: target, after })
                    }}
                    onDragEnd={() => {
                      const current = drag.current
                      drag.current = null
                      setDropHint(null)
                      setMovingId(null)
                      if (current?.target) moveWithinGroup(current.stepId, current.target, current.after)
                    }}
                    onLaunch={() =>
                      action.mutate(async () => {
                        const launched = await apiJson<components["schemas"]["OrderOut"][]>(
                          "/api/orders/launch",
                          {
                            method: "POST",
                            headers,
                            body: JSON.stringify({ ids: [row.order_id] }),
                          },
                        )
                        setMenuKey(null)
                        const order = launched[0]
                        if (order?.status === "draft") {
                          const note = order.dispatch_note || "Не вдалося розподілити виконавців."
                          setMessage(note)
                          toast.error(note)
                          return
                        }
                        setMessage(`Запущено: ${row.part_name}`)
                      })
                    }
                    onTake={() =>
                      action.mutate(async () => {
                        await apiJson(`/api/order-steps/${row.step_id}/start`, {
                          method: "POST",
                          headers,
                          body: JSON.stringify({ user_id: selectedId }),
                        })
                        setMenuKey(null)
                        setMessage(`Взято в роботу: ${row.part_name}`)
                      })
                    }
                    onDone={() => {
                      finishForm.reset({
                        qty_good: String((row.qty_in ?? row.quantity) - (row.scrap_recorded ?? 0)),
                        qty_scrap: String(row.scrap_recorded ?? 0),
                        scrap_note: "",
                        known: row.scrap_recorded ?? 0,
                      })
                      setMenuKey(null)
                      setFinishRow(row)
                    }}
                    onRelease={() =>
                      action.mutate(async () => {
                        await apiJson(`/api/order-steps/${row.step_id}/release`, {
                          method: "POST",
                          headers: authHeaders(token),
                        })
                        setMenuKey(null)
                        setMessage(`Знято з роботи: ${row.part_name}`)
                      })
                    }
                    onRepair={() =>
                      action.mutate(async () => {
                        await apiJson(`/api/order-steps/${row.step_id}/resume`, {
                          method: "POST",
                          headers: authHeaders(token),
                        })
                        setMenuKey(null)
                        setMessage(`${resumeLabel(row)}: ${row.part_name}`)
                      })
                    }
                    onStop={() => setStopping(row)}
                    onInterrupt={() => setInterrupting(row)}
                    onHot={() =>
                      action.mutate(async () => {
                        if (!row.hot && row.launched) {
                          const shifts = await hotShifts(token, row.order_id)
                          if (shifts.length > 0) {
                            setHotPreview({ row, shifts })
                            return
                          }
                        }
                        await apiJson(`/api/orders/${row.order_id}`, {
                          method: "PATCH",
                          headers,
                          body: JSON.stringify({ hot: !row.hot }),
                        })
                        setMenuKey(null)
                        setMessage(row.hot ? `Знято терміново: ${row.part_name}` : `Терміново: ${row.part_name}`)
                      })
                    }
                    onHandoff={(toId, toName) =>
                      action.mutate(async () => {
                        await apiJson(`/api/order-steps/${row.step_id}/handoff`, {
                          method: "POST",
                          headers,
                          body: JSON.stringify({ from_user_id: selectedId, to_user_id: toId }),
                        })
                        setMenuKey(null)
                        setMessage(`Передано: ${row.part_name} → ${toName}`)
                      })
                    }
                  />
                )
              })}
            </TableBody>
          </Table>
        </div>
      )}
      {stopping ? (
        <StopDialog
          target={stopping.part_name}
          busy={action.isPending}
          onStop={(reason) =>
            action.mutate(async () => {
              await apiJson(`/api/order-steps/${stopping.step_id}/stop`, {
                method: "POST",
                headers,
                body: JSON.stringify({ reason }),
              })
              setStopping(null)
              setMenuKey(null)
              setMessage(`Зупинено: ${stopping.part_name}`)
            })
          }
          onClose={() => setStopping(null)}
        />
      ) : null}
      {hotPreview ? (
        <UrgentDialog
          title="Зробити терміново?"
          text={`${hotPreview.row.part_name} піде першою в черзі. Розпочату роботу це не перериває.`}
          confirm="Терміново"
          shifts={hotPreview.shifts}
          busy={action.isPending}
          onConfirm={() =>
            action.mutate(async () => {
              await apiJson(`/api/orders/${hotPreview.row.order_id}`, {
                method: "PATCH",
                headers,
                body: JSON.stringify({ hot: true }),
              })
              setHotPreview(null)
              setMenuKey(null)
              setMessage(`Терміново: ${hotPreview.row.part_name}`)
            })
          }
          onClose={() => setHotPreview(null)}
        />
      ) : null}
      {interrupting ? (
        <UrgentDialog
          title="Перервати поточну роботу?"
          text={`${interrupting.part_name} почнеться зараз. Поточна робота зупиниться, її час збережеться, і людина повернеться до неї після термінової.`}
          confirm="Перервати зараз"
          busy={action.isPending}
          onConfirm={() =>
            action.mutate(async () => {
              await apiJson(`/api/order-steps/${interrupting.step_id}/start-now`, {
                method: "POST",
                headers: authHeaders(token),
              })
              setInterrupting(null)
              setMenuKey(null)
              setMessage(`Почато терміново: ${interrupting.part_name}`)
            })
          }
          onClose={() => setInterrupting(null)}
        />
      ) : null}
      <Dialog open={finishRow !== null} onOpenChange={(open) => !open && setFinishRow(null)}>
        <DialogContent className="operator-dialog">
          <DialogHeader>
            <DialogTitle>Зроблено</DialogTitle>
          </DialogHeader>
          <Form {...finishForm}>
            <form
              className="grid gap-4"
              onSubmit={finishForm.handleSubmit((values) => {
                if (!finishRow) return
                const good = Number(values.qty_good)
                const scrap = Number(values.qty_scrap)
                if (finishRow.qty_in == null || good + scrap !== finishRow.qty_in) {
                  toast.error("Придатні й брак разом мають дорівнювати кількості операції.")
                  return
                }
                action.mutate(async () => {
                  await apiJson(`/api/order-steps/${finishRow.step_id}/finish`, {
                    method: "POST",
                    headers,
                    body: JSON.stringify({
                      qty_good: good,
                      qty_scrap: scrap,
                      scrap_note: scrap > 0 ? values.scrap_note : "",
                    }),
                  })
                  setFinishRow(null)
                  setMessage(`Зроблено: ${finishRow.part_name}`)
                })
              })}
            >
              <p className="text-sm text-muted-foreground">
                Кількість операції: {finishRow?.qty_in ?? "—"}
              </p>
              <FormField
                control={finishForm.control}
                name="qty_good"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Придатні</FormLabel>
                    <FormControl>
                      <Input {...field} inputMode="numeric" />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
              <FormField
                control={finishForm.control}
                name="qty_scrap"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Брак</FormLabel>
                    <FormControl>
                      <Input {...field} inputMode="numeric" />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
              {Number(scrapQty) > 0 ? (
                <FormField
                  control={finishForm.control}
                  name="scrap_note"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>Причина браку</FormLabel>
                      <Select value={field.value || undefined} onValueChange={field.onChange}>
                        <FormControl>
                          <SelectTrigger aria-label="Причина браку" className="w-full">
                            <SelectValue placeholder="оберіть причину" />
                          </SelectTrigger>
                        </FormControl>
                        <SelectContent>
                          {SCRAP_REASONS.map((reason) => (
                            <SelectItem key={reason} value={reason}>
                              {reason}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                      <FormMessage />
                    </FormItem>
                  )}
                />
              ) : null}
              <DialogFooter>
                <Button type="button" variant="outline" onClick={() => setFinishRow(null)}>
                  Скасувати
                </Button>
                <Button type="submit" className="operator-finish" disabled={action.isPending}>
                  Зберегти
                </Button>
              </DialogFooter>
            </form>
          </Form>
        </DialogContent>
      </Dialog>
    </div>
  )
}

function hintDrop(
  clientX: number,
  clientY: number,
  onDropHint: (target: number, after: boolean) => void,
) {
  if (typeof document.elementFromPoint !== "function") return
  const target = document.elementFromPoint(clientX, clientY)?.closest("tr[data-step]") as HTMLElement | null
  if (!target) return
  const rect = target.getBoundingClientRect()
  onDropHint(Number(target.dataset.step), clientY > rect.top + rect.height / 2)
}

function OperatorRows({
  row,
  showHead,
  tone,
  token,
  menuOpen,
  busy,
  pending,
  moving,
  moved,
  dropHint,
  onMenu,
  onNudge,
  onDragStart,
  onDropHint,
  onDragEnd,
  onLaunch,
  onTake,
  onDone,
  onRelease,
  onRepair,
  onStop,
  onInterrupt,
  onHot,
  onHandoff,
}: {
  row: GroupedRow
  showHead: boolean
  tone: string
  token: string
  menuOpen: boolean
  busy: boolean
  pending: boolean
  moving: boolean
  moved: boolean
  dropHint: { stepId: number; after: boolean } | null
  onMenu: () => void
  onNudge: (stepId: number, direction: -1 | 1) => void
  onDragStart: () => void
  onDropHint: (target: number, after: boolean) => void
  onDragEnd: () => void
  onLaunch: () => void
  onTake: () => void
  onDone: () => void
  onRelease: () => void
  onRepair: () => void
  onStop: () => void
  onInterrupt: () => void
  onHot: () => void
  onHandoff: (id: number, name: string) => void
}) {
  const canGive = row.group !== 0 && row.step_status !== "in_progress"
  const teamNames = rowTeamNames(row)
  const teamText = compactPeople(teamNames)
  const statusText = compactStatus(row.statusText)
  const takeBlocked = busy || row.kind === "busy"
  const [receivers, setReceivers] = useState<StepCandidate[]>([])
  const [receiversReady, setReceiversReady] = useState(false)
  const [receiversLoading, setReceiversLoading] = useState(false)
  const [receiversFailed, setReceiversFailed] = useState(false)

  async function loadReceivers() {
    if (receiversReady || receiversLoading) return
    setReceiversLoading(true)
    setReceiversFailed(false)
    try {
      const people = await apiJson<StepCandidate[]>(`/api/order-steps/${row.step_id}/candidates`, {
        headers: authHeaders(token),
      })
      setReceivers(people.filter((person) => takesWork(person.absence) && person.can_assign))
      setReceiversReady(true)
    } catch (error) {
      setReceiversFailed(true)
      toast.error(error instanceof Error ? error.message : "Не вдалося завантажити виконавців.")
    } finally {
      setReceiversLoading(false)
    }
  }
  return (
    <>
      {showHead ? (
        <TableRow className="operator-group">
          <TableCell colSpan={10}>{GROUP_TITLES[row.group]}</TableCell>
        </TableRow>
      ) : null}
      <TableRow
        data-step={row.step_id}
        data-group={row.group}
        className={cn(
          "operator-row",
          row.kind === "done" ? "operator-done" : `operator-${tone}`,
          !row.launched && "operator-draft",
          row.hot && row.group !== 0 && "operator-hot",
          moving && "operator-moving",
          moved && "operator-moved",
          dropHint?.stepId === row.step_id && (dropHint.after ? "operator-drop-after" : "operator-drop-before"),
        )}
        onPointerMove={(event) => {
          hintDrop(event.clientX, event.clientY, onDropHint)
        }}
        onPointerUp={onDragEnd}
        onPointerCancel={onDragEnd}
      >
        <TableCell>
          <Button
            type="button"
            variant="ghost"
            className="operator-grip"
            data-grip={row.step_id}
            aria-label={`Перетягнути: ${row.part_name}. Стрілки вгору і вниз змінюють порядок`}
            title="Перетягнути або стрілки вгору і вниз"
            onPointerDown={(event) => {
              event.preventDefault()
              event.currentTarget.setPointerCapture(event.pointerId)
              onDragStart()
            }}
            onPointerMove={(event) => {
              hintDrop(event.clientX, event.clientY, onDropHint)
            }}
            onPointerUp={onDragEnd}
            onPointerCancel={onDragEnd}
            onKeyDown={(event) => {
              if (event.key === "ArrowUp") {
                event.preventDefault()
                onNudge(row.step_id, -1)
              }
              if (event.key === "ArrowDown") {
                event.preventDefault()
                onNudge(row.step_id, 1)
              }
            }}
          >
            ⠿
          </Button>
        </TableCell>
        <TableCell>{row.number ?? ""}</TableCell>
        <TableCell className="operator-clip" title={row.project || undefined}>
          {row.project || "—"}
        </TableCell>
        <TableCell className="operator-clip operator-part" title={row.part_name}>
          {row.part_name}
          {row.hot && row.group !== 0 ? " 🔥" : ""}
        </TableCell>
        <TableCell>{row.quantity}</TableCell>
        <TableCell>
          {row.step_no}/{row.step_count}
        </TableCell>
        <TableCell className="operator-clip" title={teamNames.join(", ")}>
          {teamText}
        </TableCell>
        <TableCell>{row.timeText}</TableCell>
        <TableCell className="operator-status" title={row.statusText}>
          {row.kind === "ready" || row.kind === "busy" ? (
            <Button
              type="button"
              size="xs"
              className="operator-take"
              disabled={takeBlocked || pending}
              title={takeBlocked ? "Спочатку завершіть операцію, яка уже в роботі." : "Передати в роботу"}
              aria-label={`Можна взяти: ${row.part_name}`}
              onClick={onTake}
            >
              {takeBlocked ? "Є робота в процесі" : "✓ Можна взяти"}
            </Button>
          ) : row.kind === "work" ? (
            <Button
              type="button"
              size="xs"
              className="operator-finish"
              disabled={pending}
              aria-label={`Зроблено: ${row.part_name}`}
              onClick={onDone}
            >
              ✓ Зроблено
            </Button>
          ) : row.kind === "break" ? (
            <Button
              type="button"
              size="xs"
              className="operator-repair"
              disabled={pending}
              aria-label={`${resumeLabel(row)}: ${row.part_name}`}
              onClick={onRepair}
            >
              {resumeLabel(row)}
            </Button>
          ) : (
            <span className="operator-clip">{statusText}</span>
          )}
        </TableCell>
        <TableCell className="operator-actions">
          <div className="operator-row-actions">
            {row.kind === "break" ? (
              <span className="operator-clip text-xs">{idleLabel(row.stop_reason ?? "breakdown")}</span>
            ) : null}
            {canGive ? (
              <Select
                disabled={pending || (receiversReady && receivers.length === 0)}
                onOpenChange={(open) => {
                  if (open) void loadReceivers()
                }}
                onValueChange={(value) => {
                  const person = receivers.find((item) => String(item.id) === value)
                  if (person) onHandoff(person.id, person.surname)
                }}
              >
                <SelectTrigger aria-label={`Передати іншому: ${row.part_name}`} size="sm">
                  <SelectValue placeholder="⇄ Передати…" />
                </SelectTrigger>
                <SelectContent>
                  {receiversLoading || (!receiversReady && !receiversFailed) ? (
                    <p className="text-muted-foreground px-2 py-1.5 text-sm">Завантаження…</p>
                  ) : receiversFailed ? (
                    <p className="text-muted-foreground px-2 py-1.5 text-sm">
                      Не вдалося завантажити. Закрийте список і відкрийте ще раз.
                    </p>
                  ) : (
                    receivers.map((person) => (
                      <SelectItem key={person.id} value={String(person.id)}>
                        {executorLabel(person)}
                      </SelectItem>
                    ))
                  )}
                </SelectContent>
              </Select>
            ) : null}
            {row.group !== 0 ? (
              <Button
                type="button"
                variant="ghost"
                className="operator-dots"
                aria-label={`Дії: ${row.part_name}`}
                aria-expanded={menuOpen}
                onClick={onMenu}
              >
                ⋮
              </Button>
            ) : null}
          </div>
        </TableCell>
      </TableRow>
      {menuOpen ? (
        <TableRow className="operator-menu">
          <TableCell colSpan={10}>
            <div className="operator-bar">
              {!row.launched ? (
                <Button type="button" variant="outline" disabled={pending} onClick={onLaunch}>
                  Запустити
                </Button>
              ) : null}
              {row.kind === "ready" || row.kind === "busy" ? (
                <Button
                  type="button"
                  variant="outline"
                  className="operator-take"
                  disabled={takeBlocked || pending}
                  title={takeBlocked ? "Спочатку завершіть операцію, яка уже в роботі." : undefined}
                  aria-label="Передати в роботу"
                  onClick={onTake}
                >
                  ▶ Передати в роботу
                </Button>
              ) : null}
              {row.kind === "work" ? (
                <>
                  <Button
                    type="button"
                    variant="outline"
                    className="operator-finish"
                    disabled={pending}
                    aria-label="Зроблено"
                    onClick={onDone}
                  >
                    ✓ Зроблено
                  </Button>
                  <Button type="button" variant="outline" disabled={pending} onClick={onStop}>
                    Зупинити
                  </Button>
                  <Button type="button" variant="outline" disabled={pending} onClick={onRelease}>
                    Зняти з роботи
                  </Button>
                </>
              ) : null}
              {row.kind === "busy" && row.hot ? (
                <Button type="button" variant="outline" disabled={pending} onClick={onInterrupt}>
                  Перервати зараз
                </Button>
              ) : null}
              {row.kind === "break" ? (
                <>
                  <Button
                    type="button"
                    variant="outline"
                    className="operator-repair"
                    disabled={pending}
                    onClick={onRepair}
                  >
                    {resumeLabel(row)}
                  </Button>
                  <Button type="button" variant="outline" disabled={pending} onClick={onRelease}>
                    Зняти з роботи
                  </Button>
                </>
              ) : null}
              {row.group !== 0 ? (
                <Button type="button" variant="outline" disabled={pending} onClick={onHot}>
                  {row.hot ? "Зняти терміново" : "Терміново"}
                </Button>
              ) : null}
            </div>
          </TableCell>
        </TableRow>
      ) : null}
    </>
  )
}
