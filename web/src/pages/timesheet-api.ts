import { type QueryClient, useQuery } from "@tanstack/react-query"

import { apiJson, authHeaders } from "@/api/client"
import type { components } from "@/api/schema"

type Schemas = components["schemas"]
export type Timesheet = Schemas["TimesheetOut"]
export type TimesheetPerson = Schemas["TimesheetPersonOut"]
export type TimesheetDay = Schemas["TimesheetDayOut"]
export type Absence = Schemas["AbsenceOut"]
export type AbsenceSaved = Schemas["AbsenceSaveOut"]
export type ExtraWork = Schemas["ExtraWorkOut"]
export type Schedule = Schemas["ScheduleOut"]
export type ScheduleVersion = Schemas["ScheduleVersionOut"]
export type UserSchedule = Schemas["UserScheduleOut"]
export type Shifts = Schemas["ShiftsOut"]
export type PersonRef = { id: number; surname: string; name: string; patronymic: string }

const ROOT = "timesheet"

export function personName(person: PersonRef) {
  return [person.surname, person.name, person.patronymic].filter(Boolean).join(" ")
}

function useSheetQuery<T>(token: string, path: string, enabled = true) {
  return useQuery({
    queryKey: [ROOT, path],
    enabled,
    staleTime: 0,
    queryFn: ({ signal }) =>
      apiJson<T>(`/api/timesheet${path}`, { headers: authHeaders(token), signal }),
  })
}

export const useTimesheet = (token: string, from: string, to: string) =>
  useSheetQuery<Timesheet>(token, `?date_from=${from}&date_to=${to}`)
export const useAbsences = (token: string, from: string, to: string, enabled = true) =>
  useSheetQuery<Absence[]>(token, `/absences?date_from=${from}&date_to=${to}`, enabled)
/** Без дня — усі записи, найновіші спершу. */
export const useExtraWork = (token: string, day: string) =>
  useSheetQuery<ExtraWork[]>(token, day ? `/extra?date_from=${day}&date_to=${day}` : "/extra")
export const useSchedules = (token: string) => useSheetQuery<Schedule[]>(token, "/schedules")
export const useAssignments = (token: string) =>
  useSheetQuery<UserSchedule[]>(token, "/assignments")

export function send<T>(token: string, method: string, path: string, body?: unknown) {
  return apiJson<T>(`/api/timesheet${path}`, {
    method,
    headers: authHeaders(token, body !== undefined),
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  })
}

/** Присутність людини змінює розподіл роботи, тому оновлюємо й чужі списки. */
export function refreshPresence(queryClient: QueryClient) {
  const keys = [
    ROOT,
    "people",
    "person-history",
    "accounting-history",
    "executors",
    "orders",
    "orders-load",
    "operator-executors",
    "operator-queue",
  ]
  return Promise.all(keys.map((key) => queryClient.invalidateQueries({ queryKey: [key] })))
}

/** Графік людини на день: призначений на ці дати або основний. */
export function shiftOn(
  personId: number,
  day: string,
  schedules: Schedule[],
  assignments: UserSchedule[],
): ScheduleVersion | undefined {
  const own = assignments.find(
    (row) =>
      row.person.id === personId &&
      row.date_from <= day &&
      (row.date_to === null || row.date_to >= day),
  )
  const schedule = schedules.find((row) => (own ? row.id === own.schedule_id : row.is_default))
  return schedule?.upcoming.filter((row) => row.valid_from <= day).at(-1) ?? schedule?.current
}
