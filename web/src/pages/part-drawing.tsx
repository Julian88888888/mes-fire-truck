type SketchKind = "washer" | "bushing" | "shaft" | "flange" | "bolt" | "gasket" | "generic"

function sketchKind(name: string): SketchKind {
  const text = name.toLowerCase()
  if (text.includes("шайб")) return "washer"
  if (text.includes("втулк")) return "bushing"
  if (text.includes("вал") || text.includes("вісь") || text.includes("ось") || text.includes("палец"))
    return "shaft"
  if (text.includes("флан")) return "flange"
  if (text.includes("болт") || text.includes("гвинт") || text.includes("гайк")) return "bolt"
  if (text.includes("проклад")) return "gasket"
  return "generic"
}

function Sketch({ kind }: { kind: SketchKind }) {
  const stroke = "currentColor"
  if (kind === "washer") {
    return (
      <svg viewBox="0 0 120 80" className="text-foreground h-20 w-28" aria-hidden>
        <ellipse cx="60" cy="40" rx="34" ry="22" fill="none" stroke={stroke} strokeWidth="2" />
        <ellipse cx="60" cy="40" rx="14" ry="9" fill="none" stroke={stroke} strokeWidth="2" />
      </svg>
    )
  }
  if (kind === "bushing") {
    return (
      <svg viewBox="0 0 120 80" className="text-foreground h-20 w-28" aria-hidden>
        <rect x="28" y="18" width="64" height="44" rx="4" fill="none" stroke={stroke} strokeWidth="2" />
        <rect x="46" y="18" width="28" height="44" fill="none" stroke={stroke} strokeWidth="2" />
      </svg>
    )
  }
  if (kind === "shaft") {
    return (
      <svg viewBox="0 0 120 80" className="text-foreground h-20 w-28" aria-hidden>
        <rect x="18" y="32" width="84" height="16" rx="3" fill="none" stroke={stroke} strokeWidth="2" />
        <rect x="18" y="26" width="14" height="28" rx="2" fill="none" stroke={stroke} strokeWidth="2" />
      </svg>
    )
  }
  if (kind === "flange") {
    return (
      <svg viewBox="0 0 120 80" className="text-foreground h-20 w-28" aria-hidden>
        <circle cx="60" cy="40" r="26" fill="none" stroke={stroke} strokeWidth="2" />
        <circle cx="60" cy="40" r="10" fill="none" stroke={stroke} strokeWidth="2" />
        <circle cx="60" cy="18" r="3" fill="none" stroke={stroke} strokeWidth="2" />
        <circle cx="82" cy="40" r="3" fill="none" stroke={stroke} strokeWidth="2" />
        <circle cx="60" cy="62" r="3" fill="none" stroke={stroke} strokeWidth="2" />
        <circle cx="38" cy="40" r="3" fill="none" stroke={stroke} strokeWidth="2" />
      </svg>
    )
  }
  if (kind === "bolt") {
    return (
      <svg viewBox="0 0 120 80" className="text-foreground h-20 w-28" aria-hidden>
        <rect x="22" y="30" width="16" height="20" rx="2" fill="none" stroke={stroke} strokeWidth="2" />
        <rect x="38" y="34" width="60" height="12" fill="none" stroke={stroke} strokeWidth="2" />
      </svg>
    )
  }
  if (kind === "gasket") {
    return (
      <svg viewBox="0 0 120 80" className="text-foreground h-20 w-28" aria-hidden>
        <rect x="24" y="16" width="72" height="48" rx="6" fill="none" stroke={stroke} strokeWidth="2" />
        <rect x="38" y="28" width="44" height="24" rx="3" fill="none" stroke={stroke} strokeWidth="2" />
      </svg>
    )
  }
  return (
    <svg viewBox="0 0 120 80" className="text-foreground h-20 w-28" aria-hidden>
      <polygon
        points="30,58 30,28 52,16 90,16 90,46 68,58"
        fill="none"
        stroke={stroke}
        strokeWidth="2"
      />
      <circle cx="60" cy="38" r="8" fill="none" stroke={stroke} strokeWidth="2" />
    </svg>
  )
}

export function PartDrawingStub({ name }: { name: string }) {
  return (
    <div className="bg-muted/40 grid gap-2 rounded-lg border border-dashed p-3">
      <p className="text-muted-foreground text-xs">Креслення · заглушка</p>
      <div
        className="bg-background flex h-28 items-center justify-center rounded-md border"
        role="img"
        aria-label={`Схема деталі ${name || "без назви"}`}
      >
        <Sketch kind={sketchKind(name)} />
      </div>
      <p className="text-muted-foreground text-xs">Проста схема для картки, не заводське креслення.</p>
    </div>
  )
}
