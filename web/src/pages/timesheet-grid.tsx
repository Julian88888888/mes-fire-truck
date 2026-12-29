import { Fragment, type MouseEvent, type ReactNode, useEffect, useRef, useState } from "react"
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
} from "lucide-react"

import { kinds, shortDate } from "@/absence"
import { Button } from "@/components/ui/button"
import {
  Table,
  TableBody,
  TableCell,
  TableFooter,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import { cn } from "@/lib/utils"

import { personName, type TimesheetDay, type TimesheetPerson } from "./timesheet-api"
import { clockOf, hours, isWeekend, shopClock, weekdayName } from "./timesheet-dates"
import {
  dayHint,
  dayText,
  type Section,
  shortName,
  type Sort,
  sumDays,
  workingPerDay,
} from "./timesheet-list"

type GridProps = {
  sections: Section[]
  today: string
  sort: Sort
  onSort: (sort: Sort) => void
  /** Без права відмічати клітинки — просто текст. */
  onPick?: (person: TimesheetPerson, day: TimesheetDay) => void
}

const absenceClass = {
  no_show: "bg-state-bad text-state-bad-fg",
  sick: "bg-state-break text-state-break-fg",
  vacation: "bg-state-work text-state-work-fg",
  unpaid: "bg-state-wait text-state-wait-fg",
  late: "bg-state-break text-state-break-fg",
} as const

const HEAD = "bg-card sticky -top-px z-20 shadow-[0_1px_0_var(--border)]"

/**
 * Таблиця гортається у своїй рамці: дні й підсумок завжди видно, а смуга вліво-вправо
 * лишається на екрані, а не під останнім рядком.
 */
function ScrollFrame({ children }: { children: ReactNode }) {
  const frame = useRef<HTMLDivElement>(null)
  const [edges, setEdges] = useState({ left: false, right: false })
  const box = () => frame.current?.querySelector<HTMLElement>("[data-slot=table-container]")
  useEffect(() => {
    const node = frame.current?.querySelector<HTMLElement>("[data-slot=table-container]")
    if (!node) return
    const measure = () => {
      const left = node.scrollLeft > 1
      const right = node.scrollLeft + node.clientWidth < node.scrollWidth - 1
      setEdges((old) => (old.left === left && old.right === right ? old : { left, right }))
    }
    const observer = new ResizeObserver(measure)
    observer.observe(node)
    if (node.firstElementChild) observer.observe(node.firstElementChild)
    node.addEventListener("scroll", measure, { passive: true })
    return () => {
      observer.disconnect()
      node.removeEventListener("scroll", measure)
    }
  }, [])
  const move = (side: number) => {
    const node = box()
    node?.scrollBy({ left: side * node.clientWidth * 0.5, behavior: "smooth" })
  }
  return (
    <div>
      <div
        ref={frame}
        className="[&_[data-slot=table-container]]:max-h-[75svh] [&_[data-slot=table-container]]:overflow-auto [&_[data-slot=table-container]]:overscroll-x-contain md:[&_[data-slot=table-container]]:max-h-[max(22rem,calc(100svh-22rem))]"
      >
        {children}
      </div>
      {edges.left || edges.right ? (
        <div className="flex items-center justify-end gap-1.5 border-t px-3 py-1.5">
          <span className="text-muted-foreground text-xs">Гортати</span>
          <Button
            type="button"
            variant="outline"
            size="icon-sm"
            aria-label="Гортати вліво"
            disabled={!edges.left}
            onClick={() => move(-1)}
          >
            <ChevronLeft aria-hidden />
          </Button>
          <Button
            type="button"
            variant="outline"
            size="icon-sm"
            aria-label="Гортати вправо"
            disabled={!edges.right}
            onClick={() => move(1)}
          >
            <ChevronRight aria-hidden />
          </Button>
        </div>
      ) : null}
    </div>
  )
}

function SortHead({
  by,
  sort,
  onSort,
  className,
  children,
}: {
  by: Sort["by"]
  sort: Sort
  onSort: (sort: Sort) => void
  className?: string
  children: ReactNode
}) {
  const active = sort.by === by
  const Icon = !active ? ArrowUpDown : sort.descending ? ArrowDown : ArrowUp
  return (
    <TableHead
      className={className}
      aria-sort={active ? (sort.descending ? "descending" : "ascending") : "none"}
    >
      <button
        type="button"
        className="focus-visible:ring-ring inline-flex cursor-pointer items-center gap-1 rounded-sm focus-visible:ring-2 focus-visible:outline-none"
        // Прізвища спершу від «А», години — спершу найбільші.
        onClick={() => onSort({ by, descending: active ? !sort.descending : by === "hours" })}
      >
        {children}
        <Icon aria-hidden className={cn("size-3.5", !active && "text-muted-foreground")} />
      </button>
    </TableHead>
  )
}

/** Підсвічує стовпець без перемальовування сотень клітинок місяця. */
function markColumn(event: MouseEvent<HTMLTableElement>) {
  const table = event.currentTarget
  const cell = event.type === "mouseleave" ? null : (event.target as Element).closest("td, th")
  const day = cell?.getAttribute("data-day") ?? null
  if (table.dataset.hover === (day ?? "")) return
  table.dataset.hover = day ?? ""
  for (const old of table.querySelectorAll("[data-lit]")) old.removeAttribute("data-lit")
  if (!day) return
  for (const node of table.querySelectorAll(`col[data-day="${day}"], th[data-day="${day}"]`)) {
    node.setAttribute("data-lit", "")
  }
}

function SectionRows({
  sections,
  colSpan,
  children,
}: {
  sections: Section[]
  colSpan: number
  children: (person: TimesheetPerson) => ReactNode
}) {
  // Пам'ятаємо лише те, що людина перемкнула сама.
  const [toggled, setToggled] = useState<string[]>([])
  return sections.map((section) => {
    const open = section.title === null || section.startsOpen !== toggled.includes(section.key)
    const Icon = open ? ChevronDown : ChevronRight
    return (
      <Fragment key={section.key}>
        {section.title === null ? null : (
          <TableRow className="bg-muted/50 hover:bg-muted/50">
            <TableCell colSpan={colSpan} className="p-0">
              <button
                type="button"
                aria-expanded={open}
                className="focus-visible:ring-ring sticky left-0 flex cursor-pointer items-center gap-1.5 px-2 py-1.5 text-sm font-medium focus-visible:ring-2 focus-visible:outline-none"
                onClick={() =>
                  setToggled((current) =>
                    current.includes(section.key)
                      ? current.filter((key) => key !== section.key)
                      : [...current, section.key],
                  )
                }
              >
                <Icon aria-hidden className="size-4" />
                {section.title}
              </button>
            </TableCell>
          </TableRow>
        )}
        {open ? section.people.map((person) => children(person)) : null}
      </Fragment>
    )
  })
}

function PersonCell({ person, compact }: { person: TimesheetPerson; compact?: boolean }) {
  const profession = person.profession_name ?? "Без професії"
  return (
    <div
      className={cn("truncate leading-tight", compact ? "w-36 sm:w-52" : "w-40 sm:w-72")}
      title={`${personName(person)}, ${profession}`}
    >
      <span className="font-medium">{shortName(person)}</span>{" "}
      <span className="text-muted-foreground text-xs">{profession}</span>
    </div>
  )
}

function DayButton({
  person,
  day,
  onPick,
  className,
  children,
}: {
  person: TimesheetPerson
  day: TimesheetDay
  onPick?: GridProps["onPick"]
  className?: string
  children: ReactNode
}) {
  const label = `${personName(person)}, ${shortDate(day.date)}: ${dayHint(day)}`
  if (!onPick || !day.employed || person.status !== "active") {
    return (
      <span className={className} title={dayHint(day)}>
        {children}
      </span>
    )
  }
  return (
    <button
      type="button"
      aria-label={label}
      title={dayHint(day)}
      className={cn(
        className,
        "focus-visible:ring-ring cursor-pointer hover:ring-1 focus-visible:ring-2 focus-visible:outline-none",
      )}
      onClick={() => onPick(person, day)}
    >
      {children}
    </button>
  )
}

export function PeriodGrid({ sections, today, sort, onSort, onPick }: GridProps) {
  const days = sections[0]?.people[0]?.days ?? []
  const compact = days.length > 7
  const working = workingPerDay(sections.flatMap((section) => section.people))
  const name = "bg-card sticky -left-px z-10 border-r"
  // На телефоні закріплене «Разом» не лишило б місця для днів.
  const total = "bg-card z-10 border-l text-right md:sticky md:-right-px"
  const todayRef = useRef<HTMLTableCellElement>(null)
  const firstDay = days[0]?.date
  useEffect(() => {
    // У місяці сьогоднішній день може бути за краєм: ставимо його посередині.
    const cell = todayRef.current
    const box = cell?.closest<HTMLElement>("[data-slot=table-container]")
    if (cell && box) box.scrollLeft = cell.offsetLeft - box.clientWidth / 2
  }, [firstDay])
  return (
    <ScrollFrame>
      <Table onMouseOver={markColumn} onMouseLeave={markColumn}>
        <colgroup>
          <col />
          {days.map(({ date }) => (
            <col
              key={date}
              data-day={date}
              className={cn(
                "data-lit:bg-primary/25",
                isWeekend(date) && "bg-muted/60",
                date === today && "bg-primary/15",
              )}
            />
          ))}
          <col />
        </colgroup>
        <TableHeader className={HEAD}>
          <TableRow className="hover:bg-transparent">
            <SortHead by="name" sort={sort} onSort={onSort} className={name}>
              Людина
            </SortHead>
            {days.map(({ date }) => (
              <TableHead
                key={date}
                data-day={date}
                ref={date === today ? todayRef : undefined}
                className={cn(
                  "data-lit:bg-primary/25 px-0.5 text-center",
                  isWeekend(date) && "text-muted-foreground bg-muted/60",
                  date === today && "text-primary bg-primary/15",
                )}
              >
                <span className="block text-xs font-normal">{weekdayName(date)}</span>
                {date.slice(8)}
                {date === today ? <span className="sr-only">, сьогодні</span> : null}
              </TableHead>
            ))}
            <SortHead by="hours" sort={sort} onSort={onSort} className={total}>
              Разом
            </SortHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          <SectionRows sections={sections} colSpan={days.length + 2}>
            {(person) => {
              const sum = sumDays(person.days, today)
              return (
                <TableRow key={person.id}>
                  <TableCell className={cn(name, "py-0.5")}>
                    <PersonCell person={person} compact={compact} />
                  </TableCell>
                  {person.days.map((day) => (
                    <TableCell
                      key={day.date}
                      data-day={day.date}
                      className="px-0.5 py-0.5 text-center"
                    >
                      <DayButton
                        person={person}
                        day={day}
                        onPick={onPick}
                        className={cn(
                          "flex h-7 w-full items-center justify-center rounded-md px-1 tabular-nums",
                          compact ? "min-w-9 text-xs" : "min-w-16",
                          !day.absence && day.date > today && "text-muted-foreground",
                          day.absence && absenceClass[day.absence],
                          day.draft_minutes > 0 && "border-state-hot border border-dashed",
                        )}
                      >
                        {dayText(day)}
                      </DayButton>
                    </TableCell>
                  ))}
                  <TableCell className={cn(total, "py-0.5 tabular-nums")}>
                    <span
                      className="font-medium"
                      title={sum.ahead > 0 ? `Ще ${hours(sum.ahead)} год попереду` : undefined}
                    >
                      {hours(sum.worked + sum.extra)}
                    </span>
                  </TableCell>
                </TableRow>
              )
            }}
          </SectionRows>
        </TableBody>
        <TableFooter className="bg-muted sticky -bottom-0.5 z-20 shadow-[0_-1px_0_var(--border)]">
          <TableRow className="hover:bg-transparent">
            <TableHead scope="row" className={cn(name, "bg-muted h-8")}>
              Працює людей
            </TableHead>
            {days.map(({ date }) => (
              <TableCell
                key={date}
                data-day={date}
                className="px-0.5 py-1 text-center tabular-nums"
              >
                {working.get(date) || "—"}
              </TableCell>
            ))}
            <TableCell className={cn(total, "bg-muted py-1")} />
          </TableRow>
        </TableFooter>
      </Table>
    </ScrollFrame>
  )
}

const segments = {
  base: { label: "За графіком", className: "bg-chart-fill" },
  extra: { label: "Додатковий час", className: "bg-state-hot" },
  draft: {
    label: "Додатковий, ще не погоджено",
    className: "border-state-hot border border-dashed",
  },
  away: { label: "Відсутність", className: "bg-state-break-fg/25" },
} as const

/** Хвилина доби за годинником цеху. */
function useClock() {
  const read = () => {
    const [hour, minute] = shopClock().split(":").map(Number)
    return hour * 60 + minute
  }
  const [clock, setClock] = useState(read)
  useEffect(() => {
    const timer = window.setInterval(() => setClock(read()), 30_000)
    return () => window.clearInterval(timer)
  }, [])
  return clock
}

export function DayGrid({ sections, today, sort, onSort, onPick }: GridProps) {
  const people = sections.flatMap((section) => section.people)
  const spans = people.flatMap((person) => person.days[0]?.segments ?? [])
  // Зазвичай видно 8:00–20:00, але раніший чи пізніший час теж має поміститися.
  const start = Math.floor(Math.min(480, ...spans.map((row) => row[0])) / 60) * 60
  const end = Math.ceil(Math.max(1200, ...spans.map((row) => row[1])) / 60) * 60
  const place = (minute: number) => `${((minute - start) / (end - start)) * 100}%`
  const marks = Array.from({ length: (end - start) / 60 + 1 }, (_, index) => start + index * 60)
  const clock = useClock()
  const isToday = people[0]?.days[0]?.date === today
  const nowLine = isToday && clock >= start && clock <= end ? clock : null
  const name = "bg-card sticky -left-px z-10"
  return (
    <>
      <ScrollFrame>
        <Table>
          <TableHeader className={HEAD}>
            <TableRow className="hover:bg-transparent">
              <SortHead by="name" sort={sort} onSort={onSort} className={name}>
                Людина
              </SortHead>
              <TableHead className="w-full min-w-140">
                <div className="relative mx-5 h-4 text-xs font-normal" aria-hidden>
                  {marks.map((minute) => (
                    <span
                      key={minute}
                      className="absolute -translate-x-1/2 tabular-nums"
                      style={{ left: place(minute) }}
                    >
                      {minute / 60}
                    </span>
                  ))}
                  {nowLine === null ? null : (
                    <span
                      title={`Зараз ${clockOf(nowLine)}`}
                      className="bg-state-bad-fg absolute top-5 h-1.5 w-1.5 -translate-x-1/2 rounded-full"
                      style={{ left: place(nowLine) }}
                    />
                  )}
                </div>
              </TableHead>
              <SortHead by="hours" sort={sort} onSort={onSort} className="text-right">
                Години
              </SortHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            <SectionRows sections={sections} colSpan={3}>
              {(person) => {
                const day = person.days[0]
                return (
                  <TableRow key={person.id}>
                    <TableCell className={cn(name, "py-0.5")}>
                      <PersonCell person={person} />
                    </TableCell>
                    <TableCell className="py-0.5">
                      <DayButton
                        person={person}
                        day={day}
                        onPick={onPick}
                        className="block w-full rounded-md px-5 py-1"
                      >
                        <span
                          className={cn(
                            "bg-chart-empty relative block h-5 rounded-sm",
                            day.date > today && "opacity-50",
                          )}
                        >
                          {day.segments.map(([from, to, name]) => (
                            <span
                              key={`${name}-${from}`}
                              title={`${segments[name].label}: ${clockOf(from)}–${clockOf(to)}`}
                              className={cn(
                                "absolute inset-y-0 rounded-sm",
                                segments[name].className,
                              )}
                              style={{
                                left: place(from),
                                width: `calc(${place(to - from + start)})`,
                              }}
                            />
                          ))}
                          {nowLine === null ? null : (
                            <span
                              aria-hidden
                              className="bg-state-bad-fg absolute -inset-y-1.5 w-0.5 -translate-x-1/2"
                              style={{ left: place(nowLine) }}
                            />
                          )}
                        </span>
                      </DayButton>
                    </TableCell>
                    <TableCell className="py-0.5 text-right tabular-nums">
                      {day.absence ? (
                        <span className="text-muted-foreground mr-2 text-xs">
                          {kinds[day.absence].label}
                        </span>
                      ) : null}
                      <span className="font-medium">
                        {hours(day.base_minutes + day.extra_minutes)}
                      </span>
                    </TableCell>
                  </TableRow>
                )
              }}
            </SectionRows>
          </TableBody>
        </Table>
      </ScrollFrame>
      <ul className="text-muted-foreground flex flex-wrap gap-x-4 gap-y-1 border-t p-3 text-xs">
        {Object.entries(segments).map(([name, item]) => (
          <li key={name} className="flex items-center gap-1.5">
            <span className={cn("size-3 rounded-sm", item.className)} />
            {item.label}
          </li>
        ))}
      </ul>
    </>
  )
}

export function CodeLegend() {
  return (
    <ul className="text-muted-foreground flex flex-wrap gap-x-4 gap-y-1 border-t p-3 text-xs">
      {Object.entries(kinds).map(([name, item]) => (
        <li key={name}>
          <span
            className={cn(
              "mr-1.5 rounded-sm px-1 py-0.5",
              absenceClass[name as keyof typeof absenceClass],
            )}
          >
            {item.code}
          </span>
          {item.label}
        </li>
      ))}
      <li>+3 — додатковий час</li>
      <li>Пунктир — чекає погодження</li>
      <li>Сірі числа — ще попереду, за графіком</li>
    </ul>
  )
}
