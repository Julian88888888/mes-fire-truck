import type { ReactNode } from "react"
import type { UseQueryResult } from "@tanstack/react-query"

import { Card, CardContent } from "@/components/ui/card"
import { Skeleton } from "@/components/ui/skeleton"
import { cn } from "@/lib/utils"

/** Картка таблиці: завантаження, помилка або вміст. */
export function QueryCard<T>({
  query,
  className,
  children,
}: {
  query: UseQueryResult<T>
  className?: string
  children: (data: T) => ReactNode
}) {
  return (
    <Card className={cn("py-0", className)}>
      <CardContent className="px-0">
        {query.data !== undefined ? (
          children(query.data)
        ) : query.isError ? (
          <p role="alert" className="text-destructive p-4 text-sm">
            {query.error.message}
          </p>
        ) : (
          <div className="grid gap-3 p-4">
            <Skeleton className="h-8 w-full" />
            <Skeleton className="h-8 w-full" />
          </div>
        )}
      </CardContent>
    </Card>
  )
}
