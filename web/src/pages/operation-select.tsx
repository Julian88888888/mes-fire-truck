import { SearchCombobox } from "./search-combobox"

type OperationChoice = {
  id: number
  code: string
  name: string
}

function operationOptionLabel(operation: OperationChoice) {
  return `${operation.code} ${operation.name}`
}

export function OperationSelect({
  id,
  operations,
  value,
  placeholder = "Оберіть операцію",
  ariaLabel,
  className,
  allLabel,
  disabled,
  onChange,
}: {
  id?: string
  operations: OperationChoice[]
  value: string
  placeholder?: string
  ariaLabel: string
  className?: string
  allLabel?: string
  disabled?: boolean
  onChange: (value: string) => void
}) {
  const options = [
    ...(allLabel ? [{ value: "all", label: allLabel }] : []),
    ...operations.map((operation) => ({
      value: String(operation.id),
      label: operationOptionLabel(operation),
    })),
  ]
  return (
    <SearchCombobox
      id={id}
      value={value}
      options={options}
      placeholder={placeholder}
      ariaLabel={ariaLabel}
      className={className}
      disabled={disabled}
      onChange={onChange}
    />
  )
}
