import { type ComponentProps, useId } from "react"

import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { formatPhone, nationalDigits } from "@/phone"

export function TextField({ label, ...props }: { label: string } & ComponentProps<typeof Input>) {
  const id = useId()
  return (
    <div className="grid gap-2">
      <Label htmlFor={id}>{label}</Label>
      <Input aria-label={label} {...props} id={id} />
    </div>
  )
}

export function PhoneField({
  label = "Телефон",
  value,
  onChange,
}: {
  label?: string
  value: string
  onChange: (digits: string) => void
}) {
  return (
    <TextField
      label={label}
      inputMode="numeric"
      autoComplete="tel"
      value={formatPhone(value)}
      onChange={(event) => onChange(nationalDigits(event.target.value))}
    />
  )
}
