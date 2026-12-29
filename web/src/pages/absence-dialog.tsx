import { type ReactNode, useState } from "react"
import { zodResolver } from "@hookform/resolvers/zod"
import { useMutation, useQueryClient } from "@tanstack/react-query"
import { useForm, useWatch } from "react-hook-form"
import { toast } from "sonner"
import { z } from "zod"

import { type AbsenceKind, kinds, partText, shortDate, shortTime } from "@/absence"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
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
import { Label } from "@/components/ui/label"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"

import { SearchCombobox } from "./search-combobox"
import { ShiftList } from "./shift-list"
import {
  type Absence,
  type AbsenceSaved,
  type PersonRef,
  personName,
  refreshPresence,
  send,
  shiftOn,
  useAssignments,
  useSchedules,
} from "./timesheet-api"
import { shopClock, shopToday } from "./timesheet-dates"

/** Внизу праворуч повідомлення накрило б кнопки відкритої картки. */
const toastPlace = { position: "top-left" } as const

const formSchema = z
  .object({
    personId: z.string().min(1, "Оберіть людину."),
    kind: z.enum(["no_show", "sick", "vacation", "unpaid", "late"]),
    dateFrom: z.string().min(1, "Вкажіть день."),
    dateTo: z.string(),
    partDay: z.boolean(),
    workFrom: z.string(),
    workTo: z.string(),
    note: z.string().max(500, "Примітка задовга."),
  })
  .superRefine((values, context) => {
    const issue = (path: string, message: string) =>
      context.addIssue({ code: "custom", path: [path], message })
    if (values.partDay) {
      if (!values.workFrom) issue("workFrom", "Вкажіть час.")
      if (!values.workTo) issue("workTo", "Вкажіть час.")
      return
    }
    if (values.kind === "no_show") return
    if (!values.dateTo && values.kind !== "sick") issue("dateTo", "Вкажіть останній день.")
    if (values.dateTo && values.dateTo < values.dateFrom) {
      issue("dateTo", "Останній день раніше за перший.")
    }
  })

type FormValues = z.infer<typeof formSchema>

/** Запис відсутності: новий або наявний. Перед збереженням показує, кому перейде робота. */
export function AbsenceDialog({
  token,
  people,
  personId,
  day,
  absence,
  onClose,
}: {
  token: string
  people: PersonRef[]
  personId?: number
  day?: string
  absence?: Absence
  onClose: () => void
}) {
  const queryClient = useQueryClient()
  const today = shopToday()
  const existingPart = Boolean(absence?.time_from || absence?.time_to)
  const [preview, setPreview] = useState<AbsenceSaved | null>(null)
  const [arrivedAt, setArrivedAt] = useState(shopClock)
  const [error, setError] = useState("")
  const schedules = useSchedules(token).data ?? []
  const assignments = useAssignments(token).data ?? []

  const form = useForm<FormValues>({
    resolver: zodResolver(formSchema),
    defaultValues: {
      personId: absence ? String(absence.person.id) : personId ? String(personId) : "",
      kind: absence?.kind ?? "no_show",
      dateFrom: absence?.date_from ?? day ?? today,
      dateTo: absence?.date_to ?? "",
      partDay: false,
      workFrom: "",
      workTo: "",
      note: absence?.note ?? "",
    },
  })
  const [person, kind, dateFrom, partDay] = useWatch({
    control: form.control,
    name: ["personId", "kind", "dateFrom", "partDay"],
  })
  const shift = shiftOn(Number(person), dateFrom, schedules, assignments)

  function setPart(checked: boolean) {
    form.setValue("partDay", checked)
    if (checked && !form.getValues("workFrom") && shift) {
      form.setValue("workFrom", shortTime(shift.start_time))
      form.setValue("workTo", shortTime(shift.end_time))
    }
  }

  function setKind(next: AbsenceKind) {
    form.setValue("kind", next)
    form.clearErrors()
    if (absence) return
    if (next === "late") setPart(true)
    if (next === "no_show") setPart(false)
  }

  function save(values: FormValues, asPreview: boolean) {
    const query = asPreview ? "?preview=true" : ""
    const lastDay = values.kind === "no_show" ? values.dateFrom : values.dateTo || null
    if (absence) {
      return send<AbsenceSaved>(token, "PATCH", `/absences/${absence.id}${query}`, {
        kind: values.kind,
        note: values.note,
        ...(existingPart ? {} : { date_from: values.dateFrom, date_to: lastDay }),
      })
    }
    return send<AbsenceSaved>(token, "POST", `/absences${query}`, {
      user_id: Number(values.personId),
      kind: values.kind,
      date_from: values.dateFrom,
      date_to: values.partDay ? values.dateFrom : lastDay,
      note: values.note,
      ...(values.partDay ? { work_from: values.workFrom, work_to: values.workTo } : {}),
    })
  }

  async function done(message: string) {
    toast.success(message, toastPlace)
    onClose()
    await refreshPresence(queryClient)
  }

  const fail = (reason: Error) => {
    setPreview(null)
    setError(reason.message)
  }

  const saveMutation = useMutation({
    mutationFn: async ({ values, confirmed }: { values: FormValues; confirmed: boolean }) => {
      if (!confirmed) {
        const result = await save(values, true)
        if (result.moved.length > 0 || result.shifted?.length) return result
      }
      await save(values, false)
      return null
    },
    onSuccess: async (result) => {
      if (result) setPreview(result)
      else await done(absence ? "Запис змінено." : "Відсутність записано.")
    },
    onError: fail,
  })
  const returnMutation = useMutation({
    mutationFn: (at: string | null) =>
      send(token, "POST", `/absences/${absence?.id}/return`, { at }),
    onSuccess: () => done("Людина знову на роботі."),
    onError: fail,
  })

  const submit = (confirmed: boolean) =>
    form.handleSubmit((values) => {
      setError("")
      saveMutation.mutate({ values, confirmed })
    })
  const busy = saveMutation.isPending || returnMutation.isPending

  const activeToday =
    absence !== undefined &&
    absence.date_from <= today &&
    (absence.date_to === null || absence.date_to >= today)
  // Хто пішов раніше, сьогодні вже не повертається: такий запис видаляють.
  const canReturn = activeToday && !absence.time_from
  const asksTime = absence?.kind === "no_show" || existingPart
  const kindChoices = (Object.keys(kinds) as AbsenceKind[]).filter((item) => {
    if (!absence) return true
    return item !== (existingPart ? "no_show" : "late")
  })
  const target = people.find((row) => String(row.id) === person)

  return (
    <Dialog open onOpenChange={(open) => !open && !busy && onClose()}>
      <DialogContent className="max-h-[92svh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>
            {preview ? "Що зміниться" : absence ? "Відсутність" : "Записати відсутність"}
          </DialogTitle>
          <DialogDescription>
            {absence
              ? `${personName(absence.person)}${existingPart ? `, ${shortDate(absence.date_from)} ${partText(absence)}` : ""}`
              : target && personId
                ? personName(target)
                : "Табель і розподіл роботи зміняться самі."}
          </DialogDescription>
        </DialogHeader>
        {preview ? (
          <>
            {preview.moved.length > 0 ? (
              <>
                <p className="text-sm font-medium">Кому перейде робота</p>
                <ul className="border-border divide-border max-h-72 divide-y overflow-y-auto rounded-lg border">
                  {preview.moved.map((row, index) => (
                    <li key={index} className="p-2.5 text-sm">
                      <p className="font-medium">
                        {row.order_number} · {row.part_name}
                      </p>
                      <p className="text-muted-foreground">
                        {row.operation_name}
                        {row.started ? " · уже розпочато" : ""} →{" "}
                        <span className={row.to_name ? "text-foreground" : "text-destructive"}>
                          {row.to_name ?? "нікому, чекатиме в черзі"}
                        </span>
                      </p>
                    </li>
                  ))}
                </ul>
                <p className="text-muted-foreground text-sm">
                  Коли людина повернеться, передана робота залишиться в нового виконавця.
                </p>
              </>
            ) : null}
            <ShiftList shifts={preview.shifted ?? []} />
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                disabled={busy}
                onClick={() => setPreview(null)}
              >
                Назад
              </Button>
              <Button type="button" disabled={busy} onClick={() => void submit(true)()}>
                {preview.moved.length > 0 ? "Зберегти й передати" : "Зберегти"}
              </Button>
            </DialogFooter>
          </>
        ) : (
          <Form {...form}>
            <form className="grid gap-4" onSubmit={submit(false)}>
              {canReturn ? (
                <div className="bg-muted/50 border-border flex flex-wrap items-end gap-2 rounded-lg border p-3">
                  {asksTime ? (
                    <div className="grid gap-2">
                      <Label htmlFor="arrived-at">О котрій прийшов</Label>
                      <Input
                        id="arrived-at"
                        type="time"
                        className="w-28"
                        value={arrivedAt}
                        onChange={(event) => setArrivedAt(event.target.value)}
                      />
                    </div>
                  ) : null}
                  <Button
                    type="button"
                    variant="secondary"
                    disabled={busy || (asksTime && !arrivedAt)}
                    onClick={() => {
                      setError("")
                      returnMutation.mutate(asksTime ? arrivedAt : null)
                    }}
                  >
                    {asksTime ? "Прийшов" : "Вийшов на роботу"}
                  </Button>
                </div>
              ) : null}
              {absence || personId ? null : (
                <FormField
                  control={form.control}
                  name="personId"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel htmlFor="absence-person">Людина</FormLabel>
                      <SearchCombobox
                        id="absence-person"
                        ariaLabel="Людина"
                        placeholder="Оберіть людину"
                        searchPlaceholder="Прізвище"
                        value={field.value}
                        options={people.map((row) => ({
                          value: String(row.id),
                          label: personName(row),
                        }))}
                        onChange={field.onChange}
                      />
                      <FormMessage />
                    </FormItem>
                  )}
                />
              )}
              <FormField
                control={form.control}
                name="kind"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Причина</FormLabel>
                    <Select
                      value={field.value}
                      onValueChange={(value) => setKind(value as AbsenceKind)}
                    >
                      <FormControl>
                        <SelectTrigger className="w-full" aria-label="Причина">
                          <SelectValue />
                        </SelectTrigger>
                      </FormControl>
                      <SelectContent>
                        {kindChoices.map((item) => (
                          <SelectItem key={item} value={item}>
                            {kinds[item].label}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    <FormMessage />
                  </FormItem>
                )}
              />
              {!absence && kind !== "no_show" && kind !== "late" ? (
                <Label className="font-normal">
                  <Checkbox
                    checked={partDay}
                    onCheckedChange={(checked) => setPart(checked === true)}
                  />
                  Лише частину дня
                </Label>
              ) : null}
              {existingPart ? null : (
                <div className="grid gap-4 sm:grid-cols-2">
                  <TextField
                    form={form}
                    name="dateFrom"
                    type="date"
                    label={partDay || kind === "no_show" ? "День" : "Перший день"}
                  />
                  {partDay || kind === "no_show" ? null : (
                    <TextField
                      form={form}
                      name="dateTo"
                      type="date"
                      label={kind === "sick" ? "Останній день, якщо відомий" : "Останній день"}
                    />
                  )}
                </div>
              )}
              {partDay ? (
                <div className="grid gap-2">
                  <div className="grid grid-cols-2 gap-4">
                    <TextField form={form} name="workFrom" type="time" label="Працює з" />
                    <TextField form={form} name="workTo" type="time" label="Працює до" />
                  </div>
                  <p className="text-muted-foreground text-xs">
                    Прийде пізніше — змініть початок. Піде раніше — змініть кінець.
                  </p>
                </div>
              ) : null}
              <TextField form={form} name="note" label="Примітка" />
              {error ? (
                <p role="alert" className="text-destructive text-sm">
                  {error}
                </p>
              ) : null}
              <DialogFooter>
                <Button type="button" variant="outline" disabled={busy} onClick={onClose}>
                  Скасувати
                </Button>
                <Button type="submit" disabled={busy}>
                  Зберегти
                </Button>
              </DialogFooter>
            </form>
          </Form>
        )}
      </DialogContent>
    </Dialog>
  )
}

function TextField({
  form,
  name,
  label,
  type = "text",
}: {
  form: ReturnType<typeof useForm<FormValues>>
  name: "dateFrom" | "dateTo" | "workFrom" | "workTo" | "note"
  label: string
  type?: string
}): ReactNode {
  return (
    <FormField
      control={form.control}
      name={name}
      render={({ field }) => (
        <FormItem className="content-start">
          <FormLabel>{label}</FormLabel>
          <FormControl>
            <Input {...field} type={type} />
          </FormControl>
          <FormMessage />
        </FormItem>
      )}
    />
  )
}
