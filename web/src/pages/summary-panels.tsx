import { Skeleton } from "@/components/ui/skeleton"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { IconTile, Meter, Panel } from "@/components/visuals"
import { cn } from "@/lib/utils"

import { dayLabels, finishedWord } from "./chart-days"
import { formatChartPercent } from "./chart-format"
import { operationGroup } from "./operation-groups"
import type { FinishedDay, SectionLoad } from "./summary"

/** Смуга дільниці з підписом: хвилини людей на роботі проти їхнього ліміту. */
export function SectionLoadMeter({ load }: { load: SectionLoad }) {
  if (load.on_duty_count === 0) {
    return <p className="text-muted-foreground text-xs">Виконавців на роботі немає</p>
  }
  const minutes = Math.round(Number(load.open_minutes))
  const share = (minutes / load.capacity_minutes) * 100
  const over = minutes > load.capacity_minutes
  const text = `${minutes} з ${load.capacity_minutes} хв`
  return (
    <div className="grid gap-1">
      <Meter
        value={share}
        tint={over ? "red" : "blue"}
        label={`Завантаження, ${load.name}: ${text}`}
      />
      <p className="text-muted-foreground flex justify-between gap-2 text-xs tabular-nums">
        <span>
          {text}
          {over ? " · понад ліміт" : ""}
        </span>
        <span className="text-foreground font-semibold">{formatChartPercent(share)}</span>
      </p>
    </div>
  )
}

export function FinishedWeek({ days }: { days: FinishedDay[] | undefined }) {
  const total = (days ?? []).reduce((sum, row) => sum + row.count, 0)
  const top = Math.max(1, ...(days ?? []).map((row) => row.count))
  return (
    <Panel
      title="Закрито за 7 днів"
      description={
        days
          ? `Разом ${total}, враховано й закриті автоматично`
          : "Операції, враховано й закриті автоматично"
      }
    >
      {days ? (
        <ul className="grid grid-cols-7 gap-1 sm:gap-2">
          {days.map((row, index) => {
            const { weekday, date } = dayLabels(row.day)
            const today = index === days.length - 1
            const hint = `${today ? "Сьогодні" : weekday}, ${date}: закрито ${row.count} ${finishedWord(row.count)}`
            return (
              <Tooltip key={row.day}>
                <TooltipTrigger asChild>
                  <li
                    tabIndex={0}
                    aria-label={hint}
                    className="hover:bg-chart-hover focus-visible:ring-ring grid justify-items-center gap-1 rounded-lg py-1 text-center focus-visible:ring-2 focus-visible:outline-none"
                  >
                    <span className="flex h-32 w-full flex-col items-center justify-end gap-1">
                      <span className="text-xs font-semibold tabular-nums">{row.count}</span>
                      <span
                        aria-hidden="true"
                        className={cn(
                          "grow-y w-full max-w-6 rounded-t-[4px]",
                          row.count === 0 ? "bg-state-wait" : "bg-solid-green",
                        )}
                        style={{ height: `${(row.count / top) * 80}%`, minHeight: 2 }}
                      />
                    </span>
                    <span
                      className={cn(
                        "text-xs",
                        today ? "text-foreground font-semibold" : "text-muted-foreground",
                      )}
                    >
                      {today ? "сьогодні" : weekday}
                      <span className="block tabular-nums">{date}</span>
                    </span>
                  </li>
                </TooltipTrigger>
                <TooltipContent>{hint}</TooltipContent>
              </Tooltip>
            )
          })}
        </ul>
      ) : (
        <Skeleton className="h-40 w-full" />
      )}
    </Panel>
  )
}

export function SectionsLoad({ rows }: { rows: SectionLoad[] | undefined }) {
  const active = (rows ?? []).filter((row) => row.is_active)
  return (
    <Panel title="Завантаження дільниць" description="Відкриті хвилини виконавців на роботі">
      {rows ? (
        active.length === 0 ? (
          <p className="text-muted-foreground text-sm">Дільниць ще немає.</p>
        ) : (
          <ul className="grid gap-3">
            {active.map((row) => {
              const look = operationGroup(row.name)
              return (
                <li key={row.id} className="flex items-start gap-3">
                  <IconTile icon={look.icon} tint={look.tint} size="sm" />
                  <div className="grid min-w-0 flex-1 gap-1">
                    <span className="font-medium break-words">{row.name}</span>
                    <SectionLoadMeter load={row} />
                  </div>
                </li>
              )
            })}
          </ul>
        )
      ) : (
        <Skeleton className="h-40 w-full" />
      )}
    </Panel>
  )
}
