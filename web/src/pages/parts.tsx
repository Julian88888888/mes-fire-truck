import { useMemo, useState, type ReactNode } from "react"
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
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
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
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet"
import { Skeleton } from "@/components/ui/skeleton"
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Textarea } from "@/components/ui/textarea"
import type { PageProps } from "@/types"

import { PageHeading } from "./heading"

type Part = components["schemas"]["PartOut"]
type PartList = components["schemas"]["PartListOut"]
type Operation = components["schemas"]["OperationOut"]
type RouteStep = components["schemas"]["PartRouteStepOut"]
type AuditEvent = components["schemas"]["AuditEventOut"]

const PAGE_SIZE = 50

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
  const [routeFilter, setRouteFilter] = useState<"all" | "true" | "false">(routeFromQuery)
  const [operationFilter, setOperationFilter] = useState<string>("all")
  const [query, setQuery] = useState(queryFromUrl)
  const [pageIndex, setPageIndex] = useState(0)
  const [selected, setSelected] = useState<Part | null>(null)
  const [routeEditing, setRouteEditing] = useState(false)
  const [editing, setEditing] = useState<Part | null | "new">(null)
  const [historyPart, setHistoryPart] = useState<Part | null>(null)
  const [routeQuerySeen, setRouteQuerySeen] = useState(routeFromQuery)
  const [searchQuerySeen, setSearchQuerySeen] = useState(queryFromUrl)
  const [openedPartSeen, setOpenedPartSeen] = useState<number | null>(null)
  if (routeFromQuery !== routeQuerySeen) {
    setRouteQuerySeen(routeFromQuery)
    setRouteFilter(routeFromQuery)
    setPageIndex(0)
  }
  if (queryFromUrl !== searchQuerySeen) {
    setSearchQuerySeen(queryFromUrl)
    setQuery(queryFromUrl)
    setPageIndex(0)
    if (queryFromUrl) setStatusFilter("all")
  }

  const partsQuery = useQuery({
    queryKey: ["parts", statusFilter, routeFilter, operationFilter, query, pageIndex],
    queryFn: () => {
      const params = new URLSearchParams({
        active: statusFilter,
        has_route: routeFilter,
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

  const partForm = useForm<PartFormValues>({
    resolver: zodResolver(partFormSchema),
    values: {
      code: editing && editing !== "new" ? editing.code : "",
      name: editing && editing !== "new" ? editing.name : "",
      description: editing && editing !== "new" ? editing.description : "",
      is_active: editing && editing !== "new" ? editing.is_active : true,
    },
  })

  const routeForm = useForm<RouteFormValues>({
    resolver: zodResolver(routeFormSchema),
    values: {
      steps: (routeQuery.data ?? []).map((step) => ({
        step_no: step.step_no,
        operation_id: step.operation_id,
        norm_minutes: formatNorm(step.norm_minutes),
        complexity:
          step.complexity === null || step.complexity === undefined
            ? ""
            : (String(step.complexity) as "1" | "2" | "3" | "4" | "5"),
      })),
    },
  })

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
      } else {
        setSelected((current) => (current?.id === part.id ? part : current))
      }
      await syncPartsPage()
    },
    onError: (error: Error) => toast.error(error.message),
  })

  async function syncPartsPage() {
    const listKey = ["parts", statusFilter, routeFilter, operationFilter, query, pageIndex] as const
    await queryClient.invalidateQueries({ queryKey: ["parts"] })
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
    mutationFn: async (values: RouteFormValues) => {
      if (!selected) throw new Error("Немає деталі.")
      return apiJson<RouteStep[]>(`/api/parts/${selected.id}/route`, {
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
    onSuccess: async (steps) => {
      toast.success("Маршрут збережено.")
      setRouteEditing(false)
      setSelected((current) => {
        if (!current) return current
        const maxComplexity = steps.reduce<number | null>((max, step) => {
          if (step.complexity == null) return max
          return max == null ? step.complexity : Math.max(max, step.complexity)
        }, null)
        return {
          ...current,
          route_step_count: steps.length,
          max_complexity: maxComplexity,
        }
      })
      await queryClient.invalidateQueries({ queryKey: ["part-route", selected?.id] })
      await queryClient.invalidateQueries({ queryKey: ["part-history", selected?.id] })
      await syncPartsPage()
    },
    onError: (error: Error) => toast.error(error.message),
  })

  const columns = useMemo<ColumnDef<Part>[]>(
    () => [
      { accessorKey: "code", header: "Код" },
      { accessorKey: "name", header: "Назва" },
      {
        accessorKey: "route_step_count",
        header: "Операцій",
        cell: ({ row }) => {
          const count = row.original.route_step_count ?? 0
          return <span className="text-muted-foreground">{count > 0 ? count : "—"}</span>
        },
      },
      {
        accessorKey: "max_complexity",
        header: "Складність",
        cell: ({ row }) => {
          const value = row.original.max_complexity
          return value == null ? (
            <span className="text-muted-foreground">—</span>
          ) : (
            <Badge variant="outline">до {value}</Badge>
          )
        },
      },
      {
        accessorKey: "is_active",
        header: "Стан",
        cell: ({ row }) => (
          <Badge variant={row.original.is_active ? "default" : "secondary"}>
            {statusLabel[String(row.original.is_active) as "true" | "false"]}
          </Badge>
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
                <DropdownMenuItem
                  onSelect={() => {
                    setSelected(row.original)
                    setRouteEditing(false)
                  }}
                >
                  {row.original.is_active ? "Маршрут" : "Переглянути маршрут"}
                </DropdownMenuItem>
                {row.original.is_active ? (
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
                {row.original.is_active ? (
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
    [activatePartMutation, disablePartMutation],
  )

  function nextStepNo() {
    const numbers = fields.map((step) => Number(step.step_no) || 0)
    const max = numbers.length ? Math.max(...numbers) : 0
    return max + 10
  }

  const parts = partsQuery.data?.items ?? []
  const total = partsQuery.data?.total ?? 0
  if (openPartId && openedPartSeen !== openPartId && partsQuery.data) {
    const match = parts.find((part) => part.id === openPartId)
    if (match) {
      setOpenedPartSeen(openPartId)
      setSelected(match)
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

  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-4 px-4 py-4 sm:px-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <PageHeading title={page.title} />
        <Button type="button" onClick={() => setEditing("new")}>
          Додати
        </Button>
      </div>

      <div className="flex flex-col gap-3">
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
          <Select
            value={operationFilter}
            onValueChange={(value) => {
              setOperationFilter(value)
              setPageIndex(0)
            }}
          >
            <SelectTrigger className="w-[16rem]" aria-label="Фільтр за операцією">
              <SelectValue placeholder="Операція в маршруті" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">Усі операції</SelectItem>
              {(operationsQuery.data ?? []).map((operation) => (
                <SelectItem key={operation.id} value={String(operation.id)}>
                  {operation.code} — {operation.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="flex flex-wrap items-center gap-3">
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
          <Tabs
            value={routeFilter}
            onValueChange={(value) => {
              setRouteFilter(value as "all" | "true" | "false")
              setPageIndex(0)
            }}
          >
            <TabsList>
              <TabsTrigger value="all">Будь-який маршрут</TabsTrigger>
              <TabsTrigger value="true">З маршрутом</TabsTrigger>
              <TabsTrigger value="false">Без маршруту</TabsTrigger>
            </TabsList>
          </Tabs>
          <p className="text-muted-foreground text-sm">
            {total === 0 ? "Нічого не знайдено" : `Показано ${from}–${to} з ${total}`}
          </p>
        </div>
      </div>

      <Card className="py-0">
        <CardContent className="px-0">
          {partsQuery.isLoading ? (
            <div className="grid gap-3 p-4">
              <Skeleton className="h-8 w-full" />
              <Skeleton className="h-8 w-full" />
            </div>
          ) : partsQuery.isError ? (
            <p className="text-destructive p-4 text-sm">
              {partsQuery.error.message || "Не вдалося завантажити деталі."}
            </p>
          ) : (
            <DataTable
              columns={columns}
              data={parts}
              emptyMessage="Деталей немає."
              isRowSelected={(row) => selected?.id === row.original.id}
              onRowClick={(row) => {
                setSelected(row.original)
                setRouteEditing(false)
              }}
            />
          )}
        </CardContent>
      </Card>

      {total > PAGE_SIZE ? (
        <div className="flex flex-wrap items-center justify-between gap-3">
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

      <Sheet
        open={selected !== null}
        onOpenChange={(open) => {
          if (!open) {
            setSelected(null)
            setRouteEditing(false)
          }
        }}
      >
        <SheetContent
          side="right"
          className="flex h-full flex-col gap-0 data-[side=right]:w-full data-[side=right]:max-w-none data-[side=right]:sm:max-w-3xl"
          showCloseButton
        >
          {selected ? (
            <>
              <SheetHeader className="border-border shrink-0 border-b">
                <SheetTitle>Маршрут деталі</SheetTitle>
                <SheetDescription asChild>
                  <div className="grid gap-2 pt-1">
                    <p className="text-foreground text-base font-medium">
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
                </SheetDescription>
              </SheetHeader>

              {routeQuery.isLoading ? (
                <div className="p-4">
                  <Skeleton className="h-24 w-full" />
                </div>
              ) : routeQuery.isError ? (
                <p className="text-destructive p-4 text-sm">
                  {routeQuery.error.message || "Не вдалося завантажити маршрут."}
                </p>
              ) : !selected.is_active || !routeEditing ? (
                <>
                  <div className="min-h-0 flex-1 overflow-y-auto p-4">
                    <div className="grid gap-3">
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
                    </div>
                  </div>
                  {selected.is_active ? (
                    <SheetFooter className="border-border shrink-0 flex-row flex-wrap gap-2 border-t">
                      <Button type="button" onClick={() => setRouteEditing(true)}>
                        Редагувати маршрут
                      </Button>
                    </SheetFooter>
                  ) : null}
                </>
              ) : (
                <Form {...routeForm}>
                  <form
                    className="flex min-h-0 flex-1 flex-col"
                    onSubmit={routeForm.handleSubmit((values) => saveRouteMutation.mutate(values))}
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
                                  <CardContent className="grid gap-2 md:grid-cols-[minmax(0,1fr)_auto] md:items-end">
                                    <div className="grid gap-2 md:grid-cols-[4.5rem_minmax(0,1fr)_6.5rem_7.5rem]">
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
                                            <Select
                                              value={
                                                opField.value ? String(opField.value) : undefined
                                              }
                                              onValueChange={(value) =>
                                                opField.onChange(Number(value))
                                              }
                                            >
                                              <FormControl>
                                                <SelectTrigger
                                                  className="w-full min-w-0"
                                                  aria-label={`Операція ${index + 1}`}
                                                >
                                                  <SelectValue placeholder="Оберіть операцію" />
                                                </SelectTrigger>
                                              </FormControl>
                                              <SelectContent>
                                                {(operationsQuery.data ?? []).map((operation) => (
                                                  <SelectItem
                                                    key={operation.id}
                                                    value={String(operation.id)}
                                                  >
                                                    {operation.name}
                                                  </SelectItem>
                                                ))}
                                              </SelectContent>
                                            </Select>
                                            <FormMessage />
                                          </FormItem>
                                        )}
                                      />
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
                    <SheetFooter className="border-border shrink-0 flex-row flex-wrap gap-2 border-t">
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
                    </SheetFooter>
                  </form>
                </Form>
              )}
            </>
          ) : null}
        </SheetContent>
      </Sheet>

      <Dialog
        open={editing !== null}
        onOpenChange={(open) => {
          if (!open) setEditing(null)
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{editing === "new" ? "Нова деталь" : "Редагувати деталь"}</DialogTitle>
          </DialogHeader>
          <Form {...partForm}>
            <form
              className="grid gap-3"
              onSubmit={partForm.handleSubmit((values) => savePartMutation.mutate(values))}
            >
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
                          <SelectTrigger aria-label="Стан деталі">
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
              <DialogFooter>
                <Button type="submit" disabled={savePartMutation.isPending}>
                  Зберегти
                </Button>
              </DialogFooter>
            </form>
          </Form>
        </DialogContent>
      </Dialog>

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
          ) : historyQuery.isError ? (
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
