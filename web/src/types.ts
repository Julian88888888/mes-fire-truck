export type Role = { id: number; name: string }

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

export type AppPage = { id: string; path: string; title: string }

export type PageProps = {
  token: string
  me: Person
  page: AppPage
  onLogout: () => void
}
