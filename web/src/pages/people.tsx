import { useState } from "react"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { type ColumnDef } from "@tanstack/react-table"
import { ArrowDown, ArrowUp, Plus } from "lucide-react"
import { toast } from "sonner"

import { apiJson, authHeaders } from "@/api/client"
import type { components } from "@/api/schema"
import { RowAction } from "@/components/row-action"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Skeleton } from "@/components/ui/skeleton"
import { cn } from "@/lib/utils"
import { formatPhone } from "@/phone"
import type { PageProps, Person, Role } from "@/types"

import { PageHeading } from "./heading"
import {
  codeLabel,
  fullName,
  groupOf,
  nextIncomplete,
  NO_PROFESSION,
  NO_SECTION,
  type PeopleGroup,
  type PeopleSort,
  type PeopleView,
  peopleViews,
  selectPeople,
  todayLabel,
} from "./people-list"
import { type PanelTab, PersonPanel } from "./person-panel"
import { SearchCombobox } from "./search-combobox"

type Profession = components["schemas"]["ProfessionOut"]
type Section = components["schemas"]["SectionOut"]
type Panel = { personId: number | null; tab: PanelTab }

/** Зміна людини перерозподіляє кроки, тому оновлюємо й чужі списки. */
const relatedKeys = [
  "accounting-history",
  "professions",
  "sections",
  "executors",
  "orders",
  "orders-load",
  "operator-executors",
  "operator-queue",
]

const todayClasses: Record<Person["absence"], string> = {
  none: "bg-state-done text-state-done-fg",
  vacation: "bg-state-work text-state-work-fg",
  sick: "bg-state-break text-state-break-fg",
  unpaid: "bg-state-wait text-state-wait-fg",
  no_show: "bg-state-bad text-state-bad-fg",
  coming: "bg-state-break text-state-break-fg",
  left: "bg-state-wait text-state-wait-fg",
}

function todayClass(person: Person) {
  if (person.status !== "active") return "bg-state-wait text-state-wait-fg"
  return todayClasses[person.absence]
}

export function PeoplePage({ token, me, page, sessionRoutes }: PageProps) {
  const queryClient = useQueryClient()
  const routes = page.routes ?? []
  const canCreate = routes.includes("users.create")
  const canUpdate = routes.includes("users.update")
  const canManageAdmins = routes.includes("users.admins")
  const canDelete = routes.includes("users.delete")
  const canContacts = routes.includes("users.codes")
  const canHistory = routes.includes("users.history")
  const canAssign =
    sessionRoutes.includes("operations.list") && sessionRoutes.includes("user_operations.replace")

  const [view, setView] = useState<PeopleView>("all")
  const [search, setSearch] = useState("")
  const [roleFilter, setRoleFilter] = useState("all")
  const [professionFilter, setProfessionFilter] = useState("all")
  const [sectionFilter, setSectionFilter] = useState("all")
  const [groupBy, setGroupBy] = useState<PeopleGroup>("profession")
  const [sort, setSort] = useState<PeopleSort>({ key: "surname", descending: false })
  const [selectedIds, setSelectedIds] = useState<number[]>([])
  const [bulkProfessionId, setBulkProfessionId] = useState<string | null>(null)
  const [bulkSectionId, setBulkSectionId] = useState<string | null>(null)
  const [panel, setPanel] = useState<Panel | null>(null)
  const [removing, setRemoving] = useState<Person | null>(null)

  const peopleQuery = useQuery({
    queryKey: ["people"],
    staleTime: 0,
    queryFn: () => apiJson<Person[]>("/api/users", { headers: authHeaders(token) }),
  })
  const rolesQuery = useQuery({
    queryKey: ["roles"],
    queryFn: () => apiJson<Role[]>("/api/roles", { headers: authHeaders(token) }),
  })
  const professionsQuery = useQuery({
    queryKey: ["professions"],
    enabled: routes.includes("professions.list"),
    queryFn: () => apiJson<Profession[]>("/api/professions", { headers: authHeaders(token) }),
  })
  const sectionsQuery = useQuery({
    queryKey: ["sections"],
    enabled: routes.includes("sections.list"),
    queryFn: () => apiJson<Section[]>("/api/sections", { headers: authHeaders(token) }),
  })
  const people = peopleQuery.data ?? []
  const roles = rolesQuery.data ?? []
  const professions = professionsQuery.data ?? []
  const sections = sectionsQuery.data ?? []

  const visible = selectPeople(people, {
    view,
    search,
    roleId: roleFilter,
    professionId: professionFilter,
    sectionId: sectionFilter,
    sort,
    groupBy,
  })
  // Поки ролі не завантажено, нікого не вважаємо доступним для змін.
  const canEditPerson = (person: Person) =>
    canUpdate &&
    (canManageAdmins ||
      (roles.find((role) => role.id === person.role_id)?.code ?? "admin") !== "admin")
  const editable = visible.filter(canEditPerson)
  // Масова дія зачіпає лише рядки, які людина бачить після фільтрів.
  const selected = editable.filter((person) => selectedIds.includes(person.id))
  const allSelected = editable.length > 0 && selected.length === editable.length
  const bulkProfession = professions.find(
    (item) => item.is_active && String(item.id) === bulkProfessionId,
  )
  const bulkReady = bulkProfessionId === "" || bulkProfession !== undefined
  const bulkSection = sections.find((item) => item.is_active && String(item.id) === bulkSectionId)
  const bulkSectionReady = bulkSectionId === "" || bulkSection !== undefined
  const mastersSelected = selected.some((person) => person.is_master)
  const groupSizes = new Map<string, number>()
  if (groupBy !== "none") {
    for (const person of visible) {
      const { key } = groupOf(person, groupBy)
      groupSizes.set(key, (groupSizes.get(key) ?? 0) + 1)
    }
  }

  function refreshRelated() {
    for (const key of relatedKeys) void queryClient.invalidateQueries({ queryKey: [key] })
  }

  function setPeople(change: (current: Person[]) => Person[]) {
    // Відповідь старого запиту не має перекрити щойно збережене.
    const cancelled = queryClient.cancelQueries({ queryKey: ["people"] })
    if (queryClient.getQueryData(["people"]) === undefined) {
      // Змінювати ще нічого: беремо весь список із сервера.
      void cancelled.then(() => queryClient.invalidateQueries({ queryKey: ["people"] }))
    } else {
      queryClient.setQueryData<Person[]>(["people"], (current) => current && change(current))
    }
    refreshRelated()
  }

  const replacePerson = (updated: Person) =>
    setPeople((current) => current.map((item) => (item.id === updated.id ? updated : item)))

  const assignMutation = useMutation({
    mutationFn: ({ ids, profession }: { ids: number[]; profession: Profession | null }) =>
      apiJson("/api/users/profession", {
        method: "PUT",
        headers: authHeaders(token, true),
        body: JSON.stringify({ user_ids: ids, profession_id: profession?.id ?? null }),
      }),
    onSuccess: (_result, { ids, profession }) => {
      setPeople((current) =>
        current.map((person) =>
          ids.includes(person.id)
            ? {
                ...person,
                profession_id: profession?.id ?? null,
                profession_name: profession?.name ?? null,
              }
            : person,
        ),
      )
      setSelectedIds([])
      setBulkProfessionId(null)
      toast.success(profession ? "Професію призначено." : "Професію прибрано.")
    },
    onError: (error: Error) => toast.error(error.message),
  })

  const moveMutation = useMutation({
    mutationFn: ({ ids, section }: { ids: number[]; section: Section | null }) =>
      apiJson("/api/users/section", {
        method: "PUT",
        headers: authHeaders(token, true),
        body: JSON.stringify({ user_ids: ids, section_id: section?.id ?? null }),
      }),
    onSuccess: (_result, { ids, section }) => {
      setPeople((current) =>
        current.map((person) =>
          ids.includes(person.id)
            ? { ...person, section_id: section?.id ?? null, section_name: section?.name ?? null }
            : person,
        ),
      )
      setSelectedIds([])
      setBulkSectionId(null)
      toast.success(section ? `Переведено на дільницю «${section.name}».` : "Дільницю прибрано.")
    },
    onError: (error: Error) => toast.error(error.message),
  })

  const deleteMutation = useMutation({
    mutationFn: (person: Person) =>
      apiJson<void>(`/api/users/${person.id}`, { method: "DELETE", headers: authHeaders(token) }),
    onSuccess: (_result, person) => {
      setPeople((current) => current.filter((item) => item.id !== person.id))
      setRemoving(null)
      toast.success("Людину видалено.")
    },
    onError: (error: Error) => toast.error(error.message),
  })

  function sortHeader(key: PeopleSort["key"], label: string) {
    const current = sort.key === key
    const Arrow = sort.descending ? ArrowDown : ArrowUp
    return (
      <Button
        type="button"
        variant="ghost"
        size="sm"
        className="-ml-2.5"
        title={`Сортувати: ${label.toLowerCase()}`}
        onClick={() => setSort({ key, descending: current && !sort.descending })}
      >
        {label}
        {current ? (
          <>
            <span className="sr-only">
              {sort.descending ? ", за спаданням" : ", за зростанням"}
            </span>
            <Arrow />
          </>
        ) : null}
      </Button>
    )
  }

  const columns: ColumnDef<Person>[] = [
    ...(canUpdate
      ? [
          {
            id: "select",
            header: () => (
              <Checkbox
                aria-label="Вибрати всіх"
                disabled={editable.length === 0}
                checked={allSelected}
                onCheckedChange={(checked) =>
                  setSelectedIds(checked === true ? editable.map((person) => person.id) : [])
                }
              />
            ),
            cell: ({ row }) => (
              <div className="flex" onClick={(event) => event.stopPropagation()}>
                <Checkbox
                  aria-label={`Вибрати ${fullName(row.original)}`}
                  disabled={!canEditPerson(row.original)}
                  checked={canEditPerson(row.original) && selectedIds.includes(row.original.id)}
                  onCheckedChange={(checked) =>
                    setSelectedIds((current) =>
                      checked === true
                        ? [...current, row.original.id]
                        : current.filter((id) => id !== row.original.id),
                    )
                  }
                />
              </div>
            ),
          } satisfies ColumnDef<Person>,
        ]
      : []),
    {
      id: "person",
      header: () => sortHeader("surname", "Людина"),
      cell: ({ row }) => {
        const person = row.original
        return (
          <div className="min-w-44 whitespace-normal">
            <p className="font-medium">
              {fullName(person)}
              {person.name ? null : (
                <span className="text-destructive ml-2 text-xs font-normal">немає імені</span>
              )}
            </p>
            <p className="text-muted-foreground text-xs">
              {codeLabel(person)} ·{" "}
              {person.profession_name ?? <span className="text-destructive">немає професії</span>}
            </p>
            {person.is_master ? (
              <p className="text-muted-foreground text-xs">
                Керує: {person.led_sections.map((section) => section.name).join(", ") || "—"}
              </p>
            ) : person.section_name ? (
              <p className="text-muted-foreground text-xs">{person.section_name}</p>
            ) : null}
          </div>
        )
      },
    },
    {
      id: "role",
      header: () => sortHeader("role", "Роль"),
      cell: ({ row }) => (
        <div className="min-w-28 whitespace-normal">
          {row.original.role_name}
          {roles.find((role) => role.id === row.original.role_id)?.code === "executor" &&
          row.original.qualification_level ? (
            <p className="text-muted-foreground text-xs">
              рівень {row.original.qualification_level}
            </p>
          ) : null}
        </div>
      ),
    },
    ...(canContacts
      ? [
          {
            id: "phone",
            header: "Телефон",
            cell: ({ row }) => (row.original.phone ? formatPhone(row.original.phone) : "—"),
          } satisfies ColumnDef<Person>,
        ]
      : []),
    {
      id: "today",
      header: () => sortHeader("today", "Сьогодні"),
      cell: ({ row }) => (
        <Badge className={todayClass(row.original)}>{todayLabel(row.original)}</Badge>
      ),
    },
    {
      id: "actions",
      header: () => <span className="sr-only">Дії</span>,
      cell: ({ row }) => {
        const person = row.original
        const target = fullName(person)
        return (
          <div className="flex justify-end gap-1" onClick={(event) => event.stopPropagation()}>
            {canHistory ? (
              <RowAction
                action="history"
                target={target}
                onClick={() => setPanel({ personId: person.id, tab: "history" })}
              />
            ) : null}
            {canEditPerson(person) ? (
              <RowAction
                action="edit"
                target={target}
                onClick={() => setPanel({ personId: person.id, tab: "data" })}
              />
            ) : null}
            {canDelete && person.id !== me.id ? (
              <RowAction action="delete" target={target} onClick={() => setRemoving(person)} />
            ) : null}
          </div>
        )
      },
    },
  ]

  // Якщо список уже є, невдале фонове оновлення його не ховає.
  const failed = [peopleQuery, rolesQuery].find((query) => query.isLoadingError)
  const loadError = failed?.error
  const opened = people.find((person) => person.id === panel?.personId)
  const next = opened ? nextIncomplete(editable, opened.id) : undefined

  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-4 px-4 py-4 sm:px-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <PageHeading title={page.title} />
        {canCreate ? (
          <Button
            type="button"
            disabled={!rolesQuery.data}
            onClick={() => setPanel({ personId: null, tab: "data" })}
          >
            <Plus />
            Додати людину
          </Button>
        ) : null}
      </div>
      <div role="group" aria-label="Кого показати" className="flex flex-wrap gap-2">
        {peopleViews
          .filter((item) => canContacts || item.id !== "noPhone")
          .map((item) => {
            const count = people.filter(item.test).length
            if (item.id === "disabled" && count === 0 && view !== "disabled") return null
            return (
              <Button
                key={item.id}
                type="button"
                size="sm"
                variant={view === item.id ? "default" : "outline"}
                aria-pressed={view === item.id}
                onClick={() => setView(item.id)}
              >
                {item.label} <span className="tabular-nums">{count}</span>
              </Button>
            )
          })}
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <Input
          className="w-full sm:w-64"
          placeholder={canContacts ? "Прізвище, професія або код" : "Прізвище або професія"}
          aria-label="Пошук людей"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
        />
        <Select value={roleFilter} onValueChange={setRoleFilter}>
          <SelectTrigger className="w-[13rem]" aria-label="Фільтр за роллю">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">Усі ролі</SelectItem>
            {roles.map((role) => (
              <SelectItem key={role.id} value={String(role.id)}>
                {role.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <SearchCombobox
          className="w-[13rem]"
          ariaLabel="Фільтр за професією"
          value={professionFilter}
          placeholder="Усі професії"
          searchPlaceholder="Назва"
          options={[
            { value: "all", label: "Усі професії" },
            { value: "none", label: NO_PROFESSION },
            ...professions.map((profession) => ({
              value: String(profession.id),
              label: profession.name,
            })),
          ]}
          onChange={setProfessionFilter}
        />
        <SearchCombobox
          className="w-[13rem]"
          ariaLabel="Фільтр за дільницею"
          value={sectionFilter}
          placeholder="Усі дільниці"
          searchPlaceholder="Назва"
          options={[
            { value: "all", label: "Усі дільниці" },
            { value: "none", label: NO_SECTION },
            ...sections.map((section) => ({ value: String(section.id), label: section.name })),
          ]}
          onChange={setSectionFilter}
        />
        <Select value={groupBy} onValueChange={(value) => setGroupBy(value as PeopleGroup)}>
          <SelectTrigger className="w-[13rem]" aria-label="Групування">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="profession">За професіями</SelectItem>
            <SelectItem value="section">За дільницями</SelectItem>
            <SelectItem value="none">Без групування</SelectItem>
          </SelectContent>
        </Select>
        <span className="text-muted-foreground text-sm" aria-live="polite">
          Показано: {visible.length}
        </span>
      </div>
      {professionsQuery.isLoadingError ? (
        <p className="text-destructive text-sm">
          Не вдалося завантажити професії: {professionsQuery.error.message}
        </p>
      ) : null}
      {sectionsQuery.isLoadingError ? (
        <p className="text-destructive text-sm">
          Не вдалося завантажити дільниці: {sectionsQuery.error.message}
        </p>
      ) : null}
      {canUpdate && selected.length > 0 ? (
        <div
          role="group"
          aria-label="Дії з вибраними"
          className="border-border bg-muted/40 flex flex-wrap items-center gap-3 rounded-lg border p-3"
        >
          <span className="text-sm font-medium">Вибрано: {selected.length}</span>
          <div className="flex items-center gap-2">
            <SearchCombobox
              className="w-[15rem]"
              ariaLabel="Професія для вибраних"
              value={bulkProfessionId ?? "unset"}
              placeholder="Оберіть професію"
              searchPlaceholder="Назва"
              options={[
                { value: "", label: NO_PROFESSION },
                ...professions
                  .filter((profession) => profession.is_active)
                  .map((profession) => ({ value: String(profession.id), label: profession.name })),
              ]}
              onChange={setBulkProfessionId}
            />
            <Button
              type="button"
              disabled={assignMutation.isPending || !bulkReady}
              onClick={() =>
                assignMutation.mutate({
                  ids: selected.map((person) => person.id),
                  profession: bulkProfession ?? null,
                })
              }
            >
              {bulkProfessionId === "" ? "Прибрати професію" : "Призначити"}
            </Button>
          </div>
          <div className="flex items-center gap-2">
            <SearchCombobox
              className="w-[15rem]"
              ariaLabel="Дільниця для вибраних"
              value={bulkSectionId ?? "unset"}
              placeholder="Оберіть дільницю"
              searchPlaceholder="Назва"
              options={[
                { value: "", label: NO_SECTION },
                ...sections
                  .filter((section) => section.is_active)
                  .map((section) => ({ value: String(section.id), label: section.name })),
              ]}
              onChange={setBulkSectionId}
            />
            <Button
              type="button"
              disabled={moveMutation.isPending || !bulkSectionReady || mastersSelected}
              onClick={() =>
                moveMutation.mutate({
                  ids: selected.map((person) => person.id),
                  section: bulkSection ?? null,
                })
              }
            >
              {bulkSectionId === "" ? "Прибрати дільницю" : "Перевести"}
            </Button>
          </div>
          <Button type="button" variant="outline" onClick={() => setSelectedIds([])}>
            Зняти вибір
          </Button>
          {bulkProfessionId !== null && !bulkReady ? (
            <p role="alert" className="text-destructive w-full text-sm">
              Обраної професії вже немає серед активних. Оберіть іншу.
            </p>
          ) : null}
          {bulkSectionId !== null && !bulkSectionReady ? (
            <p role="alert" className="text-destructive w-full text-sm">
              Обраної дільниці вже немає серед активних. Оберіть іншу.
            </p>
          ) : null}
          {mastersSelected ? (
            <p className="text-muted-foreground w-full text-sm">
              Серед вибраних є майстер: його дільниці змінюють у картці.
            </p>
          ) : null}
        </div>
      ) : null}
      <Card className="py-0">
        <CardContent className="px-0">
          {loadError ? (
            <p role="alert" className="text-destructive p-4 text-sm">
              {loadError.message}
            </p>
          ) : peopleQuery.isLoading ? (
            <div className="grid gap-3 p-4">
              <Skeleton className="h-8 w-full" />
              <Skeleton className="h-8 w-full" />
              <Skeleton className="h-8 w-full" />
            </div>
          ) : (
            <DataTable
              columns={columns}
              data={visible}
              emptyMessage="Нікого не знайдено."
              isRowSelected={(row) => row.original.id === panel?.personId}
              getRowClassName={(row) => cn(row.original.status === "disabled" && "opacity-60")}
              onRowClick={(row) => setPanel({ personId: row.original.id, tab: "data" })}
              getGroup={
                groupBy === "none"
                  ? undefined
                  : ({ original }) => {
                      const { key, label } = groupOf(original, groupBy)
                      return { key, label: `${label} · ${groupSizes.get(key)}` }
                    }
              }
            />
          )}
        </CardContent>
      </Card>
      {panel && (panel.personId === null || opened) ? (
        <PersonPanel
          key={panel.personId ?? "new"}
          token={token}
          person={opened}
          initialTab={panel.tab}
          people={people}
          roles={roles}
          professions={professions}
          sections={routes.includes("sections.list") ? sectionsQuery.data : []}
          sectionsError={sectionsQuery.error?.message}
          mine={opened?.id === me.id}
          canEdit={opened ? canEditPerson(opened) : canCreate}
          canManageAdmins={canManageAdmins}
          canAssign={canAssign}
          canHistory={canHistory}
          canMark={
            sessionRoutes.includes("timesheet.absences") && !!opened && canEditPerson(opened)
          }
          hasNext={next !== undefined}
          onChanged={replacePerson}
          onCreated={(created, { openCard, keepOpen }) => {
            setPeople((current) => [created, ...current])
            if (openCard) setPanel({ personId: created.id, tab: "data" })
            else if (!keepOpen) setPanel(null)
          }}
          onNext={() => {
            refreshRelated()
            setPanel(next ? { personId: next.id, tab: "data" } : null)
          }}
          onClose={() => {
            refreshRelated()
            setPanel(null)
          }}
        />
      ) : null}
      <Dialog open={removing !== null} onOpenChange={(open) => !open && setRemoving(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Видалити {removing ? fullName(removing) : ""}?</DialogTitle>
            <DialogDescription>
              Рядок зникне зі списку. Так прибирають людину, додану випадково.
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
