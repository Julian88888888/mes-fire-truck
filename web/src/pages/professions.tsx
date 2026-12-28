import { useState } from "react"
import { zodResolver } from "@hookform/resolvers/zod"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { type ColumnDef } from "@tanstack/react-table"
import { useForm } from "react-hook-form"
import { toast } from "sonner"
import { z } from "zod"

import { apiJson, authHeaders } from "@/api/client"
import type { components } from "@/api/schema"
import { RowAction } from "@/components/row-action"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { DataTable } from "@/components/ui/data-table"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Form, FormControl, FormField, FormItem, FormLabel, FormMessage } from "@/components/ui/form"
import { Input } from "@/components/ui/input"
import { Skeleton } from "@/components/ui/skeleton"
import type { PageProps } from "@/types"

import { PageHeading } from "./heading"

type Profession = components["schemas"]["ProfessionOut"]

const formSchema = z.object({
  name: z.string().trim().min(1, "Вкажіть назву.").max(200, "Назва задовга."),
})

type FormValues = z.infer<typeof formSchema>

export function ProfessionsPage({ token, page }: PageProps) {
  const queryClient = useQueryClient()
  const [query, setQuery] = useState("")
  const [formOpen, setFormOpen] = useState(false)
  const [editing, setEditing] = useState<Profession | null>(null)
  const [removing, setRemoving] = useState<Profession | null>(null)

  const professionsQuery = useQuery({
    queryKey: ["professions"],
    queryFn: () => apiJson<Profession[]>("/api/professions", { headers: authHeaders(token) }),
  })

  const form = useForm<FormValues>({
    resolver: zodResolver(formSchema),
    defaultValues: { name: "" },
  })

  const refresh = () => queryClient.invalidateQueries({ queryKey: ["professions"] })

  const saveMutation = useMutation({
    mutationFn: ({ target, name }: { target: Profession | null; name: string }) =>
      apiJson<Profession>(target ? `/api/professions/${target.id}` : "/api/professions", {
        method: target ? "PUT" : "POST",
        headers: authHeaders(token, true),
        body: JSON.stringify(target ? { name, is_active: target.is_active } : { name }),
      }),
    onSuccess: async (_saved, { target }) => {
      toast.success(target ? "Професію змінено." : "Професію додано.")
      setFormOpen(false)
      await refresh()
    },
    onError: (error: Error) => form.setError("name", { message: error.message }),
  })

  const stateMutation = useMutation({
    mutationFn: (profession: Profession) =>
      apiJson<Profession>(`/api/professions/${profession.id}`, {
        method: "PUT",
        headers: authHeaders(token, true),
        body: JSON.stringify({ name: profession.name, is_active: !profession.is_active }),
      }),
    onSuccess: async (saved) => {
      toast.success(saved.is_active ? "Професію увімкнено." : "Професію вимкнено.")
      await refresh()
    },
    onError: (error: Error) => toast.error(error.message),
  })

  const deleteMutation = useMutation({
    mutationFn: (profession: Profession) =>
      apiJson<void>(`/api/professions/${profession.id}`, {
        method: "DELETE",
        headers: authHeaders(token),
      }),
    onSuccess: async () => {
      toast.success("Професію видалено.")
      setRemoving(null)
      await refresh()
    },
    onError: async (error: Error) => {
      toast.error(error.message)
      setRemoving(null)
      await refresh()
    },
  })

  function openForm(profession: Profession | null) {
    form.reset({ name: profession?.name ?? "" })
    setEditing(profession)
    setFormOpen(true)
  }

  const needle = query.trim().toLocaleLowerCase("uk-UA")
  const rows = (professionsQuery.data ?? []).filter((row) =>
    row.name.toLocaleLowerCase("uk-UA").includes(needle),
  )

  const columns: ColumnDef<Profession>[] = [
    { accessorKey: "name", header: "Назва" },
    { accessorKey: "people_count", header: "Людей" },
    {
      accessorKey: "is_active",
      header: "Стан",
      cell: ({ row }) => (
        <Badge variant={row.original.is_active ? "secondary" : "outline"}>
          {row.original.is_active ? "Активна" : "Вимкнена"}
        </Badge>
      ),
    },
    {
      id: "actions",
      header: () => <span className="sr-only">Дії</span>,
      cell: ({ row }) => {
        const profession = row.original
        return (
          <div className="flex justify-end gap-1">
            <RowAction action="edit" target={profession.name} onClick={() => openForm(profession)} />
            <RowAction
              action={profession.is_active ? "disable" : "enable"}
              target={profession.name}
              disabled={stateMutation.isPending}
              onClick={() => stateMutation.mutate(profession)}
            />
            {profession.people_count === 0 ? (
              <RowAction
                action="delete"
                target={profession.name}
                onClick={() => setRemoving(profession)}
              />
            ) : null}
          </div>
        )
      },
    },
  ]

  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-4 px-4 py-4 sm:px-6">
      <PageHeading title={page.title} />
      <div className="flex flex-wrap items-center gap-3">
        <Input
          className="max-w-xs"
          placeholder="Назва"
          aria-label="Пошук професії"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
        <Button type="button" onClick={() => openForm(null)}>
          Додати
        </Button>
      </div>
      <Card className="py-0">
        <CardContent className="px-0">
          {professionsQuery.isLoading ? (
            <div className="grid gap-3 p-4">
              <Skeleton className="h-8 w-full" />
              <Skeleton className="h-8 w-full" />
            </div>
          ) : professionsQuery.isError ? (
            <p className="p-4 text-sm text-destructive">{professionsQuery.error.message}</p>
          ) : (
            <DataTable
              columns={columns}
              data={rows}
              emptyMessage={needle ? "Нічого не знайдено." : "Професій ще немає."}
            />
          )}
        </CardContent>
      </Card>
      <Dialog open={formOpen} onOpenChange={setFormOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{editing ? "Редагувати професію" : "Нова професія"}</DialogTitle>
            <DialogDescription>
              {editing
                ? "Нова назва з’явиться в усіх людей із цією професією."
                : "Після збереження професію можна призначити на сторінці «Люди»."}
            </DialogDescription>
          </DialogHeader>
          <Form {...form}>
            <form
              className="grid gap-4"
              onSubmit={form.handleSubmit(({ name }) =>
                saveMutation.mutate({ target: editing, name }),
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
            <DialogDescription>Професія зникне з довідника. Її ніхто не має.</DialogDescription>
          </DialogHeader>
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
