import { useState } from "react"
import { useMutation, useQuery } from "@tanstack/react-query"
import { toast } from "sonner"

import { shortDate } from "@/absence"
import { apiJson, authHeaders, readError } from "@/api/client"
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
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Skeleton } from "@/components/ui/skeleton"
import { Textarea } from "@/components/ui/textarea"

import { type ExtraWork, personName } from "./timesheet-api"
import { shopToday } from "./timesheet-dates"
import { type ExtraGroup, groupTitle } from "./timesheet-extra-groups"

const STORAGE_KEY = "mes-memo"
type Header = { addressee: string; position: string; name: string }

function savedHeader(): Header | null {
  try {
    const value = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "") as Partial<Header>
    if ([value.addressee, value.position, value.name].some((item) => typeof item !== "string")) {
      return null
    }
    return value as Header
  } catch {
    return null
  }
}

/** Чого бракує людині для службової. */
function missing(row: ExtraWork) {
  return [
    row.person.name && row.person.patronymic ? "" : "ім’я та по батькові",
    row.person.profession_name ? "" : "професія",
    row.work_note.trim() ? "" : "вид роботи",
  ].filter(Boolean)
}

export function MemoDialog({
  token,
  group,
  onClose,
}: {
  token: string
  group: ExtraGroup
  onClose: () => void
}) {
  const [memoDate, setMemoDate] = useState(shopToday)
  const [edited, setEdited] = useState<Header | null>(savedHeader)
  const defaults = useQuery({
    queryKey: ["timesheet", "memo-defaults"],
    enabled: edited === null,
    queryFn: () =>
      apiJson<components["schemas"]["MemoDefaultsOut"]>("/api/timesheet/memo/defaults", {
        headers: authHeaders(token),
      }),
  })
  const header: Header = edited ?? {
    addressee: defaults.data?.addressee.join("\n") ?? "",
    position: defaults.data?.signer_position ?? "",
    name: defaults.data?.signer_name ?? "",
  }
  const change = (part: Partial<Header>) => setEdited({ ...header, ...part })

  const download = useMutation({
    mutationFn: async () => {
      const response = await fetch("/api/timesheet/memo", {
        method: "POST",
        headers: authHeaders(token, true),
        body: JSON.stringify({
          extra_ids: group.rows.map((row) => row.id),
          memo_date: memoDate,
          addressee: header.addressee
            .split("\n")
            .map((line) => line.trim())
            .filter(Boolean),
          signer_position: header.position,
          signer_name: header.name,
        }),
      })
      if (!response.ok) throw new Error(await readError(response, "Не вдалося сформувати файл."))
      return response.blob()
    },
    onSuccess: (blob) => {
      // Адресата й підпис пам'ятає браузер: наступного разу їх не треба вводити.
      localStorage.setItem(STORAGE_KEY, JSON.stringify(header))
      const href = URL.createObjectURL(blob)
      const link = document.createElement("a")
      link.href = href
      link.download = `Службова ${shortDate(group.day)} до ${group.end.replace(":", "-")}.docx`
      link.click()
      URL.revokeObjectURL(href)
      toast.success("Службову завантажено.")
      onClose()
    },
  })
  const incomplete = group.rows.filter((row) => missing(row).length > 0).length

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[92svh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Службова у Word</DialogTitle>
          <DialogDescription>{groupTitle(group)}</DialogDescription>
        </DialogHeader>
        {edited === null && defaults.isPending ? (
          <Skeleton className="h-48 w-full" />
        ) : (
          <form
            className="grid gap-4"
            onSubmit={(event) => {
              event.preventDefault()
              download.mutate()
            }}
          >
            <div className="grid gap-2">
              <Label htmlFor="memo-date">Дата службової</Label>
              <Input
                id="memo-date"
                type="date"
                required
                className="w-40"
                value={memoDate}
                onChange={(event) => setMemoDate(event.target.value)}
              />
            </div>
            <div className="grid gap-2">
              <Label htmlFor="memo-addressee">Кому (кожен рядок окремо)</Label>
              <Textarea
                id="memo-addressee"
                rows={3}
                value={header.addressee}
                onChange={(event) => change({ addressee: event.target.value })}
              />
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="grid gap-2">
                <Label htmlFor="memo-position">Посада того, хто підписує</Label>
                <Input
                  id="memo-position"
                  maxLength={200}
                  value={header.position}
                  onChange={(event) => change({ position: event.target.value })}
                />
              </div>
              <div className="grid gap-2">
                <Label htmlFor="memo-name">Ім’я та прізвище</Label>
                <Input
                  id="memo-name"
                  maxLength={200}
                  value={header.name}
                  onChange={(event) => change({ name: event.target.value })}
                />
              </div>
            </div>
            <div className="grid gap-2">
              <p className="text-sm font-medium">У документі: {group.rows.length}</p>
              <ul className="border-border divide-border max-h-48 divide-y overflow-y-auto rounded-lg border">
                {group.rows.map((row) => (
                  <li key={row.id} className="p-2.5 text-sm">
                    <p>{personName(row.person)}</p>
                    {missing(row).length > 0 ? (
                      <p className="text-state-break-fg text-xs">
                        Не заповнено: {missing(row).join(", ")}
                      </p>
                    ) : null}
                  </li>
                ))}
              </ul>
              {incomplete > 0 ? (
                <p className="text-muted-foreground text-xs">
                  Файл можна сформувати й так. Ім’я та професію заповнюють на «Людях», вид роботи —
                  олівцем у рядку.
                </p>
              ) : null}
            </div>
            {download.isError ? (
              <p role="alert" className="text-destructive text-sm">
                {download.error.message}
              </p>
            ) : null}
            <DialogFooter>
              <Button type="button" variant="outline" onClick={onClose}>
                Скасувати
              </Button>
              <Button type="submit" disabled={download.isPending}>
                Завантажити
              </Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  )
}
