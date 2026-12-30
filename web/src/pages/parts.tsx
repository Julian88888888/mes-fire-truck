import { useCallback, useMemo, useState, type ReactNode } from "react"
import { zodResolver } from "@hookform/resolvers/zod"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { type ColumnDef } from "@tanstack/react-table"
import { MoreHorizontal } from "lucide-react"
import { useFieldArray, useForm, useWatch } from "react-hook-form"
import { useSearchParams } from "react-router-dom"
import { toast } from "sonner"
import { z } from "zod"

import { apiJson, authHeaders } from "@/api/client"
import type { components } from "@/api/schema"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { DataTable } from "@/components/ui/data-table"
import {
  Pagination,
  PaginationContent,
  PaginationItem,
  PaginationNext,
  PaginationPrevious,
} from "@/components/ui/pagination"
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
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
import { Skeleton } from "@/components/ui/skeleton"
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Textarea } from "@/components/ui/textarea"
import { cn } from "@/lib/utils"
import type { PageProps } from "@/types"

import { PageHeading } from "./heading"
import { OperationSelect } from "./operation-select"
import { PartDrawingStub } from "./part-drawing"

type Part = components["schemas"]["PartOut"]
type PartList = components["schemas"]["PartListOut"]
type Operation = components["schemas"]["OperationOut"]
type RouteStep = components["schemas"]["PartRouteStepOut"]
type AuditEvent = components["schemas"]["AuditEventOut"]
type CatalogTab = "catalog" | "noroute" | "dupes"

const PAGE_SIZE = 50
const PREVIEW_CHIPS = 4

const statusLabel = { true: "Активна", false: "Вимкнена" } as const

const partFormSchema = z.object({
  code: z.string().trim().min(1, "Вкажіть код."),
  name: z.string().trim().min(1, "Вкажіть назву."),
  description: z.string(),
  is_active: z.boolean(),
})

type PartFormValues = z.infer<typeof partFormSchema>

const routeFormSchema = z.object({
  steps: z.array(
    z.object({
      step_no: z.number().int().positive("Вкажіть номер операції."),
      operation_id: z.number().int().positive("Оберіть операцію."),
      norm_minutes: z
        .string()
        .trim()
        .min(1, "Вкажіть норму.")
        .refine((value) => /^\d+(\.\d+)?$/.test(value), "Вкажіть число.")
        .refine((value) => Number(value) >= 0, "Норма не може бути від’ємною."),
      complexity: z.enum(["", "1", "2", "3", "4", "5"]),
    }),
  ),
})

type RouteFormValues = z.infer<typeof routeFormSchema>

const fieldLabel: Record<string, string> = {
  code: "Код",
  name: "Назва",
  description: "Опис",
  status: "Стан",
  route: "Маршрут",
}

function formatRouteAudit(raw: string | null) {
  if (raw == null || raw === "") return "—"
  try {
    const parsed = JSON.parse(raw) as unknown
    if (!Array.isArray(parsed)) return "Маршрут змінено"
    if (parsed.length === 0) return "немає операцій"
    return parsed
      .map((step) => {
        if (!step || typeof step !== "object") return null
        const row = step as {
          step_no?: unknown
          operation_code?: unknown
          norm_minutes?: unknown
          complexity?: unknown
        }
        const complexity =
          row.complexity == null || row.complexity === "" ? "" : `, скл. ${String(row.complexity)}`
        return `${String(row.step_no ?? "?")}. ${String(row.operation_code ?? "—")} · ${formatNorm(String(row.norm_minutes ?? "0"))} хв${complexity}`
      })
      .filter((line): line is string => line != null)
      .join("; ")
  } catch {
    return "Маршрут змінено"
  }
}

function historyLine(event: AuditEvent) {
  if (event.action === "created") return "Створено"
  const label = fieldLabel[event.field] ?? event.field
  if (event.field === "status") {
    const map: Record<string, string> = { active: "активна", disabled: "вимкнена" }
    const oldValue = map[event.old_value ?? ""] ?? event.old_value ?? "—"
    const newValue = map[event.new_value ?? ""] ?? event.new_value ?? "—"
    return `${label}: ${oldValue} → ${newValue}`
  }
  if (event.field === "route") {
    return `${label}: ${formatRouteAudit(event.old_value)} → ${formatRouteAudit(event.new_value)}`
  }
  return `${label}: ${event.old_value ?? "—"} → ${event.new_value ?? "—"}`
}

function formatWhen(value: string) {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return value
  return date.toLocaleString("uk-UA", { timeZone: "Europe/Kyiv" })
}

function formatNorm(value: string | number) {
  const text = String(value)
  if (!text.includes(".")) return text
  return text.replace(/\.?0+$/, "") || "0"
}

function routeNormTotal(steps: Array<{ norm_minutes: string }>) {
  return steps.reduce((sum, step) => sum + Number(step.norm_minutes || 0), 0)
}

function routeFormValues(steps: RouteStep[] | undefined): RouteFormValues {
  return {
    steps: (steps ?? []).map((step) => ({
      step_no: step.step_no,
      operation_id: step.operation_id,
      norm_minutes: formatNorm(step.norm_minutes),
      complexity:
        step.complexity === null || step.complexity === undefined
          ? ""
          : (String(step.complexity) as "1" | "2" | "3" | "4" | "5"),
    })),
  }
}

function tabFromRouteQuery(routeFromQuery: "all" | "true" | "false"): CatalogTab {
  return routeFromQuery === "false" ? "noroute" : "catalog"
}

function RouteChips({ steps }: { steps: Part["route_preview"] }) {
  if (!steps?.length) {
    return <p className="text-muted-foreground text-xs">Без маршруту</p>
  }
  const shown = steps.slice(0, PREVIEW_CHIPS)
  const rest = steps.length - shown.length
  return (
    <div className="flex flex-wrap gap-1">
      {shown.map((step) => (
        <Badge
          key={`${step.step_no}-${step.operation_name}`}
          variant="secondary"
          className="max-w-full truncate font-normal"
        >
          {step.operation_name} {formatNorm(step.norm_minutes)}
        </Badge>
      ))}
      {rest > 0 ? (
        <Badge variant="outline" className="font-normal">
          +{rest}
        </Badge>
      ) : null}
    </div>
  )
}

function StubField({ label, value }: { label: string; value: string }) {
  return (
    <div className="grid gap-0.5">
      <p className="text-muted-foreground text-xs">{label}</p>
      <p className="text-sm">{value}</p>
    </div>
  )
}

function RouteTimelineItem({
  stepNo,
  isLast,
  children,
}: {
  stepNo: number
  isLast: boolean
  children: ReactNode
}) {
  return (
    <li className="flex gap-3">
      <div className="flex w-9 shrink-0 flex-col items-center">
        <span className="bg-primary text-primary-foreground flex size-9 items-center justify-center rounded-full text-sm font-medium">
          {stepNo}
        </span>
        {isLast ? null : <span className="bg-border mt-1 w-px flex-1" aria-hidden />}
      </div>
      <div className="min-w-0 flex-1 pb-1">{children}</div>
    </li>
  )
}

function RouteStepsView({
  steps,
  viewNormTotal,
  viewMaxComplexity,
}: {
  steps: RouteStep[]
  viewNormTotal: number
  viewMaxComplexity: number | null
}) {
  if (steps.length === 0) {
    return <p className="text-muted-foreground text-sm">Операцій ще немає.</p>
  }
  return (
    <>
      <p className="text-muted-foreground text-sm">
        Операцій: {steps.length} · Норма разом: {formatNorm(viewNormTotal)} хв · Складність:{" "}
        {viewMaxComplexity == null ? "не вказано" : `до ${viewMaxComplexity}`}
      </p>
      <ol className="grid gap-2">
        {steps.map((step, index) => (
          <RouteTimelineItem
            key={step.id}
            stepNo={step.step_no}
            isLast={index === steps.length - 1}
          >
            <Card size="sm" className="gap-2 py-3">
              <CardContent className="grid gap-2">
                <p className="leading-snug font-medium">{step.operation_name}</p>
                <div className="flex flex-wrap gap-2">
                  <Badge variant="secondary">Норма: {formatNorm(step.norm_minutes)} хв</Badge>
                  <Badge variant="outline">Складність: {step.complexity ?? "—"}</Badge>
                </div>
              </CardContent>
            </Card>
          </RouteTimelineItem>
        ))}
      </ol>
    </>
  )
}

export function PartsPage({ token, page }: PageProps) {
  const queryClient = useQueryClient()
  const routes = page.routes ?? []
  const canCreate = routes.includes("parts.create")
  const canUpdate = routes.includes("parts.update")
  const canDelete = routes.includes("parts.delete")
  const canRoute = routes.includes("parts.route.replace")
  const [searchParams] = useSearchParams()
  const routeFromUrl = searchParams.get("has_route")
  const routeFromQuery: "all" | "true" | "false" =
    routeFromUrl === "true" || routeFromUrl === "false" ? routeFromUrl : "all"
  const queryFromUrl = searchParams.get("q") ?? ""
  const partFromUrl = Number(searchParams.get("part") || "")
  const openPartId = Number.isInteger(partFromUrl) && partFromUrl > 0 ? partFromUrl : null
  const [statusFilter, setStatusFilter] = useState<"true" | "false" | "all">(
    openPartId || queryFromUrl ? "all" : "true",
  )
  const [catalogTab, setCatalogTab] = useState<CatalogTab>(tabFromRouteQuery(routeFromQuery))
  const [hasRouteOnly, setHasRouteOnly] = useState(routeFromQuery === "true")
  const [operationFilter, setOperationFilter] = useState<string>("all")
  const [query, setQuery] = useState(queryFromUrl)
  const [pageIndex, setPageIndex] = useState(0)
  const [selected, setSelected] = useState<Part | null>(null)
  const [routeEditing, setRouteEditing] = useState(false)
  const [editing, setEditing] = useState<Part | null | "new">(null)
  const [historyPart, setHistoryPart] = useState<Part | null>(null)
  const [similarOpen, setSimilarOpen] = useState(false)
  const [routeQuerySeen, setRouteQuerySeen] = useState(routeFromQuery)
  const [searchQuerySeen, setSearchQuerySeen] = useState(queryFromUrl)
  const [openedPartSeen, setOpenedPartSeen] = useState<number | null>(null)
  if (routeFromQuery !== routeQuerySeen) {
    setRouteQuerySeen(routeFromQuery)
    setCatalogTab(tabFromRouteQuery(routeFromQuery))
    setHasRouteOnly(routeFromQuery === "true")
    if (routeFromQuery === "false") setOperationFilter("all")
    setPageIndex(0)
  }
  if (queryFromUrl !== searchQuerySeen) {
    setSearchQuerySeen(queryFromUrl)
    setQuery(queryFromUrl)
    setPageIndex(0)
    if (queryFromUrl) setStatusFilter("all")
  }

  const routeFilter: "all" | "true" | "false" =
    catalogTab === "noroute" ? "false" : hasRouteOnly ? "true" : "all"
  const dupesFilter = catalogTab === "dupes" ? "true" : "false"
  const listKey = [
    "parts",
    statusFilter,
    catalogTab,
    routeFilter,
    dupesFilter,
    operationFilter,
    query,
    pageIndex,
  ] as const

  const partsQuery = useQuery({
    queryKey: listKey,
    queryFn: () => {
      const params = new URLSearchParams({
        active: statusFilter,
        has_route: routeFilter,
        dupes: dupesFilter,
        q: query,
        sort: "code",
        order: "asc",
        limit: String(PAGE_SIZE),
        offset: String(pageIndex * PAGE_SIZE),
      })
      if (operationFilter !== "all") {
        params.set("operation_id", operationFilter)
      }
      return apiJson<PartList>(`/api/parts?${params}`, { headers: authHeaders(token) })
    },
  })

  const withoutRouteCountQuery = useQuery({
    queryKey: ["parts-count", "noroute", statusFilter, query],
    queryFn: () => {
      const params = new URLSearchParams({
        active: statusFilter,
        has_route: "false",
        q: query,
        limit: "1",
      })
      return apiJson<PartList>(`/api/parts?${params}`, { headers: authHeaders(token) })
    },
  })
  const dupesCountQuery = useQuery({
    queryKey: ["parts-count", "dupes", statusFilter, query, operationFilter],
    queryFn: () => {
      const params = new URLSearchParams({
        active: statusFilter,
        dupes: "true",
        q: query,
        limit: "1",
      })
      if (operationFilter !== "all") params.set("operation_id", operationFilter)
      return apiJson<PartList>(`/api/parts?${params}`, { headers: authHeaders(token) })
    },
  })

  const operationsQuery = useQuery({
    queryKey: ["operations-active"],
    queryFn: () =>
      apiJson<Operation[]>("/api/operations?active=true&sort=name&order=asc", {
        headers: authHeaders(token),
      }),
  })

  const routeQuery = useQuery({
    queryKey: ["part-route", selected?.id],
    enabled: selected !== null,
    queryFn: () => {
      if (!selected) throw new Error("Немає деталі.")
      return apiJson<RouteStep[]>(`/api/parts/${selected.id}/route`, {
        headers: authHeaders(token),
      })
    },
  })

  const historyQuery = useQuery({
    queryKey: ["part-history", historyPart?.id],
    enabled: historyPart !== null,
    queryFn: () => {
      if (!historyPart) throw new Error("Немає деталі.")
      return apiJson<AuditEvent[]>(`/api/parts/${historyPart.id}/history`, {
        headers: authHeaders(token),
      })
    },
  })

  const similarQuery = useQuery({
    queryKey: ["parts-similar", selected?.id, selected?.name],
    enabled: similarOpen && selected !== null,
    queryFn: () => {
      if (!selected) throw new Error("Немає деталі.")
      const params = new URLSearchParams({
        active: "all",
        q: selected.name,
        sort: "code",
        order: "asc",
        limit: "20",
        offset: "0",
      })
      return apiJson<PartList>(`/api/parts?${params}`, { headers: authHeaders(token) })
    },
  })

  const partForm = useForm<PartFormValues>({
    resolver: zodResolver(partFormSchema),
    values: {
      code: editing && editing !== "new" ? editing.code : "",
      name: editing && editing !== "new" ? editing.name : "",
      description: editing && editing !== "new" ? editing.description : "",
      is_active: editing && editing !== "new" ? editing.is_active : true,
    },
  })

  const partNameDraft = useWatch({ control: partForm.control, name: "name" }) ?? ""

  const routeForm = useForm<RouteFormValues>({
    resolver: zodResolver(routeFormSchema),
    // Поки маршрут редагують, чужі зміни не мають стерти введене.
    values: routeEditing ? undefined : routeFormValues(routeQuery.data),
  })
  const routeDraftDirty = routeEditing && routeForm.formState.isDirty
  const selectedId = selected?.id

  const confirmLeaveRoute = useCallback(
    () => !routeDraftDirty || window.confirm("Маршрут не збережено. Відкинути зміни?"),
    [routeDraftDirty],
  )

  const openPart = useCallback(
    (part: Part) => {
      if (part.id === selectedId || !confirmLeaveRoute()) return
      setSelected(part)
      setRouteEditing(false)
      setSimilarOpen(false)
    },
    [confirmLeaveRoute, selectedId],
  )

  const { fields, append, remove } = useFieldArray({
    control: routeForm.control,
    name: "steps",
  })

  const savePartMutation = useMutation({
    mutationFn: async (values: PartFormValues) => {
      if (editing === "new") {
        return apiJson<Part>("/api/parts", {
          method: "POST",
          headers: authHeaders(token, true),
          body: JSON.stringify({
            code: values.code,
            name: values.name,
            description: values.description,
          }),
        })
      }
      if (!editing) throw new Error("Немає деталі.")
      return apiJson<Part>(`/api/parts/${editing.id}`, {
        method: "PUT",
        headers: authHeaders(token, true),
        body: JSON.stringify(values),
      })
    },
    onSuccess: async (part) => {
      const created = editing === "new"
      toast.success(created ? "Деталь створено." : "Деталь збережено.")
      setEditing(null)
      if (created) {
        setSelected(part)
        setRouteEditing(false)
        setSimilarOpen(false)
      } else {
        setSelected((current) => (current?.id === part.id ? part : current))
      }
      await syncPartsPage()
    },
    onError: (error: Error) => toast.error(error.message),
  })

  async function syncPartsPage() {
    await queryClient.invalidateQueries({ queryKey: ["parts"] })
    await queryClient.invalidateQueries({ queryKey: ["parts-count"] })
    await queryClient.invalidateQueries({ queryKey: ["overview"] })
    await queryClient.invalidateQueries({ queryKey: ["accounting-history"] })
    await queryClient.refetchQueries({ queryKey: listKey, exact: true })
    const data = queryClient.getQueryData<PartList>(listKey)
    if (!data) return
    const nextCount = Math.max(1, Math.ceil(data.total / PAGE_SIZE))
    setPageIndex((current) => (current >= nextCount ? nextCount - 1 : current))
  }

  const disablePartMutation = useMutation({
    mutationFn: async (part: Part) =>
      apiJson<void>(`/api/parts/${part.id}`, {
        method: "DELETE",
        headers: authHeaders(token),
      }),
    onSuccess: async (_data, part) => {
      toast.success("Деталь вимкнено.")
      setSelected((current) => (current?.id === part.id ? null : current))
      await syncPartsPage()
    },
    onError: (error: Error) => toast.error(error.message),
  })

  const activatePartMutation = useMutation({
    mutationFn: async (part: Part) =>
      apiJson<Part>(`/api/parts/${part.id}`, {
        method: "PUT",
        headers: authHeaders(token, true),
        body: JSON.stringify({
          code: part.code,
          name: part.name,
          description: part.description,
          is_active: true,
        }),
      }),
    onSuccess: async (part) => {
      toast.success("Деталь активовано.")
      setSelected((current) => (current?.id === part.id ? part : current))
      await syncPartsPage()
    },
    onError: (error: Error) => toast.error(error.message),
  })

  const saveRouteMutation = useMutation({
    mutationFn: async ({ partId, values }: { partId: number; values: RouteFormValues }) => {
      return apiJson<RouteStep[]>(`/api/parts/${partId}/route`, {
        method: "PUT",
        headers: authHeaders(token, true),
        body: JSON.stringify(
          values.steps.map((step) => ({
            step_no: step.step_no,
            operation_id: step.operation_id,
            norm_minutes: step.norm_minutes,
            complexity: step.complexity === "" ? null : Number(step.complexity),
          })),
        ),
      })
    },
    onSuccess: async (steps, { partId }) => {
      toast.success("Маршрут збережено.")
      // The user may have opened another part while the save was running.
      if (selected?.id === partId) setRouteEditing(false)
      setSelected((current) => {
        if (current?.id !== partId) return current
        const maxComplexity = steps.reduce<number | null>((max, step) => {
          if (step.complexity == null) return max
          return max == null ? step.complexity : Math.max(max, step.complexity)
        }, null)
        return {
          ...current,
          route_step_count: steps.length,
          max_complexity: maxComplexity,
          route_preview: steps.map((step) => ({
            step_no: step.step_no,
            operation_name: step.operation_name,
            norm_minutes: step.norm_minutes,
          })),
        }
      })
      await queryClient.invalidateQueries({ queryKey: ["part-route", partId] })
      await queryClient.invalidateQueries({ queryKey: ["part-history", partId] })
      await syncPartsPage()
    },
    onError: (error: Error) => toast.error(error.message),
  })

  const columns = useMemo<ColumnDef<Part>[]>(
    () => [
      { accessorKey: "code", header: "Код" },
      {
        accessorKey: "name",
        header: "Деталь",
        cell: ({ row }) => (
          <div className="grid min-w-0 gap-1 py-0.5">
            <p className="leading-snug font-medium lg:hidden">{row.original.code}</p>
            <p className="text-muted-foreground leading-snug lg:text-foreground lg:font-medium">
              {row.original.name}
            </p>
            {row.original.is_active ? null : <Badge variant="secondary">Вимкнена</Badge>}
            <RouteChips steps={row.original.route_preview ?? []} />
          </div>
        ),
      },
      {
        id: "actions",
        header: () => <span className="sr-only">Дії</span>,
        cell: ({ row }) => (
          <div className="flex justify-end" onClick={(event) => event.stopPropagation()}>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  aria-label={`Дії ${row.original.code}`}
                >
                  <MoreHorizontal className="size-4" />
                  <span className="sr-only">Дії</span>
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem onSelect={() => openPart(row.original)}>
                  {row.original.is_active && canRoute ? "Маршрут" : "Переглянути маршрут"}
                </DropdownMenuItem>
                {!canUpdate ? null : row.original.is_active ? (
                  <DropdownMenuItem onSelect={() => setEditing(row.original)}>
                    Редагувати
                  </DropdownMenuItem>
                ) : (
                  <DropdownMenuItem onSelect={() => activatePartMutation.mutate(row.original)}>
                    Активувати
                  </DropdownMenuItem>
                )}
                <DropdownMenuItem onSelect={() => setHistoryPart(row.original)}>
                  Історія
                </DropdownMenuItem>
                {row.original.is_active && canDelete ? (
                  <DropdownMenuItem onSelect={() => disablePartMutation.mutate(row.original)}>
                    Вимкнути
                  </DropdownMenuItem>
                ) : null}
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        ),
      },
    ],
    [activatePartMutation, disablePartMutation, openPart, canDelete, canRoute, canUpdate],
  )

  function nextStepNo() {
    const numbers = fields.map((step) => Number(step.step_no) || 0)
    const max = numbers.length ? Math.max(...numbers) : 0
    return max + 10
  }

  function closeCard() {
    if (!confirmLeaveRoute()) return
    setSelected(null)
    setRouteEditing(false)
    setSimilarOpen(false)
  }

  const parts = partsQuery.data?.items ?? []
  const total = partsQuery.data?.total ?? 0
  if (openPartId && openedPartSeen !== openPartId && partsQuery.data) {
    const match = parts.find((part) => part.id === openPartId)
    if (match) {
      setOpenedPartSeen(openPartId)
      setSelected(match)
      setRouteEditing(false)
      setSimilarOpen(false)
    }
  }
  const pageCount = Math.max(1, Math.ceil(total / PAGE_SIZE))
  const from = total === 0 ? 0 : pageIndex * PAGE_SIZE + 1
  const to = Math.min(total, (pageIndex + 1) * PAGE_SIZE)
  const watchedSteps = useWatch({ control: routeForm.control, name: "steps" }) ?? []
  const draftNormTotal = routeNormTotal(watchedSteps)
  const viewNormTotal = routeNormTotal(
    (routeQuery.data ?? []).map((step) => ({ norm_minutes: String(step.norm_minutes) })),
  )
  const viewMaxComplexity = (routeQuery.data ?? []).reduce<number | null>((max, step) => {
    if (step.complexity == null) return max
    return max == null ? step.complexity : Math.max(max, step.complexity)
  }, null)
  const withoutRouteCount = withoutRouteCountQuery.data?.total
  const dupesCount = dupesCountQuery.data?.total
  const similarParts = (similarQuery.data?.items ?? []).filter((part) => part.id !== selected?.id)

  return (
    <div className="flex h-[calc(100svh-3.5rem)] min-h-0 w-full flex-col overflow-hidden">
      <div
        className={cn(
          "border-border flex shrink-0 flex-col gap-3 border-b px-4 py-3 sm:px-6",
          selected ? "max-lg:hidden" : null,
        )}
      >
        <div className="flex flex-wrap items-end justify-between gap-4">
          <PageHeading title={page.title} />
          {canCreate ? (
            <Button type="button" onClick={() => setEditing("new")}>
              Додати
            </Button>
          ) : null}
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <Input
            className="max-w-xs"
            placeholder="Пошук за кодом або назвою"
            value={query}
            onChange={(event) => {
              setQuery(event.target.value)
              setPageIndex(0)
            }}
            aria-label="Пошук деталей"
          />
          <OperationSelect
            className="w-[16rem]"
            operations={operationsQuery.data ?? []}
            value={operationFilter}
            allLabel="Усі операції"
            disabled={catalogTab === "noroute"}
            placeholder="Операція в маршруті"
            ariaLabel="Фільтр за операцією"
            onChange={(value) => {
              setOperationFilter(value)
              setPageIndex(0)
            }}
          />
          <Tabs
            value={statusFilter}
            onValueChange={(value) => {
              setStatusFilter(value as "true" | "false" | "all")
              setPageIndex(0)
            }}
          >
            <TabsList>
              <TabsTrigger value="true">Активні</TabsTrigger>
              <TabsTrigger value="false">Вимкнені</TabsTrigger>
              <TabsTrigger value="all">Усі</TabsTrigger>
            </TabsList>
          </Tabs>
          <p className="text-muted-foreground text-sm">
            {total === 0 ? "Нічого не знайдено" : `Показано ${from}–${to} з ${total}`}
          </p>
        </div>

        <Tabs
          value={catalogTab}
          // Automatic activation fires again on focus and would ask twice about a draft.
          activationMode="manual"
          onValueChange={(value) => {
            if (!confirmLeaveRoute()) return
            const next = value as CatalogTab
            setCatalogTab(next)
            setHasRouteOnly(false)
            if (next === "noroute") setOperationFilter("all")
            setPageIndex(0)
            setRouteEditing(false)
          }}
        >
          <TabsList>
            <TabsTrigger value="catalog">Каталог</TabsTrigger>
            <TabsTrigger value="noroute" aria-label="Без маршруту">
              Без маршруту{withoutRouteCount == null ? "" : ` ${withoutRouteCount}`}
            </TabsTrigger>
            <TabsTrigger value="dupes" aria-label="Дублікати">
              Дублікати{dupesCount == null ? "" : ` ${dupesCount}`}
            </TabsTrigger>
          </TabsList>
        </Tabs>
        {hasRouteOnly ? (
          <div className="flex flex-wrap items-center gap-2">
            <p className="text-muted-foreground text-sm">Показано лише деталі з маршрутом.</p>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => {
                setHasRouteOnly(false)
                setPageIndex(0)
              }}
            >
              Показати весь каталог
            </Button>
          </div>
        ) : null}
      </div>

      <div className="grid min-h-0 flex-1 grid-rows-1 lg:grid-cols-[minmax(0,1.15fr)_minmax(22rem,0.85fr)] lg:grid-rows-none">
        <section
          className={cn(
            "flex min-h-0 min-w-0 flex-col border-b lg:border-r lg:border-b-0",
            selected ? "max-lg:hidden" : null,
          )}
        >
          <div className="min-h-0 flex-1 overflow-auto max-lg:[&_td:first-child]:hidden max-lg:[&_th:first-child]:hidden">
            {partsQuery.isLoading ? (
              <div className="grid gap-3 p-4">
                <Skeleton className="h-8 w-full" />
                <Skeleton className="h-8 w-full" />
              </div>
            ) : partsQuery.isLoadingError ? (
              <p className="text-destructive p-4 text-sm">
                {partsQuery.error.message || "Не вдалося завантажити деталі."}
              </p>
            ) : (
              <DataTable
                columns={columns}
                data={parts}
                emptyMessage="Деталей немає."
                isRowSelected={(row) => selected?.id === row.original.id}
                onRowClick={(row) => openPart(row.original)}
              />
            )}
          </div>
          {total > PAGE_SIZE ? (
            <div className="border-border flex shrink-0 flex-wrap items-center justify-between gap-3 border-t px-4 py-2">
              <p className="text-muted-foreground text-sm">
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
                        if (pageIndex > 0) setPageIndex((current) => current - 1)
                      }}
                    />
                  </PaginationItem>
                  <PaginationItem>
                    <PaginationNext
                      href="#"
                      text="Далі"
                      aria-disabled={pageIndex + 1 >= pageCount}
                      className={
                        pageIndex + 1 >= pageCount ? "pointer-events-none opacity-50" : undefined
                      }
                      onClick={(event) => {
                        event.preventDefault()
                        if (pageIndex + 1 < pageCount) setPageIndex((current) => current + 1)
                      }}
                    />
                  </PaginationItem>
                </PaginationContent>
              </Pagination>
            </div>
          ) : null}
        </section>

        <aside
          className={cn(
            "bg-card flex min-h-0 min-w-0 flex-col overflow-hidden",
            selected ? null : "max-lg:hidden",
          )}
        >
          {selected ? (
            <>
              <div className="border-border flex shrink-0 items-start justify-between gap-3 border-b px-4 py-3">
                <div className="grid min-w-0 gap-2">
                  <h2 className="text-base font-medium">Маршрут деталі</h2>
                  <p className="text-base font-medium">
                    {selected.code} — {selected.name}
                  </p>
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge variant={selected.is_active ? "default" : "secondary"}>
                      {statusLabel[String(selected.is_active) as "true" | "false"]}
                    </Badge>
                    <span className="text-muted-foreground text-sm">
                      Операцій: {selected.route_step_count ?? 0}
                    </span>
                    <span className="text-muted-foreground text-sm">
                      Складність:{" "}
                      {selected.max_complexity == null
                        ? "не вказано"
                        : `до ${selected.max_complexity}`}
                    </span>
                  </div>
                </div>
                <Button type="button" variant="outline" size="sm" onClick={closeCard}>
                  Закрити
                </Button>
              </div>

              {routeQuery.isLoading ? (
                <div className="p-4">
                  <Skeleton className="h-24 w-full" />
                </div>
              ) : routeQuery.isLoadingError ? (
                <p className="text-destructive p-4 text-sm">
                  {routeQuery.error.message || "Не вдалося завантажити маршрут."}
                </p>
              ) : !selected.is_active || !routeEditing ? (
                <>
                  <div className="min-h-0 flex-1 overflow-y-auto p-4">
                    <div className="grid gap-4">
                      <div className="grid gap-2">
                        <PartDrawingStub name={selected.name} />
                        <div className="flex flex-wrap gap-2">
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            onClick={() => setSimilarOpen((open) => !open)}
                          >
                            Підібрати схоже
                          </Button>
                        </div>
                        {similarOpen ? (
                          similarQuery.isLoading ? (
                            <Skeleton className="h-16 w-full" />
                          ) : similarQuery.isLoadingError ? (
                            <p className="text-destructive text-sm">
                              {similarQuery.error.message || "Не вдалося знайти схожі деталі."}
                            </p>
                          ) : similarParts.length === 0 ? (
                            <p className="text-muted-foreground text-sm">Схожих деталей немає.</p>
                          ) : (
                            <ul className="grid max-h-32 gap-1 overflow-y-auto">
                              {similarParts.map((part) => (
                                <li key={part.id}>
                                  <Button
                                    type="button"
                                    variant="ghost"
                                    className="h-auto w-full justify-start px-2 py-1"
                                    onClick={() =>
                                      toast.message("Збереження креслення ще не підключене.")
                                    }
                                  >
                                    {part.code} — {part.name}
                                  </Button>
                                </li>
                              ))}
                            </ul>
                          )
                        ) : null}
                      </div>

                      {!selected.is_active ? (
                        <p className="text-muted-foreground text-sm">
                          Деталь вимкнено — маршрут лише для перегляду. Щоб змінити, спочатку
                          активуйте.
                        </p>
                      ) : null}
                      <RouteStepsView
                        steps={routeQuery.data ?? []}
                        viewNormTotal={viewNormTotal}
                        viewMaxComplexity={viewMaxComplexity}
                      />

                      <div className="grid gap-3 rounded-lg border p-3 sm:grid-cols-2">
                        <p className="text-muted-foreground col-span-full text-xs">
                          Поля цеху · заглушки, поки немає колонок у довіднику
                        </p>
                        <StubField label="Номер креслення" value="—" />
                        <StubField label="Матеріал" value="—" />
                        <StubField label="Проєкт" value="—" />
                        <StubField label="Норма матеріалу на 1 шт" value="—" />
                        <StubField label="Одиниця" value="—" />
                        <StubField label="Витрата на типову партію" value="—" />
                        <StubField label="Типова кількість партії" value="—" />
                        <StubField label="Примітка для цеху" value="—" />
                      </div>
                    </div>
                  </div>
                  {selected.is_active && (canRoute || canUpdate) ? (
                    <div className="border-border flex shrink-0 flex-wrap gap-2 border-t px-4 py-3">
                      {canRoute ? (
                        <Button
                          type="button"
                          onClick={() => {
                            // An abandoned draft must not follow the user to another part.
                            routeForm.reset(routeFormValues(routeQuery.data))
                            setRouteEditing(true)
                          }}
                        >
                          Редагувати маршрут
                        </Button>
                      ) : null}
                      {canUpdate ? (
                        <Button
                          type="button"
                          variant="outline"
                          onClick={() => setEditing(selected)}
                        >
                          Редагувати
                        </Button>
                      ) : null}
                    </div>
                  ) : null}
                </>
              ) : (
                <Form {...routeForm}>
                  <form
                    className="flex min-h-0 flex-1 flex-col"
                    onSubmit={routeForm.handleSubmit((values) =>
                      saveRouteMutation.mutate({ partId: selected.id, values }),
                    )}
                  >
                    <div className="min-h-0 flex-1 overflow-y-auto p-4">
                      <div className="grid gap-3">
                        <p className="text-muted-foreground text-sm">
                          Операцій: {fields.length} · Норма разом: {formatNorm(draftNormTotal)} хв
                        </p>
                        {fields.length === 0 ? (
                          <p className="text-muted-foreground text-sm">Операцій ще немає.</p>
                        ) : (
                          <ol className="grid gap-2">
                            {fields.map((field, index) => (
                              <RouteTimelineItem
                                key={field.id}
                                stepNo={Number(watchedSteps[index]?.step_no) || index + 1}
                                isLast={index === fields.length - 1}
                              >
                                <Card size="sm" className="gap-2 py-2">
                                  <CardContent className="grid gap-2">
                                    <div className="grid gap-2">
                                      <FormField
                                        control={routeForm.control}
                                        name={`steps.${index}.step_no`}
                                        render={({ field: stepField }) => (
                                          <FormItem>
                                            <FormLabel>№</FormLabel>
                                            <FormControl>
                                              <Input
                                                type="number"
                                                aria-label={`Номер операції ${index + 1}`}
                                                value={stepField.value}
                                                onChange={(event) =>
                                                  stepField.onChange(Number(event.target.value))
                                                }
                                                onBlur={stepField.onBlur}
                                                name={stepField.name}
                                                ref={stepField.ref}
                                              />
                                            </FormControl>
                                            <FormMessage />
                                          </FormItem>
                                        )}
                                      />
                                      <FormField
                                        control={routeForm.control}
                                        name={`steps.${index}.operation_id`}
                                        render={({ field: opField }) => (
                                          <FormItem>
                                            <FormLabel>Операція</FormLabel>
                                            <OperationSelect
                                              operations={operationsQuery.data ?? []}
                                              value={opField.value ? String(opField.value) : ""}
                                              ariaLabel={`Операція ${index + 1}`}
                                              onChange={(value) => opField.onChange(Number(value))}
                                            />
                                            <FormMessage />
                                          </FormItem>
                                        )}
                                      />
                                      <div className="grid grid-cols-2 gap-2">
                                        <FormField
                                          control={routeForm.control}
                                          name={`steps.${index}.norm_minutes`}
                                          render={({ field: normField }) => (
                                            <FormItem>
                                              <FormLabel>Норма, хв</FormLabel>
                                              <FormControl>
                                                <Input
                                                  inputMode="decimal"
                                                  aria-label={`Норма операції ${index + 1}`}
                                                  {...normField}
                                                />
                                              </FormControl>
                                              <FormMessage />
                                            </FormItem>
                                          )}
                                        />
                                        <FormField
                                          control={routeForm.control}
                                          name={`steps.${index}.complexity`}
                                          render={({ field: complexityField }) => (
                                            <FormItem>
                                              <FormLabel>Складність</FormLabel>
                                              <Select
                                                value={complexityField.value || "__none__"}
                                                onValueChange={(value) =>
                                                  complexityField.onChange(
                                                    value === "__none__" ? "" : value,
                                                  )
                                                }
                                              >
                                                <FormControl>
                                                  <SelectTrigger
                                                    className="w-full min-w-0"
                                                    aria-label={`Складність операції ${index + 1}`}
                                                  >
                                                    <SelectValue placeholder="—" />
                                                  </SelectTrigger>
                                                </FormControl>
                                                <SelectContent>
                                                  <SelectItem value="__none__">—</SelectItem>
                                                  {(["1", "2", "3", "4", "5"] as const).map(
                                                    (level) => (
                                                      <SelectItem key={level} value={level}>
                                                        {level}
                                                      </SelectItem>
                                                    ),
                                                  )}
                                                </SelectContent>
                                              </Select>
                                              <FormMessage />
                                            </FormItem>
                                          )}
                                        />
                                      </div>
                                    </div>
                                    <Button
                                      type="button"
                                      variant="outline"
                                      size="sm"
                                      onClick={() => remove(index)}
                                    >
                                      Прибрати
                                    </Button>
                                  </CardContent>
                                </Card>
                              </RouteTimelineItem>
                            ))}
                          </ol>
                        )}
                      </div>
                    </div>
                    <div className="border-border flex shrink-0 flex-wrap gap-2 border-t px-4 py-3">
                      <Button
                        type="button"
                        variant="outline"
                        onClick={() =>
                          append({
                            step_no: nextStepNo(),
                            operation_id: operationsQuery.data?.[0]?.id ?? 0,
                            norm_minutes: "0",
                            complexity: "",
                          })
                        }
                      >
                        Додати операцію
                      </Button>
                      <Button
                        type="button"
                        variant="outline"
                        onClick={() => {
                          routeForm.reset()
                          setRouteEditing(false)
                        }}
                      >
                        Скасувати
                      </Button>
                      <Button type="submit" disabled={saveRouteMutation.isPending}>
                        Зберегти маршрут
                      </Button>
                    </div>
                  </form>
                </Form>
              )}
            </>
          ) : (
            <div className="text-muted-foreground flex flex-1 items-center justify-center p-6 text-sm">
              Оберіть деталь у списку.
            </div>
          )}
        </aside>
      </div>

      <Sheet
        open={editing !== null}
        onOpenChange={(open) => {
          if (!open) setEditing(null)
        }}
      >
        <SheetContent
          side="right"
          className="flex h-full flex-col gap-0 data-[side=right]:w-full data-[side=right]:max-w-none data-[side=right]:sm:max-w-lg"
          showCloseButton
        >
          {editing !== null ? (
            <>
              <SheetHeader className="border-border shrink-0 border-b">
                <SheetTitle>{editing === "new" ? "Нова деталь" : "Редагувати деталь"}</SheetTitle>
                <SheetDescription>
                  {editing === "new"
                    ? "Код і назва з креслення. Файл SVG поки заглушка."
                    : `${editing.code} — ${editing.name}`}
                </SheetDescription>
              </SheetHeader>
              <Form {...partForm}>
                <form
                  className="flex min-h-0 flex-1 flex-col"
                  onSubmit={partForm.handleSubmit((values) => savePartMutation.mutate(values))}
                >
                  <div className="grid min-h-0 flex-1 gap-3 overflow-y-auto p-4">
                    <PartDrawingStub name={partNameDraft} />
                    <FormField
                      control={partForm.control}
                      name="code"
                      render={({ field }) => (
                        <FormItem>
                          <FormLabel>Код</FormLabel>
                          <FormControl>
                            <Input {...field} />
                          </FormControl>
                          <FormMessage />
                        </FormItem>
                      )}
                    />
                    <FormField
                      control={partForm.control}
                      name="name"
                      render={({ field }) => (
                        <FormItem>
                          <FormLabel>Назва</FormLabel>
                          <FormControl>
                            <Input {...field} />
                          </FormControl>
                          <FormMessage />
                        </FormItem>
                      )}
                    />
                    <FormField
                      control={partForm.control}
                      name="description"
                      render={({ field }) => (
                        <FormItem>
                          <FormLabel>Опис</FormLabel>
                          <FormControl>
                            <Textarea {...field} />
                          </FormControl>
                          <FormMessage />
                        </FormItem>
                      )}
                    />
                    {editing !== "new" ? (
                      <FormField
                        control={partForm.control}
                        name="is_active"
                        render={({ field }) => (
                          <FormItem>
                            <FormLabel>Стан</FormLabel>
                            <Select
                              value={field.value ? "true" : "false"}
                              onValueChange={(value) => field.onChange(value === "true")}
                            >
                              <FormControl>
                                <SelectTrigger aria-label="Стан деталі" className="w-full">
                                  <SelectValue />
                                </SelectTrigger>
                              </FormControl>
                              <SelectContent>
                                <SelectItem value="true">Активна</SelectItem>
                                <SelectItem value="false">Вимкнена</SelectItem>
                              </SelectContent>
                            </Select>
                            <FormMessage />
                          </FormItem>
                        )}
                      />
                    ) : null}
                    <div className="grid gap-3 rounded-lg border p-3 sm:grid-cols-2">
                      <p className="text-muted-foreground col-span-full text-xs">
                        Поля цеху · заглушки, поки немає колонок у довіднику
                      </p>
                      <StubField label="Номер креслення" value="—" />
                      <StubField label="Матеріал" value="—" />
                      <StubField label="Проєкт" value="—" />
                      <StubField label="Норма матеріалу на 1 шт" value="—" />
                    </div>
                  </div>
                  <SheetFooter className="border-border shrink-0 flex-row flex-wrap gap-2 border-t">
                    <Button type="submit" disabled={savePartMutation.isPending}>
                      Зберегти
                    </Button>
                  </SheetFooter>
                </form>
              </Form>
            </>
          ) : null}
        </SheetContent>
      </Sheet>

      <Dialog
        open={historyPart !== null}
        onOpenChange={(open) => {
          if (!open) setHistoryPart(null)
        }}
      >
        <DialogContent className="max-h-[85svh] overflow-y-auto sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Історія {historyPart?.code}</DialogTitle>
          </DialogHeader>
          {historyQuery.isLoading ? (
            <Skeleton className="h-24 w-full" />
          ) : historyQuery.isLoadingError ? (
            <p className="text-destructive text-sm">
              {historyQuery.error.message || "Не вдалося завантажити історію."}
            </p>
          ) : (historyQuery.data ?? []).length === 0 ? (
            <p className="text-muted-foreground text-sm">Подій ще немає.</p>
          ) : (
            <div className="grid gap-3">
              {(historyQuery.data ?? []).map((event) => (
                <div
                  key={event.id}
                  className="border-border grid gap-1 border-b pb-3 last:border-0"
                >
                  <p className="text-sm font-medium">{historyLine(event)}</p>
                  <p className="text-muted-foreground text-xs">
                    {formatWhen(event.created_at)}
                    {event.actor_name ? ` · ${event.actor_name}` : ""}
                  </p>
                </div>
              ))}
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  )
}
