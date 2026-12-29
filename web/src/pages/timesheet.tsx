import { useState } from "react"

import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import type { PageProps } from "@/types"

import { AbsenceDialog } from "./absence-dialog"
import { DayDialog, type PickedDay } from "./day-dialog"
import { PageHeading } from "./heading"
import { PeriodBar } from "./period-bar"
import { QueryCard } from "./query-card"
import { AbsencesTab } from "./timesheet-absences"
import { type Absence, type ExtraWork, useAbsences, useTimesheet } from "./timesheet-api"
import { hours, type Period, periodRange, shopToday } from "./timesheet-dates"
import { ExtraDialog, ExtraTab } from "./timesheet-extra"
import { CodeLegend, DayGrid, PeriodGrid } from "./timesheet-grid"
import {
  type Attendance,
  buildSections,
  countPeople,
  type Grouping,
  selectRows,
  type Sort,
  sortPeople,
  sumPeople,
} from "./timesheet-list"
import { SchedulesTab } from "./timesheet-schedules"

type Draft = { personId?: number; day?: string; absence?: Absence }

export function TimesheetPage({ token, page }: PageProps) {
  const routes = page.routes ?? []
  const canMark = routes.includes("timesheet.absences")
  const canExtra = routes.includes("timesheet.extra")
  const [draft, setDraft] = useState<Draft | null>(null)
  const [picked, setPicked] = useState<PickedDay | null>(null)
  const [extra, setExtra] = useState<{ row: ExtraWork | null; cell: PickedDay } | null>(null)
  // Хто працює зараз: із цього списку вибирають людей у формах.
  const now = shopToday()
  const staffQuery = useTimesheet(token, now, now)
  const staff = (staffQuery.data?.people ?? []).filter((person) => person.status === "active")

  return (
    <div className="mx-auto flex w-full max-w-[110rem] flex-col gap-4 px-4 py-4 sm:px-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <PageHeading title={page.title} />
        {canMark ? (
          <Button type="button" onClick={() => setDraft({})}>
            Записати відсутність
          </Button>
        ) : null}
      </div>
      <Tabs defaultValue="sheet" className="gap-4">
        <div className="overflow-x-auto overflow-y-hidden">
          <TabsList aria-label="Розділ табеля">
            <TabsTrigger value="sheet">Табель</TabsTrigger>
            <TabsTrigger value="absences">Відсутності</TabsTrigger>
            <TabsTrigger value="extra">Додатковий час</TabsTrigger>
            <TabsTrigger value="schedules">Графіки</TabsTrigger>
          </TabsList>
        </div>
        <TabsContent value="sheet">
          <Sheet
            token={token}
            onAbsence={canMark ? setDraft : undefined}
            onDay={canMark && canExtra ? setPicked : undefined}
          />
        </TabsContent>
        <TabsContent value="absences">
          <AbsencesTab token={token} people={staff} canEdit={canMark} />
        </TabsContent>
        <TabsContent value="extra">
          <ExtraTab
            token={token}
            people={staff}
            canEdit={canExtra}
            canApprove={routes.includes("timesheet.approve")}
          />
        </TabsContent>
        <TabsContent value="schedules">
          <SchedulesTab
            token={token}
            people={staff}
            canEdit={routes.includes("timesheet.schedules")}
          />
        </TabsContent>
      </Tabs>
      {draft ? (
        <AbsenceDialog token={token} people={staff} {...draft} onClose={() => setDraft(null)} />
      ) : null}
      {picked ? (
        <DayDialog
          token={token}
          {...picked}
          canApprove={routes.includes("timesheet.approve")}
          onAbsence={() => {
            setDraft({ personId: picked.person.id, day: picked.day.date })
            setPicked(null)
          }}
          onExtra={(row) => {
            setExtra({ row, cell: picked })
            setPicked(null)
          }}
          onClose={() => setPicked(null)}
        />
      ) : null}
      {extra ? (
        <ExtraDialog
          token={token}
          people={staff}
          row={extra.row}
          initial={{ personId: extra.cell.person.id, day: extra.cell.day.date }}
          onClose={() => setExtra(null)}
        />
      ) : null}
    </div>
  )
}

const attendanceOptions: { value: Attendance; label: string }[] = [
  { value: "all", label: "Усі" },
  { value: "absent", label: "Відсутні" },
  { value: "extra", label: "Додатковий час" },
]
const groupings: { value: Grouping; label: string }[] = [
  { value: "none", label: "Без груп" },
  { value: "profession", label: "За професіями" },
  { value: "section", label: "За дільницями" },
]

function Sheet({
  token,
  onAbsence,
  onDay,
}: {
  token: string
  onAbsence?: (draft: Draft) => void
  /** Вибір між відсутністю й додатковим часом. */
  onDay?: (cell: PickedDay) => void
}) {
  const [sort, setSort] = useState<Sort>({ by: "name", descending: false })
  const [period, setPeriod] = useState<Period>(() => ({ mode: "day", date: shopToday() }))
  const [search, setSearch] = useState("")
  const [profession, setProfession] = useState("all")
  const [attendance, setAttendance] = useState<Attendance>("all")
  const [grouping, setGrouping] = useState<Grouping>("none")
  const { from, to } = periodRange(period)
  const query = useTimesheet(token, from, to)
  const absences = useAbsences(token, from, to, onAbsence !== undefined).data

  const people = query.data?.people ?? []
  const professions = new Map(
    people.map((person) => [
      String(person.profession_id ?? "none"),
      person.profession_name ?? "Без професії",
    ]),
  )
  const today = query.data?.today ?? shopToday()
  // Обраної професії може не бути в іншому періоді: тоді показуємо всіх.
  const filter = { search, profession: professions.has(profession) ? profession : "all" }
  const found = selectRows(people, { ...filter, attendance: "all" })
  const rows = sortPeople(selectRows(found, { ...filter, attendance }), sort, today)
  const counts = countPeople(found)
  const sum = sumPeople(rows, today)
  const sections = buildSections(rows, {
    grouping,
    // Хто шукає або фільтрує, хоче бачити самих людей, а не згорнутий рядок.
    foldRegular: period.mode === "day" && !search.trim() && attendance === "all",
  })
  const Grid = period.mode === "day" ? DayGrid : PeriodGrid

  return (
    <div className="grid gap-4">
      <PeriodBar period={period} onChange={setPeriod} />
      <div className="flex flex-wrap items-center gap-2">
        <Input
          className="w-52"
          placeholder="Прізвище"
          aria-label="Пошук людини"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
        />
        <Select
          value={professions.has(profession) ? profession : "all"}
          onValueChange={setProfession}
        >
          <SelectTrigger className="w-52" aria-label="Професія">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">Усі професії</SelectItem>
            {[...professions]
              .sort((left, right) => left[1].localeCompare(right[1], "uk-UA"))
              .map(([id, name]) => (
                <SelectItem key={id} value={id}>
                  {name}
                </SelectItem>
              ))}
          </SelectContent>
        </Select>
        <Select value={grouping} onValueChange={(value) => setGrouping(value as Grouping)}>
          <SelectTrigger className="w-44" aria-label="Групувати">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {groupings.map((option) => (
              <SelectItem key={option.value} value={option.value}>
                {option.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Кого показати">
          {attendanceOptions.map((option) => (
            <Button
              key={option.value}
              type="button"
              size="sm"
              variant={attendance === option.value ? "default" : "outline"}
              aria-pressed={attendance === option.value}
              onClick={() => setAttendance(option.value)}
            >
              {option.label} {counts[option.value]}
            </Button>
          ))}
        </div>
        <p className="text-muted-foreground flex flex-wrap gap-x-3 text-sm tabular-nums">
          <span>
            За графіком: <b className="text-foreground">{hours(sum.worked)}</b> год
          </span>
          {sum.ahead > 0 ? <span>ще {hours(sum.ahead)} попереду</span> : null}
          <span>
            Додатково: <b className="text-foreground">{hours(sum.extra)}</b> год
          </span>
          {sum.draft > 0 ? <span>{hours(sum.draft)} чекає погодження</span> : null}
        </p>
      </div>
      <QueryCard query={query}>
        {() =>
          rows.length === 0 ? (
            <p className="text-muted-foreground p-8 text-center">Нікого не знайдено.</p>
          ) : (
            <>
              <Grid
                sections={sections}
                today={today}
                sort={sort}
                onSort={setSort}
                onPick={
                  onAbsence &&
                  ((person, day) => {
                    const absence = absences?.find(
                      (row) =>
                        row.person.id === person.id &&
                        row.date_from <= day.date &&
                        (row.date_to === null || row.date_to >= day.date),
                    )
                    // Поки записи не завантажено, не пропонуємо створити другий.
                    if (day.absence && !absence) return
                    if (absence) onAbsence({ absence })
                    else if (onDay) onDay({ person, day })
                    else onAbsence({ personId: person.id, day: day.date })
                  })
                }
              />
              {period.mode === "day" ? null : <CodeLegend />}
            </>
          )
        }
      </QueryCard>
    </div>
  )
}
