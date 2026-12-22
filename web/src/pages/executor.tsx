import { useState } from "react"
import { zodResolver } from "@hookform/resolvers/zod"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { useForm } from "react-hook-form"
import { toast } from "sonner"
import { z } from "zod"

import { apiJson, authHeaders } from "@/api/client"
import type { components } from "@/api/schema"
import { Badge } from "@/components/ui/badge"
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
import { SCRAP_REASONS } from "@/tasks/types"
import type { PageProps } from "@/types"

import { PageHeading } from "./heading"

type Assignment = components["schemas"]["AssignmentOut"]
type Task = components["schemas"]["OrderStepOut"]
type Order = components["schemas"]["OrderOut"]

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

const taskStatusLabel = {
  assigned: "Призначено",
  in_progress: "У роботі",
} as const

function formatMinutes(value: string | number | null | undefined) {
  if (value == null || value === "") return "—"
  const text = String(value)
  if (!text.includes(".")) return text
  return text.replace(/\.?0+$/, "") || "0"
}

export function ExecutorPage({ token, me, page }: PageProps) {
  const queryClient = useQueryClient()
  const [finishTask, setFinishTask] = useState<Task | null>(null)
  const operationsQuery = useQuery({
    queryKey: ["me-operations"],
    queryFn: () => apiJson<Assignment[]>("/api/me/operations", { headers: authHeaders(token) }),
  })
  const tasksQuery = useQuery({
    queryKey: ["me-tasks"],
    queryFn: () => apiJson<Task[]>("/api/me/tasks", { headers: authHeaders(token) }),
  })
  const finishForm = useForm<FinishValues>({
    resolver: zodResolver(finishSchema),
    defaultValues: { qty_good: "0", qty_scrap: "0", scrap_note: "" },
  })

  const startMutation = useMutation({
    mutationFn: (stepId: number) =>
      apiJson<Task>(`/api/order-steps/${stepId}/start`, {
        method: "POST",
        headers: authHeaders(token),
      }),
    onSuccess: async () => {
      toast.success("Крок узято в роботу")
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["me-tasks"] }),
        queryClient.invalidateQueries({ queryKey: ["overview"] }),
        queryClient.invalidateQueries({ queryKey: ["orders"] }),
        queryClient.invalidateQueries({ queryKey: ["orders-load"] }),
      ])
    },
    onError: (error: Error) => toast.error(error.message),
  })

  const finishMutation = useMutation({
    mutationFn: ({ stepId, values }: { stepId: number; values: FinishValues }) =>
      apiJson<Order>(`/api/order-steps/${stepId}/finish`, {
        method: "POST",
        headers: authHeaders(token, true),
        body: JSON.stringify({
          qty_good: Number(values.qty_good),
          qty_scrap: Number(values.qty_scrap),
          scrap_note: values.scrap_note,
        }),
      }),
    onSuccess: async () => {
      toast.success("Крок закрито")
      setFinishTask(null)
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["me-tasks"] }),
        queryClient.invalidateQueries({ queryKey: ["overview"] }),
        queryClient.invalidateQueries({ queryKey: ["orders"] }),
        queryClient.invalidateQueries({ queryKey: ["orders-load"] }),
      ])
    },
    onError: (error: Error) => toast.error(error.message),
  })

  const operations = operationsQuery.data ?? []
  const tasks = tasksQuery.data ?? []
  const busy = tasks.some((task) => task.status === "in_progress")

  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-8 px-6 py-10">
      <PageHeading title={page.title} />
      <section className="grid gap-3">
        <p className="text-sm">
          {me.qualification_level
            ? `Рівень кваліфікації: ${me.qualification_level}`
            : "Рівень кваліфікації не задано."}
        </p>
        <h2 className="font-heading text-lg font-medium">Поточні операції</h2>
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

      <section className="grid gap-3">
        <h2 className="font-heading text-lg font-medium">Мої завдання</h2>
        {tasksQuery.isLoading ? (
          <Skeleton className="h-24 w-full" />
        ) : tasksQuery.isError ? (
          <p className="text-sm text-destructive">
            {tasksQuery.error.message || "Не вдалося завантажити завдання."}
          </p>
        ) : tasks.length === 0 ? (
          <p className="text-sm text-muted-foreground">Завдань немає.</p>
        ) : (
          <div className="grid gap-3">
            {tasks.map((task) => (
              <Card key={task.id}>
                <CardHeader>
                  <CardTitle className="text-base">
                    {task.order_number} · {task.part_code} {task.part_name}
                  </CardTitle>
                </CardHeader>
                <CardContent className="grid gap-3 text-sm">
                  <p>
                    Крок {task.step_no} · {task.operation_code} {task.operation_name}
                  </p>
                  <div className="flex flex-wrap gap-2">
                    <Badge variant="secondary">
                      {task.status === "in_progress" || task.status === "assigned"
                        ? taskStatusLabel[task.status]
                        : task.status}
                    </Badge>
                    {task.broken ? <Badge variant="destructive">Поломка</Badge> : null}
                    <Badge variant="outline">{task.qty_in ?? "—"} шт</Badge>
                    <Badge variant="outline">{formatMinutes(task.planned_minutes)} хв</Badge>
                  </div>
                  {task.broken ? (
                    <p className="text-muted-foreground">
                      Крок на поломці. Закрити його можна після ремонту на «Завданнях».
                    </p>
                  ) : null}
                  <div className="flex flex-wrap gap-2">
                    {task.status === "assigned" && !busy ? (
                      <Button
                        type="button"
                        onClick={() => startMutation.mutate(task.id)}
                        disabled={startMutation.isPending}
                      >
                        Взяв у роботу
                      </Button>
                    ) : null}
                    {task.status === "in_progress" && !task.broken ? (
                      <Button
                        type="button"
                        onClick={() => {
                          finishForm.reset({
                            qty_good: String(task.qty_in ?? 0),
                            qty_scrap: "0",
                            scrap_note: "",
                          })
                          setFinishTask(task)
                        }}
                      >
                        Зробив
                      </Button>
                    ) : null}
                  </div>
                </CardContent>
              </Card>
            ))}
          </div>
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
                  toast.error("Придатні й брак разом мають дорівнювати кількості кроку.")
                  return
                }
                if (scrap > 0 && !values.scrap_note) {
                  toast.error("Вкажіть причину браку.")
                  return
                }
                finishMutation.mutate({
                  stepId: finishTask.id,
                  values: { ...values, scrap_note: scrap > 0 ? values.scrap_note : "" },
                })
              })}
            >
              <p className="text-sm text-muted-foreground">Кількість кроку: {finishTask?.qty_in ?? "—"}</p>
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
