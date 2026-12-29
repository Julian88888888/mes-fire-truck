import { type ReactNode, useState } from "react"
import { zodResolver } from "@hookform/resolvers/zod"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { useForm, useWatch } from "react-hook-form"
import { toast } from "sonner"
import { z } from "zod"

import { shortTime } from "@/absence"
import { apiJson, authHeaders } from "@/api/client"
import type { components } from "@/api/schema"
import { Button } from "@/components/ui/button"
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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { canonicalPhone, formatPhone, nationalDigits } from "@/phone"
import type { Assignment, Operation, Person, Role } from "@/types"

import { AbsenceDialog } from "./absence-dialog"
import { CheckList } from "./check-list"
import { assignmentPayload, OperationChoices, withAssignedOperations } from "./operation-choices"
import {
  codeLabel,
  fullName,
  isMasterRole,
  NO_PROFESSION,
  NO_SECTION,
  statusLabel,
  todayLabel,
  without,
} from "./people-list"
import { PersonHistory } from "./person-history"
import { SearchCombobox } from "./search-combobox"
import { useAbsences } from "./timesheet-api"
import { shopClock, shopToday } from "./timesheet-dates"

type Profession = components["schemas"]["ProfessionOut"]
type Section = components["schemas"]["SectionOut"]

const EXECUTOR = "executor"
/** Внизу праворуч повідомлення накрило б кнопки картки, яка лишається відкритою. */
const toastPlace = { position: "top-left" } as const
const levels = ["1", "2", "3", "4", "5"].map((level) => ({ value: level, label: level }))

function formSchema(roles: Role[]) {
  return z
    .object({
      surname: z.string().trim().min(1, "Вкажіть прізвище.").max(200, "Прізвище задовге."),
      name: z.string().trim().max(200, "Ім’я задовге."),
      patronymic: z.string().trim().max(200, "По батькові задовге."),
      phone: z
        .string()
        .refine(
          (value) => nationalDigits(value) === "" || canonicalPhone(value) !== null,
          "Вкажіть телефон у форматі +380.",
        ),
      professionId: z.string(),
      sectionId: z.string(),
      ledIds: z.array(z.number()),
      roleId: z.string().min(1, "Оберіть роль зі списку."),
      level: z.string(),
      status: z.enum(["active", "disabled"]),
    })
    .superRefine((values, context) => {
      const role = roles.find((item) => String(item.id) === values.roleId)
      if (role?.code === EXECUTOR && !values.level) {
        context.addIssue({
          code: "custom",
          path: ["level"],
          message: "Вкажіть рівень кваліфікації.",
        })
      }
    })
}

type FormValues = z.infer<ReturnType<typeof formSchema>>

function personValues(person: Person): FormValues {
  return {
    surname: person.surname,
    name: person.name,
    patronymic: person.patronymic ?? "",
    phone: person.phone,
    professionId: person.profession_id ? String(person.profession_id) : "",
    sectionId: person.section_id ? String(person.section_id) : "",
    ledIds: (person.led_sections ?? [])
      .map((section) => section.id)
      .sort((left, right) => left - right),
    roleId: String(person.role_id),
    level: person.qualification_level ? String(person.qualification_level) : "",
    status: person.status,
  }
}

/** Порівнюємо з тим, що було при відкритті: чужих правок у незмінених полях не затираємо. */
function identityChanges(before: FormValues, values: FormValues, master: boolean) {
  const body: Record<string, string | number | number[] | null> = {}
  if (values.surname !== before.surname) body.surname = values.surname
  if (values.name !== before.name) body.name = values.name
  if (values.patronymic !== before.patronymic) body.patronymic = values.patronymic
  if (nationalDigits(values.phone) !== nationalDigits(before.phone)) {
    body.phone = canonicalPhone(values.phone) ?? ""
  }
  if (values.professionId !== before.professionId) {
    body.profession_id = values.professionId ? Number(values.professionId) : null
  }
  if (master) {
    const added = without(values.ledIds, before.ledIds)
    const removed = without(before.ledIds, values.ledIds)
    if (added.length > 0) body.add_led_section_ids = added
    if (removed.length > 0) body.remove_led_section_ids = removed
  } else if (values.sectionId !== before.sectionId) {
    body.section_id = values.sectionId ? Number(values.sectionId) : null
  }
  return body
}

/** Дільниці, відомі з самої людини: їх видно, навіть коли довідник не завантажився. */
function ownSections(person: Person | undefined): Entry[] {
  if (!person) return []
  const own = (person.led_sections ?? []).map(({ id, name }) => ({ id, name, is_active: true }))
  if (person.section_id && person.section_name) {
    own.push({ id: person.section_id, name: person.section_name, is_active: true })
  }
  return own
}

function sameIds(left: number[], right: number[]) {
  return left.length === right.length && left.every((id) => right.includes(id))
}

export type PanelTab = "data" | "history"

export function PersonPanel({
  token,
  person,
  initialTab = "data",
  people,
  roles,
  professions,
  sections,
  sectionsError,
  mine = false,
  canEdit,
  canManageAdmins,
  canAssign,
  canHistory,
  canMark = false,
  hasNext = false,
  onChanged,
  onCreated,
  onNext,
  onClose,
}: {
  token: string
  /** Без людини панель реєструє нову. */
  person?: Person
  initialTab?: PanelTab
  people: Person[]
  roles: Role[]
  professions: Profession[]
  /** Без значення довідник ще не завантажено. */
  sections?: Section[]
  sectionsError?: string
  mine?: boolean
  canEdit: boolean
  canManageAdmins: boolean
  canAssign: boolean
  canHistory: boolean
  /** Право записувати відсутності в табель. */
  canMark?: boolean
  hasNext?: boolean
  onChanged: (person: Person) => void
  onCreated: (person: Person, options: { openCard: boolean; keepOpen: boolean }) => void
  onNext?: () => void
  onClose: () => void
}) {
  const queryClient = useQueryClient()
  const [saved, setSaved] = useState(person)
  /** Значення при відкритті плюс уже збережене тут: з ними порівнюємо форму. */
  const [baseline, setBaseline] = useState(person && personValues(person))
  const [known] = useState(() => ownSections(person))
  const [operationIds, setOperationIds] = useState<number[] | null>(null)
  const [formRound, setFormRound] = useState(0)
  const [confirmClose, setConfirmClose] = useState(false)
  const [marking, setMarking] = useState(false)

  const form = useForm<FormValues>({
    resolver: zodResolver(formSchema(roles)),
    defaultValues: person
      ? personValues(person)
      : {
          surname: "",
          name: "",
          patronymic: "",
          phone: "",
          professionId: "",
          sectionId: "",
          ledIds: [],
          roleId: String(roles.find((role) => role.code === EXECUTOR)?.id ?? ""),
          level: "",
          status: "active",
        },
  })
  const [roleId, status, surname] = useWatch({
    control: form.control,
    name: ["roleId", "status", "surname"],
  })
  const { isDirty, isSubmitting, errors } = form.formState

  const roleCode = (id: string | number) =>
    roles.find((role) => String(role.id) === String(id))?.code
  const executor = roleCode(roleId) === EXECUTOR
  const master = isMasterRole(roleCode(roleId))
  const savedExecutor = saved !== undefined && roleCode(saved.role_id) === EXECUTOR
  const showOperations = canAssign && executor && (saved === undefined || savedExecutor)
  const personId = person?.id
  const away = (person ?? saved)?.absence !== "none"
  const today = shopToday()
  const clock = shopClock()
  // На день може бути два записи: прийшов пізніше й піде раніше. Беремо той, що діє зараз.
  const todayAbsence = useAbsences(token, today, today, canMark && away && !!person).data?.find(
    (row) =>
      row.person.id === personId &&
      (!row.time_to || clock < shortTime(row.time_to)) &&
      (!row.time_from || row.time_to !== null || clock >= shortTime(row.time_from)),
  )

  const operationsQuery = useQuery({
    queryKey: ["person-operations", personId ?? "new"],
    enabled: showOperations,
    staleTime: 0,
    queryFn: async () => {
      const [catalog, assigned] = await Promise.all([
        apiJson<Operation[]>("/api/operations?active=true&sort=name&order=asc", {
          headers: authHeaders(token),
        }),
        personId === undefined
          ? []
          : apiJson<Assignment[]>(`/api/users/${personId}/operations`, {
              headers: authHeaders(token),
            }),
      ])
      return {
        catalog: withAssignedOperations(catalog, assigned),
        assigned: assigned.map((row) => row.operation_id),
      }
    },
  })
  const loadedIds = operationsQuery.data?.assigned ?? []
  const selectedIds = operationIds ?? loadedIds
  const operationsChanged = operationIds !== null && !sameIds(operationIds, loadedIds)
  const dirty = isDirty || operationsChanged

  const sectionEntries: Entry[] = [
    ...(sections ?? []),
    ...known.filter((entry) => !sections?.some((section) => section.id === entry.id)),
  ]
  const sectionsNotice = sections ? null : sectionsError ? (
    <p role="alert" className="text-destructive text-sm">
      Не вдалося завантажити дільниці: {sectionsError}
    </p>
  ) : (
    <p role="status" className="text-muted-foreground text-sm">
      Завантаження дільниць…
    </p>
  )

  const needle = surname.trim().toLocaleLowerCase("uk-UA")
  const namesakes =
    person || !needle
      ? []
      : people.filter((item) => item.surname.toLocaleLowerCase("uk-UA").startsWith(needle))

  async function saveOperations(id: number, ids: number[]) {
    await apiJson(`/api/users/${id}/operations`, {
      method: "PUT",
      headers: authHeaders(token, true),
      body: JSON.stringify(assignmentPayload(ids)),
    })
    await queryClient.invalidateQueries({ queryKey: ["person-operations", id] })
    void queryClient.invalidateQueries({ queryKey: ["executor-operations", id] })
  }

  async function create(values: FormValues, another: boolean) {
    let created: Person
    try {
      created = await apiJson<Person>("/api/users", {
        method: "POST",
        headers: authHeaders(token, true),
        body: JSON.stringify({
          surname: values.surname,
          name: values.name,
          patronymic: values.patronymic,
          phone: canonicalPhone(values.phone) ?? "",
          profession_id: values.professionId ? Number(values.professionId) : null,
          ...(master
            ? { led_section_ids: values.ledIds }
            : { section_id: values.sectionId ? Number(values.sectionId) : null }),
          role_id: Number(values.roleId),
          status: values.status,
          ...(executor ? { qualification_level: Number(values.level) } : {}),
        }),
      })
    } catch (error) {
      form.setError("root", { message: (error as Error).message })
      return
    }
    if (showOperations && selectedIds.length > 0) {
      try {
        await saveOperations(created.id, selectedIds)
      } catch (error) {
        // Людина вже є: відкриваємо її картку, щоб повтор не створив другу.
        toast.error(
          `Людину додано, але операції не збережено: ${(error as Error).message}`,
          toastPlace,
        )
        onCreated(created, { openCard: true, keepOpen: false })
        return
      }
    }
    toast.success(`${fullName(created)}: додано. Код для входу ${codeLabel(created)}.`, toastPlace)
    onCreated(created, { openCard: false, keepOpen: another })
    if (another) {
      form.reset({
        ...form.formState.defaultValues,
        roleId: values.roleId,
        professionId: values.professionId,
        sectionId: values.sectionId,
      } as FormValues)
      setOperationIds(null)
      setFormRound((round) => round + 1)
    }
  }

  async function update(target: Person, values: FormValues, next: boolean) {
    let current = target
    const patch = async (body: Record<string, unknown>) => {
      current = await apiJson<Person>(`/api/users/${target.id}`, {
        method: "PATCH",
        headers: authHeaders(token, true),
        body: JSON.stringify(body),
      })
      setSaved(current)
      onChanged(current)
    }
    let before = baseline ?? personValues(target)
    // Після часткового збереження повтор не має прийняти чужу зміну за свою.
    const accept = (written: Partial<FormValues>) => {
      before = { ...before, ...written }
      setBaseline(before)
    }
    try {
      // API змінює стан і роль окремо, і лише в активної людини.
      if (before.status === "disabled" && values.status === "active") {
        await patch({ status: "active" })
        accept({ status: "active" })
      }
      if (values.roleId !== before.roleId) {
        await patch({ role_id: Number(values.roleId) })
        // Зміна «майстер ↔ не майстер» прибирає на сервері дільниці попередньої ролі.
        const cleared = isMasterRole(roleCode(before.roleId)) !== master
        accept({ roleId: values.roleId, ...(cleared ? { sectionId: "", ledIds: [] } : {}) })
      }
      const identity = identityChanges(before, values, master)
      const levelChanged = executor && values.level !== before.level
      if (Object.keys(identity).length > 0 || levelChanged) {
        await patch(
          levelChanged ? { ...identity, qualification_level: Number(values.level) } : identity,
        )
        accept({
          ...values,
          level: executor ? values.level : before.level,
          sectionId: master ? before.sectionId : values.sectionId,
          ledIds: master ? values.ledIds : before.ledIds,
          status: before.status,
        })
      }
      if (operationsChanged && showOperations) await saveOperations(target.id, selectedIds)
      if (before.status === "active" && values.status === "disabled") {
        await patch({ status: "disabled" })
      }
    } catch (error) {
      const partly = current !== target ? " Частину змін уже збережено." : ""
      form.setError("root", { message: `${(error as Error).message}${partly}` })
      return
    }
    toast.success("Зміни збережено.", toastPlace)
    if (next && onNext) onNext()
    else onClose()
  }

  const submit = (more: boolean) =>
    form.handleSubmit((values) => (saved ? update(saved, values, more) : create(values, more)))

  function requestClose() {
    if (isSubmitting) return
    if (dirty && canEdit) setConfirmClose(true)
    else onClose()
  }

  const stillDisabled = saved?.status === "disabled" && status === "disabled"

  const fields = (
    <Form {...form}>
      <form className="flex min-h-0 flex-1 flex-col" onSubmit={submit(false)}>
        <fieldset
          disabled={!canEdit || isSubmitting}
          className="min-h-0 flex-1 overflow-y-auto p-4"
        >
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="grid content-start gap-2">
              <TextInput form={form} name="surname" label="Прізвище" />
              {namesakes.length > 0 ? (
                <div className="border-border bg-muted/40 rounded-lg border p-2 text-sm">
                  <p className="text-muted-foreground">Уже є з таким прізвищем:</p>
                  <ul className="mt-1 grid max-h-32 gap-1 overflow-y-auto">
                    {namesakes.map((item) => (
                      <li key={item.id}>
                        {fullName(item)} · {codeLabel(item)} · {item.role_name} ·{" "}
                        {statusLabel[item.status]}
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}
            </div>
            <TextInput form={form} name="name" label="Ім’я" />
            <TextInput form={form} name="patronymic" label="По батькові" />
            <FormField
              control={form.control}
              name="phone"
              render={({ field }) => (
                <FormItem className="content-start">
                  <FormLabel>Телефон</FormLabel>
                  <FormControl>
                    <Input
                      {...field}
                      inputMode="numeric"
                      autoComplete="off"
                      value={formatPhone(field.value)}
                      onChange={(event) => field.onChange(nationalDigits(event.target.value))}
                    />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
            <FormField
              control={form.control}
              name="professionId"
              render={({ field }) => (
                <FormItem className="content-start">
                  <FormLabel htmlFor="person-profession">Професія</FormLabel>
                  <SearchCombobox
                    id="person-profession"
                    ariaLabel="Професія"
                    value={field.value}
                    placeholder={NO_PROFESSION}
                    searchPlaceholder="Назва"
                    options={entryOptions(NO_PROFESSION, professions, field.value)}
                    onChange={field.onChange}
                  />
                  <FormMessage />
                </FormItem>
              )}
            />
            {master ? (
              <FormField
                control={form.control}
                name="ledIds"
                render={({ field }) => (
                  <div className="grid content-start gap-2">
                    <CheckList
                      legend="Керує дільницями"
                      options={sectionEntries
                        .filter((section) => section.is_active || field.value.includes(section.id))
                        .map((section) => ({ id: section.id, label: entryLabel(section) }))}
                      selected={field.value}
                      emptyMessage={sections ? "Дільниць ще немає." : undefined}
                      disabled={!sections}
                      onChange={field.onChange}
                    />
                    {sectionsNotice}
                  </div>
                )}
              />
            ) : (
              <FormField
                control={form.control}
                name="sectionId"
                render={({ field }) => (
                  <FormItem className="content-start">
                    <FormLabel htmlFor="person-section">Дільниця</FormLabel>
                    <SearchCombobox
                      id="person-section"
                      ariaLabel="Дільниця"
                      value={field.value}
                      placeholder={sections ? NO_SECTION : "—"}
                      searchPlaceholder="Назва"
                      options={entryOptions(NO_SECTION, sectionEntries, field.value).filter(
                        // Поки довідника немає, «Без дільниці» було б здогадкою.
                        (option) => sections || option.value !== "",
                      )}
                      disabled={!sections}
                      onChange={field.onChange}
                    />
                    {sectionsNotice}
                    <FormMessage />
                  </FormItem>
                )}
              />
            )}
            <ChoiceInput
              form={form}
              name="roleId"
              label="Роль"
              disabled={!canEdit || mine || stillDisabled}
              options={roles
                .filter(
                  (role) => canManageAdmins || role.code !== "admin" || role.id === saved?.role_id,
                )
                .map((role) => ({ value: String(role.id), label: role.name }))}
            />
            {executor ? (
              <ChoiceInput
                form={form}
                name="level"
                label="Рівень кваліфікації"
                disabled={!canEdit}
                options={levels}
              />
            ) : null}
            <ChoiceInput
              form={form}
              name="status"
              label="Стан"
              disabled={!canEdit || mine}
              options={labelOptions(statusLabel)}
            />
            {saved ? (
              <div className="grid content-start gap-2">
                <p className="text-sm leading-none font-medium">Сьогодні</p>
                <p className="text-sm">{todayLabel(person ?? saved)}</p>
                {canMark && person && saved.status === "active" ? (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="justify-self-start"
                    disabled={away && !todayAbsence}
                    onClick={() => setMarking(true)}
                  >
                    {!away
                      ? "Записати відсутність"
                      : todayAbsence?.time_from
                        ? "Змінити запис"
                        : "Вийшов на роботу"}
                  </Button>
                ) : null}
              </div>
            ) : null}
          </div>
          {canAssign && executor && saved && !savedExecutor ? (
            <p className="text-muted-foreground mt-4 text-sm">
              Операції можна буде призначити після збереження ролі.
            </p>
          ) : null}
          {showOperations ? (
            <div className="mt-4">
              {operationsQuery.isLoadingError ? (
                <p role="alert" className="text-destructive text-sm">
                  {operationsQuery.error.message}
                </p>
              ) : operationsQuery.data ? (
                <OperationChoices
                  key={formRound}
                  id="person-operations"
                  operations={operationsQuery.data.catalog}
                  selected={selectedIds}
                  onChange={(ids) => setOperationIds(sameIds(ids, loadedIds) ? null : ids)}
                />
              ) : (
                <p className="text-muted-foreground text-sm">Завантаження операцій…</p>
              )}
            </div>
          ) : null}
        </fieldset>
        {canEdit ? (
          <div className="border-border flex shrink-0 flex-wrap items-center gap-2 border-t p-4">
            <Button type="submit" disabled={isSubmitting}>
              {saved ? "Зберегти" : "Зареєструвати"}
            </Button>
            {!saved || hasNext ? (
              <Button
                type="button"
                variant="outline"
                disabled={isSubmitting}
                onClick={() => void submit(true)()}
              >
                {saved ? "Зберегти й далі" : "Зареєструвати й додати ще"}
              </Button>
            ) : null}
            {errors.root ? (
              <p role="alert" className="text-destructive w-full text-sm">
                {errors.root.message}
              </p>
            ) : null}
          </div>
        ) : null}
      </form>
    </Form>
  )

  return (
    <>
      <Sheet open onOpenChange={(open) => !open && requestClose()}>
        <SheetContent
          side="right"
          className="flex h-full flex-col gap-0 data-[side=right]:w-full data-[side=right]:max-w-none data-[side=right]:sm:max-w-xl"
        >
          <SheetHeader className="border-border shrink-0 border-b pr-12">
            <SheetTitle>{saved ? fullName(saved) : "Нова людина"}</SheetTitle>
            <SheetDescription>
              {saved
                ? `Код ${codeLabel(saved)} · ${saved.profession_name ?? "без професії"}`
                : "Код для входу поставить сервер."}
            </SheetDescription>
          </SheetHeader>
          {saved && canHistory ? (
            <Tabs defaultValue={initialTab} className="flex min-h-0 flex-1 flex-col gap-0">
              <TabsList className="mx-4 mt-4 shrink-0">
                <TabsTrigger value="data">Дані</TabsTrigger>
                <TabsTrigger value="history">Історія</TabsTrigger>
              </TabsList>
              <TabsContent
                value="data"
                forceMount
                className="flex min-h-0 flex-1 flex-col data-[state=inactive]:hidden"
              >
                {fields}
              </TabsContent>
              <TabsContent value="history" className="min-h-0 flex-1 overflow-y-auto p-4">
                <PersonHistory token={token} personId={saved.id} roles={roles} />
              </TabsContent>
            </Tabs>
          ) : (
            fields
          )}
        </SheetContent>
      </Sheet>
      {marking && person ? (
        <AbsenceDialog
          token={token}
          people={people}
          personId={person.id}
          absence={away ? todayAbsence : undefined}
          onClose={() => setMarking(false)}
        />
      ) : null}
      <Dialog open={confirmClose} onOpenChange={setConfirmClose}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Закрити без збереження?</DialogTitle>
            <DialogDescription>Зміни в картці не збережено.</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setConfirmClose(false)}>
              Повернутися
            </Button>
            <Button type="button" variant="destructive" onClick={onClose}>
              Закрити без збереження
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  )
}

type PersonForm = ReturnType<typeof useForm<FormValues>>
type Option = { value: string; label: string }

function labelOptions(labels: Record<string, string>): Option[] {
  return Object.entries(labels).map(([value, label]) => ({ value, label }))
}

type Entry = { id: number; name: string; is_active: boolean }

const entryLabel = (entry: Entry) => (entry.is_active ? entry.name : `${entry.name} (вимкнена)`)

/** Вимкнену професію чи дільницю видно лише в того, хто її вже має. */
function entryOptions(empty: string, entries: Entry[], current: string): Option[] {
  return [
    { value: "", label: empty },
    ...entries
      .filter((entry) => entry.is_active || String(entry.id) === current)
      .map((entry) => ({ value: String(entry.id), label: entryLabel(entry) })),
  ]
}

function TextInput({
  form,
  name,
  label,
}: {
  form: PersonForm
  name: "surname" | "name" | "patronymic"
  label: string
}): ReactNode {
  return (
    <FormField
      control={form.control}
      name={name}
      render={({ field }) => (
        <FormItem className="content-start">
          <FormLabel>{label}</FormLabel>
          <FormControl>
            <Input {...field} autoComplete="off" />
          </FormControl>
          <FormMessage />
        </FormItem>
      )}
    />
  )
}

function ChoiceInput({
  form,
  name,
  label,
  options,
  disabled,
}: {
  form: PersonForm
  name: "roleId" | "level" | "status"
  label: string
  options: Option[]
  disabled?: boolean
}): ReactNode {
  return (
    <FormField
      control={form.control}
      name={name}
      render={({ field }) => (
        <FormItem className="content-start">
          <FormLabel>{label}</FormLabel>
          <Select value={field.value} onValueChange={field.onChange} disabled={disabled}>
            <FormControl>
              <SelectTrigger className="w-full" aria-label={label}>
                <SelectValue placeholder="Оберіть" />
              </SelectTrigger>
            </FormControl>
            <SelectContent>
              {options.map((option) => (
                <SelectItem key={option.value} value={option.value}>
                  {option.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <FormMessage />
        </FormItem>
      )}
    />
  )
}
