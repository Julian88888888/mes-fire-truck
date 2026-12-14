export type Role = { id: number; name: string }

export type Person = {
  id: number
  surname: string
  name: string
  phone: string
  role_id: number
  role_name: string
  status: "active" | "disabled"
  grade?: number | null
  operations?: { id: number; name: string }[]
}

export type AppPage = { id: string; path: string; title: string }

export type Operation = {
  id: number
  name: string
  complexity: number
  norm_seconds: number
}

export type Part = {
  id: number
  name: string
  operations: Operation[]
}

export type PageProps = {
  token: string
  me: Person
  page: AppPage
  pages: AppPage[]
  onLogout: () => void
}
