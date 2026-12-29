import { useEffect, useMemo, useState } from "react"
import { zodResolver } from "@hookform/resolvers/zod"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { type ColumnDef } from "@tanstack/react-table"
import { useFieldArray, useForm } from "react-hook-form"
import { Link } from "react-router-dom"
import { toast } from "sonner"
import { z } from "zod"

import { apiJson, authHeaders, readError } from "@/api/client"
import type { components } from "@/api/schema"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Checkbox } from "@/components/ui/checkbox"
import { DataTable } from "@/components/ui/data-table"
import {
  Dialog,
  DialogContent,
  DialogDescription,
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
import { Label } from "@/components/ui/label"
import {
  Pagination,
  PaginationContent,
  PaginationItem,
  PaginationNext,
  PaginationPrevious,
} from "@/components/ui/pagination"
import { ScrollArea } from "@/components/ui/scroll-area"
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
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { cn } from "@/lib/utils"
import type { PageProps } from "@/types"

import { PageHeading } from "./heading"
import { SearchCombobox } from "./search-combobox"
import { formatWhen } from "./order-time"

type ImportResult = components["schemas"]["PartsImportOut"]
type ImportRun = components["schemas"]["PartsImportRunOut"]
type ImportRunDetail = components["schemas"]["PartsImportRunDetailOut"]
type ImportRunItem = components["schemas"]["PartsImportRunItemOut"]
type ImportStep = components["schemas"]["PartsImportStepOut"]
type PartItem = components["schemas"]["PartsImportPartItem"]
type ErrorItem = components["schemas"]["PartsImportErrorItem"]
type RouteStep = components["schemas"]["PartsImportRouteStepDiff"]
type Operation = components["schemas"]["OperationOut"]
type TabId = "changed" | "added" | "renamed" | "missing" | "warnings"
type ImportMode = "all" | "new_only" | "routes_only" | "selected"
type PartOverride = {
  source: string
  code: string
  name: string
  steps: ImportStep[]
}

const TAB_LABEL: Record<TabId, string> = {
  changed: "Змінені",
  added: "Нові",
  renamed: "Перейменовані",
  missing: "Немає у файлі",
  warnings: "Попередження",
}

const MODE_LABEL: Record<ImportMode, string> = {
  all: "Усі зміни",
  new_only: "Лише нові",
  routes_only: "Лише маршрути",
  selected: "Лише вибрані",
}

const KIND_LABEL: Record<RouteStep["kind"], string> = {
  same: "",
  added: "Додано",
  removed: "Прибрано",
  changed: "Змінено",
  moved: "Переставлено",
}

type ImportOptions = {
  mode: ImportMode
  reactivate: boolean
  selectedCodes: string[]
  previewToken?: string
  overrides?: PartOverride[]
}

const editSchema = z.object({
  code: z.string().trim().min(1, "Вкажіть код."),
  name: z.string().trim().min(1, "Вкажіть назву."),
  steps: z.array(
    z.object({
      step_no: z.number().int().positive("Вкажіть номер операції."),
      operation_name: z.string().trim().min(1, "Оберіть операцію."),
      norm_minutes: z
        .string()
        .trim()
        .min(1, "Вкажіть норму.")
        .refine((value) => /^\d+(\.\d+)?$/.test(value), "Вкажіть число."),
      complexity: z.enum(["", "1", "2", "3", "4", "5"]),
    }),
  ),
})

type EditValues = z.infer<typeof editSchema>

async function sendCatalog(
  url: string,
  token: string,
  file: File,
  options: ImportOptions,
): Promise<ImportResult> {
  const body = new FormData()
  body.append("file", file)
  body.append("mode", options.mode)
  body.append("reactivate", options.reactivate ? "true" : "false")
  body.append("selected_codes", JSON.stringify(options.selectedCodes))
  body.append("overrides", JSON.stringify(options.overrides ?? []))
  if (options.previewToken) {
    body.append("preview_token", options.previewToken)
  }
  return apiJson<ImportResult>(url, {
    method: "POST",
    headers: authHeaders(token),
    body,
  })
}

function Stat({ label, value }: { label: string; value: number }) {
  return (
    <div className="border-border rounded-lg border px-3 py-2">
      <p className="text-muted-foreground text-xs">{label}</p>
      <p className="text-lg font-medium">{value}</p>
    </div>
  )
}

function itemSource(item: PartItem) {
  return item.source || `${item.code}_${item.name}`
}

function itemFileCode(item: PartItem) {
  return item.file_code || item.code
}

function itemSteps(item: PartItem): ImportStep[] {
  if (item.steps?.length) return item.steps
  return (item.route_diff?.steps ?? [])
    .filter((step) => step.kind !== "removed")
    .map((step, index) => ({
      step_no: step.step_no ?? index + 1,
      operation_name: step.operation_name,
      norm_minutes: step.norm_after ?? "0",
      complexity: step.complexity_after ?? null,
    }))
}

function formatPair(
  before: string | number | null | undefined,
  after: string | number | null | undefined,
) {
  const left = before ?? "—"
  const right = after ?? "—"
  if (String(left) === String(right)) return String(right)
  return `${left} → ${right}`
}

function tabItems(preview: ImportResult, tab: TabId): PartItem[] {
  if (tab === "changed") return preview.updated_part_items ?? []
  if (tab === "added") return preview.new_part_items ?? []
  if (tab === "renamed") return preview.renamed_part_items ?? []
  if (tab === "missing") return preview.absent_part_items ?? []
  return preview.warning_items ?? []
}

function applicableCodes(preview: ImportResult, mode: ImportMode): string[] {
  const codes = new Set<string>()
  if (mode === "all" || mode === "selected") {
    for (const item of [
      ...(preview.new_part_items ?? []),
      ...(preview.updated_part_items ?? []),
      ...(preview.renamed_part_items ?? []),
    ]) {
      codes.add(itemFileCode(item))
    }
  }
  if (mode === "new_only") {
    for (const item of preview.new_part_items ?? []) codes.add(itemFileCode(item))
  }
  if (mode === "routes_only") {
    for (const item of [
      ...(preview.updated_part_items ?? []),
      ...(preview.renamed_part_items ?? []),
    ]) {
      codes.add(itemFileCode(item))
    }
  }
  return [...codes]
}

const HISTORY_COLUMNS: ColumnDef<ImportRun>[] = [
  {
    accessorKey: "created_at",
    header: "Коли",
    cell: ({ row }) => formatWhen(row.original.created_at),
  },
  { accessorKey: "filename", header: "Файл" },
  {
    accessorKey: "mode",
    header: "Режим",
    cell: ({ row }) => MODE_LABEL[row.original.mode as ImportMode] ?? row.original.mode,
  },
  {
    accessorKey: "inserted",
    header: "Нових",
  },
  {
    accessorKey: "updated_parts",
    header: "Змінених",
  },
]

function partHref(partId: number | null | undefined, code: string | null | undefined) {
  const params = new URLSearchParams()
  if (partId) params.set("part", String(partId))
  if (code) params.set("q", code)
  return `/parts?${params}`
}

const MAX_IMPORT_BYTES = 10 * 1024 * 1024
const LIST_PAGE_SIZE = 20

function matchesPartQuery(item: PartItem, query: string) {
  const needle = query.trim().toLocaleLowerCase("uk")
  if (!needle) return true
  return [item.code, item.name, item.note]
    .join(" ")
    .toLocaleLowerCase("uk")
    .includes(needle)
}

function matchesRunItem(item: ImportRunItem, query: string) {
  const needle = query.trim().toLocaleLowerCase("uk")
  if (!needle) return true
  return [item.code, item.name].join(" ").toLocaleLowerCase("uk").includes(needle)
}

function RunItemList({
  title,
  items,
  total,
  empty,
}: {
  title: string
  items: ImportRunItem[]
  total: number
  empty: string
}) {
  return (
    <div className="flex flex-col gap-2">
      <p className="font-medium">
        {title} · {total}
      </p>
      {items.length === 0 ? (
        <p className="text-muted-foreground text-sm">{empty}</p>
      ) : (
        <ul className="flex flex-col gap-1">
          {items.map((item) => (
            <li key={`${item.part_id}-${item.code}`}>
              <Link
                className="text-primary underline-offset-4 hover:underline"
                to={partHref(item.part_id, item.code)}
              >
                {item.code} · {item.name}
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

function HistoryRunBody({
  detail,
  query,
  page,
  onQuery,
  onPage,
}: {
  detail: ImportRunDetail
  query: string
  page: number
  onQuery: (value: string) => void
  onPage: (value: number) => void
}) {
  const inserted = (detail.inserted_items ?? []).filter((item) => matchesRunItem(item, query))
  const updated = (detail.updated_items ?? []).filter((item) => matchesRunItem(item, query))
  const combined = [
    ...inserted.map((item) => ({ kind: "inserted" as const, item })),
    ...updated.map((item) => ({ kind: "updated" as const, item })),
  ]
  const pageCount = Math.max(1, Math.ceil(combined.length / LIST_PAGE_SIZE))
  const safePage = Math.min(page, pageCount - 1)
  const slice = combined.slice(safePage * LIST_PAGE_SIZE, safePage * LIST_PAGE_SIZE + LIST_PAGE_SIZE)
  const pageInserted = slice.filter((row) => row.kind === "inserted").map((row) => row.item)
  const pageUpdated = slice.filter((row) => row.kind === "updated").map((row) => row.item)
  const showInserted = inserted.length > 0 || !(detail.inserted_items ?? []).length
  const showUpdated = updated.length > 0 || !(detail.updated_items ?? []).length
  const listsSaved =
    (detail.inserted_items ?? []).length > 0 || (detail.updated_items ?? []).length > 0
  const emptyApply = detail.inserted === 0 && detail.updated_parts === 0

  return (
    <>
      <div className="flex flex-col gap-1">
        <Label htmlFor="import-run-search">Пошук деталей застосування</Label>
        <Input
          id="import-run-search"
          value={query}
          onChange={(event) => onQuery(event.target.value)}
        />
      </div>
      <ScrollArea className="h-[28rem] rounded-lg border border-border">
        <div className="flex flex-col gap-4 p-3">
          {combined.length === 0 ? (
            <p className="text-muted-foreground text-sm">
              {listsSaved
                ? "Нічого не знайдено."
                : emptyApply
                  ? "Деталей не додано й не змінено."
                  : "Для цього застосування список деталей не збережено."}
            </p>
          ) : (
            <>
              {showInserted && (pageInserted.length > 0 || inserted.length === 0) ? (
                <RunItemList
                  title="Нові"
                  items={pageInserted}
                  total={inserted.length}
                  empty="Нових деталей у цьому застосуванні немає."
                />
              ) : null}
              {showUpdated && (pageUpdated.length > 0 || updated.length === 0) ? (
                <RunItemList
                  title="Змінені"
                  items={pageUpdated}
                  total={updated.length}
                  empty="Змінених деталей у цьому застосуванні немає."
                />
              ) : null}
            </>
          )}
        </div>
      </ScrollArea>
      {combined.length > LIST_PAGE_SIZE ? (
        <Pagination>
          <PaginationContent>
            <PaginationItem>
              <PaginationPrevious
                href="#"
                text="Назад"
                onClick={(event) => {
                  event.preventDefault()
                  onPage(Math.max(0, safePage - 1))
                }}
              />
            </PaginationItem>
            <PaginationItem>
              <span className="text-muted-foreground px-2 text-sm">
                {safePage * LIST_PAGE_SIZE + 1}–
                {Math.min(combined.length, (safePage + 1) * LIST_PAGE_SIZE)} з {combined.length}
              </span>
            </PaginationItem>
            <PaginationItem>
              <PaginationNext
                href="#"
                text="Далі"
                onClick={(event) => {
                  event.preventDefault()
                  onPage(Math.min(pageCount - 1, safePage + 1))
                }}
              />
            </PaginationItem>
          </PaginationContent>
        </Pagination>
      ) : null}
    </>
  )
}

function isCatalogFile(file: File) {
  return file.name.toLowerCase().endsWith(".xlsx") && file.size <= MAX_IMPORT_BYTES
}

function ImportPartEditor({
  item,
  operations,
  busy,
  lockIdentity,
  onSave,
}: {
  item: PartItem
  operations: Operation[]
  busy: boolean
  lockIdentity: boolean
  onSave: (override: PartOverride) => void
}) {
  const form = useForm<EditValues>({
    resolver: zodResolver(editSchema),
    defaultValues: {
      code: item.code,
      name: item.name,
      steps: itemSteps(item).map((step) => ({
        step_no: step.step_no,
        operation_name: step.operation_name,
        norm_minutes: step.norm_minutes,
        complexity: step.complexity ? (String(step.complexity) as EditValues["steps"][number]["complexity"]) : "",
      })),
    },
  })
  const fields = useFieldArray({ control: form.control, name: "steps" })
  const names = useMemo(() => {
    const next = new Set(operations.map((operation) => operation.name))
    for (const step of itemSteps(item)) next.add(step.operation_name)
    return [...next]
  }, [item, operations])

  useEffect(() => {
    form.reset({
      code: item.code,
      name: item.name,
      steps: itemSteps(item).map((step) => ({
        step_no: step.step_no,
        operation_name: step.operation_name,
        norm_minutes: step.norm_minutes,
        complexity: step.complexity
          ? (String(step.complexity) as EditValues["steps"][number]["complexity"])
          : "",
      })),
    })
  }, [form, item])

  return (
    <Form {...form}>
      <form
        className="flex flex-col gap-3"
        onSubmit={form.handleSubmit((values) => {
          onSave({
            source: itemSource(item),
            code: lockIdentity ? item.code : values.code,
            name: lockIdentity ? item.name : values.name,
            steps: values.steps.map((step) => ({
              step_no: step.step_no,
              operation_name: step.operation_name,
              norm_minutes: step.norm_minutes,
              complexity: step.complexity ? Number(step.complexity) : null,
            })),
          })
        })}
      >
        {lockIdentity ? null : (
          <div className="grid gap-3 sm:grid-cols-2">
            <FormField
              control={form.control}
              name="code"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Код</FormLabel>
                  <FormControl>
                    <Input aria-label="Код позиції" {...field} />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
            <FormField
              control={form.control}
              name="name"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Назва</FormLabel>
                  <FormControl>
                    <Input aria-label="Назва позиції" {...field} />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
          </div>
        )}
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>№</TableHead>
              <TableHead>Операція</TableHead>
              <TableHead>Норма, хв</TableHead>
              <TableHead>Складність</TableHead>
              <TableHead />
            </TableRow>
          </TableHeader>
          <TableBody>
            {fields.fields.map((field, index) => (
              <TableRow key={field.id}>
                <TableCell>
                  <FormField
                    control={form.control}
                    name={`steps.${index}.step_no`}
                    render={({ field: stepField }) => (
                      <FormItem>
                        <FormControl>
                          <Input
                            type="number"
                            aria-label={`Номер операції ${index + 1}`}
                            value={stepField.value}
                            onChange={(event) => stepField.onChange(Number(event.target.value))}
                          />
                        </FormControl>
                        <FormMessage />
                      </FormItem>
                    )}
                  />
                </TableCell>
                <TableCell>
                  <FormField
                    control={form.control}
                    name={`steps.${index}.operation_name`}
                    render={({ field: opField }) => (
                      <FormItem>
                        <SearchCombobox
                          value={opField.value}
                          options={names.map((name) => ({ value: name, label: name }))}
                          placeholder="Оберіть операцію"
                          searchPlaceholder="Назва операції"
                          ariaLabel={`Операція ${index + 1}`}
                          onChange={opField.onChange}
                        />
                        <FormMessage />
                      </FormItem>
                    )}
                  />
                </TableCell>
                <TableCell>
                  <FormField
                    control={form.control}
                    name={`steps.${index}.norm_minutes`}
                    render={({ field: normField }) => (
                      <FormItem>
                        <FormControl>
                          <Input aria-label={`Норма операції ${index + 1}`} {...normField} />
                        </FormControl>
                        <FormMessage />
                      </FormItem>
                    )}
                  />
                </TableCell>
                <TableCell>
                  <FormField
                    control={form.control}
                    name={`steps.${index}.complexity`}
                    render={({ field: complexityField }) => (
                      <FormItem>
                        <Select
                          value={complexityField.value || "none"}
                          onValueChange={(value) =>
                            complexityField.onChange(value === "none" ? "" : value)
                          }
                        >
                          <FormControl>
                            <SelectTrigger aria-label={`Складність операції ${index + 1}`}>
                              <SelectValue />
                            </SelectTrigger>
                          </FormControl>
                          <SelectContent>
                            <SelectItem value="none">—</SelectItem>
                            {["1", "2", "3", "4", "5"].map((value) => (
                              <SelectItem key={value} value={value}>
                                {value}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                        <FormMessage />
                      </FormItem>
                    )}
                  />
                </TableCell>
                <TableCell>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => fields.remove(index)}
                  >
                    Прибрати
                  </Button>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            variant="outline"
            onClick={() =>
              fields.append({
                step_no: (form.getValues("steps").at(-1)?.step_no ?? 0) + 1,
                operation_name: names[0] ?? "",
                norm_minutes: "0",
                complexity: "",
              })
            }
          >
            Додати операцію
          </Button>
          <Button type="submit" disabled={busy}>
            Зберегти правку
          </Button>
        </div>
      </form>
    </Form>
  )
}

async function downloadXlsx(url: string, token: string, filename: string) {
  const response = await fetch(url, { headers: authHeaders(token) })
  if (!response.ok) {
    throw new Error(await readError(response, "Не вдалося завантажити файл."))
  }
  const blob = await response.blob()
  const href = URL.createObjectURL(blob)
  const link = document.createElement("a")
  link.href = href
  link.download = filename
  link.click()
  URL.revokeObjectURL(href)
}

export function PartsImportPage({ token, page }: PageProps) {
  const queryClient = useQueryClient()
  const [file, setFile] = useState<File | null>(null)
  const [preview, setPreview] = useState<ImportResult | null>(null)
  const [tab, setTab] = useState<TabId>("changed")
  const [selected, setSelected] = useState(0)
  const [listQuery, setListQuery] = useState("")
  const [listPage, setListPage] = useState(0)
  const [confirmOpen, setConfirmOpen] = useState(false)
  const [mode, setMode] = useState<ImportMode>("all")
  const [reactivate, setReactivate] = useState(false)
  const [selectedCodes, setSelectedCodes] = useState<string[]>([])
  const [overrides, setOverrides] = useState<PartOverride[]>([])
  const [dragging, setDragging] = useState(false)
  const [historyRunId, setHistoryRunId] = useState<number | null>(null)
  const [historyQueryText, setHistoryQueryText] = useState("")
  const [historyPage, setHistoryPage] = useState(0)
  const historyQuery = useQuery({
    queryKey: ["parts-import-history"],
    queryFn: () =>
      apiJson<ImportRun[]>("/api/parts/import/history", { headers: authHeaders(token) }),
  })
  const historyDetailQuery = useQuery({
    queryKey: ["parts-import-history", historyRunId],
    enabled: historyRunId != null,
    queryFn: () =>
      apiJson<ImportRunDetail>(`/api/parts/import/history/${historyRunId}`, {
        headers: authHeaders(token),
      }),
  })
  const operationsQuery = useQuery({
    queryKey: ["operations-active"],
    queryFn: () =>
      apiJson<Operation[]>("/api/operations?active=true&sort=name&order=asc", {
        headers: authHeaders(token),
      }),
  })

  function acceptFile(next: File | null) {
    if (next && !isCatalogFile(next)) {
      toast.error(next.size > MAX_IMPORT_BYTES ? "Файл завеликий." : "Потрібен файл Excel (.xlsx).")
      return
    }
    setFile(next)
    setPreview(null)
    setOverrides([])
  }

  const previewMutation = useMutation({
    mutationFn: ({ chosen, nextOverrides }: { chosen: File; nextOverrides: PartOverride[] }) =>
      sendCatalog("/api/parts/import/preview", token, chosen, {
        mode,
        reactivate,
        selectedCodes: mode === "selected" ? selectedCodes : [],
        overrides: nextOverrides,
      }),
    onSuccess: (result, variables) => {
      setPreview(result)
      if (!variables.nextOverrides.length) {
        setTab("changed")
        setSelected(0)
        setListQuery("")
        setListPage(0)
      }
      if (mode !== "selected") {
        setSelectedCodes(applicableCodes(result, mode))
      }
      if (result.errors.length > 0) {
        toast.error("Файл не можна застосувати, доки є помилки.")
      }
    },
    onError: (error: Error) => {
      setPreview(null)
      toast.error(error.message)
    },
  })

  const applyMutation = useMutation({
    mutationFn: (chosen: File) =>
      sendCatalog("/api/parts/import", token, chosen, {
        mode,
        reactivate,
        selectedCodes: mode === "selected" ? selectedCodes : [],
        previewToken: preview?.preview_token,
        overrides,
      }),
    onSuccess: async (result) => {
      setPreview(result)
      setConfirmOpen(false)
      toast.success(
        `Довідник оновлено: нових ${result.inserted}, змінених ${result.updated_parts}.`,
      )
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["parts"] }),
        queryClient.invalidateQueries({ queryKey: ["parts-count"] }),
        queryClient.invalidateQueries({ queryKey: ["part-route"] }),
        queryClient.invalidateQueries({ queryKey: ["part-history"] }),
        queryClient.invalidateQueries({ queryKey: ["overview"] }),
        queryClient.invalidateQueries({ queryKey: ["operations-active"] }),
        queryClient.invalidateQueries({ queryKey: ["operations", "assignment-filter"] }),
        queryClient.invalidateQueries({ queryKey: ["executor-operations"] }),
        queryClient.invalidateQueries({ queryKey: ["parts-import-history"] }),
        queryClient.invalidateQueries({ queryKey: ["accounting-all"] }),
        queryClient.invalidateQueries({ queryKey: ["accounting"] }),
        queryClient.invalidateQueries({ queryKey: ["accounting-history"] }),
      ])
    },
    onError: (error: Error) => {
      toast.error(error.message)
      if (error.message.includes("Перегляньте")) {
        setPreview(null)
        setConfirmOpen(false)
      }
    },
  })

  const busy = previewMutation.isPending || applyMutation.isPending
  const applyCount = (() => {
    if (!preview) return 0
    if (mode === "selected") return selectedCodes.length
    const codes = applicableCodes(preview, mode)
    if (codes.length > 0) return codes.length
    if (mode === "new_only") return preview.new_parts
    if (mode === "routes_only") return preview.updated_parts
    return preview.new_parts + preview.updated_parts
  })()
  const canApply = Boolean(
    file && preview && preview.errors.length === 0 && preview.preview_token && !busy,
  )
  const items = useMemo(() => (preview ? tabItems(preview, tab) : []), [preview, tab])
  const filteredItems = useMemo(
    () => items.filter((item) => matchesPartQuery(item, listQuery)),
    [items, listQuery],
  )
  const pageCount = Math.max(1, Math.ceil(filteredItems.length / LIST_PAGE_SIZE))
  const safePage = Math.min(listPage, pageCount - 1)
  const pageItems = filteredItems.slice(
    safePage * LIST_PAGE_SIZE,
    safePage * LIST_PAGE_SIZE + LIST_PAGE_SIZE,
  )
  const current = pageItems[selected] ?? pageItems[0] ?? null
  const errorItems = preview?.error_items ?? []

  function resetPreview() {
    setPreview(null)
    setOverrides([])
  }

  function toggleCode(code: string, checked: boolean) {
    setSelectedCodes((currentCodes) => {
      const next = checked
        ? [...new Set([...currentCodes, code])]
        : currentCodes.filter((item) => item !== code)
      return next
    })
    if (mode === "selected") resetPreview()
  }

  function selectVisibleCodes(checked: boolean) {
    const visible = filteredItems.map((item) => itemFileCode(item))
    setSelectedCodes((currentCodes) => {
      if (checked) return [...new Set([...currentCodes, ...visible])]
      const hide = new Set(visible)
      return currentCodes.filter((code) => !hide.has(code))
    })
    if (mode === "selected") resetPreview()
  }

  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-4 px-4 py-4 sm:px-6">
      <PageHeading title={page.title} />
      <Card>
        <CardHeader>
          <CardTitle>Цеховий файл</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <p className="text-muted-foreground text-sm">
            Аркуш «Довідник деталей» або файл 1С з маршрутами механічного цеху: нові деталі й
            операції додаються, наявні маршрути оновлюються. Порядок операцій береться з файлу; якщо
            маршрут починається із зачищення, а за ним одразу йде відрізна, відрізна стає першою. З
            1С беруться рядки з «Операци ТВ», перегляд звіряє їх зі спеціалізаціями виконавців. На
            перегляді можна виправити нові й змінені позиції. Деталі, яких немає у файлі, лишаються
            в довіднику.
          </p>
          <div
            className={cn(
              "flex flex-col gap-2 rounded-lg border border-dashed px-3 py-4",
              dragging ? "border-primary bg-muted/40" : "border-border",
            )}
            onDragOver={(event) => {
              event.preventDefault()
              setDragging(true)
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={(event) => {
              event.preventDefault()
              setDragging(false)
              acceptFile(event.dataTransfer.files[0] ?? null)
            }}
          >
            <Label htmlFor="parts-import-file">Файл Excel</Label>
            <p className="text-muted-foreground text-sm">
              Перетягніть файл .xlsx до 10 МБ або оберіть його нижче.
            </p>
            <Input
              id="parts-import-file"
              type="file"
              accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
              onChange={(event) => {
                acceptFile(event.target.files?.[0] ?? null)
              }}
            />
            {file ? <p className="text-sm">{file.name}</p> : null}
          </div>
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              variant="outline"
              onClick={() =>
                downloadXlsx("/api/parts/import/export", token, "dovidnyk-detalei.xlsx").catch(
                  (error: Error) => toast.error(error.message),
                )
              }
            >
              Вивантажити довідник
            </Button>
            <Button
              type="button"
              variant="outline"
              onClick={() =>
                downloadXlsx(
                  "/api/parts/import/template",
                  token,
                  "shablon-dovidnyk-detalei.xlsx",
                ).catch((error: Error) => toast.error(error.message))
              }
            >
              Завантажити шаблон
            </Button>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="flex flex-col gap-2">
              <Label htmlFor="parts-import-mode">Режим оновлення</Label>
              <Select
                value={mode}
                onValueChange={(value) => {
                  setMode(value as ImportMode)
                  resetPreview()
                }}
              >
                <SelectTrigger id="parts-import-mode" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {(Object.keys(MODE_LABEL) as ImportMode[]).map((id) => (
                    <SelectItem key={id} value={id}>
                      {MODE_LABEL[id]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="flex items-end gap-2 pb-1">
              <Checkbox
                id="parts-import-reactivate"
                checked={reactivate}
                onCheckedChange={(value) => {
                  setReactivate(value === true)
                  resetPreview()
                }}
              />
              <Label htmlFor="parts-import-reactivate">Увімкнути вимкнені деталі й операції</Label>
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              variant="outline"
              disabled={!file || busy}
              onClick={() => file && previewMutation.mutate({ chosen: file, nextOverrides: [] })}
            >
              Переглянути
            </Button>
            <Button type="button" disabled={!canApply} onClick={() => setConfirmOpen(true)}>
              Оновити довідник ({applyCount})
            </Button>
          </div>
        </CardContent>
      </Card>
      {preview ? (
        <Card>
          <CardHeader>
            <CardTitle>Що зміниться</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-4">
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <Stat label="Деталей у файлі" value={preview.parts} />
              <Stat label="Нових деталей" value={preview.new_parts} />
              <Stat label="Оновлених" value={preview.updated_parts} />
              <Stat label="Без змін" value={preview.unchanged_parts} />
              <Stat label="Нових операцій" value={preview.new_operations} />
              <Stat label="Перейменованих кодів" value={preview.renamed_parts} />
              <Stat label="Немає у файлі" value={preview.absent_parts} />
              <Stat label="Згорнутих маршрутів" value={preview.collapsed_routes} />
              <Stat label="Рядків у файлі" value={preview.rows} />
              <Stat label="Операцій" value={preview.operations} />
              <Stat label="Операцій маршрутів" value={preview.steps} />
              <Stat label="Порожня складність" value={preview.complexity_null ?? 0} />
              <Stat label="Нульова норма" value={preview.norm_zero ?? 0} />
              <Stat label="Немає в спеціалізаціях" value={preview.unmatched_operations ?? 0} />
              <Stat label="Операцій з ЧПК" value={preview.cnc_operations ?? 0} />
            </div>
            {preview.errors.length > 0 ? (
              <div className="flex flex-col gap-3">
                <ul className="text-destructive list-disc space-y-1 pl-5 text-sm">
                  {preview.errors.map((error: string) => (
                    <li key={error}>{error}</li>
                  ))}
                </ul>
                {errorItems
                  .filter((item: ErrorItem) => item.kind === "occupied_code")
                  .map((item: ErrorItem) => (
                    <div
                      key={`${item.code}-${item.holder_part_id}`}
                      className="border-border rounded-lg border px-3 py-2 text-sm"
                    >
                      <p>
                        Код {item.code} уже тримає деталь {item.holder_code} · {item.holder_name}.
                      </p>
                      {item.holder_part_id ? (
                        <Button asChild variant="outline" className="mt-2">
                          <Link to={partHref(item.holder_part_id, item.holder_code)}>
                            Відкрити деталь
                          </Link>
                        </Button>
                      ) : null}
                    </div>
                  ))}
              </div>
            ) : (
              <p className="text-muted-foreground text-sm">
                {reactivate
                  ? "Можна оновлювати. Вимкнені деталі й операції буде увімкнено."
                  : "Можна оновлювати. Вимкнені деталі цей імпорт не вмикає."}
              </p>
            )}
            <p className="border-border bg-muted/40 rounded-lg border px-3 py-2 text-sm">
              Відкриті завдання мають скопійований маршрут. Оновлення довідника їх не змінить.
            </p>
            <Tabs
              value={tab}
              onValueChange={(value) => {
                setTab(value as TabId)
                setSelected(0)
                setListPage(0)
                setListQuery("")
              }}
            >
              <TabsList className="flex h-auto w-full flex-wrap justify-start">
                {(Object.keys(TAB_LABEL) as TabId[]).map((id) => (
                  <TabsTrigger key={id} value={id}>
                    {TAB_LABEL[id]} · {tabItems(preview, id).length}
                  </TabsTrigger>
                ))}
              </TabsList>
            </Tabs>
            <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)]">
              <div className="border-border overflow-hidden rounded-lg border">
                <div className="border-border flex flex-col gap-2 border-b px-3 py-2">
                  <Input
                    value={listQuery}
                    onChange={(event) => {
                      setListQuery(event.target.value)
                      setListPage(0)
                      setSelected(0)
                    }}
                    placeholder="Код або назва"
                    aria-label="Пошук позицій"
                  />
                  {tab !== "missing" && filteredItems.length > 0 ? (
                    <div className="flex flex-wrap gap-2">
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => selectVisibleCodes(true)}
                      >
                        Вибрати всі
                      </Button>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => selectVisibleCodes(false)}
                      >
                        Зняти всі
                      </Button>
                    </div>
                  ) : null}
                </div>
                {items.length === 0 ? (
                  <p className="text-muted-foreground px-3 py-4 text-sm">
                    У цьому списку порожньо.
                  </p>
                ) : filteredItems.length === 0 ? (
                  <p className="text-muted-foreground px-3 py-4 text-sm">
                    За цим пошуком нічого немає.
                  </p>
                ) : (
                  <>
                    <ScrollArea className="h-[28rem]">
                      {pageItems.map((item, index) => (
                        <div
                          key={`${item.code}-${item.name}`}
                          className={cn(
                            "border-border flex items-start gap-2 border-b px-3 py-2 last:border-b-0",
                            current?.code === item.code && current?.name === item.name
                              ? "bg-muted"
                              : "bg-background",
                          )}
                        >
                          {tab !== "missing" ? (
                            <Checkbox
                              aria-label={`Вибрати ${itemFileCode(item)}`}
                              checked={selectedCodes.includes(itemFileCode(item))}
                              onCheckedChange={(value) =>
                                toggleCode(itemFileCode(item), value === true)
                              }
                            />
                          ) : null}
                          <Button
                            type="button"
                            variant="ghost"
                            className="h-auto flex-1 flex-col items-start gap-0.5 px-0 py-0 text-left"
                            onClick={() => setSelected(index)}
                          >
                            <span className="font-medium">{item.code}</span>
                            <span>{item.name}</span>
                            {item.note ? (
                              <span className="text-muted-foreground text-xs">{item.note}</span>
                            ) : null}
                          </Button>
                        </div>
                      ))}
                    </ScrollArea>
                    <div className="border-border flex flex-col gap-2 border-t px-3 py-2">
                      <p className="text-muted-foreground text-xs">
                        {safePage * LIST_PAGE_SIZE + 1}–
                        {Math.min((safePage + 1) * LIST_PAGE_SIZE, filteredItems.length)} з{" "}
                        {filteredItems.length}
                      </p>
                      {pageCount > 1 ? (
                        <Pagination>
                          <PaginationContent>
                            <PaginationItem>
                              <PaginationPrevious
                                href="#"
                                text="Назад"
                                aria-disabled={safePage === 0}
                                className={
                                  safePage === 0 ? "pointer-events-none opacity-50" : undefined
                                }
                                onClick={(event) => {
                                  event.preventDefault()
                                  if (safePage > 0) {
                                    setListPage(safePage - 1)
                                    setSelected(0)
                                  }
                                }}
                              />
                            </PaginationItem>
                            <PaginationItem>
                              <PaginationNext
                                href="#"
                                aria-disabled={safePage >= pageCount - 1}
                                className={
                                  safePage >= pageCount - 1
                                    ? "pointer-events-none opacity-50"
                                    : undefined
                                }
                                onClick={(event) => {
                                  event.preventDefault()
                                  if (safePage < pageCount - 1) {
                                    setListPage(safePage + 1)
                                    setSelected(0)
                                  }
                                }}
                              />
                            </PaginationItem>
                          </PaginationContent>
                        </Pagination>
                      ) : null}
                    </div>
                  </>
                )}
              </div>
              <div className="border-border rounded-lg border p-4 lg:sticky lg:top-4">
                {current ? (
                  <div className="flex flex-col gap-3">
                    <div>
                      <p className="font-medium">
                        {current.code} · {current.name}
                      </p>
                      <p className="text-muted-foreground text-sm">
                        {current.route_diff?.summary ?? current.note}
                      </p>
                    </div>
                    {tab === "changed" || tab === "added" ? (
                      operationsQuery.isLoading ? (
                        <p className="text-muted-foreground text-sm">Завантаження операцій…</p>
                      ) : operationsQuery.isLoadingError ? (
                        <p className="text-destructive text-sm">{operationsQuery.error.message}</p>
                      ) : (
                      <ImportPartEditor
                        item={current}
                        operations={operationsQuery.data ?? []}
                        busy={busy}
                        lockIdentity={mode === "routes_only"}
                        onSave={(override) => {
                          if (!file) return
                          const next = [
                            ...overrides.filter((item) => item.source !== override.source),
                            override,
                          ]
                          setOverrides(next)
                          previewMutation.mutate({ chosen: file, nextOverrides: next })
                        }}
                      />
                      )
                    ) : null}
                    {current.route_diff ? (
                      <Table>
                        <TableHeader>
                          <TableRow>
                            <TableHead>№ операції</TableHead>
                            <TableHead>Операція</TableHead>
                            <TableHead>Норма, хв</TableHead>
                            <TableHead>Складність</TableHead>
                            <TableHead>Зміна</TableHead>
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {current.route_diff.steps.map((step, index) => (
                            <TableRow key={`${step.operation_name}-${index}`}>
                              <TableCell>
                                {step.kind === "removed" ? "—" : (step.step_no ?? "—")}
                              </TableCell>
                              <TableCell
                                className={step.kind === "removed" ? "line-through" : undefined}
                              >
                                {step.operation_name}
                              </TableCell>
                              <TableCell>{formatPair(step.norm_before, step.norm_after)}</TableCell>
                              <TableCell>
                                {formatPair(step.complexity_before, step.complexity_after)}
                              </TableCell>
                              <TableCell>
                                {KIND_LABEL[step.kind] ? (
                                  <Badge
                                    variant={step.kind === "removed" ? "destructive" : "secondary"}
                                  >
                                    {KIND_LABEL[step.kind]}
                                  </Badge>
                                ) : null}
                              </TableCell>
                            </TableRow>
                          ))}
                        </TableBody>
                      </Table>
                    ) : (
                      <p className="text-muted-foreground text-sm">
                        Немає у файлі. Імпорт її не видаляє й не вимикає.
                      </p>
                    )}
                  </div>
                ) : (
                  <p className="text-muted-foreground text-sm">Оберіть деталь зі списку.</p>
                )}
              </div>
            </div>
          </CardContent>
        </Card>
      ) : null}
      <Card>
        <CardHeader>
          <CardTitle>Журнал імпорту</CardTitle>
        </CardHeader>
        <CardContent>
          {historyQuery.isLoading ? (
            <p className="text-muted-foreground text-sm">Завантаження журналу…</p>
          ) : historyQuery.isLoadingError ? (
            <p className="text-destructive text-sm">{historyQuery.error.message}</p>
          ) : (historyQuery.data ?? []).length === 0 ? (
            <p className="text-muted-foreground text-sm">Ще не було успішного застосування.</p>
          ) : (
            <DataTable
              columns={HISTORY_COLUMNS}
              data={historyQuery.data ?? []}
              onRowClick={(row) => {
                setHistoryRunId(row.original.id)
                setHistoryQueryText("")
                setHistoryPage(0)
              }}
            />
          )}
        </CardContent>
      </Card>
      <Sheet
        open={historyRunId != null}
        onOpenChange={(open) => {
          if (!open) {
            setHistoryRunId(null)
            setHistoryQueryText("")
            setHistoryPage(0)
          }
        }}
      >
        <SheetContent
          side="right"
          className="flex h-full flex-col gap-0 data-[side=right]:w-full data-[side=right]:max-w-none data-[side=right]:sm:max-w-xl"
          showCloseButton
        >
          <SheetHeader className="border-border shrink-0 border-b">
            <SheetTitle>Застосування імпорту</SheetTitle>
            <SheetDescription>
              {historyDetailQuery.data
                ? `${historyDetailQuery.data.filename} · ${formatWhen(historyDetailQuery.data.created_at)}`
                : "Коди деталей, які цей файл додав або змінив."}
            </SheetDescription>
          </SheetHeader>
          <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-hidden p-4">
            {historyDetailQuery.isLoading ? (
              <p className="text-muted-foreground text-sm">Завантаження застосування…</p>
            ) : historyDetailQuery.isLoadingError ? (
              <p className="text-destructive text-sm">{historyDetailQuery.error.message}</p>
            ) : historyDetailQuery.data ? (
              <HistoryRunBody
                detail={historyDetailQuery.data}
                query={historyQueryText}
                page={historyPage}
                onQuery={(value) => {
                  setHistoryQueryText(value)
                  setHistoryPage(0)
                }}
                onPage={setHistoryPage}
              />
            ) : null}
          </div>
        </SheetContent>
      </Sheet>
      <Dialog open={confirmOpen} onOpenChange={setConfirmOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Оновити довідник?</DialogTitle>
            <DialogDescription>
              Буде застосовано режим «{MODE_LABEL[mode]}» до {applyCount} деталей. Маршрути без змін
              не переписуються. Відкриті завдання зі скопійованим маршрутом не зміняться.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setConfirmOpen(false)}>
              Скасувати
            </Button>
            <Button
              type="button"
              disabled={!file || busy}
              onClick={() => file && applyMutation.mutate(file)}
            >
              Так, оновити
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
