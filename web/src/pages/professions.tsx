import { useState } from "react"
import { zodResolver } from "@hookform/resolvers/zod"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { Plus, PowerOff, Search, Users } from "lucide-react"
import { useForm } from "react-hook-form"
import { toast } from "sonner"
import { z } from "zod"

import { apiJson, authHeaders } from "@/api/client"
import type { components } from "@/api/schema"
import { RowAction } from "@/components/row-action"
import { tintClass } from "@/components/tint"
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
import { IconTile, Panel, PersonAvatar, TintBadge } from "@/components/visuals"
import { cn } from "@/lib/utils"
import type { PageProps } from "@/types"

import { PageHeading } from "./heading"
import { operationGroup } from "./operation-groups"
import { peopleWord } from "./people-list"

type Profession = components["schemas"]["ProfessionOut"]

const SHOWN_PEOPLE = 4

/** Хто має професію. Довгий перелік згорнуто, щоб картки лишалися схожими за висотою. */
function ProfessionPeople({ profession }: { profession: Profession }) {
  const [open, setOpen] = useState(false)
  const { people } = profession
  if (people.length === 0) return null
  const rest = people.length - SHOWN_PEOPLE
  return (
    <div className="grid justify-items-start gap-1">
      <ul className="flex flex-wrap gap-x-3 gap-y-1.5" aria-label={`Люди: ${profession.name}`}>
        {(open ? people : people.slice(0, SHOWN_PEOPLE)).map((person) => (
          <li key={person.id} className="flex items-center gap-1.5">
            <PersonAvatar
              id={person.id}
              name={person.name}
              size="sm"
              muted={person.status === "disabled"}
            />
            <span>
              {person.name}
              {person.status === "disabled" ? " (вимкнений)" : ""}
            </span>
          </li>
        ))}
      </ul>
      {rest > 0 ? (
        <Button
          type="button"
          variant="link"
          size="sm"
          className="px-0"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
        >
          {open ? "Згорнути" : `Ще ${rest}`}
        </Button>
      ) : null}
    </div>
  )
}

const formSchema = z.object({
  name: z.string().trim().min(1, "Вкажіть назву.").max(200, "Назва задовга."),
})

type FormValues = z.infer<typeof formSchema>

/** Частка кожної професії: ширина смужки — кількість людей. */
function ProfessionStrip({ rows }: { rows: Profession[] }) {
  const used = rows.filter((row) => row.people_count > 0)
  const total = used.reduce((sum, row) => sum + row.people_count, 0)
  if (total === 0) return null
  return (
    <Panel
      title="Хто працює в цеху"
      description="Частка кожної професії"
      action={
        <TintBadge tint="blue" icon={Users}>
          {total} {peopleWord(total)}
        </TintBadge>
      }
    >
      <ul className="flex flex-wrap gap-1">
        {used.map((row) => {
          const { icon: Icon, tint } = operationGroup(row.name)
          return (
            <li
              key={row.id}
              className={cn(
                "grid min-w-24 justify-items-center gap-0.5 rounded-lg p-2 text-center",
                tintClass[tint],
              )}
              style={{ flexGrow: row.people_count, flexBasis: 0 }}
            >
              <span className="flex items-center gap-1.5 text-[15px] font-semibold tabular-nums">
                <Icon className="size-4" aria-hidden="true" />
                {row.people_count}
              </span>
              <span className="text-xs break-words">{row.name}</span>
            </li>
          )
        })}
      </ul>
    </Panel>
  )
}

export function ProfessionsPage({ token, page }: PageProps) {
  const queryClient = useQueryClient()
  const can = (action: "create" | "update" | "delete") =>
    (page.routes ?? []).includes(`professions.${action}`)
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
        body: JSON.stringify({ name }),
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
        body: JSON.stringify({ is_active: !profession.is_active }),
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
  // Спершу професії, які є в людей; серед рівних — за абеткою, як віддав сервер.
  const all = [...(professionsQuery.data ?? [])].sort(
    (left, right) => right.people_count - left.people_count,
  )
  const rows = all.filter((row) => row.name.toLocaleLowerCase("uk-UA").includes(needle))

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
      <ProfessionStrip rows={all} />
      <div className="flex flex-wrap items-center gap-3">
        <InputGroup className="bg-card w-full max-w-xs">
          <InputGroupAddon>
            <Search aria-hidden="true" />
          </InputGroupAddon>
          <InputGroupInput
            placeholder="Назва"
            aria-label="Пошук професії"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
        </InputGroup>
      </div>
      {professionsQuery.isLoading ? (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          <Skeleton className="h-28 rounded-xl" />
          <Skeleton className="h-28 rounded-xl" />
        </div>
      ) : professionsQuery.isLoadingError ? (
        <p className="text-destructive text-sm">{professionsQuery.error.message}</p>
      ) : rows.length === 0 ? (
        <p className="text-muted-foreground text-sm">
          {needle ? "Нічого не знайдено." : "Професій ще немає."}
        </p>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {rows.map((profession) => {
            const { icon, tint } = operationGroup(profession.name)
            const unused = profession.people_count === 0
            return (
              <Card
                key={profession.id}
                role="article"
                aria-label={profession.name}
                className={cn(
                  "rounded-xl [--card-spacing:--spacing(3.5)]",
                  unused && "bg-muted/60",
                )}
              >
                <CardContent className="flex h-full flex-col gap-3">
                  <div className="flex items-start gap-3">
                    <IconTile icon={icon} tint={profession.is_active && !unused ? tint : "gray"} />
                    <div className="min-w-0 flex-1">
                      <h2 className="text-[15px] font-semibold break-words">{profession.name}</h2>
                      <p className="text-muted-foreground">
                        {unused
                          ? "Цю професію ще ніхто не має"
                          : peopleWord(profession.people_count)}
                      </p>
                    </div>
                    {unused ? null : (
                      <span className="text-2xl leading-tight font-semibold tabular-nums">
                        {profession.people_count}
                      </span>
                    )}
                  </div>
                  <ProfessionPeople profession={profession} />
                  <div className="mt-auto flex items-center justify-between gap-2">
                    {profession.is_active ? (
                      <TintBadge tint="green">Активна</TintBadge>
                    ) : (
                      <TintBadge tint="gray" icon={PowerOff}>
                        Вимкнена
                      </TintBadge>
                    )}
                    <div className="flex justify-end gap-1">
                      {can("update") ? (
                        <>
                          <RowAction
                            action="edit"
                            target={profession.name}
                            onClick={() => openForm(profession)}
                          />
                          <RowAction
                            action={profession.is_active ? "disable" : "enable"}
                            target={profession.name}
                            disabled={stateMutation.isPending}
                            onClick={() => stateMutation.mutate(profession)}
                          />
                        </>
                      ) : null}
                      {unused && can("delete") ? (
                        <RowAction
                          action="delete"
                          target={profession.name}
                          onClick={() => setRemoving(profession)}
                        />
                      ) : null}
                    </div>
                  </div>
                </CardContent>
              </Card>
            )
          })}
        </div>
      )}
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
