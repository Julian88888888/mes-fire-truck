import { useMemo, useState } from "react"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { type ColumnDef } from "@tanstack/react-table"
import { Link } from "react-router-dom"
import { toast } from "sonner"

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
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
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
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { cn } from "@/lib/utils"
import type { PageProps } from "@/types"

import { PageHeading } from "./heading"
import { formatWhen } from "./order-time"

type ImportResult = components["schemas"]["PartsImportOut"]
type ImportRun = components["schemas"]["PartsImportRunOut"]
type PartItem = components["schemas"]["PartsImportPartItem"]
type ErrorItem = components["schemas"]["PartsImportErrorItem"]
type RouteStep = components["schemas"]["PartsImportRouteStepDiff"]
type TabId = "changed" | "added" | "renamed" | "missing" | "warnings"
type ImportMode = "all" | "new_only" | "routes_only" | "selected"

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
}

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
      codes.add(item.code)
    }
  }
  if (mode === "new_only") {
    for (const item of preview.new_part_items ?? []) codes.add(item.code)
  }
  if (mode === "routes_only") {
    for (const item of [
      ...(preview.updated_part_items ?? []),
      ...(preview.renamed_part_items ?? []),
    ]) {
      codes.add(item.code)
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

const MAX_IMPORT_BYTES = 5 * 1024 * 1024

function isCatalogFile(file: File) {
  return file.name.toLowerCase().endsWith(".xlsx") && file.size <= MAX_IMPORT_BYTES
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
  const [confirmOpen, setConfirmOpen] = useState(false)
  const [mode, setMode] = useState<ImportMode>("all")
  const [reactivate, setReactivate] = useState(false)
  const [selectedCodes, setSelectedCodes] = useState<string[]>([])
  const [dragging, setDragging] = useState(false)
  const historyQuery = useQuery({
    queryKey: ["parts-import-history"],
    queryFn: () =>
      apiJson<ImportRun[]>("/api/parts/import/history", { headers: authHeaders(token) }),
  })

  function acceptFile(next: File | null) {
    if (next && !isCatalogFile(next)) {
      toast.error(next.size > MAX_IMPORT_BYTES ? "Файл завеликий." : "Потрібен файл Excel (.xlsx).")
      return
    }
    setFile(next)
    setPreview(null)
  }

  const previewMutation = useMutation({
    mutationFn: (chosen: File) =>
      sendCatalog("/api/parts/import/preview", token, chosen, {
        mode,
        reactivate,
        selectedCodes: mode === "selected" ? selectedCodes : [],
      }),
    onSuccess: (result) => {
      setPreview(result)
      setTab("changed")
      setSelected(0)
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
      }),
    onSuccess: async (result) => {
      setPreview(result)
      setConfirmOpen(false)
      toast.success(
        `Довідник оновлено: нових ${result.inserted}, змінених ${result.updated_parts}.`,
      )
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["parts"] }),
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
  const current = items[selected] ?? items[0] ?? null
  const errorItems = preview?.error_items ?? []

  function resetPreview() {
    setPreview(null)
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

  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-4 px-4 py-4 sm:px-6">
      <PageHeading title={page.title} />
      <Card>
        <CardHeader>
          <CardTitle>Цеховий файл</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <p className="text-muted-foreground text-sm">
            Аркуш «Довідник деталей»: нові деталі й операції додаються, наявні маршрути оновлюються.
            Деталі, яких немає у файлі, лишаються в довіднику.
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
              Перетягніть файл .xlsx до 5 МБ або оберіть його нижче.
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
              onClick={() => file && previewMutation.mutate(file)}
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
                {items.length === 0 ? (
                  <p className="text-muted-foreground px-3 py-4 text-sm">
                    У цьому списку порожньо.
                  </p>
                ) : (
                  items.map((item, index) => (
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
                          aria-label={`Вибрати ${item.code}`}
                          checked={selectedCodes.includes(item.code)}
                          onCheckedChange={(value) => toggleCode(item.code, value === true)}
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
                  ))
                )}
              </div>
              <div className="border-border rounded-lg border p-4">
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
          ) : historyQuery.isError ? (
            <p className="text-destructive text-sm">{historyQuery.error.message}</p>
          ) : (historyQuery.data ?? []).length === 0 ? (
            <p className="text-muted-foreground text-sm">Ще не було успішного застосування.</p>
          ) : (
            <DataTable columns={HISTORY_COLUMNS} data={historyQuery.data ?? []} />
          )}
        </CardContent>
      </Card>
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
