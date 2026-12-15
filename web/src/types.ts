export type Role = { id: number; code: string; name: string }

export type Person = {
  id: number
  surname: string
  name: string
  phone: string
  employee_code: string
  role_id: number
  role_name: string
  status: "active" | "disabled"
  absence: "none" | "vacation" | "sick"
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
  employee_code: string
  status: "active" | "disabled"
}

export type Assignment = {
  operation_id: number
  code: string
  name: string
  skill_level: number
}

export type PageProps = {
  token: string
  me: Person
  page: AppPage
  onLogout: () => void
}
