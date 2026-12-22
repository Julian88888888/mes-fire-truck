import { useMemo, useState } from "react"
import { zodResolver } from "@hookform/resolvers/zod"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { type ColumnDef } from "@tanstack/react-table"
import { useFieldArray, useForm } from "react-hook-form"
import { useSearchParams } from "react-router-dom"
import { toast } from "sonner"
import { z } from "zod"

import { apiJson, authHeaders } from "@/api/client"
import type { components } from "@/api/schema"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { DataTable } from "@/components/ui/data-table"
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogDescription,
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
  Pagination,
  PaginationContent,
  PaginationItem,
  PaginationNext,
  PaginationPrevious,
} from "@/components/ui/pagination"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet"
import { Skeleton } from "@/components/ui/skeleton"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import type { PageProps } from "@/types"

import { PageHeading } from "./heading"
import { ChainLegend, OrderChain, stepStatusLabel } from "./order-chain"
import { parseOrderPaste } from "./order-paste"
import { formatOrderSpan, formatWhen, formatWorkMinutes, workPace } from "./order-time"

type Order = components["schemas"]["OrderOut"]
type OrderList = components["schemas"]["OrderListOut"]
type OrderStep = components["schemas"]["OrderStepOut"]
type LoadRow = components["schemas"]["ExecutorLoadOut"]
type Candidate = components["schemas"]["StepCandidateOut"]
type Part = components["schemas"]["PartOut"]
type PartList = components["schemas"]["PartListOut"]
type Assignment = components["schemas"]["AssignmentOut"]

const PAGE_SIZE = 50
const BUSY_LIMIT = 200

function statusFromSearch(value: string | null) {
  return value === "in_progress" || value === "paused" || value === "done" || value === "cancelled"
    ? value
    : "all"
}

async function fetchBusyAssignees(token: string) {
  const ids = new Set<number>()
  let offset = 0
  while (true) {
    const page = await apiJson<OrderList>(
      `/api/orders?status=in_progress&limit=${BUSY_LIMIT}&offset=${offset}`,
      { headers: authHeaders(token) },
    )
    for (const order of page.items) {
      if (order.status !== "in_progress") continue
      for (const step of order.steps) {
        if (step.status === "in_progress" && step.assignee_id != null) {
          ids.add(step.assignee_id)
        }
      }
    }
    offset += page.items.length
    if (page.items.length === 0 || offset >= page.total) break
  }
  return [...ids]
}

const orderStatusLabel = {
  in_progress: "У роботі",
  paused: "Призупинено",
  done: "Закрито",
  cancelled: "Скасовано",
} as const

const absenceLabel = {
  none: "На роботі",
  vacation: "Відпустка",
  sick: "Лікарняний",
} as const

const launchSchema = z.object({
  items: z
    .array(
      z.object({
        part_id: z.string().min(1, "Оберіть деталь."),
        quantity: z
          .string()
          .trim()
          .min(1, "Вкажіть кількість.")
          .refine((value) => /^\d+$/.test(value) && Number(value) > 0, "Вкажіть кількість."),
      }),
    )
    .min(1, "Додайте хоча б одне завдання."),
})

const finishSchema = z.object({
  qty_good: z.string().trim().refine((value) => /^\d+$/.test(value), "Вкажіть кількість."),
  qty_scrap: z.string().trim().refine((value) => /^\d+$/.test(value), "Вкажіть кількість."),
  scrap_note: z.string(),
})

type LaunchValues = z.infer<typeof launchSchema>
type FinishValues = z.infer<typeof finishSchema>

function formatMinutes(value: string | number | null | undefined) {
  if (value == null || value === "") return "—"
  const text = String(value)
  if (!text.includes(".")) return text
  return text.replace(/\.?0+$/, "") || "0"
}

function personName(row: { surname: string; name: string }) {
  return [row.surname, row.name].filter(Boolean).join(" ")
}

function mergeParts(left: Part[], right: Part[]) {
  const byId = new Map<number, Part>()
  for (const part of [...left, ...right]) byId.set(part.id, part)
  return [...byId.values()]
}

function invalidateOrders(queryClient: ReturnType<typeof useQueryClient>) {
  return Promise.all([
    queryClient.invalidateQueries({ queryKey: ["orders"] }),
    queryClient.invalidateQueries({ queryKey: ["order"] }),
    queryClient.invalidateQueries({ queryKey: ["orders-load"] }),
    queryClient.invalidateQueries({ queryKey: ["order-step-candidates"] }),
    queryClient.invalidateQueries({ queryKey: ["overview"] }),
  ])
}

export function OrdersPage({ token, page }: PageProps) {
  const queryClient = useQueryClient()
  const [searchParams] = useSearchParams()
  const unassignedFromUrl = searchParams.get("unassigned") === "true"
  const statusFromUrl = statusFromSearch(searchParams.get("status"))
  const [tab, setTab] = useState(unassignedFromUrl ? "queue" : "orders")
  const [statusFilter, setStatusFilter] = useState(statusFromUrl)
  const [query, setQuery] = useState("")
  const [pageIndex, setPageIndex] = useState(0)
  const [selectedId, setSelectedId] = useState<number | null>(null)
  const [launchOpen, setLaunchOpen] = useState(false)
  const [partQuery, setPartQuery] = useState("")
  const [paste, setPaste] = useState("")
  const [pasteNote, setPasteNote] = useState("")
  const [pasteBusy, setPasteBusy] = useState(false)
  const [pickedParts, setPickedParts] = useState<Part[]>([])
  const [finishStep, setFinishStep] = useState<OrderStep | null>(null)
  const [correctStep, setCorrectStep] = useState<OrderStep | null>(null)
  const [assignStep, setAssignStep] = useState<OrderStep | null>(null)
  const [removing, setRemoving] = useState<Order | null>(null)
  const [person, setPerson] = useState<{ id: number; name: string } | null>(null)
  const [urlFilterSeen, setUrlFilterSeen] = useState(`${unassignedFromUrl}:${statusFromUrl}`)
  const urlFilterKey = `${unassignedFromUrl}:${statusFromUrl}`
  if (urlFilterKey !== urlFilterSeen) {
    setUrlFilterSeen(urlFilterKey)
    setTab(unassignedFromUrl ? "queue" : "orders")
    setStatusFilter(statusFromUrl)
    setPageIndex(0)
  }

  const ordersQuery = useQuery({
    queryKey: ["orders", statusFilter, query, pageIndex, tab],
    queryFn: () => {
      const params = new URLSearchParams({
        status: tab === "queue" ? "in_progress" : statusFilter,
        q: query,
        limit: String(PAGE_SIZE),
        offset: String(pageIndex * PAGE_SIZE),
      })
      if (tab === "queue") params.set("unassigned", "true")
      return apiJson<OrderList>(`/api/orders?${params}`, { headers: authHeaders(token) })
    },
  })

  const inProgressQuery = useQuery({
    queryKey: ["orders", "stats", "in_progress"],
    queryFn: () =>
      apiJson<OrderList>("/api/orders?status=in_progress&limit=1", { headers: authHeaders(token) }),
  })
  const unassignedQuery = useQuery({
    queryKey: ["orders", "stats", "unassigned"],
    queryFn: () =>
      apiJson<OrderList>("/api/orders?unassigned=true&limit=1", { headers: authHeaders(token) }),
  })
  const loadQuery = useQuery({
    queryKey: ["orders-load"],
    queryFn: () => apiJson<LoadRow[]>("/api/orders/load", { headers: authHeaders(token) }),
  })
  const busyQuery = useQuery({
    queryKey: ["orders", "busy"],
    queryFn: () => fetchBusyAssignees(token),
  })
  const detailQuery = useQuery({
    queryKey: ["order", selectedId],
    enabled: selectedId !== null,
    queryFn: () => apiJson<Order>(`/api/orders/${selectedId}`, { headers: authHeaders(token) }),
  })
  const partsQuery = useQuery({
    queryKey: ["parts", "launch", partQuery],
    enabled: launchOpen,
    queryFn: () => {
      const params = new URLSearchParams({
        active: "true",
        has_route: "true",
        q: partQuery,
        limit: "50",
        offset: "0",
      })
      return apiJson<PartList>(`/api/parts?${params}`, { headers: authHeaders(token) })
    },
  })
  const candidatesQuery = useQuery({
    queryKey: ["order-step-candidates", assignStep?.id],
    enabled: assignStep !== null,
    queryFn: () =>
      apiJson<Candidate[]>(`/api/order-steps/${assignStep?.id}/candidates`, {
        headers: authHeaders(token),
      }),
  })
  const personOperationsQuery = useQuery({
    queryKey: ["user-operations", person?.id],
    enabled: person !== null,
    queryFn: () =>
      apiJson<Assignment[]>(`/api/users/${person?.id}/operations`, {
        headers: authHeaders(token),
      }),
  })

  const launchForm = useForm<LaunchValues>({
    resolver: zodResolver(launchSchema),
    defaultValues: { items: [{ part_id: "", quantity: "1" }] },
  })
  const launchItems = useFieldArray({ control: launchForm.control, name: "items" })
  const finishForm = useForm<FinishValues>({
    resolver: zodResolver(finishSchema),
    defaultValues: { qty_good: "0", qty_scrap: "0", scrap_note: "" },
  })

  const launchMutation = useMutation({
    mutationFn: (values: LaunchValues) =>
      apiJson<Order[]>("/api/orders", {
        method: "POST",
        headers: authHeaders(token, true),
        body: JSON.stringify({
          items: values.items.map((item) => ({
            part_id: Number(item.part_id),
            quantity: Number(item.quantity),
          })),
        }),
      }),
    onSuccess: async (created) => {
      toast.success(created.length === 1 ? `Запущено ${created[0].number}` : `Запущено завдань: ${created.length}`)
      setLaunchOpen(false)
      launchForm.reset({ items: [{ part_id: "", quantity: "1" }] })
      await invalidateOrders(queryClient)
    },
    onError: (error: Error) => toast.error(error.message),
  })

  const statusMutation = useMutation({
    mutationFn: (status: "in_progress" | "paused" | "cancelled") =>
      apiJson<Order>(`/api/orders/${selectedId}`, {
        method: "PATCH",
        headers: authHeaders(token, true),
        body: JSON.stringify({ status }),
      }),
    onSuccess: async (order) => {
      toast.success(`${order.number}: ${orderStatusLabel[order.status]}`)
      await invalidateOrders(queryClient)
    },
    onError: (error: Error) => toast.error(error.message),
  })

  const startMutation = useMutation({
    mutationFn: (stepId: number) =>
      apiJson<OrderStep>(`/api/order-steps/${stepId}/start`, {
        method: "POST",
        headers: authHeaders(token),
      }),
    onSuccess: async () => {
      toast.success("Крок узято в роботу")
      await invalidateOrders(queryClient)
    },
    onError: (error: Error) => toast.error(error.message),
  })

  const finishMutation = useMutation({
    mutationFn: ({ stepId, values }: { stepId: number; values: FinishValues }) =>
      apiJson<Order>(`/api/order-steps/${stepId}/finish`, {
        method: "POST",
        headers: authHeaders(token, true),
        body: JSON.stringify({
          qty_good: Number(values.qty_good),
          qty_scrap: Number(values.qty_scrap),
          scrap_note: values.scrap_note,
        }),
      }),
    onSuccess: async () => {
      toast.success("Крок закрито")
      setFinishStep(null)
      await invalidateOrders(queryClient)
    },
    onError: (error: Error) => toast.error(error.message),
  })

  const correctMutation = useMutation({
    mutationFn: ({ stepId, values }: { stepId: number; values: FinishValues }) =>
      apiJson<Order>(`/api/order-steps/${stepId}/quantities`, {
        method: "PATCH",
        headers: authHeaders(token, true),
        body: JSON.stringify({
          qty_good: Number(values.qty_good),
          qty_scrap: Number(values.qty_scrap),
          scrap_note: values.scrap_note,
        }),
      }),
    onSuccess: async () => {
      toast.success("Кількості виправлено")
      setCorrectStep(null)
      await invalidateOrders(queryClient)
    },
    onError: (error: Error) => toast.error(error.message),
  })

  const deleteMutation = useMutation({
    mutationFn: (orderId: number) =>
      apiJson<void>(`/api/orders/${orderId}`, {
        method: "DELETE",
        headers: authHeaders(token),
      }),
    onSuccess: async () => {
      toast.success("Завдання видалено")
      setRemoving(null)
      setSelectedId(null)
      await invalidateOrders(queryClient)
      const listKey = ["orders", statusFilter, query, pageIndex, tab] as const
      await queryClient.refetchQueries({ queryKey: listKey, exact: true })
      const data = queryClient.getQueryData<OrderList>(listKey)
      if (!data) return
      const nextCount = Math.max(1, Math.ceil(data.total / PAGE_SIZE))
      setPageIndex((current) => (current >= nextCount ? nextCount - 1 : current))
    },
    onError: (error: Error) => toast.error(error.message),
  })

  const assignMutation = useMutation({
    mutationFn: ({ stepId, userId }: { stepId: number; userId: number }) =>
      apiJson<Order>(`/api/order-steps/${stepId}/assign`, {
        method: "POST",
        headers: authHeaders(token, true),
        body: JSON.stringify({ user_id: userId }),
      }),
    onSuccess: async () => {
      toast.success("Крок передано")
      setAssignStep(null)
      await invalidateOrders(queryClient)
    },
    onError: (error: Error) => toast.error(error.message),
  })

  const rows = ordersQuery.data?.items ?? []
  const busyAssignees = new Set(busyQuery.data ?? [])
  const occupancyReady = busyQuery.isSuccess
  const total = ordersQuery.data?.total ?? 0
  const pageCount = Math.max(1, Math.ceil(total / PAGE_SIZE))
  const loadRows = loadQuery.data ?? []
  const freePeople = loadRows.filter(
    (row) => row.absence === "none" && Number(row.open_minutes) === 0,
  ).length
  const capacity = loadRows[0]?.capacity_minutes ?? 960
  const selected = detailQuery.data
  const parts = mergeParts(pickedParts, partsQuery.data?.items ?? [])

  const orderColumns = useMemo<ColumnDef<Order>[]>(
    () => [
      { accessorKey: "number", header: "Завдання" },
      {
        id: "part",
        header: "Деталь",
        cell: ({ row }) => `${row.original.part_code} · ${row.original.part_name}`,
      },
      { accessorKey: "quantity", header: "К-сть" },
      {
        id: "step",
        header: "Поточний крок",
        cell: ({ row }) =>
          row.original.current_step_no
            ? `${row.original.current_step_no} · ${row.original.current_operation ?? ""}`
            : "—",
      },
      {
        id: "assignee",
        header: "Виконавець",
        cell: ({ row }) => row.original.current_assignee ?? "—",
      },
      {
        id: "status",
        header: "Стан",
        cell: ({ row }) => {
          const order = row.original
          if (order.status === "in_progress" && !order.current_assignee && order.current_step_no) {
            return <Badge variant="destructive">Немає виконавця</Badge>
          }
          return <Badge variant="secondary">{orderStatusLabel[order.status]}</Badge>
        },
      },
    ],
    [],
  )

  const loadColumns = useMemo<ColumnDef<LoadRow>[]>(
    () => [
      {
        id: "person",
        header: "Виконавець",
        cell: ({ row }) => personName(row.original),
      },
      { accessorKey: "employee_code", header: "Код" },
      {
        id: "absence",
        header: "Відсутність",
        cell: ({ row }) => absenceLabel[row.original.absence],
      },
      {
        id: "load",
        header: "Хвилини",
        cell: ({ row }) => {
          const minutes = Number(row.original.open_minutes)
          const over = minutes > row.original.capacity_minutes
          return (
            <span className={over ? "text-destructive" : undefined}>
              {formatMinutes(row.original.open_minutes)} / {row.original.capacity_minutes}
              {over ? " · понад ліміт" : ""}
            </span>
          )
        },
      },
      { accessorKey: "open_steps", header: "Кроки" },
    ],
    [],
  )

  async function findPart(code: string) {
    const params = new URLSearchParams({
      active: "all",
      has_route: "all",
      q: code,
      limit: "50",
      offset: "0",
    })
    const list = await apiJson<PartList>(`/api/parts?${params}`, { headers: authHeaders(token) })
    return (
      list.items.find((part) => part.code === code) ??
      list.items.find((part) => part.code.toLocaleLowerCase("uk") === code.toLocaleLowerCase("uk")) ??
      null
    )
  }

  async function addFromList() {
    const parsed = parseOrderPaste(paste)
    if (parsed.items.length === 0) {
      setPasteNote(
        parsed.errors.length > 0
          ? `Не розібрано: ${parsed.errors.join("; ")}.`
          : "Вставте список деталей і кількостей.",
      )
      return
    }
    setPasteBusy(true)
    try {
      const found: Array<{ part: Part; quantity: number }> = []
      const missing: string[] = []
      const blocked: string[] = []
      for (const item of parsed.items) {
        const part = await findPart(item.code)
        if (!part) {
          missing.push(item.code)
          continue
        }
        if (!part.is_active) {
          blocked.push(`${item.code}: деталь вимкнено`)
          continue
        }
        if (part.route_step_count === 0) {
          blocked.push(`${item.code}: немає маршруту`)
          continue
        }
        found.push({ part, quantity: item.quantity })
      }
      if (found.length > 0) {
        setPickedParts(found.map((row) => row.part))
        launchForm.reset({
          items: found.map((row) => ({
            part_id: String(row.part.id),
            quantity: String(row.quantity),
          })),
        })
        setPaste("")
      }
      const notes = [`Додано ${found.length}.`]
      if (parsed.errors.length > 0) notes.push(`Не розібрано: ${parsed.errors.join("; ")}.`)
      if (missing.length > 0) notes.push(`Не знайдено: ${missing.join(", ")}.`)
      if (blocked.length > 0) notes.push(blocked.join("; ") + ".")
      setPasteNote(notes.join(" "))
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Не вдалося знайти деталі.")
    } finally {
      setPasteBusy(false)
    }
  }

  function openFinish(step: OrderStep, mode: "finish" | "correct") {
    finishForm.reset({
      qty_good: String(step.qty_good ?? step.qty_in ?? 0),
      qty_scrap: String(step.qty_scrap ?? 0),
      scrap_note: step.scrap_note ?? "",
    })
    if (mode === "finish") setFinishStep(step)
    else setCorrectStep(step)
  }

  function submitQuantities(step: OrderStep, values: FinishValues, mode: "finish" | "correct") {
    const good = Number(values.qty_good)
    const scrap = Number(values.qty_scrap)
    if (step.qty_in == null || good + scrap !== step.qty_in) {
      toast.error("Придатні й брак разом мають дорівнювати кількості кроку.")
      return
    }
    if (mode === "finish") finishMutation.mutate({ stepId: step.id, values })
    else correctMutation.mutate({ stepId: step.id, values })
  }

  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-8 px-6 py-10">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <PageHeading title={page.title} />
        <Button type="button" onClick={() => setLaunchOpen(true)}>
          Запустити партію
        </Button>
      </div>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Card>
          <CardHeader>
            <CardTitle className="text-sm font-medium text-muted-foreground">У роботі</CardTitle>
          </CardHeader>
          <CardContent className="text-2xl font-medium">{inProgressQuery.data?.total ?? "—"}</CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle className="text-sm font-medium text-muted-foreground">Без виконавця</CardTitle>
          </CardHeader>
          <CardContent className="text-2xl font-medium">{unassignedQuery.data?.total ?? "—"}</CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle className="text-sm font-medium text-muted-foreground">Вільних людей</CardTitle>
          </CardHeader>
          <CardContent className="text-2xl font-medium">{loadQuery.isSuccess ? freePeople : "—"}</CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle className="text-sm font-medium text-muted-foreground">Ліміт людини</CardTitle>
          </CardHeader>
          <CardContent className="text-2xl font-medium">{capacity} хв</CardContent>
        </Card>
      </div>

      <Tabs
        value={tab}
        onValueChange={(value) => {
          setTab(value)
          setPageIndex(0)
        }}
      >
        <TabsList>
          <TabsTrigger value="orders">Завдання</TabsTrigger>
          <TabsTrigger value="load">Завантаженість</TabsTrigger>
          <TabsTrigger value="queue">Черга</TabsTrigger>
        </TabsList>
        <TabsContent value="orders" className="grid gap-4">
          <ChainLegend />
          {busyQuery.isError ? (
            <p className="text-sm text-destructive">Не вдалося перевірити зайнятість.</p>
          ) : null}
          <div className="flex flex-wrap items-center gap-3">
            <Input
              className="max-w-xs"
              placeholder="Код завдання або деталь"
              value={query}
              onChange={(event) => {
                setQuery(event.target.value)
                setPageIndex(0)
              }}
              aria-label="Пошук завдань"
            />
            <Select
              value={statusFilter}
              onValueChange={(value) => {
                setStatusFilter(value)
                setPageIndex(0)
              }}
            >
              <SelectTrigger aria-label="Фільтр стану" className="w-44">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">Усі</SelectItem>
                <SelectItem value="in_progress">У роботі</SelectItem>
                <SelectItem value="paused">Призупинені</SelectItem>
                <SelectItem value="done">Закриті</SelectItem>
                <SelectItem value="cancelled">Скасовані</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <OrdersTable
            query={ordersQuery}
            columns={orderColumns}
            rows={rows}
            emptyMessage="Завдань немає."
            onOpen={setSelectedId}
            onDelete={setRemoving}
            onAssigneeClick={setPerson}
            pageIndex={pageIndex}
            pageCount={pageCount}
            total={total}
            onPage={setPageIndex}
          />
        </TabsContent>
        <TabsContent value="load" className="grid gap-3">
          <p className="text-sm text-muted-foreground">
            Відкрита робота: норма кроку × кількість. {capacity} хв — показана місткість, перевищення дозволене.
          </p>
          <Card className="py-0">
            <CardContent className="px-0">
              {loadQuery.isLoading ? (
                <div className="grid gap-3 p-4">
                  <Skeleton className="h-8 w-full" />
                  <Skeleton className="h-8 w-full" />
                </div>
              ) : loadQuery.isError ? (
                <p className="p-4 text-sm text-destructive">
                  {loadQuery.error.message || "Не вдалося завантажити завантаженість."}
                </p>
              ) : (
                <DataTable columns={loadColumns} data={loadRows} emptyMessage="Виконавців немає." />
              )}
            </CardContent>
          </Card>
        </TabsContent>
        <TabsContent value="queue" className="grid gap-4">
          <p className="text-sm text-muted-foreground">
            Крок чекає, доки з’явиться людина з цією операцією. Його можна передати вручну.
          </p>
          <OrdersTable
            query={ordersQuery}
            columns={orderColumns}
            rows={rows}
            emptyMessage="Черга порожня."
            onOpen={setSelectedId}
            onDelete={setRemoving}
            onAssigneeClick={setPerson}
            pageIndex={pageIndex}
            pageCount={pageCount}
            total={total}
            onPage={setPageIndex}
          />
        </TabsContent>
      </Tabs>

      <Dialog
        open={launchOpen}
        onOpenChange={(open) => {
          setLaunchOpen(open)
          if (!open) {
            setPaste("")
            setPasteNote("")
            setPickedParts([])
            launchForm.reset({ items: [{ part_id: "", quantity: "1" }] })
          }
        }}
      >
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>Запустити партію</DialogTitle>
          </DialogHeader>
          <p className="text-sm text-muted-foreground">
            Дата завдання — сьогодні. Можна додати кілька рядків або вставити список.
          </p>
          <div className="grid gap-2">
            <Label htmlFor="order-paste">Список деталей</Label>
            <Textarea
              id="order-paste"
              value={paste}
              placeholder={"В-00-08_Прокладка {X}\t24"}
              onChange={(event) => {
                setPaste(event.target.value)
                setPasteNote("")
              }}
            />
            <Button
              type="button"
              variant="outline"
              disabled={!paste.trim() || pasteBusy}
              onClick={() => void addFromList()}
            >
              Додати зі списку
            </Button>
            {pasteNote ? <p className="text-sm text-muted-foreground">{pasteNote}</p> : null}
          </div>
          <Input
            placeholder="Пошук деталі"
            value={partQuery}
            onChange={(event) => setPartQuery(event.target.value)}
            aria-label="Пошук деталі для запуску"
          />
          <Form {...launchForm}>
            <form
              className="grid gap-4"
              onSubmit={launchForm.handleSubmit((values) => launchMutation.mutate(values))}
            >
              {launchItems.fields.map((field, index) => (
                <div key={field.id} className="grid gap-3 rounded-lg border border-border p-3">
                  <FormField
                    control={launchForm.control}
                    name={`items.${index}.part_id`}
                    render={({ field: itemField }) => (
                      <FormItem>
                        <FormLabel>Деталь</FormLabel>
                        <Select value={itemField.value} onValueChange={itemField.onChange}>
                          <FormControl>
                            <SelectTrigger aria-label={`Деталь рядка ${index + 1}`}>
                              <SelectValue placeholder="Оберіть деталь" />
                            </SelectTrigger>
                          </FormControl>
                          <SelectContent>
                            {parts.map((part: Part) => (
                              <SelectItem key={part.id} value={String(part.id)}>
                                {part.code} · {part.name}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                        <FormMessage />
                      </FormItem>
                    )}
                  />
                  <FormField
                    control={launchForm.control}
                    name={`items.${index}.quantity`}
                    render={({ field: itemField }) => (
                      <FormItem>
                        <FormLabel>Кількість</FormLabel>
                        <FormControl>
                          <Input {...itemField} inputMode="numeric" />
                        </FormControl>
                        <FormMessage />
                      </FormItem>
                    )}
                  />
                  {launchItems.fields.length > 1 ? (
                    <Button type="button" variant="outline" onClick={() => launchItems.remove(index)}>
                      Прибрати рядок
                    </Button>
                  ) : null}
                </div>
              ))}
              <Button
                type="button"
                variant="outline"
                onClick={() => launchItems.append({ part_id: "", quantity: "1" })}
              >
                Додати рядок
              </Button>
              <DialogFooter>
                <Button type="submit" disabled={launchMutation.isPending}>
                  Запустити
                </Button>
              </DialogFooter>
            </form>
          </Form>
        </DialogContent>
      </Dialog>

      <Sheet
        open={selectedId !== null}
        onOpenChange={(open) => {
          if (!open) {
            setSelectedId(null)
            setAssignStep(null)
          }
        }}
      >
        <SheetContent
          side="right"
          className="flex h-full flex-col gap-0 data-[side=right]:w-full data-[side=right]:max-w-none data-[side=right]:sm:max-w-xl"
          showCloseButton
        >
          <SheetHeader className="shrink-0 border-b border-border">
            <SheetTitle>{selected ? selected.number : "Завдання"}</SheetTitle>
            <SheetDescription>
              {selected
                ? `${selected.part_code} · ${selected.part_name} · ${selected.quantity} шт · ${selected.planned_on}`
                : "Завантаження завдання"}
            </SheetDescription>
          </SheetHeader>
          <div className="min-h-0 flex-1 overflow-y-auto p-4">
            {detailQuery.isLoading ? (
              <Skeleton className="h-40 w-full" />
            ) : detailQuery.isError ? (
              <p className="text-sm text-destructive">
                {detailQuery.error.message || "Не вдалося відкрити завдання."}
              </p>
            ) : selected ? (
              <div className="grid gap-4">
                <div className="flex flex-wrap gap-2">
                  <Badge variant="secondary">{orderStatusLabel[selected.status]}</Badge>
                  <Badge variant="outline">Зараз: {selected.qty_current}</Badge>
                  <Badge variant="outline">Брак: {selected.qty_scrap}</Badge>
                </div>
                {selected.status === "in_progress" || selected.status === "paused" ? (
                  <div className="flex flex-wrap gap-2">
                    {selected.status === "in_progress" ? (
                      <Button
                        type="button"
                        variant="outline"
                        onClick={() => statusMutation.mutate("paused")}
                      >
                        Призупинити
                      </Button>
                    ) : (
                      <Button type="button" onClick={() => statusMutation.mutate("in_progress")}>
                        Відновити
                      </Button>
                    )}
                    <Button
                      type="button"
                      variant="destructive"
                      onClick={() => statusMutation.mutate("cancelled")}
                    >
                      Скасувати
                    </Button>
                  </div>
                ) : null}
                <Button type="button" variant="destructive" onClick={() => setRemoving(selected)}>
                  Видалити завдання
                </Button>
                <div className="grid gap-2">
                  <h2 className="font-heading text-base font-medium">Ланцюжок</h2>
                  <p className="text-sm text-muted-foreground">
                    Деталь: {formatOrderSpan(selected.created_at, selected.status, selected.steps)} · запущено{" "}
                    {formatWhen(selected.created_at)}
                  </p>
                  <ChainLegend />
                  <div className="w-0 min-w-full overflow-x-auto">
                    <OrderChain steps={selected.steps} onAssigneeClick={setPerson} />
                  </div>
                </div>
                <div className="grid gap-3">
                  {selected.steps.map((step) => (
                    <Card key={step.id}>
                      <CardHeader>
                        <CardTitle className="text-base">
                          {step.step_no}. {step.operation_code} {step.operation_name}
                        </CardTitle>
                      </CardHeader>
                      <CardContent className="grid gap-2 text-sm">
                        <p>
                          {stepStatusLabel[step.status]}
                          {step.assignee_name ? (
                            <>
                              {" · "}
                              {step.assignee_id != null ? (
                                <Button
                                  type="button"
                                  variant="link"
                                  className="h-auto p-0 text-sm"
                                  onClick={() =>
                                    setPerson({ id: step.assignee_id as number, name: step.assignee_name as string })
                                  }
                                >
                                  {step.assignee_name}
                                </Button>
                              ) : (
                                step.assignee_name
                              )}
                            </>
                          ) : null}
                        </p>
                        <p className="text-muted-foreground">
                          Вхід: {step.qty_in ?? "—"} · Придатні: {step.qty_good ?? "—"} · Брак:{" "}
                          {step.qty_scrap ?? "—"} · {formatMinutes(step.planned_minutes)} хв
                        </p>
                        <p className="text-muted-foreground">
                          Взяв: {formatWhen(step.started_at)} · Передав: {formatWhen(step.finished_at)} ·
                          Робота: {formatWorkMinutes(step.started_at, step.finished_at)}
                        </p>
                        {workPace(step.started_at, step.finished_at, step.planned_minutes) === "on_time" ? (
                          <Badge className="w-fit bg-success/15 text-success">У нормі</Badge>
                        ) : null}
                        {workPace(step.started_at, step.finished_at, step.planned_minutes) === "late" ? (
                          <Badge variant="destructive" className="w-fit">
                            Довше норми
                          </Badge>
                        ) : null}
                        {step.scrap_note ? <p>Примітка: {step.scrap_note}</p> : null}
                        <div className="flex flex-wrap gap-2">
                          {selected.status === "in_progress" &&
                          step.status === "assigned" &&
                          occupancyReady &&
                          (step.assignee_id == null || !busyAssignees.has(step.assignee_id)) ? (
                            <Button
                              type="button"
                              onClick={() => startMutation.mutate(step.id)}
                              disabled={startMutation.isPending}
                            >
                              Взяв у роботу
                            </Button>
                          ) : null}
                          {selected.status === "in_progress" && step.status === "in_progress" ? (
                            <Button type="button" onClick={() => openFinish(step, "finish")}>
                              Зробив
                            </Button>
                          ) : null}
                          {selected.status === "in_progress" &&
                          (step.status === "waiting" ||
                            step.status === "queued" ||
                            step.status === "assigned" ||
                            step.status === "in_progress") ? (
                            <Button type="button" variant="outline" onClick={() => setAssignStep(step)}>
                              Передати
                            </Button>
                          ) : null}
                          {(selected.status === "in_progress" || selected.status === "paused") &&
                          step.status === "done" ? (
                            <Button type="button" variant="outline" onClick={() => openFinish(step, "correct")}>
                              Виправити кількості
                            </Button>
                          ) : null}
                        </div>
                        {assignStep?.id === step.id ? (
                          <div className="grid gap-2 rounded-md border border-border p-3">
                            <p className="font-medium">Кому передати</p>
                            {candidatesQuery.isLoading ? (
                              <Skeleton className="h-8 w-full" />
                            ) : (candidatesQuery.data ?? []).length === 0 ? (
                              <p className="text-muted-foreground">Немає інших людей з цією операцією.</p>
                            ) : (
                              (candidatesQuery.data ?? []).map((candidate) => (
                                <div
                                  key={candidate.id}
                                  className="flex flex-wrap items-center justify-between gap-2"
                                >
                                  <span>
                                    {personName(candidate)} · {candidate.employee_code} ·{" "}
                                    {formatMinutes(candidate.open_minutes)} хв
                                    {candidate.can_assign ? "" : ` · ${absenceLabel[candidate.absence]}`}
                                  </span>
                                  <Button
                                    type="button"
                                    size="sm"
                                    disabled={!candidate.can_assign || assignMutation.isPending}
                                    onClick={() =>
                                      assignMutation.mutate({ stepId: step.id, userId: candidate.id })
                                    }
                                  >
                                    Призначити
                                  </Button>
                                </div>
                              ))
                            )}
                          </div>
                        ) : null}
                      </CardContent>
                    </Card>
                  ))}
                </div>
              </div>
            ) : null}
          </div>
        </SheetContent>
      </Sheet>

      <Dialog open={removing !== null} onOpenChange={(open) => { if (!open) setRemoving(null) }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Видалити {removing?.number}?</DialogTitle>
            <DialogDescription>Завдання і всі його кроки зникнуть зі списку.</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setRemoving(null)}>
              Скасувати
            </Button>
            <Button
              type="button"
              variant="destructive"
              disabled={deleteMutation.isPending}
              onClick={() => removing && deleteMutation.mutate(removing.id)}
            >
              Видалити
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog
        open={finishStep !== null || correctStep !== null}
        onOpenChange={(open) => {
          if (!open) {
            setFinishStep(null)
            setCorrectStep(null)
          }
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{correctStep ? "Виправити кількості" : "Зробив"}</DialogTitle>
          </DialogHeader>
          <Form {...finishForm}>
            <form
              className="grid gap-4"
              onSubmit={finishForm.handleSubmit((values) => {
                const step = finishStep ?? correctStep
                if (!step) return
                submitQuantities(step, values, finishStep ? "finish" : "correct")
              })}
            >
              <p className="text-sm text-muted-foreground">
                Кількість кроку: {(finishStep ?? correctStep)?.qty_in ?? "—"}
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
              <FormField
                control={finishForm.control}
                name="scrap_note"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Примітка до браку</FormLabel>
                    <FormControl>
                      <Textarea {...field} />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
              <DialogFooter>
                <Button type="submit" disabled={finishMutation.isPending || correctMutation.isPending}>
                  Зберегти
                </Button>
              </DialogFooter>
            </form>
          </Form>
        </DialogContent>
      </Dialog>

      <Dialog open={person !== null} onOpenChange={(open) => !open && setPerson(null)}>
        <DialogContent className="flex max-h-[85svh] flex-col overflow-hidden">
          <DialogHeader>
            <DialogTitle>{person?.name}</DialogTitle>
            <DialogDescription>Операції, які може робити.</DialogDescription>
          </DialogHeader>
          {personOperationsQuery.isLoading ? (
            <Skeleton className="h-24 w-full" />
          ) : personOperationsQuery.isError ? (
            <p className="text-sm text-destructive">
              {personOperationsQuery.error.message || "Не вдалося завантажити операції."}
            </p>
          ) : (personOperationsQuery.data ?? []).length === 0 ? (
            <p className="text-sm text-muted-foreground">Операцій ще немає.</p>
          ) : (
            <div className="max-h-72 overflow-y-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Код</TableHead>
                    <TableHead>Назва</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {(personOperationsQuery.data ?? []).map((row) => (
                    <TableRow key={row.operation_id}>
                      <TableCell>{row.code}</TableCell>
                      <TableCell>
                        {row.name}
                        {row.is_active === false ? " · вимкнена" : ""}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  )
}

function OrdersTable({
  query,
  columns,
  rows,
  emptyMessage,
  onOpen,
  onDelete,
  onAssigneeClick,
  pageIndex,
  pageCount,
  total,
  onPage,
}: {
  query: { isLoading: boolean; isError: boolean; error: Error | null }
  columns: ColumnDef<Order>[]
  rows: Order[]
  emptyMessage: string
  onOpen: (id: number) => void
  onDelete: (order: Order) => void
  onAssigneeClick: (person: { id: number; name: string }) => void
  pageIndex: number
  pageCount: number
  total: number
  onPage: (index: number) => void
}) {
  return (
    <>
      <Card className="py-0">
        <CardContent className="px-0">
          {query.isLoading ? (
            <div className="grid gap-3 p-4">
              <Skeleton className="h-8 w-full" />
              <Skeleton className="h-8 w-full" />
            </div>
          ) : query.isError ? (
            <p className="p-4 text-sm text-destructive">
              {query.error?.message || "Не вдалося завантажити завдання."}
            </p>
          ) : (
            <DataTable
              columns={columns}
              data={rows}
              emptyMessage={emptyMessage}
              onRowClick={(row) => onOpen(row.original.id)}
              renderAfterRow={(row) => (
                <div className="grid gap-2">
                  <p className="text-sm font-medium">Ланцюжок</p>
                  <div className="w-0 min-w-full">
                    <OrderChain steps={row.original.steps} compact onAssigneeClick={onAssigneeClick} />
                  </div>
                  <Button
                    type="button"
                    variant="destructive"
                    size="sm"
                    className="w-fit"
                    aria-label={`Видалити ${row.original.number}`}
                    onClick={(event) => {
                      event.stopPropagation()
                      onDelete(row.original)
                    }}
                  >
                    Видалити
                  </Button>
                </div>
              )}
            />
          )}
        </CardContent>
      </Card>
      {total > PAGE_SIZE ? (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-sm text-muted-foreground">
            Сторінка {pageIndex + 1} з {pageCount}
          </p>
          <Pagination className="mx-0 w-auto justify-end">
            <PaginationContent>
              <PaginationItem>
                <PaginationPrevious
                  href="#"
                  text="Назад"
                  aria-disabled={pageIndex === 0}
                  className={pageIndex === 0 ? "pointer-events-none opacity-50" : undefined}
                  onClick={(event) => {
                    event.preventDefault()
                    if (pageIndex > 0) onPage(pageIndex - 1)
                  }}
                />
              </PaginationItem>
              <PaginationItem>
                <PaginationNext
                  href="#"
                  text="Далі"
                  aria-disabled={pageIndex + 1 >= pageCount}
                  className={pageIndex + 1 >= pageCount ? "pointer-events-none opacity-50" : undefined}
                  onClick={(event) => {
                    event.preventDefault()
                    if (pageIndex + 1 < pageCount) onPage(pageIndex + 1)
                  }}
                />
              </PaginationItem>
            </PaginationContent>
          </Pagination>
        </div>
      ) : null}
    </>
  )
}
