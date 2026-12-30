import { useEffect, useMemo, useRef, useState } from "react"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { useSearchParams } from "react-router-dom"
import { Download, Play, Plus, Printer, Trash2 } from "lucide-react"
import { toast } from "sonner"

import { takesWork } from "@/absence"
import { apiJson, authHeaders } from "@/api/client"
import type { components } from "@/api/schema"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Skeleton } from "@/components/ui/skeleton"
import { Textarea } from "@/components/ui/textarea"
import { cn } from "@/lib/utils"
import { matchCatalogPart } from "@/tasks/catalog"
import { downloadCsv } from "@/tasks/csv"
import { hotShifts, useLiveOrders } from "@/tasks/live"
import { orderToPart } from "@/tasks/map"
import type { StopReason } from "@/tasks/stops"
import { draftFilled, draftsFromPaste, emptyDraft, type DraftRow } from "@/tasks/parse"
import { printRouteSheets } from "@/tasks/print"
import {
  partBroken,
  partDone,
  partInWork,
  partNoStepDone,
  partOverNorm,
  scrapReasonOf,
} from "@/tasks/time"
import type { TaskPart } from "@/tasks/types"
import type { PageProps } from "@/types"

import { PageHeading } from "./heading"
import { OrderDraftTable } from "./order-draft-table"
import type { Shift } from "./shift-list"
import { StopDialog } from "./stop-dialog"
import { TaskCard, type CardForm, type TransferCandidate } from "./task-card"
import { UrgentDialog } from "./urgent-dialog"

type Order = components["schemas"]["OrderOut"]
type OrderList = components["schemas"]["OrderListOut"]
type Part = components["schemas"]["PartOut"]
type PartList = components["schemas"]["PartListOut"]

const FILTERS = [
  { label: "Усі", match: () => true },
  { label: "Не запущені", match: (part: TaskPart) => !part.launched },
  { label: "Жодна операція не зроблена", match: (part: TaskPart) => partNoStepDone(part) },
  { label: "Терміново", match: (part: TaskPart) => part.hot },
  { label: "У роботі", match: (part: TaskPart) => partInWork(part) },
  { label: "Понад норму", match: (part: TaskPart, now: number) => partOverNorm(part, now) },
  { label: "Брак", match: (part: TaskPart) => part.scrap.length > 0 },
  { label: "Зупинені", match: (part: TaskPart) => partBroken(part) },
  { label: "Готові", match: (part: TaskPart) => part.status === "done" || partDone(part.steps) },
] as const

function partUnassigned(part: TaskPart) {
  return (
    part.status === "in_progress" &&
    part.steps.some(
      (step) =>
        step.apiStatus === "queued" ||
        ((step.apiStatus === "waiting" || step.apiStatus === "assigned") && step.assigneeId == null),
    )
  )
}

function visibleParts(
  parts: TaskPart[],
  filter: number,
  query: string,
  now: number,
  urlStatus: string | null,
  urlUnassigned: boolean,
) {
  const needle = query.trim().toLowerCase()
  const statusOk =
    urlStatus === "draft" ||
    urlStatus === "in_progress" ||
    urlStatus === "paused" ||
    urlStatus === "done" ||
    urlStatus === "cancelled"
  return parts
    .filter((part) => FILTERS[filter]?.match(part, now))
    .filter((part) => (statusOk ? part.status === urlStatus : true))
    .filter((part) => (urlUnassigned ? partUnassigned(part) : true))
    .filter((part) => {
      if (!needle) return true
      return [
        part.name,
        part.project,
        part.material,
        part.dispatchNote,
        ...part.peopleChain,
        ...part.steps.map((step) => step.worker),
      ]
        .join(" ")
        .toLowerCase()
        .includes(needle)
    })
    .sort((left, right) => Number(right.hot) - Number(left.hot))
}

async function fetchAllOrders(token: string) {
  const items: Order[] = []
  let offset = 0
  while (true) {
    const page = await apiJson<OrderList>(`/api/orders?drafts=true&limit=200&offset=${offset}`, {
      headers: authHeaders(token),
    })
    items.push(...page.items)
    offset += page.items.length
    if (!page.items.length || offset >= page.total) break
  }
  return items
}

async function fetchStepCandidates(token: string, stepId: number) {
  return apiJson<components["schemas"]["StepCandidateOut"][]>(
    `/api/order-steps/${stepId}/candidates`,
    { headers: authHeaders(token) },
  )
}

function launchFeedback(rows: Order[]) {
  const failed = rows.filter((row) => row.status === "draft")
  if (!failed.length) {
    toast.success("Запущено")
    return
  }
  const note = failed[0]?.dispatch_note || "Не вдалося розподілити виконавців."
  if (failed.length === rows.length) {
    toast.error(note)
    return
  }
  toast.error(`Запущено ${rows.length - failed.length}. Не розподілено: ${failed.length}. ${note}`)
}

async function fetchCatalog(token: string) {
  const items: Part[] = []
  let offset = 0
  while (true) {
    const page = await apiJson<PartList>(
      `/api/parts?active=true&has_route=true&limit=200&offset=${offset}`,
      { headers: authHeaders(token) },
    )
    items.push(...page.items)
    offset += page.items.length
    if (!page.items.length || offset >= page.total) break
  }
  return items
}

function personName(row: { surname: string; name: string }) {
  return [row.surname, row.name].filter(Boolean).join(" ")
}

/** Скільки після чужої зміни натискання ще вважаємо випадковим. */
const JUST_MS = 2_000

export function OrdersPage({ token, page }: PageProps) {
  const canDelete = page.routes?.includes("orders.delete") ?? false
  const queryClient = useQueryClient()
  const [searchParams] = useSearchParams()
  const urlStatus = searchParams.get("status")
  const urlUnassigned = searchParams.get("unassigned") === "true"
  const headers = authHeaders(token)
  const jsonHeaders = authHeaders(token, true)
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [filter, setFilter] = useState(0)
  const [query, setQuery] = useState("")
  const [tick, setTick] = useState(() => Date.now())
  const [adding, setAdding] = useState(false)
  const [paste, setPaste] = useState("")
  const [drafts, setDrafts] = useState<DraftRow[]>([emptyDraft()])
  const [expanded, setExpanded] = useState<Set<string>>(new Set())
  const [arming, setArming] = useState<string | null>(null)
  const [open, setOpen] = useState<{ id: string; step: number } | null>(null)
  const [forms, setForms] = useState<Record<string, CardForm>>({})
  const [stopping, setStopping] = useState<TaskPart | null>(null)
  const [interrupting, setInterrupting] = useState<TaskPart | null>(null)
  const [hotPreview, setHotPreview] = useState<{ part: TaskPart; shifts: Shift[] } | null>(null)
  const live = useLiveOrders(token).data
  const [candidates, setCandidates] = useState<Record<string, TransferCandidate[]>>({})

  const ordersQuery = useQuery({
    queryKey: ["orders", "cards"],
    // На сервері лічильник стає на перерву, тож відкрита сторінка має про це дізнатися.
    refetchInterval: 60_000,
    refetchOnWindowFocus: true,
    queryFn: () => fetchAllOrders(token),
  })
  const partsQuery = useQuery({
    queryKey: ["parts", "orders-catalog"],
    queryFn: () => fetchCatalog(token),
    enabled: adding,
  })

  const parts = useMemo(() => (ordersQuery.data ?? []).map(orderToPart), [ordersQuery.data])
  // Та сама кнопка бере операцію і закриває її. Якщо стан змінив хтось інший за мить до
  // натискання, людина хотіла взяти, а не закрити.
  const taken = useRef(new Set<number>())
  const changed = useRef(new Map<number, { status: string; at: number }>())
  useEffect(() => {
    for (const step of parts.flatMap((part) => part.steps)) {
      const seen = changed.current.get(step.id)
      if (seen?.status === step.apiStatus) continue
      if (step.apiStatus !== "in_progress") taken.current.delete(step.id)
      changed.current.set(step.id, { status: step.apiStatus, at: seen ? Date.now() : 0 })
    }
  }, [parts])
  const now = Math.max(tick, ordersQuery.dataUpdatedAt)
  const catalog = partsQuery.data ?? []
  const catalogReady = partsQuery.data !== undefined
  const rows = drafts.map((row) => {
    if (!draftFilled(row)) return { ...row, error: "", partId: 0 }
    const qty = Number(row.qty)
    const error = !row.name
      ? "немає назви"
      : !Number.isInteger(qty) || qty < 1
        ? "кількість не число"
        : ""
    if (error) return { ...row, error, partId: 0 }
    if (!catalogReady) return { ...row, error: "", partId: 0 }
    const matched = matchCatalogPart(catalog, row.name)
    return { ...row, error: matched.error, partId: matched.part?.id ?? 0 }
  })
  const validRows = rows.filter((row) => draftFilled(row) && !row.error && row.partId)
  const shown = useMemo(
    () => visibleParts(parts, filter, query, now, urlStatus, urlUnassigned),
    [parts, filter, query, now, urlStatus, urlUnassigned],
  )
  const launchCount = parts.filter((part) => selected.has(part.id) && !part.launched).length

  function applyPaste(text: string) {
    setPaste(text)
    const next = draftsFromPaste(text)
    setDrafts(next.length ? next : [emptyDraft()])
  }

  /** Операція, для якої відкрито форму. Якщо наряд уже пішов далі, чужу не чіпаємо. */
  function formStep(part: TaskPart) {
    const form = forms[part.id]
    const current = part.steps.find((step) => step.status < 2)
    if (form && "stepId" in form && current?.id === form.stepId) return current
    setForms((state) => ({ ...state, [part.id]: null }))
    toast.error("Цю операцію вже закрили. Перевірте наряд і відкрийте форму ще раз.")
    return undefined
  }

  async function refresh() {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ["orders"] }),
      queryClient.invalidateQueries({ queryKey: ["orders-load"] }),
      queryClient.invalidateQueries({ queryKey: ["scraps"] }),
      queryClient.invalidateQueries({ queryKey: ["overview"] }),
      queryClient.invalidateQueries({ queryKey: ["accounting-all"] }),
      queryClient.invalidateQueries({ queryKey: ["accounting"] }),
      queryClient.invalidateQueries({ queryKey: ["accounting-history"] }),
      queryClient.invalidateQueries({ queryKey: ["operator-queue"] }),
      queryClient.invalidateQueries({ queryKey: ["operator-executors"] }),
    ])
  }

  const createMutation = useMutation({
    mutationFn: (
      items: {
        part_id: number
        quantity: number
        project: string
        material: string
        hot: boolean
      }[],
    ) =>
      apiJson<Order[]>("/api/orders", {
        method: "POST",
        headers: jsonHeaders,
        body: JSON.stringify({ items, launch: false }),
      }),
    onSuccess: refresh,
    onError: (error: Error) => toast.error(error.message),
  })
  const launchMutation = useMutation({
    mutationFn: (ids: number[]) =>
      apiJson<Order[]>("/api/orders/launch", {
        method: "POST",
        headers: jsonHeaders,
        body: JSON.stringify({ ids }),
      }),
    onSuccess: refresh,
    onError: (error: Error) => toast.error(error.message),
  })
  const hotMutation = useMutation({
    mutationFn: ({ id, hot }: { id: number; hot: boolean }) =>
      apiJson<Order>(`/api/orders/${id}`, {
        method: "PATCH",
        headers: jsonHeaders,
        body: JSON.stringify({ hot }),
      }),
    onSuccess: refresh,
    onError: (error: Error) => toast.error(error.message),
  })
  const statusMutation = useMutation({
    mutationFn: ({ id, status }: { id: number; status: "paused" | "in_progress" | "cancelled" }) =>
      apiJson<Order>(`/api/orders/${id}`, {
        method: "PATCH",
        headers: jsonHeaders,
        body: JSON.stringify({ status }),
      }),
    onSuccess: refresh,
    onError: (error: Error) => toast.error(error.message),
  })
  const deleteMutation = useMutation({
    // Наряд із партіями видалити не можна, але решті вибраних це не заважає.
    mutationFn: async (ids: number[]) => {
      const failed = new Map<number, string>()
      for (const id of ids) {
        try {
          await apiJson<void>(`/api/orders/${id}`, { method: "DELETE", headers })
        } catch (error) {
          failed.set(id, error instanceof Error ? error.message : "Не вдалося видалити.")
        }
      }
      return failed
    },
    onSettled: refresh,
  })
  const startMutation = useMutation({
    mutationFn: (stepId: number) =>
      apiJson(`/api/order-steps/${stepId}/start`, {
        method: "POST",
        headers,
      }),
    onSuccess: refresh,
    onError: (error: Error, stepId) => {
      // Роботу міг щойно взяти інший: наступне натискання не має її закрити.
      taken.current.delete(stepId)
      changed.current.set(stepId, { status: "assigned", at: Date.now() })
      toast.error(error.message)
    },
  })
  const finishMutation = useMutation({
    mutationFn: ({
      stepId,
      qty_good,
      qty_scrap,
      scrap_note,
    }: {
      stepId: number
      qty_good: number
      qty_scrap: number
      scrap_note: string
    }) =>
      apiJson<Order>(`/api/order-steps/${stepId}/finish`, {
        method: "POST",
        headers: jsonHeaders,
        body: JSON.stringify({ qty_good, qty_scrap, scrap_note }),
      }),
    onSuccess: refresh,
    onError: (error: Error) => toast.error(error.message),
  })
  const stopMutation = useMutation({
    mutationFn: ({ stepId, reason }: { stepId: number; reason: StopReason }) =>
      apiJson<Order>(`/api/order-steps/${stepId}/stop`, {
        method: "POST",
        headers: jsonHeaders,
        body: JSON.stringify({ reason }),
      }),
    onSuccess: async () => {
      setStopping(null)
      await refresh()
    },
    onError: (error: Error) => toast.error(error.message),
  })
  const interruptMutation = useMutation({
    mutationFn: (stepId: number) =>
      apiJson<Order>(`/api/order-steps/${stepId}/start-now`, { method: "POST", headers }),
    onSuccess: async () => {
      setInterrupting(null)
      toast.success("Термінову роботу почато, попередня чекає на людину.")
      await refresh()
    },
    onError: (error: Error) => toast.error(error.message),
  })
  const repairMutation = useMutation({
    mutationFn: (stepId: number) =>
      apiJson<Order>(`/api/order-steps/${stepId}/resume`, { method: "POST", headers }),
    onSuccess: refresh,
    onError: (error: Error) => toast.error(error.message),
  })
  const correctMutation = useMutation({
    mutationFn: ({
      stepId,
      qty_good,
      qty_scrap,
      scrap_note,
    }: {
      stepId: number
      qty_good: number
      qty_scrap: number
      scrap_note: string
    }) =>
      apiJson<Order>(`/api/order-steps/${stepId}/quantities`, {
        method: "PATCH",
        headers: jsonHeaders,
        body: JSON.stringify({ qty_good, qty_scrap, scrap_note }),
      }),
    onSuccess: refresh,
    onError: (error: Error) => toast.error(error.message),
  })
  const releaseMutation = useMutation({
    mutationFn: (stepId: number) =>
      apiJson<Order>(`/api/order-steps/${stepId}/release`, {
        method: "POST",
        headers,
      }),
    onSuccess: refresh,
    onError: (error: Error) => toast.error(error.message),
  })
  const handoffMutation = useMutation({
    mutationFn: ({
      stepId,
      fromUserId,
      toUserId,
    }: {
      stepId: number
      fromUserId: number
      toUserId: number
    }) =>
      apiJson<Order>(`/api/order-steps/${stepId}/handoff`, {
        method: "POST",
        headers: jsonHeaders,
        body: JSON.stringify({ from_user_id: fromUserId, to_user_id: toUserId }),
      }),
    onSuccess: refresh,
    onError: (error: Error) => toast.error(error.message),
  })

  useEffect(() => {
    const timer = window.setInterval(() => {
      if (parts.some((part) => part.steps.some((step) => step.status === 1 && !step.broken))) {
        setTick(Date.now())
      }
    }, 15000)
    return () => window.clearInterval(timer)
  }, [parts])

  useEffect(() => {
    if (!arming) return
    const timer = window.setTimeout(() => setArming(null), 4000)
    return () => window.clearTimeout(timer)
  }, [arming])

  function chosen() {
    return selected.size ? parts.filter((part) => selected.has(part.id)) : shown
  }

  function arm(key: string) {
    setArming(key)
  }

  async function remove(ids: Set<string>) {
    const failed = await deleteMutation.mutateAsync([...ids].map(Number))
    setSelected((current) => {
      const next = new Set(current)
      ids.forEach((id) => {
        if (!failed.has(Number(id))) next.delete(id)
      })
      return next
    })
    setArming(null)
    setForms({})
    setOpen(null)
    const [reason] = failed.values()
    if (reason) toast.error(`Видалено ${ids.size - failed.size} з ${ids.size}. ${reason}`)
    else toast.success("Видалено.")
  }

  // Хто зараз робить звичайну роботу: лише її можна перервати заради термінової.
  const interruptible = new Set(
    parts
      .filter((part) => part.status === "in_progress" && !part.hot)
      .flatMap((part) => part.steps)
      .filter((step) => step.apiStatus === "in_progress" && !step.broken)
      .map((step) => step.assigneeId),
  )

  function canInterrupt(part: TaskPart) {
    const step = part.steps.find((item) => item.status < 2)
    return (
      part.hot &&
      part.status === "in_progress" &&
      step?.apiStatus === "assigned" &&
      step.assigneeId != null &&
      interruptible.has(step.assigneeId)
    )
  }

  async function toggleHot(part: TaskPart) {
    if (!part.hot && part.status === "in_progress") {
      const shifts = await hotShifts(token, part.orderId)
      if (shifts.length > 0) {
        setHotPreview({ part, shifts })
        return
      }
    }
    hotMutation.mutate({ id: part.orderId, hot: !part.hot })
  }

  async function openTransfer(part: TaskPart) {
    const current = part.steps.find((step) => step.status < 2)
    if (!current) return
    if (current.apiStatus === "in_progress") {
      toast.error("Спочатку зніміть операцію з роботи.")
      return
    }
    if (current.assigneeId == null && !current.team.length) {
      toast.error("На операції немає виконавця.")
      return
    }
    try {
      const people = await fetchStepCandidates(token, current.id)
      setCandidates((state) => ({
        ...state,
        [part.id]: people
          .filter((row) => takesWork(row.absence))
          .map((row) => ({
            id: row.id,
            name: personName(row),
            canAssign: row.can_assign,
          })),
      }))
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Не вдалося завантажити виконавців.")
      return
    }
    const fromId = current.assigneeId ?? current.team[0]?.id
    setForms((state) => ({
      ...state,
      [part.id]: {
        kind: "transfer",
        stepId: current.id,
        from: fromId != null ? String(fromId) : "",
        to: "",
      },
    }))
  }

  return (
    <div className="mx-auto flex w-full max-w-6xl min-w-0 flex-col gap-3 px-4 py-4 sm:px-6">
      <div
        data-slot="tasks-toolbar"
        className="sticky top-14 z-20 -mx-4 flex min-w-0 flex-col gap-3 border-b border-border bg-background px-4 pb-3 sm:-mx-6 sm:px-6"
      >
        <PageHeading title={page.title} />

        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            className="bg-primary text-primary-foreground hover:bg-primary/90"
            onClick={() => {
              setAdding(true)
              setDrafts((current) => (current.length ? current : [emptyDraft()]))
            }}
          >
            <Plus aria-hidden="true" />
            Додати деталі
          </Button>
          <Button
            type="button"
            className="bg-primary text-primary-foreground hover:bg-primary/90"
            disabled={!launchCount || launchMutation.isPending}
            onClick={() => {
              const ids = parts
                .filter((part) => selected.has(part.id) && !part.launched)
                .map((part) => part.orderId)
              void launchMutation.mutateAsync(ids).then((rows) => {
                setSelected(new Set())
                launchFeedback(rows)
              })
            }}
          >
            <Play aria-hidden="true" />
            Запустити{launchCount ? ` (${launchCount})` : ""}
          </Button>
          <Button
            type="button"
            variant="outline"
            onClick={() => {
              const list = chosen()
              if (!list.length) {
                toast.error("Немає що друкувати")
                return
              }
              printRouteSheets(list)
            }}
          >
            <Printer aria-hidden="true" />
            Друк{selected.size ? ` (${selected.size})` : ""}
          </Button>
          <Button
            type="button"
            variant="outline"
            onClick={() => {
              const list = chosen()
              if (!list.length) {
                toast.error("Немає що експортувати")
                return
              }
              downloadCsv(list)
              toast.success("CSV скачано")
            }}
          >
            <Download aria-hidden="true" />
            CSV
          </Button>
          {canDelete ? (
            <Button
              type="button"
              variant="outline"
              disabled={!selected.size}
              onClick={() => {
                if (arming === "bulk") void remove(new Set(selected))
                else arm("bulk")
              }}
            >
              <Trash2 aria-hidden="true" />
              {arming === "bulk" && selected.size
                ? `Точно видалити ${selected.size}?`
                : `Видалити${selected.size ? ` (${selected.size})` : ""}`}
            </Button>
          ) : null}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {FILTERS.map((item, index) => (
            <Button
              key={item.label}
              type="button"
              size="sm"
              variant="outline"
              className={cn(
                filter === index &&
                  "border-foreground bg-state-wait font-semibold text-state-wait-fg",
              )}
              onClick={() => setFilter(index)}
            >
              {item.label} {parts.filter((part) => item.match(part, now)).length}
            </Button>
          ))}
          <Input
            type="search"
            className="max-w-xs"
            placeholder="Пошук: назва, проєкт, виконавець"
            aria-label="Пошук"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Label className="font-normal">
            <Checkbox
              checked={shown.length > 0 && shown.every((part) => selected.has(part.id))}
              onCheckedChange={(value) => {
                setSelected((current) => {
                  const next = new Set(current)
                  shown.forEach((part) => {
                    if (value === true) next.add(part.id)
                    else next.delete(part.id)
                  })
                  return next
                })
              }}
            />
            вибрати всі видимі
          </Label>
        </div>
      </div>

      {adding ? (
        <div className="bg-card max-w-full min-w-0 rounded-md border p-3">
          <p>
            <b>Вставте рядки з Excel</b> — назва, кількість, проєкт. Нижче з’явиться таблиця, у
            ній можна правити будь-яку клітинку. Цеховий підпис на кшталт{" "}
            <span className="font-mono">FST1-10-04_Труба {"{X}"}</span> зіставляється з кодом у
            довіднику. Маршрут береться з довідника.
          </p>
          <Textarea
            className="mt-2 min-h-28 font-mono"
            aria-label="Рядки з Excel"
            placeholder={"FST1-10-04_Труба {X}\t1\t2026 FST1- НРК Терміт"}
            value={paste}
            onChange={(event) => applyPaste(event.target.value)}
          />
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <Button
              type="button"
              variant="outline"
              onClick={() =>
                applyPaste(
                  "Втулка В-10; 12; 2026 451R; ст 45\nКільце К-22; 4; 2026 451R; ст 40Х; так",
                )
              }
            >
              Приклад
            </Button>
            <Button
              type="button"
              variant="outline"
              onClick={() => setDrafts((current) => [...current, emptyDraft()])}
            >
              Додати рядок
            </Button>
          </div>
          {partsQuery.isLoadingError ? (
            <p className="text-muted-foreground mt-2">
              {partsQuery.error.message || "Не вдалося завантажити довідник деталей."}
            </p>
          ) : (
            <OrderDraftTable
              rows={rows}
              loading={partsQuery.isLoading}
              onChange={setDrafts}
              onPasteRows={(text, rowIndex) => {
                const pasted = draftsFromPaste(text)
                if (!pasted.length) return
                setDrafts((current) => {
                  const next = [...current]
                  next.splice(rowIndex, 1, ...pasted)
                  return next.length ? next : [emptyDraft()]
                })
              }}
            />
          )}
          <div className="mt-2 flex flex-wrap gap-2">
            <Button
              type="button"
              className="bg-primary text-primary-foreground hover:bg-primary/90"
              disabled={!validRows.length || createMutation.isPending}
              onClick={() => {
                void createMutation
                  .mutateAsync(
                    validRows.map((row) => ({
                      part_id: row.partId,
                      quantity: Number(row.qty),
                      project: row.project,
                      material: row.material,
                      hot: row.hot,
                    })),
                  )
                  .then((created) => {
                    setSelected(new Set(created.map((order) => String(order.id))))
                    const leftover = drafts.filter((_, index) => rows[index]?.error)
                    setDrafts(leftover.length ? leftover : [emptyDraft()])
                    setPaste("")
                    if (!leftover.length) setAdding(false)
                    setFilter(0)
                    setQuery("")
                    toast.success(
                      `Додано ${created.length}. Вони вибрані — натисніть «Запустити».`,
                    )
                  })
              }}
            >
              {validRows.length ? `Додати ${validRows.length} дет.` : "Додати"}
            </Button>
            <Button type="button" variant="outline" onClick={() => setAdding(false)}>
              Закрити
            </Button>
          </div>
        </div>
      ) : null}

      <div className="grid min-w-0 gap-1">
        {ordersQuery.isLoading ? (
          <Skeleton className="h-24 w-full" />
        ) : ordersQuery.isLoadingError ? (
          <p className="text-muted-foreground">
            {ordersQuery.error.message || "Не вдалося завантажити завдання."}
          </p>
        ) : shown.length ? (
          shown.map((part) => (
            <TaskCard
              key={part.id}
              part={part}
              now={now}
              selected={selected.has(part.id)}
              expanded={expanded.has(part.id)}
              arming={arming === part.id}
              armingCancel={arming === `cancel:${part.id}`}
              openStep={open?.id === part.id ? open.step : null}
              form={forms[part.id] ?? null}
              candidates={candidates[part.id] ?? []}
              onSelect={(checked) => {
                setSelected((current) => {
                  const next = new Set(current)
                  if (checked) next.add(part.id)
                  else next.delete(part.id)
                  return next
                })
              }}
              live={live?.get(part.orderId)}
              token={token}
              canInterrupt={canInterrupt(part)}
              onInterrupt={() => setInterrupting(part)}
              onToggleHot={() => void toggleHot(part)}
              onLaunch={() =>
                void launchMutation
                  .mutateAsync([part.orderId])
                  .then((rows) => launchFeedback(rows))
              }
              onScrap={() => {
                const current = part.steps.find((step) => step.status < 2)
                if (!current) return
                setForms((state) => ({
                  ...state,
                  [part.id]: { kind: "scrap", stepId: current.id, qtyScrap: 1, why: "Розмір" },
                }))
              }}
              onStop={() => setStopping(part)}
              onRelease={() => {
                const current = part.steps.find((step) => step.apiStatus === "in_progress")
                if (current) {
                  void releaseMutation
                    .mutateAsync(current.id)
                    .then(() => toast.success("Знято з роботи"))
                }
              }}
              onTransfer={() => {
                void openTransfer(part).catch((error: Error) => toast.error(error.message))
              }}
              onPause={() =>
                void statusMutation
                  .mutateAsync({ id: part.orderId, status: "paused" })
                  .then(() => toast.success("Призупинено"))
              }
              onResume={() =>
                void statusMutation
                  .mutateAsync({ id: part.orderId, status: "in_progress" })
                  .then(() => toast.success("Відновлено"))
              }
              onCancel={() => {
                if (arming === `cancel:${part.id}`) {
                  void statusMutation
                    .mutateAsync({ id: part.orderId, status: "cancelled" })
                    .then(() => {
                      setArming(null)
                      toast.success("Скасовано")
                    })
                } else arm(`cancel:${part.id}`)
              }}
              onDelete={
                canDelete
                  ? () => {
                      if (arming === part.id) void remove(new Set([part.id]))
                      else arm(part.id)
                    }
                  : undefined
              }
              onStep={(index) => {
                const currentIndex = part.steps.findIndex((step) => step.status < 2)
                if (!part.launched) {
                  toast.error("Незапущену деталь не можна взяти в роботу.")
                  setOpen({ id: part.id, step: index })
                  return
                }
                if (part.status !== "in_progress") {
                  setOpen((currentOpen) =>
                    currentOpen?.id === part.id && currentOpen.step === index
                      ? null
                      : { id: part.id, step: index },
                  )
                  return
                }
                if (index === currentIndex) {
                  const step = part.steps[index]
                  if (!step) return
                  if (step.broken) {
                    repairMutation.mutate(step.id)
                    return
                  }
                  if (step.apiStatus === "assigned") {
                    if (step.assigneeId == null) {
                      toast.error("Немає виконавця на цю операцію.")
                      return
                    }
                    taken.current.add(step.id)
                    startMutation.mutate(step.id)
                    return
                  }
                  if (step.apiStatus === "in_progress") {
                    const seen = changed.current.get(step.id)
                    if (seen && !taken.current.has(step.id) && Date.now() - seen.at < JUST_MS) {
                      toast.error("Операцію щойно взяли в роботу. Натисніть ще раз, щоб закрити її.")
                      changed.current.delete(step.id)
                      return
                    }
                    const qtyIn = step.qtyIn ?? part.qtyCurrent
                    const known = step.scrapRecorded ?? 0
                    void finishMutation.mutateAsync({
                      stepId: step.id,
                      qty_good: qtyIn - known,
                      qty_scrap: known,
                      scrap_note: "",
                    })
                    return
                  }
                  if (step.apiStatus === "queued") {
                    toast.error("Немає виконавця на цю операцію.")
                    return
                  }
                }
                setOpen((currentOpen) =>
                  currentOpen?.id === part.id && currentOpen.step === index
                    ? null
                    : { id: part.id, step: index },
                )
              }}
              onToggleWide={() => {
                setExpanded((current) => {
                  const next = new Set(current)
                  if (next.has(part.id)) next.delete(part.id)
                  else next.add(part.id)
                  return next
                })
              }}
              onCorrect={(index) => {
                const step = part.steps[index]
                if (!step) return
                setForms((state) => ({
                  ...state,
                  [part.id]: {
                    kind: "correct",
                    stepIndex: index,
                    qtyScrap: step.qtyScrap ?? 0,
                    // Кілька причин в одну не зводимо: хай людина обере сама.
                    why:
                      step.qtyScrap && !step.scrapNote.includes(", ")
                        ? scrapReasonOf(step.scrapNote)
                        : "",
                  },
                }))
              }}
              onCorrectSave={(values) => {
                const form = forms[part.id]
                if (form?.kind !== "correct") return
                const step = part.steps[form.stepIndex]
                if (!step) return
                const qtyScrap = Number(values.qty_scrap)
                const qtyIn = step.qtyIn ?? part.qtyCurrent
                if (qtyScrap < 0 || qtyScrap > qtyIn) {
                  toast.error("Вкажіть кількість браку в межах кількості операції.")
                  return
                }
                if (qtyScrap > (step.qtyScrap ?? 0) && !values.why) {
                  toast.error("Вкажіть причину браку.")
                  return
                }
                void correctMutation
                  .mutateAsync({
                    stepId: step.id,
                    qty_good: qtyIn - qtyScrap,
                    qty_scrap: qtyScrap,
                    scrap_note: qtyScrap > 0 ? values.why : "",
                  })
                  .then(() => setForms((state) => ({ ...state, [part.id]: null })))
              }}
              onScrapSave={(values) => {
                const current = formStep(part)
                if (!current) return
                // Виконавець міг уже записати частину браку.
                const known = current.scrapRecorded ?? 0
                const added = Number(values.qty_scrap)
                const qtyScrap = known + added
                const qtyIn = current.qtyIn ?? part.qtyCurrent
                if (added < 1 || qtyScrap > qtyIn) {
                  toast.error("Вкажіть кількість браку в межах кількості операції.")
                  return
                }
                void finishMutation
                  .mutateAsync({
                    stepId: current.id,
                    qty_good: qtyIn - qtyScrap,
                    qty_scrap: qtyScrap,
                    scrap_note: values.why,
                  })
                  .then(() => setForms((state) => ({ ...state, [part.id]: null })))
              }}
              onTransferSave={(from, to) => {
                const current = formStep(part)
                if (!current) return
                void handoffMutation
                  .mutateAsync({
                    stepId: current.id,
                    fromUserId: Number(from),
                    toUserId: Number(to),
                  })
                  .then(() => {
                    setForms((state) => ({ ...state, [part.id]: null }))
                    toast.success("Передано. Новий виконавець має натиснути «взяти».")
                  })
              }}
              onCloseForm={() => setForms((state) => ({ ...state, [part.id]: null }))}
            />
          ))
        ) : (
          <p className="text-muted-foreground">
            Тут порожньо. Натисніть «Додати деталі» або змініть фільтр.
          </p>
        )}
      </div>
      {stopping ? (
        <StopDialog
          target={stopping.name}
          busy={stopMutation.isPending}
          onStop={(reason) => {
            const step = stopping.steps.find((item) => item.status === 1)
            if (step) stopMutation.mutate({ stepId: step.id, reason })
          }}
          onClose={() => setStopping(null)}
        />
      ) : null}
      {hotPreview ? (
        <UrgentDialog
          title="Зробити терміново?"
          text={`${hotPreview.part.name} піде першою в черзі. Розпочату роботу це не перериває.`}
          confirm="Терміново"
          shifts={hotPreview.shifts}
          busy={hotMutation.isPending}
          onConfirm={() => {
            hotMutation.mutate({ id: hotPreview.part.orderId, hot: true })
            setHotPreview(null)
          }}
          onClose={() => setHotPreview(null)}
        />
      ) : null}
      {interrupting ? (
        <UrgentDialog
          title="Перервати поточну роботу?"
          text={`${interrupting.name} почнеться зараз. Поточна робота цієї людини зупиниться, її час збережеться, і вона повернеться до неї після термінової.`}
          confirm="Перервати зараз"
          busy={interruptMutation.isPending}
          onConfirm={() => {
            const step = interrupting.steps.find((item) => item.status < 2)
            if (step) interruptMutation.mutate(step.id)
          }}
          onClose={() => setInterrupting(null)}
        />
      ) : null}
    </div>
  )
}
