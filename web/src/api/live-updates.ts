import type { Query, QueryClient } from "@tanstack/react-query"
import { useEffect, useEffectEvent, useState } from "react"

import { authHeaders } from "./client"
import { queryClient } from "./query-client"

/** Де видно наряди: стан, люди, назви деталей, прогноз. */
const ORDER_KEYS = [
  "orders",
  "orders-load",
  "projects",
  "me-tasks",
  "scraps",
  "stops",
  "overview",
  "summary",
  "accounting",
  "accounting-all",
  "accounting-history",
  "operator-queue",
  "operator-executors",
]
const PEOPLE_KEYS = [
  // У довіднику операцій видно, скільки людей їх уміють.
  "operations",
  "people",
  "roles",
  "professions",
  "sections",
  "person-history",
  "person-operations",
  "executors",
  "executor-operations",
  "timesheet",
]

/** Розділ із сигналу сервера (`api/app/live.py`) → перші слова ключів запитів. */
export const TOPIC_KEYS: Record<string, readonly string[]> = {
  orders: ORDER_KEYS,
  people: [...PEOPLE_KEYS, ...ORDER_KEYS],
  timesheet: [...PEOPLE_KEYS, ...ORDER_KEYS],
  catalog: [
    "parts",
    "parts-count",
    "part-route",
    "part-history",
    "parts-similar",
    "parts-import-history",
    "operations",
    "operations-active",
    "person-operations",
    "executors",
    "executor-operations",
    ...ORDER_KEYS,
  ],
}

/** Після сигналу чекаємо випадкову мить, щоб усі екрани цеху не питали сервер водночас. */
const SPREAD_MS = 500
/** Пауза між оновленнями. Якщо сервер відповідає довго, вона росте разом із відповіддю. */
const EVERY_MS = 2_000
const SLOWEST_MS = 15_000
/** Запит, що завис, не має зупинити оновлення назавжди. */
const STUCK_MS = 30_000
/** Сервер озивається раз на 20 секунд: довша тиша означає, що зв'язку вже немає. */
const SILENCE_MS = 50_000
/** Скільки прихована вкладка ще тримає з'єднання: браузер дає їх лише шість на сайт. */
const HIDDEN_MS = 5_000
/** Стільки без зв'язку — і людина має знати, що дані можуть бути старі. */
const OFFLINE_MS = 15_000
const RETRY_MS = [1_000, 2_000, 5_000, 10_000, 30_000]

/** Без розділів — оновити все: невідомо, що змінилося, поки зв'язку не було. */
export async function refreshLive(client: QueryClient, topics?: Iterable<string>) {
  const keys = topics && new Set([...topics].flatMap((topic) => TOPIC_KEYS[topic] ?? []))
  const matches = (key: unknown) => !keys || keys.has(String(key))
  // Перший запит не переривається, а його відповідь могла бути ще без цієї зміни.
  // Відкриту форму вдруге не перечитуємо: людина вже могла щось у ній вибрати.
  const loading = client
    .getQueryCache()
    .findAll({ fetchStatus: "fetching", predicate: (query) => matches(query.queryKey[0]) })
    .filter((query) => query.state.data === undefined)
  const [held, reread] = [false, true].map((live) =>
    loading.filter((query) => (query.meta?.live !== false) === live),
  )
  await Promise.all([
    client.invalidateQueries({
      predicate: (query) => matches(query.queryKey[0]) && query.meta?.live !== false,
    }),
    // Відкрита форма лишається як є, а свіжі дані візьме, коли її відкриють знову.
    client.invalidateQueries({
      predicate: (query) => matches(query.queryKey[0]) && query.meta?.live === false,
      refetchType: "none",
    }),
  ])
  // Відповідь зняла б позначку «застаріло», тож форма й наступного разу показала б старе.
  await Promise.all(held.map((query) => query.promise?.catch(() => undefined)))
  await Promise.all([
    ...held.map((query) =>
      client.invalidateQueries({ queryKey: query.queryKey, exact: true, refetchType: "none" }),
    ),
    ...reread.map((query) => client.invalidateQueries({ queryKey: query.queryKey, exact: true })),
  ])
}

/** Слухає сервер і оновлює запити. Повертає функцію, яка все зупиняє. */
export function connectLive(
  token: string,
  client: QueryClient,
  on: { refused?: () => void; offline?: (value: boolean) => void } = {},
) {
  let stopped = false
  let request: AbortController | null = null
  let retry: number | undefined
  let hide: number | undefined
  let flush: number | undefined
  let repair: number | undefined
  let lost: number | undefined
  let failures = 0
  let repairs = 0
  let heardAt = 0
  let nextAt = 0
  let refreshing = false
  let connected = false
  let everConnected = false
  let everything = false
  const pending = new Set<string>()

  function schedule() {
    // Нове оновлення скасувало б попереднє, і під час частих змін екран не дочекався б жодного.
    if (stopped || refreshing || flush !== undefined) return
    const wait = Math.max(0, nextAt - Date.now()) + Math.random() * SPREAD_MS
    flush = window.setTimeout(() => {
      flush = undefined
      void run()
    }, wait)
  }

  async function run() {
    const topics = everything ? undefined : [...pending]
    everything = false
    pending.clear()
    refreshing = true
    const startedAt = Date.now()
    let stuck: number | undefined
    await Promise.race([
      refreshLive(client, topics),
      new Promise((resolve) => (stuck = window.setTimeout(resolve, STUCK_MS))),
    ])
    window.clearTimeout(stuck)
    refreshing = false
    const spent = Date.now() - startedAt
    nextAt = Date.now() + Math.min(SLOWEST_MS, Math.max(EVERY_MS, spent * 2))
    if (everything || pending.size) schedule()
    else repairLater()
  }

  /** Старі дані лишаються на екрані й після збою, тому невдалі запити повторюємо самі. */
  function repairLater() {
    window.clearTimeout(repair)
    const failed = (query: Query) =>
      query.isActive() && query.state.status === "error" && query.meta?.live !== false
    if (stopped || !client.getQueryCache().getAll().some(failed)) {
      repairs = 0
      return
    }
    const pause = Math.min(60_000, 5_000 * 2 ** repairs)
    repairs += 1
    repair = window.setTimeout(() => {
      // Поки зв'язку немає або вкладку сховано, питати марно: під'єднання оновить усе.
      if (connected && !refreshing) {
        void client.invalidateQueries({ predicate: failed }).then(repairLater)
      }
    }, pause)
  }

  function onLine(line: string) {
    if (!line.startsWith("data:")) return
    for (const topic of line.slice(5).trim().split(",")) pending.add(topic)
    schedule()
  }

  function onConnected() {
    window.clearTimeout(lost)
    lost = undefined
    on.offline?.(false)
    // І вперше теж: сторінка могла прочитати дані за мить до під'єднання.
    if (everConnected || client.getQueryCache().findAll({ type: "active" }).length) {
      everything = true
      schedule()
    }
    connected = true
    everConnected = true
    failures = 0
  }

  async function open() {
    window.clearTimeout(retry)
    retry = undefined
    if (stopped || request) return
    const current = new AbortController()
    request = current
    heardAt = Date.now()
    let refused = false
    try {
      const response = await fetch("/api/events", {
        headers: authHeaders(token),
        signal: current.signal,
        cache: "no-store",
      })
      refused = response.status === 401
      const type = response.headers.get("content-type") ?? ""
      if (response.ok && response.body && type.startsWith("text/event-stream")) {
        const reader = response.body.pipeThrough(new TextDecoderStream()).getReader()
        let rest = ""
        for (;;) {
          const { done, value } = await reader.read()
          if (done || request !== current) break
          heardAt = Date.now()
          if (!connected) onConnected()
          const lines = (rest + value).split("\n")
          rest = lines.pop() ?? ""
          lines.forEach(onLine)
        }
      }
    } catch {
      // Зв'язку немає або його закрили ми самі.
    }
    if (request !== current) return
    drop()
    if (stopped) return
    if (refused) {
      // Вхід закінчився або людину вимкнули: вчорашні завдання на екрані лише заплутають.
      on.refused?.()
      return
    }
    const pause = RETRY_MS[Math.min(failures, RETRY_MS.length - 1)]
    failures += 1
    if (!document.hidden) retry = window.setTimeout(() => void open(), pause * (0.8 + Math.random() * 0.4))
  }

  function drop() {
    const current = request
    request = null
    connected = false
    current?.abort()
    watchLoss()
  }

  function watchLoss() {
    if (stopped || document.hidden) return
    lost ??= window.setTimeout(() => on.offline?.(true), OFFLINE_MS)
  }

  function onVisibility() {
    window.clearTimeout(hide)
    if (document.hidden) {
      hide = window.setTimeout(() => {
        window.clearTimeout(retry)
        window.clearTimeout(lost)
        lost = undefined
        drop()
      }, HIDDEN_MS)
      return
    }
    if (!connected) watchLoss()
    wake()
  }

  /** Телефон прокинувся або з'явилася мережа: старе з'єднання могло тихо померти. */
  function wake() {
    if (document.hidden) return
    if (request && Date.now() - heardAt > SILENCE_MS) drop()
    if (!request) {
      failures = 0
      void open()
    }
  }

  const watchdog = window.setInterval(() => {
    if (request && Date.now() - heardAt > SILENCE_MS) {
      drop()
      if (!document.hidden) void open()
    }
  }, 10_000)
  document.addEventListener("visibilitychange", onVisibility)
  window.addEventListener("online", wake)
  watchLoss()
  if (!document.hidden) void open()

  return () => {
    stopped = true
    window.clearInterval(watchdog)
    window.clearTimeout(retry)
    window.clearTimeout(hide)
    window.clearTimeout(flush)
    window.clearTimeout(repair)
    window.clearTimeout(lost)
    document.removeEventListener("visibilitychange", onVisibility)
    window.removeEventListener("online", wake)
    drop()
  }
}

/** Повертає true, коли зв'язку із сервером давно немає. */
export function useLiveUpdates(token: string | null, onRefused: () => void) {
  const [offline, setOffline] = useState(false)
  const refused = useEffectEvent(onRefused)
  useEffect(() => {
    if (!token) return
    const stop = connectLive(token, queryClient, { refused: () => refused(), offline: setOffline })
    return () => {
      stop()
      setOffline(false)
    }
  }, [token])
  return offline
}
