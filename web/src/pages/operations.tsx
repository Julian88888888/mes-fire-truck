import { useState } from "react"
import { zodResolver } from "@hookform/resolvers/zod"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { type ColumnDef } from "@tanstack/react-table"
import {
  ArrowDown,
  ArrowUp,
  CircleCheck,
  CopyCheck,
  Plus,
  PowerOff,
  Search,
  TriangleAlert,
} from "lucide-react"
import { useForm, useWatch } from "react-hook-form"
import { toast } from "sonner"
import { z } from "zod"

import { apiJson, authHeaders } from "@/api/client"
import type { components } from "@/api/schema"
import { RowAction } from "@/components/row-action"
import { tintClass } from "@/components/tint"
import { Button } from "@/components/ui/button"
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
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Textarea } from "@/components/ui/textarea"
import { IconTile, TintBadge } from "@/components/visuals"
import { cn } from "@/lib/utils"
import type { PageProps } from "@/types"

import { PageHeading } from "./heading"
import {
  groupByOperation,
  groupById,
  operationGroup,
  operationGroups,
  similarKey,
  similarNames,
  type OperationGroupId,
} from "./operation-groups"
import { QueryCard } from "./query-card"

type Operation = components["schemas"]["OperationOut"]
type SortKey = "code" | "name"
type StateFilter = "true" | "false" | "all"

const formSchema = z.object({
  name: z.string().trim().min(1, "Вкажіть назву."),
  description: z.string(),
  // Порожньо — групу підказує назва.
  group: z.custom<OperationGroupId>().nullable(),
  isActive: z.boolean(),
})

type FormValues = z.infer<typeof formSchema>

const collator = new Intl.Collator("uk-UA", { numeric: true })
const quoted = (rows: Operation[]) => rows.map((row) => `«${row.name}»`).join(", ")

export function OperationsPage({ token, page }: PageProps) {
  const queryClient = useQueryClient()
  const can = (action: "create" | "update" | "delete") =>
    (page.routes ?? []).includes(`operations.${action}`)
  const [query, setQuery] = useState("")
  const [state, setState] = useState<StateFilter>("true")
  const [group, setGroup] = useState<OperationGroupId | null>(null)
  const [onlySimilar, setOnlySimilar] = useState(false)
  const [sort, setSort] = useState<{ key: SortKey; descending: boolean }>({
    key: "code",
    descending: false,
  })
  const [formOpen, setFormOpen] = useState(false)
  const [editing, setEditing] = useState<Operation | null>(null)
  const [removing, setRemoving] = useState<Operation | null>(null)

  // Довідник невеликий, тож беремо його цілим: групи й схожі назви рахуються з усіх рядків.
  const operationsQuery = useQuery({
    queryKey: ["operations", "catalog"],
    staleTime: 0,
    queryFn: () =>
      apiJson<Operation[]>("/api/operations?active=all", { headers: authHeaders(token) }),
  })

  const form = useForm<FormValues>({
    resolver: zodResolver(formSchema),
    defaultValues: { name: "", description: "", group: null, isActive: true },
  })
  const typedName = useWatch({ control: form.control, name: "name" })

  const refresh = () =>
    Promise.all(
      ["operations", "accounting-history"].map((key) =>
        queryClient.invalidateQueries({ queryKey: [key] }),
      ),
    )

  const saveMutation = useMutation({
    mutationFn: ({ target, values }: { target: Operation | null; values: FormValues }) => {
      const { name, description, isActive } = values
      const group_code = values.group ?? operationGroup(name).id
      return apiJson<Operation>(target ? `/api/operations/${target.id}` : "/api/operations", {
        method: target ? "PUT" : "POST",
        headers: authHeaders(token, true),
        body: JSON.stringify(
          target
            ? { name, description, group_code, is_active: isActive }
            : { name, description, group_code },
        ),
      })
    },
    onSuccess: async (_saved, { target }) => {
      toast.success(target ? "Операцію змінено." : "Операцію додано.")
      setFormOpen(false)
      await refresh()
    },
    onError: (error: Error) => form.setError("root", { message: error.message }),
  })

  const deleteMutation = useMutation({
    mutationFn: (operation: Operation) =>
      apiJson<void>(`/api/operations/${operation.id}`, {
        method: "DELETE",
        headers: authHeaders(token),
      }),
    onSuccess: async () => {
      toast.success("Операцію вимкнено.")
      setRemoving(null)
      await refresh()
    },
  })

  function openForm(operation: Operation | null) {
    form.reset({
      name: operation?.name ?? "",
      description: operation?.description ?? "",
      group: operation?.group_code ?? null,
      isActive: operation?.is_active ?? true,
    })
    setEditing(operation)
    setFormOpen(true)
  }

  function toggleSort(key: SortKey) {
    setSort((current) => ({ key, descending: current.key === key && !current.descending }))
  }

  const all = operationsQuery.data ?? []
  const active = all.filter((row) => row.is_active)
  const inState = state === "all" ? all : all.filter((row) => String(row.is_active) === state)
  const similar = similarNames(active)
  const similarIds = new Set(similar.flat().map((row) => row.id))
  const showSimilar = onlySimilar && similar.length > 0

  const needle = query.trim().toLocaleLowerCase("uk-UA")
  const rows = (showSimilar ? active.filter((row) => similarIds.has(row.id)) : inState)
    .filter((row) => showSimilar || !group || groupById(row.group_code).id === group)
    .filter((row) => `${row.code} ${row.name}`.toLocaleLowerCase("uk-UA").includes(needle))
    .sort((left, right) => {
      const order = collator.compare(left[sort.key], right[sort.key])
      return sort.descending ? -order : order
    })
  // Схожі назви мають стояти поруч, інакше їх не порівняти.
  if (showSimilar) {
    rows.sort((left, right) => collator.compare(similarKey(left.name), similarKey(right.name)))
  }

  const typed = typedName.trim()
  const typedSimilar = typed
    ? active.filter((row) => row.id !== editing?.id && similarKey(row.name) === similarKey(typed))
    : []

  const sortHeader = (key: SortKey, label: string) => {
    const Arrow = sort.descending ? ArrowDown : ArrowUp
    return (
      <Button
        type="button"
        variant="ghost"
        size="sm"
        className="-ml-2.5"
        onClick={() => toggleSort(key)}
      >
        {label}
        {sort.key === key && !showSimilar ? (
          <Arrow role="img" aria-label={sort.descending ? "за спаданням" : "за зростанням"} />
        ) : null}
      </Button>
    )
  }

  const columns: ColumnDef<Operation>[] = [
    {
      accessorKey: "code",
      // На телефоні код поступається місцем кнопкам дій.
      header: () => <div className="max-sm:hidden">{sortHeader("code", "Код")}</div>,
      cell: ({ row }) => (
        <span className="text-muted-foreground tabular-nums max-sm:hidden">
          {row.original.code}
        </span>
      ),
    },
    {
      accessorKey: "name",
      header: () => sortHeader("name", "Назва"),
      cell: ({ row }) => {
        const look = groupById(row.original.group_code)
        return (
          <div className="flex min-w-32 items-center gap-3 whitespace-normal sm:min-w-40">
            <span className="contents max-sm:hidden">
              <IconTile icon={look.icon} tint={look.tint} size="sm" />
            </span>
            <span className="font-medium">{row.original.name}</span>
          </div>
        )
      },
    },
    {
      id: "group",
      // На вузькому екрані групу показує іконка, щоб дії рядка лишалися на видноті.
      header: () => <span className="hidden md:inline">Група</span>,
      cell: ({ row }) => (
        <span className="text-muted-foreground hidden md:inline">
          {groupById(row.original.group_code).label}
        </span>
      ),
    },
    {
      accessorKey: "routes_count",
      header: () => <span className="hidden md:inline">Маршрути</span>,
      cell: ({ row }) => (
        <span className="text-muted-foreground hidden tabular-nums md:inline">
          {row.original.routes_count}
        </span>
      ),
    },
    {
      accessorKey: "people_count",
      header: "Уміють",
      cell: ({ row }) => {
        const { is_active, people_count, routes_count } = row.original
        if (people_count > 0) return <span className="tabular-nums">{people_count}</span>
        // Тривожно лише тоді, коли операція потрібна в маршруті, а виконати її нікому.
        return is_active && routes_count > 0 ? (
          <TintBadge tint="amber" icon={TriangleAlert}>
            <span className="max-sm:sr-only">Нікого</span>
          </TintBadge>
        ) : (
          <span className="text-muted-foreground">Нікого</span>
        )
      },
    },
    {
      accessorKey: "is_active",
      header: () => <span className="max-sm:sr-only">Стан</span>,
      cell: ({ row }) =>
        row.original.is_active ? (
          <TintBadge tint="green" icon={CircleCheck} className="max-sm:hidden">
            <span className="max-md:sr-only">Активна</span>
          </TintBadge>
        ) : (
          <TintBadge tint="gray" icon={PowerOff}>
            <span className="max-md:sr-only">Вимкнена</span>
          </TintBadge>
        ),
    },
    {
      id: "actions",
      header: () => <span className="sr-only">Дії</span>,
      cell: ({ row }) => {
        const operation = row.original
        return (
          <div className="flex justify-end gap-1">
            {can("update") ? (
              <RowAction
                action="edit"
                target={operation.name}
                onClick={() => openForm(operation)}
              />
            ) : null}
            {operation.is_active && can("delete") ? (
              <RowAction
                action="delete"
                target={operation.name}
                onClick={() => {
                  deleteMutation.reset()
                  setRemoving(operation)
                }}
              />
            ) : null}
          </div>
        )
      },
    },
  ]

  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-4 px-4 py-4 sm:px-6">
      <PageHeading title={page.title}>
        {can("create") ? (
          <Button type="button" onClick={() => openForm(null)}>
            <Plus aria-hidden="true" />
            Додати
          </Button>
        ) : null}
      </PageHeading>

      {similar.length > 0 ? (
        <div
          className={cn(
            "flex flex-wrap items-center gap-x-4 gap-y-2 rounded-xl px-4 py-3",
            tintClass.amber,
          )}
        >
          <CopyCheck className="size-5 shrink-0" aria-hidden="true" />
          <p className="min-w-60 flex-1">
            <span className="font-semibold">Є схожі назви: {similar.length}.</span> Наприклад,{" "}
            {quoted(similar[0])}. Можливо, це та сама операція.
          </p>
          <Button
            type="button"
            variant="outline"
            size="sm"
            aria-pressed={showSimilar}
            className="text-foreground"
            onClick={() => setOnlySimilar(!showSimilar)}
          >
            {showSimilar ? "Повернутися до груп" : "Показати схожі"}
          </Button>
        </div>
      ) : null}

      {operationsQuery.data && !showSimilar ? (
        <div
          className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4"
          role="group"
          aria-label="Групи операцій"
        >
          {groupByOperation(inState).map((item) => {
            const pressed = group === item.group.id
            return (
              <Button
                key={item.group.id}
                type="button"
                variant="outline"
                aria-pressed={pressed}
                disabled={item.rows.length === 0 && !pressed}
                className={cn(
                  "bg-card dark:bg-card h-auto justify-start gap-2.5 rounded-xl px-3 py-2.5 text-left font-normal whitespace-normal hover:shadow-md",
                  pressed && "border-ring ring-ring ring-1",
                )}
                onClick={() => setGroup(pressed ? null : item.group.id)}
              >
                <IconTile icon={item.group.icon} tint={item.group.tint} size="sm" />
                <span className="min-w-0 flex-1 leading-tight">{item.group.label}</span>{" "}
                <span className="text-[15px] font-semibold tabular-nums">{item.rows.length}</span>
              </Button>
            )
          })}
        </div>
      ) : null}

      <div className="flex flex-wrap items-center gap-3">
        <InputGroup className="bg-card w-full max-w-xs">
          <InputGroupAddon>
            <Search aria-hidden="true" />
          </InputGroupAddon>
          <InputGroupInput
            placeholder="Код або назва"
            aria-label="Пошук"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
        </InputGroup>
        {showSimilar ? null : (
          <Select value={state} onValueChange={(value) => setState(value as StateFilter)}>
            <SelectTrigger aria-label="Стан" className="bg-card w-40">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="true">Активні</SelectItem>
              <SelectItem value="false">Вимкнені</SelectItem>
              <SelectItem value="all">Усі</SelectItem>
            </SelectContent>
          </Select>
        )}
        {operationsQuery.data ? (
          <p className="text-muted-foreground text-sm" role="status">
            Показано {rows.length} з {showSimilar ? similarIds.size : inState.length}
          </p>
        ) : null}
      </div>

      <QueryCard query={operationsQuery} className="rounded-xl">
        {() => (
          <DataTable
            columns={columns}
            data={rows}
            emptyMessage={all.length > 0 ? "Нічого не знайдено." : "Операцій ще немає."}
          />
        )}
      </QueryCard>

      <Dialog open={formOpen} onOpenChange={setFormOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{editing ? "Редагувати" : "Нова операція"}</DialogTitle>
            <DialogDescription>
              {editing ? `Код ${editing.code}.` : "Код поставить сервер."}
            </DialogDescription>
          </DialogHeader>
          <Form {...form}>
            <form
              className="grid gap-4"
              onSubmit={form.handleSubmit((values) =>
                saveMutation.mutate({ target: editing, values }),
              )}
            >
              <FormField
                control={form.control}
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
              <div aria-live="polite" className="text-sm empty:hidden">
                {typedSimilar.length > 0 ? (
                  <p className={cn("rounded-lg px-3 py-2", tintClass.amber)}>
                    Уже є схожа: {quoted(typedSimilar)}. Перевірте, чи це не та сама операція.
                  </p>
                ) : null}
              </div>
              <FormField
                control={form.control}
                name="group"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Група</FormLabel>
                    <Select
                      value={field.value ?? operationGroup(typed).id}
                      onValueChange={field.onChange}
                    >
                      <FormControl>
                        <SelectTrigger className="w-full">
                          <SelectValue />
                        </SelectTrigger>
                      </FormControl>
                      <SelectContent>
                        {operationGroups.map(({ id, label, icon: Icon }) => (
                          <SelectItem key={id} value={id}>
                            <Icon aria-hidden="true" />
                            {label}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    {field.value === null ? (
                      <p className="text-muted-foreground text-xs">
                        Підібрано за назвою, можна змінити.
                      </p>
                    ) : null}
                    <FormMessage />
                  </FormItem>
                )}
              />
              <FormField
                control={form.control}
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
              {editing ? (
                <FormField
                  control={form.control}
                  name="isActive"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>Стан операції</FormLabel>
                      <Select
                        value={String(field.value)}
                        onValueChange={(value) => field.onChange(value === "true")}
                      >
                        <FormControl>
                          <SelectTrigger className="w-full">
                            <SelectValue />
                          </SelectTrigger>
                        </FormControl>
                        <SelectContent>
                          <SelectItem value="true">Активна</SelectItem>
                          <SelectItem value="false">Вимкнена</SelectItem>
                        </SelectContent>
                      </Select>
                    </FormItem>
                  )}
                />
              ) : null}
              {form.formState.errors.root ? (
                <p role="alert" className="text-destructive text-sm">
                  {form.formState.errors.root.message}
                </p>
              ) : null}
              <DialogFooter>
                <Button type="submit" disabled={saveMutation.isPending}>
                  Зберегти
                </Button>
              </DialogFooter>
            </form>
          </Form>
        </DialogContent>
      </Dialog>
      <Dialog open={removing !== null} onOpenChange={(open) => !open && setRemoving(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Видалити {removing?.name}?</DialogTitle>
            <DialogDescription>Операція лишиться в довіднику як вимкнена.</DialogDescription>
          </DialogHeader>
          {deleteMutation.isError ? (
            <p role="alert" className="text-destructive text-sm">
              {deleteMutation.error.message}
            </p>
          ) : null}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setRemoving(null)}>
              Скасувати
            </Button>
            <Button
              type="button"
              variant="destructive"
              disabled={deleteMutation.isPending}
              onClick={() => removing && deleteMutation.mutate(removing)}
            >
              Видалити
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
