import { useQuery } from "@tanstack/react-query"

import { apiJson, authHeaders } from "@/api/client"
import type { components } from "@/api/schema"

export type FinishedDay = components["schemas"]["FinishedDayOut"]
export type SectionLoad = components["schemas"]["SectionLoadOut"]

const live = { refetchInterval: 60_000, refetchOnWindowFocus: true } as const

export function useSectionLoad(token: string) {
  return useQuery({
    ...live,
    queryKey: ["summary", "sections"],
    queryFn: () => apiJson<SectionLoad[]>("/api/summary/sections", { headers: authHeaders(token) }),
  })
}

export function useFinishedDays(token: string) {
  return useQuery({
    ...live,
    queryKey: ["summary", "finished-steps"],
    queryFn: () =>
      apiJson<FinishedDay[]>("/api/summary/finished-steps", { headers: authHeaders(token) }),
  })
}
