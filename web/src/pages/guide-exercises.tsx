import { useState, type ReactNode } from "react"
import { CircleCheck, RotateCcw } from "lucide-react"

import { QuantityStepper } from "@/components/quantity-stepper"
import type { Tint } from "@/components/tint"
import { Button } from "@/components/ui/button"
import { Panel, TintBadge } from "@/components/visuals"

/** Вправи працюють лише в браузері: жодного запиту до сервера, люди й деталі вигадані. */
export type ExerciseId = "order" | "work" | "scrap" | "breakdown" | "handoff"

type ExerciseProps = { onDone: () => void; onReset: () => void }

/** Підказка зверху, ліворуч дія людини, праворуч те, що бачать інші. */
function Stage({
  hint,
  finished = false,
  onReset,
  children,
}: {
  hint: string
  finished?: boolean
  onReset: () => void
  children: ReactNode
}) {
  return (
    <div className="grid gap-3">
      <div className="bg-state-work text-state-work-fg flex flex-wrap items-center justify-between gap-2 rounded-lg px-4 py-3">
        <p aria-live="polite" className="flex min-w-0 flex-1 items-center gap-2 text-sm">
          {finished ? <CircleCheck className="size-4 shrink-0" aria-hidden="true" /> : null}
          {hint}
        </p>
        <Button type="button" variant="outline" size="sm" onClick={onReset}>
          <RotateCcw aria-hidden="true" />
          Спочатку
        </Button>
      </div>
      <div className="grid items-start gap-3 md:grid-cols-2">{children}</div>
    </div>
  )
}

function Line({ label, tint, state }: { label: string; tint: Tint; state: string }) {
  return (
    <li className="flex items-center justify-between gap-3">
      <span>{label}</span>
      <TintBadge tint={tint}>{state}</TintBadge>
    </li>
  )
}

const listClass = "grid gap-2 text-sm"
const actionsClass = "flex flex-wrap gap-2"

const catalog = [
  {
    name: "Вал ведучий",
    route: [
      ["Токарна", "Коваль"],
      ["Шліфувальна", "Бондар"],
    ],
  },
  {
    name: "Фланець",
    route: [
      ["Токарна", "Мельник"],
      ["Свердлильна", "Ткаченко"],
    ],
  },
]

function OrderExercise({ onDone, onReset }: ExerciseProps) {
  const [part, setPart] = useState<number | null>(null)
  const [quantity, setQuantity] = useState(5)
  const [state, setState] = useState<"form" | "draft" | "running">("form")
  const picked = part === null ? null : catalog[part]
  const hint =
    state === "running"
      ? "Готово. Кожну операцію отримала людина, яка її вміє і має менше роботи."
      : state === "draft"
        ? "Наряд додано, але в чергах його ще немає. Натисніть «Запустити»."
        : picked
          ? "Вкажіть кількість і натисніть «Додати»."
          : "Ви майстер. Оберіть деталь, яку треба виготовити."
  return (
    <Stage hint={hint} finished={state === "running"} onReset={onReset}>
      <Panel title="Ви: майстер" description="Сторінка «Завдання»">
        {state === "form" ? (
          <div className="grid gap-4">
            <div className={actionsClass} role="group" aria-label="Деталь">
              {catalog.map((row, index) => (
                <Button
                  key={row.name}
                  type="button"
                  variant={part === index ? "default" : "outline"}
                  aria-pressed={part === index}
                  onClick={() => setPart(index)}
                >
                  {row.name}
                </Button>
              ))}
            </div>
            <QuantityStepper
              label="Кількість"
              value={quantity}
              min={1}
              max={50}
              onChange={setQuantity}
            />
            <div>
              <Button type="button" disabled={!picked} onClick={() => setState("draft")}>
                Додати
              </Button>
            </div>
          </div>
        ) : (
          <div className="grid gap-3">
            <p className="font-semibold">
              Н-0101 · {picked?.name}, {quantity} шт
            </p>
            <div>
              {state === "draft" ? (
                <Button
                  type="button"
                  onClick={() => {
                    setState("running")
                    onDone()
                  }}
                >
                  Запустити
                </Button>
              ) : (
                <TintBadge tint="blue">У роботі</TintBadge>
              )}
            </div>
          </div>
        )}
      </Panel>
      <Panel title="Що зробила програма" description="Маршрут узято з довідника деталей">
        {picked && state !== "form" ? (
          <ul className={listClass}>
            {picked.route.map(([operation, person]) => (
              <Line
                key={operation}
                label={operation}
                tint={state === "running" ? "green" : "gray"}
                state={state === "running" ? person : "без виконавця"}
              />
            ))}
          </ul>
        ) : (
          <p className="text-muted-foreground text-sm">Нарядів ще немає.</p>
        )}
      </Panel>
    </Stage>
  )
}

function WorkExercise({ onDone, onReset }: ExerciseProps) {
  const [state, setState] = useState<"next" | "work" | "count" | "done">("next")
  const [good, setGood] = useState(12)
  const hint = {
    next: "Ви виконавець Коваль. Натисніть «Взяв», щоб почати роботу.",
    work: "Час пішов. Коли деталі готові, натисніть «Зробив».",
    count: "Перевірте кількість придатних деталей і збережіть.",
    done: "Готово. Операцію закрито, а Бондар уже бачить, що може брати деталі.",
  }[state]
  const working = state === "work" || state === "count"
  return (
    <Stage hint={hint} finished={state === "done"} onReset={onReset}>
      <Panel title="Ви: виконавець Коваль" description="Телефон, сторінка «Мої завдання»">
        <div className="grid gap-3">
          <p className="font-semibold">Вал ведучий, 12 шт</p>
          <p className="text-muted-foreground text-sm">Токарна · норма 40 хв</p>
          {state === "next" ? (
            <Button type="button" className="min-h-11" onClick={() => setState("work")}>
              Взяв
            </Button>
          ) : null}
          {state === "work" ? (
            <Button type="button" className="min-h-11" onClick={() => setState("count")}>
              Зробив
            </Button>
          ) : null}
          {state === "count" ? (
            <>
              <QuantityStepper label="Придатні" value={good} min={1} max={12} onChange={setGood} />
              {good < 12 ? (
                <p className="text-muted-foreground text-sm">
                  Решту, {12 - good} шт, програма запише як брак.
                </p>
              ) : null}
              <Button
                type="button"
                className="min-h-11"
                onClick={() => {
                  setState("done")
                  onDone()
                }}
              >
                Зберегти
              </Button>
            </>
          ) : null}
          {state === "done" ? (
            <div>
              <TintBadge tint="green">Зроблено {good} шт</TintBadge>
            </div>
          ) : null}
        </div>
      </Panel>
      <Panel title="Що бачать інші" description="Оновлюється саме, за кілька секунд">
        <ul className={listClass}>
          <Line
            label="Оператор: Коваль, токарна"
            tint={state === "done" ? "green" : working ? "blue" : "gray"}
            state={state === "done" ? "Зроблено" : working ? "У роботі" : "Призначено"}
          />
          <Line
            label="Телефон Бондар: шліфувальна"
            tint={state === "done" ? "green" : "gray"}
            state={state === "done" ? "Можна взяти" : "Поки не можна"}
          />
        </ul>
      </Panel>
    </Stage>
  )
}

const scrapReasons = ["Розмір", "Поверхня", "Матеріал"]
const decisions = {
  rework: ["Переробити", "Деталі пройдуть операцію ще раз. Партія вже стоїть у черзі."],
  replace: ["Виготовити заміну", "Нові деталі пройдуть увесь маршрут із самого початку."],
  writeoff: ["Списати", "Деталі списано. Наряд завершиться з меншою кількістю."],
} as const

function ScrapExercise({ onDone, onReset }: ExerciseProps) {
  const [quantity, setQuantity] = useState(1)
  const [reason, setReason] = useState<string | null>(null)
  const [sent, setSent] = useState(false)
  const [decision, setDecision] = useState<keyof typeof decisions | null>(null)
  const hint = decision
    ? `Готово. ${decisions[decision][1]}`
    : sent
      ? "Тепер ви майстер. Вирішіть, що робити з бракованими деталями."
      : "Ви виконавець. Вкажіть, скільки деталей зіпсовано і чому."
  return (
    <Stage hint={hint} finished={decision !== null} onReset={onReset}>
      <Panel title="Ви: виконавець Бондар" description="Фланець, 10 шт · Шліфувальна">
        {sent ? (
          <div className="grid gap-2 text-sm">
            <p>Решта деталей, {10 - quantity} шт, лишається в роботі.</p>
            <div>
              <TintBadge tint="red">
                Брак {quantity} шт · {reason}
              </TintBadge>
            </div>
          </div>
        ) : (
          <div className="grid gap-4">
            <QuantityStepper
              label="Кількість браку"
              value={quantity}
              min={1}
              max={9}
              onChange={setQuantity}
            />
            <div className={actionsClass} role="group" aria-label="Причина браку">
              {scrapReasons.map((name) => (
                <Button
                  key={name}
                  type="button"
                  variant={reason === name ? "default" : "outline"}
                  aria-pressed={reason === name}
                  onClick={() => setReason(name)}
                >
                  {name}
                </Button>
              ))}
            </div>
            <div>
              <Button type="button" disabled={!reason} onClick={() => setSent(true)}>
                Записати брак
              </Button>
            </div>
          </div>
        )}
      </Panel>
      <Panel title="Майстер" description="Сторінка «Брак і зупинки»">
        {!sent ? (
          <p className="text-muted-foreground text-sm">Браку на рішенні немає.</p>
        ) : decision ? (
          <TintBadge tint="green">
            {decisions[decision][0]}: {quantity} шт
          </TintBadge>
        ) : (
          <div className="grid gap-3">
            <p className="text-sm">
              Фланець, брак {quantity} шт. Від кого: Бондар. Причина: {reason}.
            </p>
            <div className={actionsClass}>
              {(Object.keys(decisions) as (keyof typeof decisions)[]).map((key) => (
                <Button
                  key={key}
                  type="button"
                  variant="outline"
                  onClick={() => {
                    setDecision(key)
                    onDone()
                  }}
                >
                  {decisions[key][0]}
                </Button>
              ))}
            </div>
          </div>
        )}
      </Panel>
    </Stage>
  )
}

function BreakdownExercise({ onDone, onReset }: ExerciseProps) {
  const [state, setState] = useState<"work" | "broken" | "fixed">("work")
  const hint = {
    work: "Ви виконавець, робота йде. Верстат зупинився: натисніть «Поломка».",
    broken: "Тепер ви механік. Верстат полагоджено: натисніть «Усунено».",
    fixed: "Готово. Робота йде далі, а час ремонту записано як простій, не як роботу.",
  }[state]
  return (
    <Stage hint={hint} finished={state === "fixed"} onReset={onReset}>
      <Panel title="Ви: виконавець Коваль" description="Вал ведучий, 12 шт · Токарна">
        <div className="grid gap-3">
          <div>
            {state === "broken" ? (
              <TintBadge tint="red">Поломка, час стоїть</TintBadge>
            ) : (
              <TintBadge tint="blue">У роботі</TintBadge>
            )}
          </div>
          {state === "work" ? (
            <Button
              type="button"
              variant="outline"
              className="min-h-11"
              onClick={() => setState("broken")}
            >
              Поломка
            </Button>
          ) : null}
          {state === "broken" ? (
            <p className="text-sm">Поки верстат лагодять, можна взяти іншу деталь.</p>
          ) : null}
        </div>
      </Panel>
      <Panel title="Механік" description="Сторінка «Брак і зупинки»">
        {state === "broken" ? (
          <div className="grid gap-3">
            <p className="text-sm">Поломка. Вал ведучий, токарна. Від кого: Коваль.</p>
            <Button
              type="button"
              className="min-h-11"
              onClick={() => {
                setState("fixed")
                onDone()
              }}
            >
              Усунено
            </Button>
          </div>
        ) : (
          <p className="text-muted-foreground text-sm">Поломок і зупинок немає.</p>
        )}
      </Panel>
    </Stage>
  )
}

function HandoffExercise({ onDone, onReset }: ExerciseProps) {
  const [choosing, setChoosing] = useState(false)
  const [to, setTo] = useState<string | null>(null)
  const hint = to
    ? `Готово. Робота зникла з телефона Коваля і з’явилася в черзі: ${to}.`
    : choosing
      ? "Оберіть, кому передати. У списку лише ті, хто вміє токарну операцію."
      : "Ви майстер. Коваль перевантажений: натисніть «Передати» біля його роботи."
  return (
    <Stage hint={hint} finished={to !== null} onReset={onReset}>
      <Panel title="Ви: майстер" description="Сторінка «Оператор», черга Коваля">
        {to ? (
          <p className="text-sm">У черзі Коваля лишилася одна робота: вал ведучий.</p>
        ) : (
          <div className="grid gap-3">
            <p className="text-sm">
              <span className="font-semibold">Палець, 24 шт</span> · Токарна · норма 55 хв
            </p>
            {choosing ? (
              <div className={actionsClass} role="group" aria-label="Кому передати">
                {["Мельник", "Савчук"].map((name) => (
                  <Button
                    key={name}
                    type="button"
                    variant="outline"
                    onClick={() => {
                      setTo(name)
                      onDone()
                    }}
                  >
                    {name}
                  </Button>
                ))}
              </div>
            ) : (
              <div>
                <Button type="button" onClick={() => setChoosing(true)}>
                  Передати
                </Button>
              </div>
            )}
          </div>
        )}
      </Panel>
      <Panel title="Черги виконавців" description="Те, що люди бачать на телефонах">
        <ul className={listClass}>
          <Line label="Коваль" tint={to ? "green" : "amber"} state={to ? "1 робота" : "2 роботи"} />
          {["Мельник", "Савчук"].map((name) => (
            <Line
              key={name}
              label={name}
              tint={to === name ? "blue" : "gray"}
              state={to === name ? "Палець, 24 шт" : "вільна людина"}
            />
          ))}
        </ul>
      </Panel>
    </Stage>
  )
}

const exercises: { id: ExerciseId; title: string; view: (props: ExerciseProps) => ReactNode }[] = [
  { id: "order", title: "Додати завдання", view: OrderExercise },
  { id: "work", title: "Взяти й завершити", view: WorkExercise },
  { id: "scrap", title: "Записати брак", view: ScrapExercise },
  { id: "breakdown", title: "Поломка", view: BreakdownExercise },
  { id: "handoff", title: "Передати роботу", view: HandoffExercise },
]

export function GuideExercises({
  current,
  done,
  onPick,
  onDone,
}: {
  current: ExerciseId
  done: ExerciseId[]
  onPick: (id: ExerciseId) => void
  onDone: (id: ExerciseId) => void
}) {
  const [round, setRound] = useState(0)
  const index = exercises.findIndex((row) => row.id === current)
  const View = exercises[index].view
  const next = exercises[index + 1]
  return (
    <div className="grid gap-3">
      <div className={actionsClass} role="group" aria-label="Вправи">
        {exercises.map((row, number) => (
          <Button
            key={row.id}
            type="button"
            size="sm"
            variant={row.id === current ? "default" : "outline"}
            aria-pressed={row.id === current}
            onClick={() => onPick(row.id)}
          >
            {done.includes(row.id) ? <CircleCheck aria-hidden="true" /> : `${number + 1}. `}
            {row.title}
            {done.includes(row.id) ? <span className="sr-only">, пройдено</span> : null}
          </Button>
        ))}
      </div>
      <View
        key={`${current}-${round}`}
        onDone={() => onDone(current)}
        onReset={() => setRound((value) => value + 1)}
      />
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-muted-foreground text-sm">
          Люди й деталі вигадані. Вправи нічого не записують у базу.
        </p>
        {done.includes(current) && next ? (
          <Button type="button" onClick={() => onPick(next.id)}>
            Далі: {next.title}
          </Button>
        ) : null}
      </div>
    </div>
  )
}
