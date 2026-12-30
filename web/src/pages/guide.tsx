import { useState } from "react"
import { ArrowRight, CircleCheck } from "lucide-react"
import { Link } from "react-router-dom"

import { Button } from "@/components/ui/button"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Panel, TintBadge } from "@/components/visuals"
import type { PageProps } from "@/types"

import { roles, sections, stages } from "./guide-content"
import { GuideExercises, type ExerciseId } from "./guide-exercises"
import { PageHeading } from "./heading"

const TOTAL = 5

export function GuidePage({ page, me, sessionPages }: PageProps) {
  // Прогрес у кожної людини свій, навіть коли комп’ютер спільний.
  const storageKey = `mes-guide-${me.id}`
  const [tab, setTab] = useState("path")
  const [stageIndex, setStageIndex] = useState(0)
  const [sectionId, setSectionId] = useState(sections[0].id)
  const [exercise, setExercise] = useState<ExerciseId>("order")
  const [done, setDone] = useState<ExerciseId[]>(
    () => (localStorage.getItem(storageKey)?.split(",").filter(Boolean) ?? []) as ExerciseId[],
  )

  function saveDone(next: ExerciseId[]) {
    setDone(next)
    localStorage.setItem(storageKey, next.join(","))
  }

  function openLink(id: string) {
    return sessionPages.includes(id) ? (
      <Button asChild variant="outline">
        <Link to={`/${id}`}>
          Відкрити розділ
          <ArrowRight aria-hidden="true" />
        </Link>
      </Button>
    ) : null
  }

  const stage = stages[stageIndex]
  const section = sections.find((row) => row.id === sectionId) ?? sections[0]

  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-4 px-4 py-4 sm:px-6">
      <PageHeading title={page.title}>
        <div className="flex items-center gap-2">
          <TintBadge
            tint={done.length === TOTAL ? "green" : "gray"}
            icon={done.length === TOTAL ? CircleCheck : undefined}
          >
            Вправ пройдено: {done.length} з {TOTAL}
          </TintBadge>
          {done.length > 0 ? (
            <Button type="button" variant="ghost" size="sm" onClick={() => saveDone([])}>
              Почати спочатку
            </Button>
          ) : null}
        </div>
      </PageHeading>
      <Tabs value={tab} onValueChange={setTab} className="gap-4">
        <TabsList aria-label="Частини гіда" className="h-auto! max-w-full flex-wrap justify-start">
          <TabsTrigger value="path">Шлях деталі</TabsTrigger>
          <TabsTrigger value="sections">Розділи</TabsTrigger>
          <TabsTrigger value="try">Спробуйте самі</TabsTrigger>
          <TabsTrigger value="roles">Ролі</TabsTrigger>
        </TabsList>

        <TabsContent value="path" className="grid gap-3">
          <ol className="grid gap-2 sm:grid-cols-5">
            {stages.map((row, index) => (
              <li key={row.title}>
                <Button
                  type="button"
                  variant={index === stageIndex ? "default" : "outline"}
                  aria-pressed={index === stageIndex}
                  className="h-auto min-h-11 w-full justify-start gap-2 py-2"
                  onClick={() => setStageIndex(index)}
                >
                  <span className="tabular-nums">{index + 1}</span>
                  {row.title}
                </Button>
              </li>
            ))}
          </ol>
          <Panel title={stage.title} action={<TintBadge tint="blue">{stage.who}</TintBadge>}>
            <div className="grid gap-4">
              <p className="max-w-prose text-base">{stage.text}</p>
              <div className="flex flex-wrap gap-2">
                {stage.exercise ? (
                  <Button
                    type="button"
                    onClick={() => {
                      if (stage.exercise) setExercise(stage.exercise)
                      setTab("try")
                    }}
                  >
                    Спробувати
                  </Button>
                ) : null}
                {openLink(stage.page)}
                {stageIndex < stages.length - 1 ? (
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => setStageIndex(stageIndex + 1)}
                  >
                    Далі
                  </Button>
                ) : null}
              </div>
            </div>
          </Panel>
        </TabsContent>

        <TabsContent
          value="sections"
          className="grid items-start gap-3 md:grid-cols-[14rem_minmax(0,1fr)]"
        >
          <div className="flex flex-wrap gap-1 md:flex-col" role="group" aria-label="Розділи">
            {sections.map((row) => (
              <Button
                key={row.id}
                type="button"
                size="sm"
                variant={row.id === section.id ? "default" : "ghost"}
                aria-pressed={row.id === section.id}
                className="max-md:border-border justify-start"
                onClick={() => setSectionId(row.id)}
              >
                {row.title}
              </Button>
            ))}
          </div>
          <Panel title={section.title} description={section.who}>
            <div className="grid gap-4">
              <p className="text-base">{section.about}</p>
              <ol className="grid gap-3" aria-label={`Кроки: ${section.title}`}>
                {section.steps.map((step, index) => (
                  <li key={step} className="flex gap-3 text-sm">
                    <span
                      aria-hidden="true"
                      className="bg-state-work text-state-work-fg flex size-6 shrink-0 items-center justify-center rounded-full text-xs font-semibold tabular-nums"
                    >
                      {index + 1}
                    </span>
                    <span className="pt-0.5">{step}</span>
                  </li>
                ))}
              </ol>
              <div>{openLink(section.id)}</div>
            </div>
          </Panel>
        </TabsContent>

        <TabsContent value="try">
          <GuideExercises
            current={exercise}
            done={done}
            onPick={setExercise}
            onDone={(id) => {
              if (!done.includes(id)) saveDone([...done, id])
            }}
          />
        </TabsContent>

        <TabsContent value="roles">
          <ul className="grid gap-3 sm:grid-cols-2">
            {roles.map((role) => (
              <li key={role.title}>
                <Panel title={role.title} className="h-full">
                  <div className="grid gap-2 text-sm">
                    <p>{role.does}</p>
                    <p className="text-muted-foreground">Бачить: {role.sees}</p>
                  </div>
                </Panel>
              </li>
            ))}
          </ul>
        </TabsContent>
      </Tabs>
    </div>
  )
}
