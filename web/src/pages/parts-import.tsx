import { useState } from "react"
import { useMutation, useQueryClient } from "@tanstack/react-query"
import { toast } from "sonner"

import { apiJson, authHeaders } from "@/api/client"
import type { components } from "@/api/schema"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import type { PageProps } from "@/types"

import { PageHeading } from "./heading"

type ImportResult = components["schemas"]["PartsImportOut"]

async function sendCatalog(url: string, token: string, file: File): Promise<ImportResult> {
  const body = new FormData()
  body.append("file", file)
  return apiJson<ImportResult>(url, {
    method: "POST",
    headers: authHeaders(token),
    body,
  })
}

function Stat({ label, value }: { label: string; value: number }) {
  return (
    <div className="rounded-lg border border-border px-3 py-2">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="text-lg font-medium">{value}</p>
    </div>
  )
}

export function PartsImportPage({ token, page }: PageProps) {
  const queryClient = useQueryClient()
  const [file, setFile] = useState<File | null>(null)
  const [preview, setPreview] = useState<ImportResult | null>(null)

  const previewMutation = useMutation({
    mutationFn: (chosen: File) => sendCatalog("/api/parts/import/preview", token, chosen),
    onSuccess: (result) => {
      setPreview(result)
      if (result.errors.length > 0) {
        toast.error("Файл не можна застосувати, доки є помилки.")
      }
    },
    onError: (error: Error) => {
      setPreview(null)
      toast.error(error.message)
    },
  })

  const applyMutation = useMutation({
    mutationFn: (chosen: File) => sendCatalog("/api/parts/import", token, chosen),
    onSuccess: async (result) => {
      setPreview(result)
      toast.success(
        `Довідник оновлено: нових ${result.inserted}, змінених ${result.updated_parts}.`,
      )
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["parts"] }),
        queryClient.invalidateQueries({ queryKey: ["part-route"] }),
        queryClient.invalidateQueries({ queryKey: ["part-history"] }),
        queryClient.invalidateQueries({ queryKey: ["overview"] }),
        queryClient.invalidateQueries({ queryKey: ["operations-active"] }),
        queryClient.invalidateQueries({ queryKey: ["operations", "assignment-filter"] }),
        queryClient.invalidateQueries({ queryKey: ["executor-operations"] }),
      ])
    },
    onError: (error: Error) => toast.error(error.message),
  })

  const busy = previewMutation.isPending || applyMutation.isPending
  const canApply = Boolean(file && preview && preview.errors.length === 0 && !busy)

  return (
    <div className="mx-auto flex w-full max-w-4xl flex-col gap-6 px-6 py-10">
      <PageHeading title={page.title} />
      <Card>
        <CardHeader>
          <CardTitle>Цеховий файл</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <p className="text-sm text-muted-foreground">
            Аркуш «Довідник деталей»: нові деталі й операції додаються, наявні маршрути
            оновлюються. Деталі, яких немає у файлі, лишаються в довіднику.
          </p>
          <div className="flex flex-col gap-2">
            <Label htmlFor="parts-import-file">Файл Excel</Label>
            <Input
              id="parts-import-file"
              type="file"
              accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
              onChange={(event) => {
                const next = event.target.files?.[0] ?? null
                setFile(next)
                setPreview(null)
              }}
            />
          </div>
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              variant="outline"
              disabled={!file || busy}
              onClick={() => file && previewMutation.mutate(file)}
            >
              Переглянути
            </Button>
            <Button
              type="button"
              disabled={!canApply}
              onClick={() => file && applyMutation.mutate(file)}
            >
              Оновити довідник
            </Button>
          </div>
        </CardContent>
      </Card>
      {preview ? (
        <Card>
          <CardHeader>
            <CardTitle>Що зміниться</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-4">
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <Stat label="Деталей у файлі" value={preview.parts} />
              <Stat label="Нових деталей" value={preview.new_parts} />
              <Stat label="Оновлених" value={preview.updated_parts} />
              <Stat label="Без змін" value={preview.unchanged_parts} />
              <Stat label="Нових операцій" value={preview.new_operations} />
              <Stat label="Перейменованих кодів" value={preview.renamed_parts} />
              <Stat label="Немає у файлі" value={preview.absent_parts} />
              <Stat label="Згорнутих маршрутів" value={preview.collapsed_routes} />
            </div>
            {preview.errors.length > 0 ? (
              <ul className="list-disc space-y-1 pl-5 text-sm text-destructive">
                {preview.errors.map((error: string) => (
                  <li key={error}>{error}</li>
                ))}
              </ul>
            ) : (
              <p className="text-sm text-muted-foreground">
                Можна оновлювати. Вимкнені деталі цей імпорт не вмикає.
              </p>
            )}
          </CardContent>
        </Card>
      ) : null}
    </div>
  )
}
