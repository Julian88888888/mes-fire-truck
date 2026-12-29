import { useQuery } from "@tanstack/react-query"
import { TriangleAlert } from "lucide-react"

import { apiJson, authHeaders } from "@/api/client"
import type { components } from "@/api/schema"
import { tintClass } from "@/components/tint"
import { Button } from "@/components/ui/button"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { IconTile, PersonAvatar } from "@/components/visuals"
import { cn } from "@/lib/utils"

import { groupByOperation, operationGroups } from "./operation-groups"
import { QueryCard } from "./query-card"

type Executor = components["schemas"]["ExecutorOut"]
type ExecutorList = components["schemas"]["ExecutorListOut"]

const LIMIT = 200

async function fetchActive(token: string) {
  const people: Executor[] = []
  for (;;) {
    const data = await apiJson<ExecutorList>(
      `/api/executors?status=active&limit=${LIMIT}&offset=${people.length}`,
      { headers: authHeaders(token) },
    )
    people.push(...data.items)
    if (data.items.length === 0 || people.length >= data.total) return people
  }
}

const personName = (person: Executor) => [person.surname, person.name].filter(Boolean).join(" ")

/** Хто які групи операцій уміє. Вимкнені люди й операції не рахуються. */
export function SkillMatrix({
  token,
  onOpen,
}: {
  token: string
  onOpen: (person: Executor) => void
}) {
  const query = useQuery({
    queryKey: ["executors", "matrix"],
    queryFn: () => fetchActive(token),
  })
  const rows = (query.data ?? []).map((person) => ({
    person,
    skills: groupByOperation((person.operations ?? []).filter((row) => row.is_active !== false)),
  }))
  const columns = operationGroups.map((group, index) => ({
    group,
    able: rows.filter((row) => row.skills[index].rows.length > 0),
  }))
  // «Інші» — різні операції без спільного вміння, тож одна людина там ні про що не каже.
  const single = columns.filter(({ group, able }) => group.id !== "other" && able.length === 1)

  return (
    <>
      {single.length > 0 ? (
        <div className={cn("flex items-start gap-3 rounded-xl px-4 py-3", tintClass.amber)}>
          <TriangleAlert className="mt-0.5 size-5 shrink-0" aria-hidden="true" />
          <div>
            <p className="font-semibold">Лише одна людина в групі</p>
            <p>
              {single
                .map(({ group, able }) => `${group.label}: ${personName(able[0].person)}`)
                .join("; ")}
            </p>
          </div>
        </div>
      ) : null}
      <QueryCard query={query} className="rounded-xl">
        {() =>
          rows.length === 0 ? (
            <p className="text-muted-foreground p-4 text-sm">Активних виконавців немає.</p>
          ) : (
            <Table aria-label="Матриця вмінь">
              <TableHeader>
                <TableRow>
                  <TableHead className="bg-card sticky left-0 z-10 align-bottom shadow-[inset_0_-1px_0_var(--border)]">
                    Виконавець
                  </TableHead>
                  {columns.map(({ group, able }) => (
                    <TableHead
                      key={group.id}
                      className="h-auto min-w-16 px-1 py-2 text-center align-bottom whitespace-normal"
                    >
                      <span className="grid justify-items-center gap-1 text-xs leading-tight">
                        <IconTile icon={group.icon} tint={group.tint} size="sm" />
                        {group.label}
                        <span
                          className={cn(
                            "rounded-full px-1 py-0.5 font-normal whitespace-nowrap tabular-nums",
                            group.id !== "other" && able.length < 2
                              ? tintClass.amber
                              : "text-muted-foreground",
                          )}
                        >
                          {able.length === 0 ? "нікого" : `людей: ${able.length}`}
                        </span>
                      </span>
                    </TableHead>
                  ))}
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map(({ person, skills }) => (
                  <TableRow key={person.id}>
                    <TableHead
                      scope="row"
                      className="bg-card sticky left-0 z-10 shadow-[inset_0_-1px_0_var(--border)]"
                    >
                      <Button
                        type="button"
                        variant="ghost"
                        className="-ml-2 h-auto justify-start gap-2 px-2 py-1"
                        onClick={() => onOpen(person)}
                      >
                        <PersonAvatar id={person.id} name={personName(person)} size="sm" />
                        {personName(person)}
                      </Button>
                    </TableHead>
                    {skills.map(({ group, rows: able }) => (
                      <TableCell key={group.id} className="px-1 text-center">
                        {able.length === 0 ? (
                          <span className="text-muted-foreground" aria-label="немає">
                            ·
                          </span>
                        ) : (
                          <Tooltip>
                            <TooltipTrigger asChild>
                              <span
                                tabIndex={0}
                                className={cn(
                                  "focus-visible:ring-ring inline-flex h-7 min-w-9 items-center justify-center rounded-md px-2 font-semibold tabular-nums focus-visible:ring-2 focus-visible:outline-none",
                                  tintClass[group.tint],
                                )}
                              >
                                {able.length}
                              </span>
                            </TooltipTrigger>
                            <TooltipContent>
                              <ul>
                                {able.map((row) => (
                                  <li key={row.operation_id}>
                                    {row.code} {row.name}
                                  </li>
                                ))}
                              </ul>
                            </TooltipContent>
                          </Tooltip>
                        )}
                      </TableCell>
                    ))}
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )
        }
      </QueryCard>
    </>
  )
}
