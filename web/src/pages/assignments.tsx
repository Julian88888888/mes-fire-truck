import { useMemo, useState } from "react"
import { zodResolver } from "@hookform/resolvers/zod"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { type ColumnDef } from "@tanstack/react-table"
import { MoreHorizontal } from "lucide-react"
import { useForm } from "react-hook-form"
import { toast } from "sonner"
import { z } from "zod"

import { apiJson, authHeaders } from "@/api/client"
import type { components } from "@/api/schema"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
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
import { Form, FormControl, FormField, FormItem, FormMessage } from "@/components/ui/form"
import { Skeleton } from "@/components/ui/skeleton"
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs"
import type { PageProps } from "@/types"

import { PageHeading } from "./heading"
import { assignmentPayload, OperationChoices } from "./operation-choices"

type Executor = components["schemas"]["ExecutorOut"]
type Operation = components["schemas"]["OperationOut"]
type Assignment = components["schemas"]["AssignmentOut"]

const statusLabel = { active: "Активний", disabled: "Вимкнений" } as const

const assignmentFormSchema = z.object({
  operationIds: z.array(z.number()),
})

type AssignmentFormValues = z.infer<typeof assignmentFormSchema>

export function AssignmentsPage({ token, me, page, onLogout }: PageProps) {
  const queryClient = useQueryClient()
  const [statusFilter, setStatusFilter] = useState<"all" | "active" | "disabled">("all")
  const [person, setPerson] = useState<Executor | null>(null)

  const executorsQuery = useQuery({
    queryKey: ["executors"],
    queryFn: () => apiJson<Executor[]>("/api/executors", { headers: authHeaders(token) }),
  })

  const dialogQuery = useQuery({
    queryKey: ["executor-operations", person?.id],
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
      return {
        operations: Array.isArray(catalog) ? catalog : [],
        selected: Array.isArray(assigned) ? assigned.map((row) => row.operation_id) : [],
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
      setPerson(null)
      await queryClient.invalidateQueries({ queryKey: ["executors"] })
    },
    onError: (error: Error) => {
      toast.error(error.message)
    },
  })

  const rows = useMemo(() => {
    const list = executorsQuery.data ?? []
    if (statusFilter === "all") return list
    return list.filter((executor) => executor.status === statusFilter)
  }, [executorsQuery.data, statusFilter])

  const columns = useMemo<ColumnDef<Executor>[]>(
    () => [
      {
        accessorKey: "surname",
        header: "Прізвище",
      },
      {
        accessorKey: "name",
        header: "Ім’я",
      },
      {
        accessorKey: "employee_code",
        header: "Код",
      },
      {
        accessorKey: "qualification_level",
        header: "Рівень кваліфікації",
        cell: ({ row }) => row.original.qualification_level ?? "",
      },
      {
        accessorKey: "status",
        header: "Стан",
        cell: ({ row }) => statusLabel[row.original.status],
      },
      {
        id: "actions",
        header: () => <span className="sr-only">Дії</span>,
        cell: ({ row }) => (
          <div className="flex justify-end">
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
    <main className="mx-auto flex max-w-6xl flex-col gap-8 px-6 py-10">
      <PageHeading title={page.title} me={me} onLogout={onLogout} />
      <Tabs
        value={statusFilter}
        onValueChange={(value) => setStatusFilter(value as "all" | "active" | "disabled")}
      >
        <TabsList>
          <TabsTrigger value="all">Усі</TabsTrigger>
          <TabsTrigger value="active">Активні</TabsTrigger>
          <TabsTrigger value="disabled">Вимкнені</TabsTrigger>
        </TabsList>
      </Tabs>
      <Card className="py-0">
        <CardContent className="px-0">
          {executorsQuery.isLoading ? (
            <div className="grid gap-3 p-4">
              <Skeleton className="h-8 w-full" />
              <Skeleton className="h-8 w-full" />
              <Skeleton className="h-8 w-full" />
            </div>
          ) : (
            <DataTable columns={columns} data={rows} emptyMessage="Виконавців немає." />
          )}
        </CardContent>
      </Card>
      <Dialog
        open={person !== null}
        onOpenChange={(open) => {
          if (!open) setPerson(null)
        }}
      >
        <DialogContent className="max-h-[85svh] overflow-y-auto sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>
              {person ? [person.surname, person.name].filter(Boolean).join(" ") : "Операції"}
            </DialogTitle>
          </DialogHeader>
          {dialogQuery.isLoading || !dialogQuery.data ? (
            <div className="grid gap-3">
              <Skeleton className="h-6 w-48" />
              <Skeleton className="h-40 w-full" />
            </div>
          ) : (
            <Form {...form}>
              <form
                className="grid gap-3"
                onSubmit={form.handleSubmit((values) => saveMutation.mutate(values))}
              >
                <p className="text-sm">
                  {person?.qualification_level
                    ? `Рівень кваліфікації: ${person.qualification_level}`
                    : "Рівень кваліфікації не задано."}
                </p>
                <FormField
                  control={form.control}
                  name="operationIds"
                  render={({ field }) => (
                    <FormItem>
                      <FormControl>
                        <OperationChoices
                          key={person?.id ?? "assignments"}
                          id="assignment-search"
                          operations={dialogQuery.data.operations}
                          selected={field.value}
                          onChange={field.onChange}
                        />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />
                <DialogFooter>
                  <Button type="submit" disabled={saveMutation.isPending}>
                    Зберегти
                  </Button>
                </DialogFooter>
              </form>
            </Form>
          )}
        </DialogContent>
      </Dialog>
    </main>
  )
}
