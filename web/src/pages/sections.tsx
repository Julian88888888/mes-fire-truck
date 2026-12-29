import { useState } from "react"
import { zodResolver } from "@hookform/resolvers/zod"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { type ColumnDef } from "@tanstack/react-table"
import { useForm, useWatch } from "react-hook-form"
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
import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from "@/components/ui/form"
import { Input } from "@/components/ui/input"
import { Skeleton } from "@/components/ui/skeleton"
import type { PageProps, Person } from "@/types"

import { CheckList } from "./check-list"
import { PageHeading } from "./heading"
import { fullName, without } from "./people-list"

type Section = components["schemas"]["SectionOut"]

const formSchema = z.object({
  name: z.string().trim().min(1, "Вкажіть назву.").max(200, "Назва задовга."),
  masterIds: z.array(z.number()),
})

type FormValues = z.infer<typeof formSchema>

const masterIdsOf = (section: Section | null) =>
  (section?.masters ?? []).map((master) => master.id).sort((left, right) => left - right)

export function SectionsPage({ token, page }: PageProps) {
  const queryClient = useQueryClient()
  const [query, setQuery] = useState("")
  const [formOpen, setFormOpen] = useState(false)
  const [editing, setEditing] = useState<Section | null>(null)
  const [removing, setRemoving] = useState<Section | null>(null)

  const sectionsQuery = useQuery({
    queryKey: ["sections"],
    staleTime: 0,
    queryFn: () => apiJson<Section[]>("/api/sections", { headers: authHeaders(token) }),
  })
  const peopleQuery = useQuery({
    queryKey: ["people"],
    staleTime: 0,
    queryFn: () => apiJson<Person[]>("/api/users", { headers: authHeaders(token) }),
  })

  const form = useForm<FormValues>({
    resolver: zodResolver(formSchema),
    defaultValues: { name: "", masterIds: [] },
  })

  const pickedIds = useWatch({ control: form.control, name: "masterIds" })

  const refresh = () =>
    Promise.all(
      ["sections", "people"].map((key) => queryClient.invalidateQueries({ queryKey: [key] })),
    )

  const saveMutation = useMutation({
    mutationFn: ({ target, body }: { target: Section | null; body: Record<string, unknown> }) =>
      apiJson<Section>(target ? `/api/sections/${target.id}` : "/api/sections", {
        method: target ? "PUT" : "POST",
        headers: authHeaders(token, true),
        body: JSON.stringify(body),
      }),
    onSuccess: async (_saved, { target }) => {
      toast.success(target ? "Дільницю змінено." : "Дільницю додано.")
      setFormOpen(false)
      await refresh()
    },
    onError: async (error: Error) => {
      form.setError("root", { message: error.message })
      // Відмова часто означає, що дільницю або людину вже змінив хтось інший.
      await refresh()
    },
  })

  const stateMutation = useMutation({
    mutationFn: (section: Section) =>
      apiJson<Section>(`/api/sections/${section.id}`, {
        method: "PUT",
        headers: authHeaders(token, true),
        body: JSON.stringify({ is_active: !section.is_active }),
      }),
    onSuccess: async (saved) => {
      toast.success(saved.is_active ? "Дільницю увімкнено." : "Дільницю вимкнено.")
      await refresh()
    },
    onError: async (error: Error) => {
      toast.error(error.message)
      await refresh()
    },
  })

  const deleteMutation = useMutation({
    mutationFn: (section: Section) =>
      apiJson<void>(`/api/sections/${section.id}`, {
        method: "DELETE",
        headers: authHeaders(token),
      }),
    onSuccess: () => toast.success("Дільницю видалено."),
    onError: (error: Error) => toast.error(error.message),
    onSettled: async () => {
      setRemoving(null)
      await refresh()
    },
  })

  function openForm(section: Section | null) {
    form.reset({ name: section?.name ?? "", masterIds: masterIdsOf(section) })
    setEditing(section)
    setFormOpen(true)
  }

  function save({ name, masterIds }: FormValues) {
    // Кого тим часом видалили, того у формі вже не видно й зняти галочку не можна.
    const added = without(masterIds, currentIds).filter((id) =>
      people.some((person) => person.id === id),
    )
    const removed = without(currentIds, masterIds)
    if (!editing) {
      saveMutation.mutate({ target: null, body: { name, master_ids: added } })
      return
    }
    // Надсилаємо лише змінене, щоб стара форма не повернула чужих правок.
    const body: Record<string, unknown> = {}
    if (name !== editing.name) body.name = name
    if (added.length > 0) body.add_master_ids = added
    if (removed.length > 0) body.remove_master_ids = removed
    if (Object.keys(body).length === 0) setFormOpen(false)
    else saveMutation.mutate({ target: editing, body })
  }

  const needle = query.trim().toLocaleLowerCase("uk-UA")
  const rows = (sectionsQuery.data ?? []).filter((row) =>
    [row.name, ...row.masters.map((master) => master.name)]
      .join(" ")
      .toLocaleLowerCase("uk-UA")
      .includes(needle),
  )
  const currentIds = masterIdsOf(editing)
  const people = peopleQuery.data ?? []
  // Уже вибраного лишаємо, навіть коли він перестав бути майстром: інакше галочку не зняти.
  const masterOptions = people
    .filter(
      (person) =>
        (person.is_master && person.status === "active") ||
        currentIds.includes(person.id) ||
        pickedIds.includes(person.id),
    )
    .map((person) => ({ id: person.id, label: `${fullName(person)} · ${person.role_name}` }))
    .sort((left, right) => left.label.localeCompare(right.label, "uk-UA"))

  const columns: ColumnDef<Section>[] = [
    {
      accessorKey: "name",
      header: "Назва",
      cell: ({ row }) => <div className="min-w-44 whitespace-normal">{row.original.name}</div>,
    },
    {
      id: "masters",
      header: "Майстри",
      cell: ({ row }) =>
        row.original.masters.length > 0 ? (
          <ul className="grid gap-1">
            {row.original.masters.map((master) => (
              <li key={master.id}>
                {master.name}
                {master.status === "disabled" ? " (вимкнений)" : ""}
              </li>
            ))}
          </ul>
        ) : (
          <Badge variant="outline">Без майстра</Badge>
        ),
    },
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
        const section = row.original
        return (
          <div className="flex justify-end gap-1">
            <RowAction action="edit" target={section.name} onClick={() => openForm(section)} />
            <RowAction
              action={section.is_active ? "disable" : "enable"}
              target={section.name}
              disabled={stateMutation.isPending}
              onClick={() => stateMutation.mutate(section)}
            />
            {section.people_count === 0 && section.masters.length === 0 ? (
              <RowAction
                action="delete"
                target={section.name}
                onClick={() => setRemoving(section)}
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
          placeholder="Назва або майстер"
          aria-label="Пошук дільниці"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
        <Button type="button" onClick={() => openForm(null)}>
          Додати
        </Button>
      </div>
      <Card className="py-0">
        <CardContent className="px-0">
          {sectionsQuery.isLoading ? (
            <div className="grid gap-3 p-4">
              <Skeleton className="h-8 w-full" />
              <Skeleton className="h-8 w-full" />
            </div>
          ) : sectionsQuery.isLoadingError ? (
            <p className="text-destructive p-4 text-sm">{sectionsQuery.error.message}</p>
          ) : (
            <DataTable
              columns={columns}
              data={rows}
              emptyMessage={needle ? "Нічого не знайдено." : "Дільниць ще немає."}
            />
          )}
        </CardContent>
      </Card>
      <Dialog open={formOpen} onOpenChange={setFormOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{editing ? "Редагувати дільницю" : "Нова дільниця"}</DialogTitle>
            <DialogDescription>
              Працівників на дільницю ставлять на сторінці «Люди».
            </DialogDescription>
          </DialogHeader>
          <Form {...form}>
            <form className="grid gap-4" onSubmit={form.handleSubmit(save)}>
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
              <FormField
                control={form.control}
                name="masterIds"
                render={({ field }) => (
                  <CheckList
                    legend="Майстри"
                    options={masterOptions}
                    selected={field.value}
                    emptyMessage={
                      peopleQuery.isLoading
                        ? "Завантаження майстрів…"
                        : (peopleQuery.error?.message ?? "Активних майстрів ще немає.")
                    }
                    onChange={field.onChange}
                  />
                )}
              />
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
            <DialogDescription>
              Дільниця зникне з довідника. На ній немає людей і майстрів.
            </DialogDescription>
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
