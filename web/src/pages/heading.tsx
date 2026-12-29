import type { ReactNode } from "react"

export function PageHeading({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
      <h1 className="font-heading text-[18px] font-medium tracking-tight">{title}</h1>
      {children}
    </div>
  )
}
