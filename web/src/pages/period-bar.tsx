import { ChevronLeft, ChevronRight } from "lucide-react"

import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs"

import { movePeriod, type Period, type PeriodMode, periodTitle, shopToday } from "./timesheet-dates"

export function PeriodBar({
  period,
  onChange,
}: {
  period: Period
  onChange: (period: Period) => void
}) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Tabs
        value={period.mode}
        onValueChange={(mode) => onChange({ ...period, mode: mode as PeriodMode })}
      >
        <TabsList aria-label="Період">
          <TabsTrigger value="day">День</TabsTrigger>
          <TabsTrigger value="week">Тиждень</TabsTrigger>
          <TabsTrigger value="month">Місяць</TabsTrigger>
        </TabsList>
      </Tabs>
      <Button
        type="button"
        variant="outline"
        size="icon-sm"
        aria-label="Попередній період"
        onClick={() => onChange(movePeriod(period, -1))}
      >
        <ChevronLeft />
      </Button>
      <Button
        type="button"
        variant="outline"
        size="icon-sm"
        aria-label="Наступний період"
        onClick={() => onChange(movePeriod(period, 1))}
      >
        <ChevronRight />
      </Button>
      <Button
        type="button"
        variant="outline"
        size="sm"
        onClick={() => onChange({ ...period, date: shopToday() })}
      >
        Сьогодні
      </Button>
      <Input
        type="date"
        aria-label="Дата"
        className="w-38"
        value={period.date}
        onChange={(event) =>
          event.target.value && onChange({ ...period, date: event.target.value })
        }
      />
      <p className="font-medium first-letter:uppercase" aria-live="polite">
        {periodTitle(period)}
      </p>
    </div>
  )
}
