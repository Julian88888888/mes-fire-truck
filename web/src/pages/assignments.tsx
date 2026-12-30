import { useMemo, useState } from "react"
import { zodResolver } from "@hookform/resolvers/zod"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { type ColumnDef } from "@tanstack/react-table"
import {
  CircleCheck,
  Grid3x3,
  List,
  MoreHorizontal,
  PowerOff,
  Search,
  TriangleAlert,
} from "lucide-react"
import { useForm } from "react-hook-form"
import { toast } from "sonner"
import { z } from "zod"

import { apiJson, authHeaders } from "@/api/client"
import type { components } from "@/api/schema"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { DataTable } from "@/components/ui/data-table"
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Form, FormControl, FormField, FormItem, FormMessage } from "@/components/ui/form"
import {
  Pagination,
  PaginationContent,
  PaginationItem,
  PaginationNext,
  PaginationPrevious,
} from "@/components/ui/pagination"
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
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { tintClass } from "@/components/tint"
import { PersonAvatar, TintBadge } from "@/components/visuals"
import { cn } from "@/lib/utils"
import type { PageProps } from "@/types"

import { PageHeading } from "./heading"
import { groupByOperation } from "./operation-groups"
import { SkillMatrix } from "./skill-matrix"
import { assignmentPayload, OperationChoices, withAssignedOperations } from "./operation-choices"

type Executor = components["schemas"]["ExecutorOut"]
type ExecutorList = components["schemas"]["ExecutorListOut"]
type Operation = components["schemas"]["OperationOut"]
type Assignment = components["schemas"]["AssignmentOut"]

const PAGE_SIZE = 20
const statusLabel = { active: "Активний", disabled: "Вимкнений" } as const

const assignmentFormSchema = z.object({
  operationIds: z.array(z.number()),
})

type AssignmentFormValues = z.infer<typeof assignmentFormSchema>

function StatusBadge({ status }: { status: Executor["status"] }) {
  return status === "active" ? (
    <TintBadge tint="green" icon={CircleCheck}>
      {statusLabel.active}
    </TintBadge>
  ) : (
    <TintBadge tint="gray" icon={PowerOff}>
      {statusLabel.disabled}
    </TintBadge>
  )
}

/** Рівень 1–5: число й поділки поруч. */
function Level({ value }: { value: number | null }) {
  if (value == null) return <span className="text-muted-foreground">—</span>
  return (
    <div className="flex items-center gap-2">
      <span className="w-2 font-semibold tabular-nums">{value}</span>
      <span className="flex gap-0.5" aria-hidden="true">
        {[1, 2, 3, 4, 5].map((step) => (
          <span
            key={step}
            className={cn("h-3.5 w-1.5 rounded-[2px]", step <= value ? "bg-solid-blue" : "bg-state-wait")}
          />
        ))}
      </span>
    </div>
  )
}

type ExecutorOperation = NonNullable<Executor["operations"]>[number]

const operationText = (operation: ExecutorOperation) =>
  `${operation.code} ${operation.name}${operation.is_active === false ? " · вимкнена" : ""}`

/** Що людина вміє: одна операція групи показана назвою, кілька — кількістю. */
function OperationChips({ operations }: { operations: ExecutorOperation[] }) {
  return (
    <div className="flex flex-wrap gap-1.5 pt-1 sm:pl-10">
      {groupByOperation(operations).map(({ group: { id, label, icon: Icon, tint }, rows }) => {
        if (rows.length === 0) return null
        // «Інші» нічого не каже про вміння, тому там завжди назви.
        const collapsed = rows.length > 1 && id !== "other"
        const off = rows.filter((row) => row.is_active === false).length
        const chip = cn("h-6 gap-1.5 px-2.5", tintClass[tint])
        if (!collapsed) {
          return rows.map((row) => (
            <Badge key={row.operation_id} className={chip}>
              <Icon aria-hidden="true" />
              {operationText(row)}
            </Badge>
          ))
        }
        return (
          <Tooltip key={id}>
            <TooltipTrigger asChild>
              <Badge className={chip}>
                <Icon aria-hidden="true" />
                {label}
                <span className="font-semibold tabular-nums">{rows.length}</span>
                {off > 0 ? ` · вимкнених ${off}` : ""}
              </Badge>
            </TooltipTrigger>
            <TooltipContent>
              <ul>
                {rows.map((row) => (
                  <li key={row.operation_id}>{operationText(row)}</li>
                ))}
              </ul>
            </TooltipContent>
          </Tooltip>
        )
      })}
    </div>
  )
}

export function AssignmentsPage({ token, page }: PageProps) {
  const queryClient = useQueryClient()
  const canReplace = page.routes?.includes("user_operations.replace") ?? false
  const [statusFilter, setStatusFilter] = useState<"all" | "active" | "disabled">("all")
  const [view, setView] = useState<"list" | "matrix">("list")
  const [query, setQuery] = useState("")
  const [qualificationFilter, setQualificationFilter] = useState("all")
  const [operationFilter, setOperationFilter] = useState("all")
  const [operationsFilter, setOperationsFilter] = useState<"all" | "assigned" | "none">("all")
  const [pageIndex, setPageIndex] = useState(0)
  const [person, setPerson] = useState<Executor | null>(null)

  const operationsCatalogQuery = useQuery({
    queryKey: ["operations", "assignment-filter"],
    queryFn: () =>
      apiJson<Operation[]>("/api/operations?active=true&sort=name&order=asc", {
        headers: authHeaders(token),
      }),
  })

  const executorsQuery = useQuery({
    queryKey: [
      "executors",
      statusFilter,
      query,
      qualificationFilter,
      operationFilter,
      operationsFilter,
      pageIndex,
    ],
    queryFn: () => {
      const params = new URLSearchParams({
        status: statusFilter,
        q: query,
        qualification: qualificationFilter,
        operations: operationsFilter,
        limit: String(PAGE_SIZE),
        offset: String(pageIndex * PAGE_SIZE),
      })
      if (operationFilter !== "all") params.set("operation_id", operationFilter)
      return apiJson<ExecutorList>(`/api/executors?${params}`, { headers: authHeaders(token) })
    },
  })

  const dialogQuery = useQuery({
    queryKey: ["executor-operations", person?.id],
    // Чужа зміна не має скинути ще не збережені галочки.
    meta: { live: false },
    enabled: person !== null,
    queryFn: async () => {
      if (!person) throw new Error("Немає виконавця.")
      const [catalog, assigned] = await Promise.all([
        apiJson<Operation[]>("/api/operations?active=true&sort=name&order=asc", {
          headers: authHeaders(token),
        }),
        apiJson<Assignment[]>(`/api/users/${person.id}/operations`, {
          headers: authHeaders(token),
        }),
      ])
      const assignedRows = Array.isArray(assigned) ? assigned : []
      return {
        operations: withAssignedOperations(Array.isArray(catalog) ? catalog : [], assignedRows),
        selected: assignedRows.map((row) => row.operation_id),
      }
    },
  })

  const form = useForm<AssignmentFormValues>({
    resolver: zodResolver(assignmentFormSchema),
    values: {
      operationIds: dialogQuery.data?.selected ?? [],
    },
  })

  const saveMutation = useMutation({
    mutationFn: async (values: AssignmentFormValues) => {
      if (!person) throw new Error("Немає виконавця.")
      return apiJson<Assignment[]>(`/api/users/${person.id}/operations`, {
        method: "PUT",
        headers: authHeaders(token, true),
        body: JSON.stringify(assignmentPayload(values.operationIds)),
      })
    },
    onSuccess: async () => {
      toast.success("Призначення збережено.")
      await syncExecutorsPage()
      await queryClient.invalidateQueries({ queryKey: ["executor-operations", person?.id] })
      await queryClient.invalidateQueries({ queryKey: ["accounting-history"] })
    },
    onError: (error: Error) => {
      toast.error(error.message)
    },
  })

  const rows = executorsQuery.data?.items ?? []
  const total = executorsQuery.data?.total ?? 0
  const pageCount = Math.max(1, Math.ceil(total / PAGE_SIZE))

  async function syncExecutorsPage() {
    const listKey = [
      "executors",
      statusFilter,
      query,
      qualificationFilter,
      operationFilter,
      operationsFilter,
      pageIndex,
    ] as const
    await queryClient.invalidateQueries({ queryKey: ["executors"] })
    await queryClient.refetchQueries({ queryKey: listKey, exact: true })
    const data = queryClient.getQueryData<ExecutorList>(listKey)
    if (!data) return
    const nextCount = Math.max(1, Math.ceil(data.total / PAGE_SIZE))
    setPageIndex((current) => (current >= nextCount ? nextCount - 1 : current))
  }

  const columns = useMemo<ColumnDef<Executor>[]>(
    () => [
      {
        accessorKey: "surname",
        header: "Прізвище",
        cell: ({ row }) => (
          <div className="flex items-center gap-2.5">
            <PersonAvatar
              id={row.original.id}
              name={`${row.original.surname} ${row.original.name}`}
              muted={row.original.status === "disabled"}
            />
            <span className="font-semibold">{row.original.surname}</span>
          </div>
        ),
      },
      {
        accessorKey: "name",
        header: "Ім’я",
      },
      {
        accessorKey: "employee_code",
        header: "Код",
        cell: ({ row }) => (
          <span className="text-muted-foreground tabular-nums">
            {row.original.employee_code ?? "—"}
          </span>
        ),
      },
      {
        accessorKey: "qualification_level",
        header: "Рівень кваліфікації",
        cell: ({ row }) => <Level value={row.original.qualification_level} />,
      },
      {
        accessorKey: "status",
        header: "Стан",
        cell: ({ row }) => <StatusBadge status={row.original.status} />,
      },
      {
        id: "actions",
        header: () => <span className="sr-only">Дії</span>,
        cell: ({ row }) => (
          <div className="flex justify-end" onClick={(event) => event.stopPropagation()}>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button type="button" variant="outline" size="sm" aria-label={`Дії ${row.original.surname}`}>
                  <MoreHorizontal className="size-4" />
                  <span className="sr-only">Дії</span>
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem
                  onSelect={() => {
                    setPerson(row.original)
                  }}
                >
                  Операції
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        ),
      },
    ],
    [],
  )

  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-4 px-4 py-4 sm:px-6">
      <PageHeading title={page.title}>
        <Tabs value={view} onValueChange={(value) => setView(value as "list" | "matrix")}>
          <TabsList aria-label="Вигляд">
            <TabsTrigger value="list">
              <List aria-hidden="true" />
              Список
            </TabsTrigger>
            <TabsTrigger value="matrix">
              <Grid3x3 aria-hidden="true" />
              Матриця
            </TabsTrigger>
          </TabsList>
        </Tabs>
      </PageHeading>
      {view === "matrix" ? <SkillMatrix token={token} onOpen={setPerson} /> : null}
      <div className={cn("flex flex-col gap-3", view === "matrix" && "hidden")}>
        <div className="flex flex-wrap items-center gap-3">
          <InputGroup className="w-full max-w-xs bg-card">
            <InputGroupAddon>
              <Search aria-hidden="true" />
            </InputGroupAddon>
            <InputGroupInput
              placeholder="Прізвище, код або операція"
              value={query}
              onChange={(event) => {
                setQuery(event.target.value)
                setPageIndex(0)
              }}
              aria-label="Пошук виконавців"
            />
          </InputGroup>
          <Select
            value={qualificationFilter}
            onValueChange={(value) => {
              setQualificationFilter(value)
              setPageIndex(0)
            }}
          >
            <SelectTrigger className="w-[14rem]" aria-label="Фільтр за рівнем кваліфікації">
              <SelectValue placeholder="Рівень кваліфікації" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">Усі рівні</SelectItem>
              {["1", "2", "3", "4", "5"].map((level) => (
                <SelectItem key={level} value={level}>
                  {level}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Select
            value={operationFilter}
            onValueChange={(value) => {
              setOperationFilter(value)
              setPageIndex(0)
            }}
          >
            <SelectTrigger className="w-[16rem]" aria-label="Фільтр за операцією">
              <SelectValue placeholder="Операція" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">Усі операції</SelectItem>
              {(operationsCatalogQuery.data ?? []).map((operation) => (
                <SelectItem key={operation.id} value={String(operation.id)}>
                  {operation.code} — {operation.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        {operationsCatalogQuery.isLoadingError ? (
          <p className="text-sm text-destructive">
            {operationsCatalogQuery.error.message || "Не вдалося завантажити операції."}
          </p>
        ) : null}
        <div className="flex flex-wrap items-center gap-3">
          <Tabs
            value={statusFilter}
            onValueChange={(value) => {
              setStatusFilter(value as "all" | "active" | "disabled")
              setPageIndex(0)
            }}
          >
            <TabsList>
              <TabsTrigger value="all">Усі</TabsTrigger>
              <TabsTrigger value="active">Активні</TabsTrigger>
              <TabsTrigger value="disabled">Вимкнені</TabsTrigger>
            </TabsList>
          </Tabs>
          <Tabs
            value={operationsFilter}
            onValueChange={(value) => {
              setOperationsFilter(value as "all" | "assigned" | "none")
              setPageIndex(0)
            }}
          >
            <TabsList>
              <TabsTrigger value="all">Будь-які операції</TabsTrigger>
              <TabsTrigger value="assigned">З операціями</TabsTrigger>
              <TabsTrigger value="none">Без операцій</TabsTrigger>
            </TabsList>
          </Tabs>
          {executorsQuery.data ? (
            <p className="text-sm text-muted-foreground" role="status">
              Знайдено: {total}
            </p>
          ) : null}
        </div>
      </div>
      <Card className={cn("rounded-xl py-0", view === "matrix" && "hidden")}>
        <CardContent className="px-0">
          {executorsQuery.isLoading ? (
            <div className="grid gap-3 p-4">
              <Skeleton className="h-8 w-full" />
              <Skeleton className="h-8 w-full" />
              <Skeleton className="h-8 w-full" />
            </div>
          ) : executorsQuery.isLoadingError ? (
            <p className="p-4 text-sm text-destructive">
              {executorsQuery.error.message || "Не вдалося завантажити виконавців."}
            </p>
          ) : (
            <DataTable
              columns={columns}
              data={rows}
              emptyMessage="Виконавців немає."
              isRowSelected={(row) => person?.id === row.original.id}
              onRowClick={(row) => setPerson(row.original)}
              renderAfterRow={(row) => {
                const operations = row.original.operations ?? []
                if (operations.length === 0) {
                  return (
                    <div className="pt-1 sm:pl-10">
                      <TintBadge tint="amber" icon={TriangleAlert}>
                        Операцій немає.
                      </TintBadge>
                    </div>
                  )
                }
                return <OperationChips operations={operations} />
              }}
            />
          )}
        </CardContent>
      </Card>
      {view === "list" && total > PAGE_SIZE ? (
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
        open={person !== null}
        onOpenChange={(open) => {
          if (!open) setPerson(null)
        }}
      >
        <SheetContent
          side="right"
          className="flex h-full flex-col gap-0 data-[side=right]:w-full data-[side=right]:max-w-none data-[side=right]:sm:max-w-lg"
          showCloseButton
        >
          {person ? (
            <>
              <SheetHeader className="shrink-0 border-b border-border">
                <SheetTitle>Операції виконавця</SheetTitle>
                <SheetDescription asChild>
                  <div className="grid gap-2 pt-1">
                    <p className="text-base font-medium text-foreground">
                      {[person.surname, person.name].filter(Boolean).join(" ")}
                    </p>
                    <div className="flex flex-wrap items-center gap-2">
                      <StatusBadge status={person.status} />
                      {person.employee_code ? (
                        <span className="text-sm text-muted-foreground">
                          Код {person.employee_code}
                        </span>
                      ) : null}
                      <span className="text-sm text-muted-foreground">
                        {person.qualification_level
                          ? `Рівень кваліфікації: ${person.qualification_level}`
                          : "Рівень кваліфікації не задано."}
                      </span>
                    </div>
                  </div>
                </SheetDescription>
              </SheetHeader>
              {dialogQuery.isLoading || (!dialogQuery.data && !dialogQuery.isLoadingError) ? (
                <div className="grid gap-3 p-4">
                  <Skeleton className="h-6 w-48" />
                  <Skeleton className="h-40 w-full" />
                </div>
              ) : dialogQuery.isLoadingError ? (
                <p className="p-4 text-sm text-destructive">
                  {dialogQuery.error.message || "Не вдалося завантажити операції."}
                </p>
              ) : !canReplace ? (
                <ul className="grid gap-1 overflow-y-auto p-4 text-sm" aria-label="Операції">
                  {dialogQuery.data?.operations
                    .filter((operation) => dialogQuery.data.selected.includes(operation.id))
                    .map((operation) => <li key={operation.id}>{operation.name}</li>)}
                  {dialogQuery.data?.selected.length === 0 ? (
                    <li className="text-muted-foreground">Операцій ще не призначено.</li>
                  ) : null}
                </ul>
              ) : (
                <Form {...form}>
                  <form
                    className="flex min-h-0 flex-1 flex-col"
                    onSubmit={form.handleSubmit((values) => saveMutation.mutate(values))}
                  >
                    <div className="min-h-0 flex-1 overflow-y-auto p-4">
                      <FormField
                        control={form.control}
                        name="operationIds"
                        render={({ field }) => (
                          <FormItem>
                            <FormControl>
                              <OperationChoices
                                key={person.id}
                                id="assignment-search"
                                operations={dialogQuery.data?.operations ?? []}
                                selected={field.value}
                                onChange={field.onChange}
                              />
                            </FormControl>
                            <FormMessage />
                          </FormItem>
                        )}
                      />
                    </div>
                    <SheetFooter className="shrink-0 flex-row flex-wrap gap-2 border-t border-border">
                      <Button type="submit" disabled={saveMutation.isPending}>
                        Зберегти
                      </Button>
                    </SheetFooter>
                  </form>
                </Form>
              )}
            </>
          ) : null}
        </SheetContent>
      </Sheet>
    </div>
  )
}
