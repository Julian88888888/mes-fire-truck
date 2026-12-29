import { useState } from "react"
import { zodResolver } from "@hookform/resolvers/zod"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { useForm } from "react-hook-form"
import { toast } from "sonner"
import { z } from "zod"

import { apiJson, authHeaders } from "@/api/client"
import type { components } from "@/api/schema"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from "@/components/ui/form"
import { Input } from "@/components/ui/input"
import { Skeleton } from "@/components/ui/skeleton"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import type { StopReason } from "@/tasks/stops"
import { SCRAP_REASONS } from "@/tasks/types"
import type { PageProps } from "@/types"

import {
  ExecutorTasks,
  ExtraDialog,
  type PerformerQueue,
  type PerformerTask,
  type StartInput,
  taskTitle,
  timeNote,
} from "./executor-tasks"
import { PageHeading } from "./heading"
import { StopDialog } from "./stop-dialog"

type Assignment = components["schemas"]["AssignmentOut"]

const finishSchema = z
  .object({
    qty_good: z.string().trim().refine((value) => /^\d+$/.test(value), "Вкажіть кількість."),
    qty_scrap: z.string().trim().refine((value) => /^\d+$/.test(value), "Вкажіть кількість."),
    scrap_note: z.string(),
  })
  .superRefine((values, ctx) => {
    if (Number(values.qty_scrap) > 0 && !(SCRAP_REASONS as readonly string[]).includes(values.scrap_note)) {
      ctx.addIssue({ code: "custom", path: ["scrap_note"], message: "Вкажіть причину браку." })
    }
  })

type FinishValues = z.infer<typeof finishSchema>

export function ExecutorPage({ token, me, page }: PageProps) {
  const queryClient = useQueryClient()
  const [finishTask, setFinishTask] = useState<PerformerTask | null>(null)
  const [stopTask, setStopTask] = useState<PerformerTask | null>(null)
  const [asking, setAsking] = useState(false)
  const operationsQuery = useQuery({
    queryKey: ["me-operations"],
    queryFn: () => apiJson<Assignment[]>("/api/me/operations", { headers: authHeaders(token) }),
  })
  const tasksQuery = useQuery({
    queryKey: ["me-tasks"],
    // Попередню операцію закривають інші люди, тож «можна взяти» з'являється саме.
    refetchInterval: 30_000,
    queryFn: () => apiJson<PerformerQueue>("/api/me/queue", { headers: authHeaders(token) }),
  })
  const finishForm = useForm<FinishValues>({
    resolver: zodResolver(finishSchema),
    defaultValues: { qty_good: "0", qty_scrap: "0", scrap_note: "" },
  })

  const refresh = () =>
    Promise.all(
      [
        "me-tasks",
        "overview",
        "orders",
        "orders-load",
        "accounting-all",
        "accounting",
        "accounting-history",
        "operator-queue",
        "operator-executors",
      ].map((key) => queryClient.invalidateQueries({ queryKey: [key] })),
    )
  const onError = (error: Error) => {
    toast.error(error.message)
    void refresh()
  }
  const post = (path: string, body?: unknown) =>
    apiJson<unknown>(path, {
      method: "POST",
      headers: authHeaders(token, body !== undefined),
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    })

  const startMutation = useMutation({
    mutationFn: ({ stepId, note }: StartInput) =>
      post(`/api/order-steps/${stepId}/start`, note ? { note } : undefined),
    onSuccess: async () => {
      toast.success("Операцію взято в роботу")
      await refresh()
    },
    onError,
  })
  const stopMutation = useMutation({
    mutationFn: ({ stepId, reason }: { stepId: number; reason: StopReason }) =>
      post(`/api/order-steps/${stepId}/stop`, { reason }),
    onSuccess: async () => {
      toast.success("Операцію зупинено. Можна взяти іншу.")
      setStopTask(null)
      await refresh()
    },
    onError,
  })
  const resumeMutation = useMutation({
    mutationFn: (stepId: number) => post(`/api/order-steps/${stepId}/resume`),
    onSuccess: refresh,
    onError,
  })
  const extraMutation = useMutation({
    mutationFn: (until: string) => post("/api/me/extra", { until }),
    onSuccess: async () => {
      toast.success("Записано. Час чекає погодження.")
      setAsking(false)
      await refresh()
    },
    onError,
  })
  const finishMutation = useMutation({
    mutationFn: ({ stepId, values }: { stepId: number; values: FinishValues }) =>
      post(`/api/order-steps/${stepId}/finish`, {
        qty_good: Number(values.qty_good),
        qty_scrap: Number(values.qty_scrap),
        scrap_note: values.scrap_note,
      }),
    onSuccess: async () => {
      toast.success("Операцію закрито")
      setFinishTask(null)
      await refresh()
    },
    onError,
  })

  const operations = operationsQuery.data ?? []
  const queue = tasksQuery.data
  const routes = page.routes ?? []

  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-4 px-4 py-4 max-[481px]:max-w-[480px] max-[481px]:text-base sm:px-6">
      <PageHeading title={page.title} />
      <section className="grid gap-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-heading text-lg font-medium">Мої завдання</h2>
          {routes.includes("timesheet.extra_own") ? (
            <Button type="button" variant="outline" size="sm" onClick={() => setAsking(true)}>
              Працюю додатково
            </Button>
          ) : null}
        </div>
        {queue && timeNote(queue) ? (
          <p className="bg-muted rounded-lg p-3 text-sm">{timeNote(queue)}</p>
        ) : null}
        {queue ? (
          <ExecutorTasks
            queue={queue}
            routes={routes}
            start={startMutation}
            resume={resumeMutation}
            onFinish={(task) => {
              finishForm.reset({
                qty_good: String(task.qty_in ?? 0),
                qty_scrap: "0",
                scrap_note: "",
              })
              setFinishTask(task)
            }}
            onStop={setStopTask}
          />
        ) : tasksQuery.isError ? (
          <p className="text-destructive text-sm">
            {tasksQuery.error.message || "Не вдалося завантажити завдання."}
          </p>
        ) : (
          <Skeleton className="h-24 w-full" />
        )}
      </section>

      <section className="grid gap-3">
        <p className="text-sm">
          {me.qualification_level
            ? `Рівень кваліфікації: ${me.qualification_level}`
            : "Рівень кваліфікації не задано."}
        </p>
        <h2 className="font-heading text-lg font-medium">Мої операції</h2>
        {operationsQuery.isLoading ? (
          <Skeleton className="h-24 w-full" />
        ) : operationsQuery.isError ? (
          <p className="text-sm text-destructive">
            {operationsQuery.error.message || "Не вдалося завантажити операції."}
          </p>
        ) : operations.length === 0 ? (
          <p className="text-sm text-muted-foreground">Операцій ще немає.</p>
        ) : (
          <Card className="py-0">
            <CardContent className="px-0">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Код</TableHead>
                    <TableHead>Назва</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {operations.map((row) => (
                    <TableRow key={row.operation_id}>
                      <TableCell>{row.code}</TableCell>
                      <TableCell>
                        {row.name}
                        {row.is_active === false ? " · вимкнена" : ""}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </CardContent>
          </Card>
        )}
      </section>

      <Card>
        <CardHeader>
          <CardTitle>Сканування</CardTitle>
        </CardHeader>
        <CardContent>
          <p className="text-sm text-muted-foreground">Ще не підключено.</p>
        </CardContent>
      </Card>

      {stopTask ? (
        <StopDialog
          target={taskTitle(stopTask)}
          busy={stopMutation.isPending}
          onStop={(reason) => stopMutation.mutate({ stepId: stopTask.step_id, reason })}
          onClose={() => setStopTask(null)}
        />
      ) : null}
      {asking ? (
        <ExtraDialog
          busy={extraMutation.isPending}
          onAsk={(until) => extraMutation.mutate(until)}
          onClose={() => setAsking(false)}
        />
      ) : null}
      <Dialog open={finishTask !== null} onOpenChange={(open) => !open && setFinishTask(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Зробив</DialogTitle>
          </DialogHeader>
          <Form {...finishForm}>
            <form
              className="grid gap-4"
              onSubmit={finishForm.handleSubmit((values) => {
                if (!finishTask) return
                const good = Number(values.qty_good)
                const scrap = Number(values.qty_scrap)
                if (finishTask.qty_in == null || good + scrap !== finishTask.qty_in) {
                  toast.error("Придатні й брак разом мають дорівнювати кількості операції.")
                  return
                }
                if (scrap > 0 && !values.scrap_note) {
                  toast.error("Вкажіть причину браку.")
                  return
                }
                finishMutation.mutate({
                  stepId: finishTask.step_id,
                  values: { ...values, scrap_note: scrap > 0 ? values.scrap_note : "" },
                })
              })}
            >
              <p className="text-sm text-muted-foreground">Кількість операції: {finishTask?.qty_in ?? "—"}</p>
              <FormField
                control={finishForm.control}
                name="qty_good"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Придатні</FormLabel>
                    <FormControl>
                      <Input {...field} inputMode="numeric" />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
              <FormField
                control={finishForm.control}
                name="qty_scrap"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Брак</FormLabel>
                    <FormControl>
                      <Input {...field} inputMode="numeric" />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
              <FormField
                control={finishForm.control}
                name="scrap_note"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Причина браку</FormLabel>
                    <Select value={field.value || undefined} onValueChange={field.onChange}>
                      <FormControl>
                        <SelectTrigger aria-label="Причина браку" className="w-full">
                          <SelectValue placeholder="оберіть причину" />
                        </SelectTrigger>
                      </FormControl>
                      <SelectContent>
                        {SCRAP_REASONS.map((reason) => (
                          <SelectItem key={reason} value={reason}>
                            {reason}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    <FormMessage />
                  </FormItem>
                )}
              />
              <DialogFooter>
                <Button type="submit" disabled={finishMutation.isPending}>
                  Зберегти
                </Button>
              </DialogFooter>
            </form>
          </Form>
        </DialogContent>
      </Dialog>
    </div>
  )
}
