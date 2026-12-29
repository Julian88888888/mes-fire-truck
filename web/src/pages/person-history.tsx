import { useQuery } from "@tanstack/react-query"

import { absenceLabel } from "@/absence"
import { apiJson, authHeaders } from "@/api/client"
import type { AuditEvent, Role } from "@/types"

import { statusLabel } from "./people-list"

const fieldLabel: Record<string, string> = {
  surname: "Прізвище",
  name: "Ім’я",
  patronymic: "По батькові",
  profession: "Професія",
  section: "Дільниця",
  led_sections: "Керує дільницями",
  phone: "Телефон",
  role_id: "Роль",
  status: "Стан",
  absence: "Відсутність",
  schedule: "Графік",
  extra_work: "Додатковий час",
  qualification_level: "Рівень кваліфікації",
  operations: "Операції",
}

function displayValue(field: string, value: string | null, roles: Role[]) {
  if (value === null || value === "") return "—"
  if (field === "status") return statusLabel[value as keyof typeof statusLabel] ?? value
  if (field === "absence") return absenceLabel[value as keyof typeof absenceLabel] ?? value
  if (field === "role_id") return roles.find((role) => role.code === value)?.name ?? value
  if (field === "operations") {
    try {
      const codes = JSON.parse(value) as string[]
      return codes.length ? codes.join(", ") : "немає"
    } catch {
      return value
    }
  }
  return value
}

function historyLine(event: AuditEvent, roles: Role[]) {
  if (event.action === "created") return "Створено"
  const label = fieldLabel[event.field] ?? event.field
  return `${label}: ${displayValue(event.field, event.old_value, roles)} → ${displayValue(event.field, event.new_value, roles)}`
}

function formatWhen(value: string) {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return value
  return date.toLocaleString("uk-UA", { timeZone: "Europe/Kyiv" })
}

export function PersonHistory({
  token,
  personId,
  roles,
}: {
  token: string
  personId: number
  roles: Role[]
}) {
  const query = useQuery({
    queryKey: ["person-history", personId],
    staleTime: 0,
    queryFn: ({ signal }) =>
      apiJson<AuditEvent[]>(`/api/users/${personId}/history`, {
        headers: authHeaders(token),
        signal,
      }),
  })
  if (query.isLoading) return <p className="text-muted-foreground text-sm">Завантаження…</p>
  if (query.isLoadingError) {
    return (
      <p role="alert" className="text-destructive text-sm">
        {query.error.message}
      </p>
    )
  }
  const rows = query.data ?? []
  if (rows.length === 0) return <p className="text-muted-foreground text-sm">Подій ще немає.</p>
  return (
    <ul className="grid gap-3">
      {rows.map((event) => (
        <li key={event.id} className="border-border border-b pb-3 last:border-0 last:pb-0">
          <p className="text-sm font-medium">{historyLine(event, roles)}</p>
          <p className="text-muted-foreground text-xs">
            {formatWhen(event.created_at)}
            {event.actor_name ? ` · ${event.actor_name}` : ""}
          </p>
        </li>
      ))}
    </ul>
  )
}
