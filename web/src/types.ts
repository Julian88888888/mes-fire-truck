export type Role = { id: number; name: string }

export type Person = {
  id: number
  surname: string
  name: string
  phone: string
  role_id: number
  role_name: string
  status: "active" | "disabled"
}

export type AppPage = { id: string; path: string; title: string }

export type PageProps = {
  token: string
  me: Person
  page: AppPage
  onLogout: () => void
}
