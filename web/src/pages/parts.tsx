import { useMemo, useState } from "react"
import { zodResolver } from "@hookform/resolvers/zod"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { type ColumnDef } from "@tanstack/react-table"
import { MoreHorizontal } from "lucide-react"
import { useFieldArray, useForm } from "react-hook-form"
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
import { Skeleton } from "@/components/ui/skeleton"
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Textarea } from "@/components/ui/textarea"
import type { PageProps } from "@/types"

import { PageHeading } from "./heading"

type Part = components["schemas"]["PartOut"]
type Operation = components["schemas"]["OperationOut"]
type RouteStep = components["schemas"]["PartRouteStepOut"]
type AuditEvent = components["schemas"]["AuditEventOut"]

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
      step_no: z.number().int().positive("Вкажіть номер кроку."),
      operation_id: z.number().int().positive("Оберіть операцію."),
      norm_minutes: z
        .string()
        .trim()
        .min(1, "Вкажіть норму.")
        .refine((value) => /^\d+(\.\d+)?$/.test(value), "Вкажіть число.")
        .refine((value) => Number(value) >= 0, "Норма не може бути від’ємною."),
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

function historyLine(event: AuditEvent) {
  if (event.action === "created") return "Створено"
  const label = fieldLabel[event.field] ?? event.field
  if (event.field === "status") {
    const map: Record<string, string> = { active: "активна", disabled: "вимкнена" }
    const oldValue = map[event.old_value ?? ""] ?? event.old_value ?? "—"
    const newValue = map[event.new_value ?? ""] ?? event.new_value ?? "—"
    return `${label}: ${oldValue} → ${newValue}`
  }
  return `${label}: ${event.old_value ?? "—"} → ${event.new_value ?? "—"}`
}

function formatWhen(value: string) {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return value
  return date.toLocaleString("uk-UA", { timeZone: "Europe/Kyiv" })
}

export function PartsPage({ token, page }: PageProps) {
  const queryClient = useQueryClient()
  const [statusFilter, setStatusFilter] = useState<"true" | "false" | "all">("true")
  const [query, setQuery] = useState("")
  const [selected, setSelected] = useState<Part | null>(null)
  const [editing, setEditing] = useState<Part | null | "new">(null)
  const [historyPart, setHistoryPart] = useState<Part | null>(null)

  const partsQuery = useQuery({
    queryKey: ["parts", statusFilter, query],
    queryFn: () => {
      const params = new URLSearchParams({
        active: statusFilter,
        q: query,
        sort: "code",
        order: "asc",
      })
      return apiJson<Part[]>(`/api/parts?${params}`, { headers: authHeaders(token) })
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
        norm_minutes: String(step.norm_minutes),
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
      } else {
        setSelected((current) => (current?.id === part.id ? part : current))
      }
      await queryClient.invalidateQueries({ queryKey: ["parts"] })
    },
    onError: (error: Error) => toast.error(error.message),
  })

  const disablePartMutation = useMutation({
    mutationFn: async (part: Part) =>
      apiJson<void>(`/api/parts/${part.id}`, {
        method: "DELETE",
        headers: authHeaders(token),
      }),
    onSuccess: async (_data, part) => {
      toast.success("Деталь вимкнено.")
      setSelected((current) => (current?.id === part.id ? null : current))
      await queryClient.invalidateQueries({ queryKey: ["parts"] })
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
      await queryClient.invalidateQueries({ queryKey: ["parts"] })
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
          })),
        ),
      })
    },
    onSuccess: async () => {
      toast.success("Маршрут збережено.")
      await queryClient.invalidateQueries({ queryKey: ["part-route", selected?.id] })
      await queryClient.invalidateQueries({ queryKey: ["part-history", selected?.id] })
    },
    onError: (error: Error) => toast.error(error.message),
  })

  const columns = useMemo<ColumnDef<Part>[]>(
    () => [
      { accessorKey: "code", header: "Код" },
      { accessorKey: "name", header: "Назва" },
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
          <div className="flex justify-end">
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
                <DropdownMenuItem onSelect={() => setSelected(row.original)}>
                  {row.original.is_active ? "Маршрут" : "Переглянути маршрут"}
                </DropdownMenuItem>
                {row.original.is_active ? (
                  <DropdownMenuItem onSelect={() => setEditing(row.original)}>
                    Редагувати
                  </DropdownMenuItem>
                ) : (
                  <DropdownMenuItem
                    onSelect={() => activatePartMutation.mutate(row.original)}
                  >
                    Активувати
                  </DropdownMenuItem>
                )}
                <DropdownMenuItem onSelect={() => setHistoryPart(row.original)}>
                  Історія
                </DropdownMenuItem>
                {row.original.is_active ? (
                  <DropdownMenuItem
                    onSelect={() => disablePartMutation.mutate(row.original)}
                  >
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

  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-8 px-6 py-10">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <PageHeading title={page.title} />
        <Button type="button" onClick={() => setEditing("new")}>
          Додати
        </Button>
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <Input
          className="max-w-xs"
          placeholder="Пошук за кодом або назвою"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          aria-label="Пошук деталей"
        />
        <Tabs
          value={statusFilter}
          onValueChange={(value) => setStatusFilter(value as "true" | "false" | "all")}
        >
          <TabsList>
            <TabsTrigger value="true">Активні</TabsTrigger>
            <TabsTrigger value="false">Вимкнені</TabsTrigger>
            <TabsTrigger value="all">Усі</TabsTrigger>
          </TabsList>
        </Tabs>
      </div>

      <Card className="py-0">
        <CardContent className="px-0">
          {partsQuery.isLoading ? (
            <div className="grid gap-3 p-4">
              <Skeleton className="h-8 w-full" />
              <Skeleton className="h-8 w-full" />
            </div>
          ) : partsQuery.isError ? (
            <p className="p-4 text-sm text-destructive">
              {partsQuery.error.message || "Не вдалося завантажити деталі."}
            </p>
          ) : (
            <DataTable
              columns={columns}
              data={partsQuery.data ?? []}
              emptyMessage="Деталей немає."
            />
          )}
        </CardContent>
      </Card>

      {selected ? (
        <Card>
          <CardHeader className="flex flex-row items-center justify-between gap-4">
            <CardTitle>
              Маршрут {selected.code} — {selected.name}
            </CardTitle>
            <Button type="button" variant="outline" onClick={() => setSelected(null)}>
              Закрити
            </Button>
          </CardHeader>
          <CardContent>
            {routeQuery.isLoading ? (
              <Skeleton className="h-24 w-full" />
            ) : !selected.is_active ? (
              <div className="grid gap-3">
                <p className="text-sm text-muted-foreground">
                  Деталь вимкнено — маршрут лише для перегляду. Щоб змінити, спочатку активуйте.
                </p>
                {(routeQuery.data ?? []).length === 0 ? (
                  <p className="text-sm text-muted-foreground">Кроків ще немає.</p>
                ) : (
                  (routeQuery.data ?? []).map((step) => (
                    <div
                      key={step.id}
                      className="grid gap-1 rounded-md border border-border p-3 md:grid-cols-[6rem_1fr_8rem]"
                    >
                      <p className="text-sm font-medium">{step.step_no}</p>
                      <p className="text-sm">
                        {step.operation_code} — {step.operation_name}
                      </p>
                      <p className="text-sm">{String(step.norm_minutes)} хв</p>
                    </div>
                  ))
                )}
              </div>
            ) : (
              <Form {...routeForm}>
                <form
                  className="grid gap-4"
                  onSubmit={routeForm.handleSubmit((values) => saveRouteMutation.mutate(values))}
                >
                  <div className="grid gap-3">
                    {fields.length === 0 ? (
                      <p className="text-sm text-muted-foreground">Кроків ще немає.</p>
                    ) : null}
                    {fields.map((field, index) => (
                      <div
                        key={field.id}
                        className="grid gap-3 rounded-md border border-border p-3 md:grid-cols-[6rem_1fr_8rem_auto]"
                      >
                        <FormField
                          control={routeForm.control}
                          name={`steps.${index}.step_no`}
                          render={({ field: stepField }) => (
                            <FormItem>
                              <FormLabel>№</FormLabel>
                              <FormControl>
                                <Input
                                  type="number"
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
                                value={opField.value ? String(opField.value) : undefined}
                                onValueChange={(value) => opField.onChange(Number(value))}
                              >
                                <FormControl>
                                  <SelectTrigger aria-label={`Операція кроку ${index + 1}`}>
                                    <SelectValue placeholder="Оберіть операцію" />
                                  </SelectTrigger>
                                </FormControl>
                                <SelectContent>
                                  {(operationsQuery.data ?? []).map((operation) => (
                                    <SelectItem key={operation.id} value={String(operation.id)}>
                                      {operation.code} — {operation.name}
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
                                <Input inputMode="decimal" {...normField} />
                              </FormControl>
                              <FormMessage />
                            </FormItem>
                          )}
                        />
                        <div className="flex items-end">
                          <Button type="button" variant="outline" onClick={() => remove(index)}>
                            Прибрати
                          </Button>
                        </div>
                      </div>
                    ))}
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <Button
                      type="button"
                      variant="outline"
                      onClick={() =>
                        append({
                          step_no: nextStepNo(),
                          operation_id: operationsQuery.data?.[0]?.id ?? 0,
                          norm_minutes: "0",
                        })
                      }
                    >
                      Додати крок
                    </Button>
                    <Button type="submit" disabled={saveRouteMutation.isPending}>
                      Зберегти маршрут
                    </Button>
                  </div>
                </form>
              </Form>
            )}
          </CardContent>
        </Card>
      ) : null}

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
          ) : (historyQuery.data ?? []).length === 0 ? (
            <p className="text-sm text-muted-foreground">Подій ще немає.</p>
          ) : (
            <div className="grid gap-3">
              {(historyQuery.data ?? []).map((event) => (
                <div key={event.id} className="grid gap-1 border-b border-border pb-3 last:border-0">
                  <p className="text-sm font-medium">{historyLine(event)}</p>
                  <p className="text-xs text-muted-foreground">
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
