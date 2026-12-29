import { useEffect, useState, type ReactNode } from "react"
import type { LucideIcon } from "lucide-react"

import { Avatar, AvatarFallback } from "@/components/ui/avatar"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"
import { Skeleton } from "@/components/ui/skeleton"
import { cn } from "@/lib/utils"

import { solidClass, tintClass, type Tint } from "./tint"

export function IconTile({
  icon: Icon,
  tint,
  size = "default",
}: {
  icon: LucideIcon
  tint: Tint
  size?: "sm" | "default"
}) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        "inline-flex shrink-0 items-center justify-center rounded-lg",
        size === "sm" ? "size-7 [&>svg]:size-3.5" : "size-9 [&>svg]:size-[18px]",
        tintClass[tint],
      )}
    >
      <Icon />
    </span>
  )
}

/** Позначка стану: колір завжди разом з іконкою або словом. */
export function TintBadge({
  tint,
  icon: Icon,
  className,
  children,
}: {
  tint: Tint
  icon?: LucideIcon
  className?: string
  children: ReactNode
}) {
  return (
    <Badge className={cn(tintClass[tint], className)}>
      {Icon ? <Icon aria-hidden="true" /> : null}
      {children}
    </Badge>
  )
}

/** Блок сторінки із заголовком. */
export function Panel({
  title,
  description,
  action,
  className,
  children,
}: {
  title: string
  description?: string
  action?: ReactNode
  className?: string
  children: ReactNode
}) {
  return (
    <Card className={cn("rounded-xl [--card-spacing:--spacing(4)]", className)}>
      <CardHeader>
        <CardTitle className="font-semibold">{title}</CardTitle>
        {description ? <CardDescription>{description}</CardDescription> : null}
        {action ? <CardAction>{action}</CardAction> : null}
      </CardHeader>
      <CardContent>{children}</CardContent>
    </Card>
  )
}

/** Лічильник з іконкою. `value` без значення — ще вантажиться. */
export function StatCard({
  icon,
  tint,
  label,
  value,
  hint,
  className,
}: {
  icon: LucideIcon
  tint: Tint
  label: string
  value: string | undefined
  hint?: string
  className?: string
}) {
  return (
    <Card
      className={cn(
        "h-full justify-center rounded-xl transition-[border-color,box-shadow] [--card-spacing:--spacing(3.5)]",
        className,
      )}
    >
      <CardContent className="flex items-center gap-3">
        <IconTile icon={icon} tint={tint} />
        <div className="min-w-0">
          <div className="text-xl leading-tight font-semibold tabular-nums">
            {value ?? <Skeleton className="h-6 w-12" />}
          </div>
          <CardTitle className="text-muted-foreground text-[13px] font-normal">{label}</CardTitle>
          {hint ? <p className="text-muted-foreground text-xs">{hint}</p> : null}
        </div>
      </CardContent>
    </Card>
  )
}

/** Рамка й тінь картки, яку можна натиснути. */
export const liftClass =
  "transition-[border-color,box-shadow] hover:border-ring/60 hover:shadow-md group-focus-visible/link:border-ring"

/** Смуга частки. З `label` її читає екранний диктор, без нього значення має стояти поруч. */
export function Meter({
  value,
  label,
  tint = "blue",
}: {
  value: number
  label?: string
  tint?: Tint
}) {
  const width = Math.max(0, Math.min(100, value))
  return (
    <div
      className="bg-state-wait h-2 min-w-0 overflow-hidden rounded-full"
      {...(label ? { role: "img", "aria-label": label } : { "aria-hidden": true })}
    >
      {width > 0 ? (
        <div
          className={cn("grow-x h-full rounded-full transition-[width]", solidClass[tint])}
          style={{ width: `${width}%`, minWidth: 3 }}
        />
      ) : null}
    </div>
  )
}

const avatarTints: Tint[] = ["blue", "violet", "green", "teal", "pink", "amber"]

/** Ініціали; колір сталий для людини й нічого не означає. */
export function PersonAvatar({
  id,
  name,
  muted = false,
  size = "default",
}: {
  id: number
  name: string
  muted?: boolean
  size?: "sm" | "default"
}) {
  const initials = name
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part.charAt(0))
    .join("")
    .toLocaleUpperCase("uk-UA")
  return (
    <Avatar size={size} aria-hidden="true">
      <AvatarFallback
        className={cn(
          "text-xs font-semibold",
          tintClass[muted ? "gray" : avatarTints[id % avatarTints.length]],
        )}
      >
        {initials}
      </AvatarFallback>
    </Avatar>
  )
}

/** Кнопка-фільтр із кількістю. */
export function FilterChip({
  pressed,
  count,
  onClick,
  children,
}: {
  pressed: boolean
  count: number
  onClick: () => void
  children: ReactNode
}) {
  return (
    <Button
      type="button"
      variant="outline"
      size="sm"
      aria-pressed={pressed}
      className={cn(
        "rounded-full",
        pressed &&
          "border-ring bg-state-work text-state-work-fg hover:bg-state-work hover:text-state-work-fg dark:bg-state-work",
      )}
      onClick={onClick}
    >
      {children} <span className="tabular-nums opacity-75">{count}</span>
    </Button>
  )
}

function ageText(milliseconds: number) {
  const seconds = Math.max(0, Math.floor(milliseconds / 1000))
  if (seconds < 10) return "щойно"
  if (seconds < 60) return `${Math.floor(seconds / 10) * 10} с тому`
  return `${Math.floor(seconds / 60)} хв тому`
}

/** Чи свіжі дані на сторінці, що оновлюється сама. */
export function LiveMark({ updatedAt, failed }: { updatedAt: number; failed: boolean }) {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 10_000)
    return () => window.clearInterval(timer)
  }, [])
  if (updatedAt === 0) return null
  const age = ageText(now - updatedAt)
  return (
    <p className="text-muted-foreground flex items-center gap-2 text-xs">
      <span
        aria-hidden="true"
        className={cn("size-2 rounded-full", failed ? "bg-solid-red" : "live-pulse bg-solid-green")}
      />
      {failed ? `Не оновлюється, дані отримано ${age}` : `Наживо, оновлено ${age}`}
    </p>
  )
}
