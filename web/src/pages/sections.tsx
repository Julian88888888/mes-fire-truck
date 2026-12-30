import { useState } from "react"
import { zodResolver } from "@hookform/resolvers/zod"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import {
  ArrowRight,
  PowerOff,
  Plus,
  Search,
  TriangleAlert,
  UserPlus,
  Users,
  Warehouse,
} from "lucide-react"
import { useForm, useWatch } from "react-hook-form"
import { Link } from "react-router-dom"
import { toast } from "sonner"
import { z } from "zod"

import { apiJson, authHeaders } from "@/api/client"
import type { components } from "@/api/schema"
import { RowAction } from "@/components/row-action"
import { solidClass, type Tint } from "@/components/tint"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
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
import { Skeleton } from "@/components/ui/skeleton"
import { IconTile, PersonAvatar, TintBadge } from "@/components/visuals"
import { cn } from "@/lib/utils"
import type { PageProps, Person } from "@/types"

import { CheckList } from "./check-list"
import { PageHeading } from "./heading"
import { operationGroup } from "./operation-groups"
import { fullName, NO_PROFESSION, peopleWord, without } from "./people-list"
import { useSectionLoad } from "./summary"
import { SectionLoadMeter } from "./summary-panels"

type Section = components["schemas"]["SectionOut"]

const formSchema = z.object({
  name: z.string().trim().min(1, "Вкажіть назву.").max(200, "Назва задовга."),
  masterIds: z.array(z.number()),
})

type FormValues = z.infer<typeof formSchema>

const masterIdsOf = (section: Section | null) =>
  (section?.masters ?? []).map((master) => master.id).sort((left, right) => left - right)

/** Склад дільниці за професіями, від найчисленнішої. */
function Composition({ people }: { people: Person[] }) {
  const counts = new Map<string, number>()
  for (const person of people) {
    const name = person.profession_name ?? NO_PROFESSION
    counts.set(name, (counts.get(name) ?? 0) + 1)
  }
  if (counts.size === 0) return null
  const parts = [...counts]
    .map(([name, count]) => ({
      name,
      count,
      tint: (name === NO_PROFESSION ? "gray" : operationGroup(name).tint) as Tint,
    }))
    .sort((left, right) => right.count - left.count)
  return (
    <div className="grid gap-1.5">
      <p className="text-muted-foreground text-xs">Склад за професіями</p>
      <div className="flex h-2 gap-0.5 overflow-hidden rounded-full" aria-hidden="true">
        {parts.map((part) => (
          <span
            key={part.name}
            className={cn("grow-x", solidClass[part.tint])}
            style={{ flexGrow: part.count, flexBasis: 0 }}
          />
        ))}
      </div>
      <ul className="flex flex-wrap gap-x-3 gap-y-1 text-xs">
        {parts.map((part) => (
          <li key={part.name} className="flex items-center gap-1.5">
            <span
              aria-hidden="true"
              className={cn("size-2 rounded-[2px]", solidClass[part.tint])}
            />
            {part.name} {part.count}
          </li>
        ))}
      </ul>
    </div>
  )
}

export function SectionsPage({ token, page, sessionPages }: PageProps) {
  const queryClient = useQueryClient()
  const can = (action: "create" | "update" | "delete") =>
    (page.routes ?? []).includes(`sections.${action}`)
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

  const loadQuery = useSectionLoad(token)

  const form = useForm<FormValues>({
    resolver: zodResolver(formSchema),
    defaultValues: { name: "", masterIds: [] },
  })

  const pickedIds = useWatch({ control: form.control, name: "masterIds" })

  const refresh = () =>
    Promise.all(
      ["sections", "people", "summary"].map((key) =>
        queryClient.invalidateQueries({ queryKey: [key] }),
      ),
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
  const all = sectionsQuery.data ?? []
  const rows = all.filter((row) =>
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

  const activeSections = all.filter((row) => row.is_active)
  const withoutMaster = activeSections.filter((row) => row.masters.length === 0).length
  const placed = all.reduce((sum, row) => sum + row.people_count, 0)
  // Керівники й комора дільниці не мають, тож рахуємо лише тих, хто має цехову професію.
  const unplaced = people.filter(
    (person) =>
      person.status === "active" &&
      !person.is_master &&
      person.profession_id != null &&
      person.section_id == null,
  ).length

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
      <div className="flex flex-wrap items-center gap-3">
        <InputGroup className="bg-card w-full max-w-xs">
          <InputGroupAddon>
            <Search aria-hidden="true" />
          </InputGroupAddon>
          <InputGroupInput
            placeholder="Назва або майстер"
            aria-label="Пошук дільниці"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
        </InputGroup>
        {sectionsQuery.data ? (
          <div className="flex flex-wrap gap-1.5">
            <TintBadge tint="green" icon={Warehouse}>
              Активних: {activeSections.length}
            </TintBadge>
            <TintBadge tint="blue" icon={Users}>
              На дільницях: {placed} {peopleWord(placed)}
            </TintBadge>
            {withoutMaster > 0 ? (
              <TintBadge tint="amber" icon={TriangleAlert}>
                Не призначено майстра: {withoutMaster}
              </TintBadge>
            ) : null}
          </div>
        ) : null}
      </div>
      {sectionsQuery.isLoading ? (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          <Skeleton className="h-40 rounded-xl" />
          <Skeleton className="h-40 rounded-xl" />
        </div>
      ) : sectionsQuery.isLoadingError ? (
        <p className="text-destructive text-sm">{sectionsQuery.error.message}</p>
      ) : (
        <>
          {loadQuery.isError ? (
            <p className="text-destructive text-sm">Не вдалося отримати завантаження дільниць.</p>
          ) : null}
          {rows.length === 0 ? (
            <p className="text-muted-foreground text-sm">
              {needle ? "Нічого не знайдено." : "Дільниць ще немає."}
            </p>
          ) : null}
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {rows.map((section) => {
              const look = operationGroup(section.name)
              const load = loadQuery.data?.find((row) => row.id === section.id)
              return (
                <Card
                  key={section.id}
                  role="article"
                  aria-label={section.name}
                  className={cn(
                    "rounded-xl [--card-spacing:--spacing(3.5)]",
                    !section.is_active && "bg-muted/60",
                  )}
                >
                  <CardContent className="grid content-start gap-3">
                    <div className="flex items-start gap-3">
                      <IconTile
                        icon={look.id === "other" ? Warehouse : look.icon}
                        tint={section.is_active ? look.tint : "gray"}
                      />
                      <div className="min-w-0 flex-1">
                        <h2 className="text-[15px] font-semibold break-words">{section.name}</h2>
                        <p className="text-muted-foreground">Людей: {section.people_count}</p>
                      </div>
                      <div className="flex justify-end gap-1">
                        {can("update") ? (
                          <>
                            <RowAction
                              action="edit"
                              target={section.name}
                              onClick={() => openForm(section)}
                            />
                            <RowAction
                              action={section.is_active ? "disable" : "enable"}
                              target={section.name}
                              disabled={stateMutation.isPending}
                              onClick={() => stateMutation.mutate(section)}
                            />
                          </>
                        ) : null}
                        {can("delete") &&
                        section.people_count === 0 &&
                        section.masters.length === 0 ? (
                          <RowAction
                            action="delete"
                            target={section.name}
                            onClick={() => setRemoving(section)}
                          />
                        ) : null}
                      </div>
                    </div>
                    {section.is_active ? null : (
                      <TintBadge tint="gray" icon={PowerOff}>
                        Вимкнена
                      </TintBadge>
                    )}
                    {section.masters.length > 0 ? (
                      <ul className="flex flex-wrap gap-x-4 gap-y-2" aria-label="Майстри">
                        {section.masters.map((master) => (
                          <li key={master.id} className="flex items-center gap-2">
                            <PersonAvatar
                              id={master.id}
                              name={master.name}
                              size="sm"
                              muted={master.status === "disabled"}
                            />
                            <span>
                              {master.name}
                              {master.status === "disabled" ? " (вимкнений)" : ""}
                            </span>
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <TintBadge tint="amber" icon={TriangleAlert}>
                        Без майстра
                      </TintBadge>
                    )}
                    {load && section.is_active ? (
                      <div className="grid gap-1.5">
                        <p className="text-muted-foreground text-xs">Завантаження виконавців</p>
                        <SectionLoadMeter load={load} />
                      </div>
                    ) : null}
                    <Composition
                      people={people.filter((person) => person.section_id === section.id)}
                    />
                  </CardContent>
                </Card>
              )
            })}
            {unplaced > 0 && !needle ? (
              <Card className="justify-center rounded-xl border-dashed bg-transparent [--card-spacing:--spacing(3.5)]">
                <CardContent className="grid justify-items-start gap-2">
                  <IconTile icon={UserPlus} tint="gray" />
                  <h2 className="text-[15px] font-semibold">
                    Без дільниці: {unplaced} {peopleWord(unplaced)}
                  </h2>
                  <p className="text-muted-foreground">
                    Мають професію, але не стоять на жодній дільниці.
                  </p>
                  {sessionPages.includes("people") ? (
                    <Link
                      to="/people"
                      className="text-primary inline-flex items-center gap-1 hover:underline"
                    >
                      Розподілити
                      <ArrowRight className="size-3.5" aria-hidden="true" />
                    </Link>
                  ) : null}
                </CardContent>
              </Card>
            ) : null}
          </div>
        </>
      )}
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
