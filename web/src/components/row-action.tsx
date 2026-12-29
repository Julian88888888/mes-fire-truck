import {
  Check,
  FileText,
  History,
  Pencil,
  Power,
  PowerOff,
  Trash2,
  Undo2,
  type LucideIcon,
} from "lucide-react"

import { Button } from "@/components/ui/button"

const actions = {
  history: { label: "Історія", icon: History },
  edit: { label: "Редагувати", icon: Pencil },
  disable: { label: "Вимкнути", icon: PowerOff },
  enable: { label: "Увімкнути", icon: Power },
  approve: { label: "Погодити", icon: Check },
  reopen: { label: "Повернути в чернетки", icon: Undo2 },
  memo: { label: "Службова у Word", icon: FileText },
  delete: { label: "Видалити", icon: Trash2 },
} satisfies Record<string, { label: string; icon: LucideIcon }>

/** Кнопка дії в рядку таблиці: іконка, підказка й підпис для читача екрана. */
export function RowAction({
  action,
  target,
  disabled,
  onClick,
}: {
  action: keyof typeof actions
  /** Назва рядка: «Редагувати Токар». */
  target: string
  disabled?: boolean
  onClick: () => void
}) {
  const { label, icon: Icon } = actions[action]
  return (
    <Button
      type="button"
      variant={action === "delete" ? "destructive" : "outline"}
      size="icon-sm"
      title={label}
      aria-label={`${label} ${target}`}
      disabled={disabled}
      onClick={onClick}
    >
      <Icon />
    </Button>
  )
}
