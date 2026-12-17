export function PageHeading({ title }: { title: string }) {
  return (
    <div className="flex items-center justify-between gap-4">
      <h1 className="font-heading text-2xl font-medium tracking-tight">{title}</h1>
    </div>
  )
}
