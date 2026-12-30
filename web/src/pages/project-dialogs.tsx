import { useDeferredValue, useState } from "react"
import { zodResolver } from "@hookform/resolvers/zod"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { ArrowRight } from "lucide-react"
import { useForm } from "react-hook-form"
import { toast } from "sonner"
import { z } from "zod"

import { apiJson, authHeaders } from "@/api/client"
import type { components } from "@/api/schema"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import {
  Dialog,
  DialogContent,
  DialogDescription,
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

import type { Project } from "./project-state"

type Part = components["schemas"]["PartOut"]
type PartList = components["schemas"]["PartListOut"]
type Order = components["schemas"]["OrderOut"]

const projectSchema = z.object({
  name: z.string().trim().min(1, "Вкажіть назву.").max(200, "Назва задовга."),
  dueOn: z.string(),
})
type ProjectValues = z.infer<typeof projectSchema>

/** Новий проєкт або зміна назви й строку. Монтується лише відкритим. */
export function ProjectDialog({
  token,
  project,
  onClose,
  onSaved,
}: {
  token: string
  project: Project | null
  onClose: () => void
  onSaved: (project: Project) => void
}) {
  const queryClient = useQueryClient()
  const form = useForm<ProjectValues>({
    resolver: zodResolver(projectSchema),
    defaultValues: { name: project?.name ?? "", dueOn: project?.due_on ?? "" },
  })
  const save = useMutation({
    mutationFn: (body: Record<string, unknown>) =>
      apiJson<Project>(project ? `/api/projects/${project.id}` : "/api/projects", {
        method: project ? "PATCH" : "POST",
        headers: authHeaders(token, true),
        body: JSON.stringify(body),
      }),
    onSuccess: async (saved) => {
      toast.success(project ? "Проєкт змінено." : "Проєкт додано.")
      await queryClient.invalidateQueries({ queryKey: ["projects"] })
      onSaved(saved)
    },
    onError: (error: Error) => form.setError("root", { message: error.message }),
  })

  function submit({ name, dueOn }: ProjectValues) {
    const due = dueOn || null
    if (!project) return save.mutate({ name, due_on: due })
    // Надсилаємо лише змінене, щоб стара форма не повернула чужих правок.
    const body: Record<string, unknown> = {}
    if (name !== project.name) body.name = name
    if (due !== project.due_on) body.due_on = due
    if (Object.keys(body).length === 0) onClose()
    else save.mutate(body)
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{project ? "Редагувати проєкт" : "Новий проєкт"}</DialogTitle>
          <DialogDescription>
            Дату готовності програма рахує сама, а строк — це день, до якого треба встигнути.
          </DialogDescription>
        </DialogHeader>
        <Form {...form}>
          <form className="grid gap-4" onSubmit={form.handleSubmit(submit)}>
            <FormField
              control={form.control}
              name="name"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Назва</FormLabel>
                  <FormControl>
                    <Input {...field} />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
            <FormField
              control={form.control}
              name="dueOn"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Строк</FormLabel>
                  <FormControl>
                    <Input type="date" {...field} />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
            {form.formState.errors.root ? (
              <p role="alert" className="text-destructive text-sm">
                {form.formState.errors.root.message}
              </p>
            ) : null}
            <DialogFooter>
              <Button type="submit" disabled={save.isPending}>
                Зберегти
              </Button>
            </DialogFooter>
          </form>
        </Form>
      </DialogContent>
    </Dialog>
  )
}

const partSchema = z.object({
  quantity: z
    .string()
    .trim()
    .regex(/^[1-9]\d{0,6}$/, "Вкажіть кількість цілим числом."),
  material: z.string().trim().max(200, "Матеріал задовгий."),
  launch: z.boolean(),
})
type PartValues = z.infer<typeof partSchema>

/** Деталь у проєкт: програма створює наряд з усім маршрутом. */
export function AddPartDialog({
  token,
  project,
  onClose,
}: {
  token: string
  project: Project
  onClose: () => void
}) {
  const queryClient = useQueryClient()
  const [query, setQuery] = useState("")
  const [part, setPart] = useState<Part | null>(null)
  const needle = useDeferredValue(query.trim())
  const form = useForm<PartValues>({
    resolver: zodResolver(partSchema),
    defaultValues: { quantity: "1", material: "", launch: true },
  })
  const partsQuery = useQuery({
    queryKey: ["parts", "project-pick", needle],
    enabled: needle.length > 1 && !part,
    queryFn: () => {
      const params = new URLSearchParams({
        active: "true",
        has_route: "true",
        limit: "8",
        q: needle,
      })
      return apiJson<PartList>(`/api/parts?${params}`, { headers: authHeaders(token) })
    },
  })
  const add = useMutation({
    mutationFn: ({ quantity, material, launch }: PartValues) =>
      apiJson<Order[]>("/api/orders", {
        method: "POST",
        headers: authHeaders(token, true),
        body: JSON.stringify({
          launch,
          items: [
            {
              part_id: part!.id,
              quantity: Number(quantity),
              material,
              project_id: project.id,
            },
          ],
        }),
      }),
    onSuccess: async ([order], { launch }) => {
      if (launch && order.status === "draft") {
        toast.warning(
          `${order.number} додано, але не запущено. ${order.dispatch_note ?? ""}`.trim(),
        )
      } else {
        toast.success(`${order.number} ${launch ? "запущено" : "додано"}.`)
      }
      await Promise.all(
        ["projects", "orders", "orders-load"].map((key) =>
          queryClient.invalidateQueries({ queryKey: [key] }),
        ),
      )
      onClose()
    },
    onError: (error: Error) => form.setError("root", { message: error.message }),
  })

  function submit(values: PartValues) {
    if (part) add.mutate(values)
    else form.setError("root", { message: "Оберіть деталь." })
  }

  const found = partsQuery.data?.items ?? []
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Додати деталь</DialogTitle>
          <DialogDescription>
            У проєкті «{project.name}» з’явиться наряд з усіма операціями маршруту.
          </DialogDescription>
        </DialogHeader>
        <Form {...form}>
          <form className="grid gap-4" onSubmit={form.handleSubmit(submit)}>
            {part ? (
              <div className="grid gap-2 rounded-lg border p-3">
                <div className="flex items-start justify-between gap-3">
                  <p className="min-w-0 font-medium break-words">
                    {part.code} {part.name}
                  </p>
                  <Button type="button" variant="outline" size="sm" onClick={() => setPart(null)}>
                    Змінити
                  </Button>
                </div>
                <ol
                  aria-label="Маршрут"
                  className="text-muted-foreground flex flex-wrap items-center gap-1 text-xs"
                >
                  {(part.route_preview ?? []).map((step, index) => (
                    <li key={step.step_no} className="flex items-center gap-1">
                      {index > 0 ? <ArrowRight className="size-3" aria-hidden="true" /> : null}
                      {step.operation_name}
                    </li>
                  ))}
                </ol>
              </div>
            ) : (
              <div className="grid gap-2">
                <label htmlFor="project-part" className="text-sm font-medium">
                  Деталь
                </label>
                <Input
                  id="project-part"
                  placeholder="Код або назва"
                  autoComplete="off"
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                />
                {partsQuery.isError ? (
                  <p role="alert" className="text-destructive text-sm">
                    {partsQuery.error.message}
                  </p>
                ) : null}
                {partsQuery.isSuccess && found.length === 0 ? (
                  <p className="text-muted-foreground text-sm">Деталей із маршрутом не знайдено.</p>
                ) : null}
                <ul aria-label="Знайдені деталі" className="grid max-h-56 gap-1 overflow-y-auto">
                  {found.map((item) => (
                    <li key={item.id}>
                      <Button
                        type="button"
                        variant="ghost"
                        className="h-auto w-full justify-start py-1.5 text-left font-normal whitespace-normal"
                        onClick={() => {
                          setPart(item)
                          form.clearErrors("root")
                        }}
                      >
                        {item.code} {item.name}
                      </Button>
                    </li>
                  ))}
                </ul>
              </div>
            )}
            <div className="grid gap-4 sm:grid-cols-2">
              <FormField
                control={form.control}
                name="quantity"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Кількість, шт</FormLabel>
                    <FormControl>
                      <Input inputMode="numeric" {...field} />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
              <FormField
                control={form.control}
                name="material"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Матеріал</FormLabel>
                    <FormControl>
                      <Input {...field} />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
            </div>
            <FormField
              control={form.control}
              name="launch"
              render={({ field }) => (
                <label className="flex items-start gap-2 text-sm">
                  <Checkbox
                    checked={field.value}
                    onCheckedChange={(checked) => field.onChange(checked === true)}
                  />
                  <span>
                    Одразу запустити
                    <span className="text-muted-foreground block text-xs">
                      Операції розподіляться між людьми, і з’явиться дата готовності.
                    </span>
                  </span>
                </label>
              )}
            />
            {form.formState.errors.root ? (
              <p role="alert" className="text-destructive text-sm">
                {form.formState.errors.root.message}
              </p>
            ) : null}
            <DialogFooter>
              <Button type="submit" disabled={add.isPending}>
                Додати
              </Button>
            </DialogFooter>
          </form>
        </Form>
      </DialogContent>
    </Dialog>
  )
}
