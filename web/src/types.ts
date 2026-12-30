import type { AbsenceState } from "@/absence"

export type Role = { id: number; code: string; name: string }

export type Person = {
  id: number
  surname: string
  name: string
  patronymic: string
  phone: string
  /** null — сервер не показує код: адміна або всіх, якщо немає права `users.codes`. */
  employee_code: string | null
  role_id: number
  role_name: string
  status: "active" | "disabled"
  /** Стан зараз; ставить сервер за записами табеля. */
  absence: AbsenceState
  absence_until?: string | null
  absence_time?: string | null
  qualification_level: number | null
  profession_id: number | null
  profession_name: string | null
  section_id: number | null
  section_name: string | null
  /** Майстер не працює на одній дільниці, а керує переліком `led_sections`. */
  is_master: boolean
  led_sections: { id: number; name: string }[]
}

export type AppPage = { id: string; path: string; title: string; routes?: string[] }

export type Operation = {
  id: number
  code: string
  name: string
  description: string
  is_active: boolean
}

export type Executor = {
  id: number
  surname: string
  name: string
  employee_code: string | null
  status: "active" | "disabled"
  qualification_level: number | null
}

export type Assignment = {
  operation_id: number
  code: string
  name: string
  is_active: boolean
}

export type AuditEvent = {
  id: number
  created_at: string
  actor_id: number | null
  actor_name: string | null
  entity_type: string
  entity_id: number
  action: string
  field: string
  old_value: string | null
  new_value: string | null
}

export type PageProps = {
  token: string
  me: Person
  page: AppPage
  sessionRoutes: string[]
  /** Ідентифікатори сторінок, які відкриває роль. */
  sessionPages: string[]
  onLogout: () => void
}
