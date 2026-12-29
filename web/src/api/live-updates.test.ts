import { QueryClient, QueryObserver } from "@tanstack/react-query"
import { afterEach, beforeEach, expect, test, vi } from "vitest"

import { connectLive, refreshLive } from "./live-updates"

type Line = { push: (text: string) => void; close: () => void; signal: AbortSignal }

let lines: Line[] = []
let answer: () => Response | null = () => null
let hidden = false
let stop = () => {}

beforeEach(() => {
  vi.useFakeTimers()
  vi.spyOn(Math, "random").mockReturnValue(0.5)
  vi.spyOn(document, "hidden", "get").mockImplementation(() => hidden)
  lines = []
  hidden = false
  answer = () => null
  vi.spyOn(globalThis, "fetch").mockImplementation(async (_url, init) => {
    const special = answer()
    if (special) return special
    const signal = init!.signal!
    const encoder = new TextEncoder()
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        signal.addEventListener("abort", () => controller.error(new Error("aborted")))
        lines.push({
          signal,
          push: (text) => controller.enqueue(encoder.encode(text)),
          close: () => controller.close(),
        })
      },
    })
    return new Response(body, { headers: { "content-type": "text/event-stream; charset=utf-8" } })
  })
})

afterEach(() => {
  stop()
  vi.useRealTimers()
  vi.restoreAllMocks()
})

function start() {
  const client = new QueryClient()
  const refresh = vi.spyOn(client, "invalidateQueries").mockResolvedValue()
  stop = connectLive("token", client)
  // Одне оновлення — два виклики: звичайні запити й відкриті форми.
  return () => refresh.mock.calls.length / 2
}

async function show(value: boolean) {
  hidden = !value
  document.dispatchEvent(new Event("visibilitychange"))
  await vi.advanceTimersByTimeAsync(0)
}

test("signals in a row refresh the page once, then not more often than every two seconds", async () => {
  const refreshes = start()
  await vi.advanceTimersByTimeAsync(0)
  lines[0].push(": ok\n\n")
  await vi.advanceTimersByTimeAsync(1_000)
  expect(refreshes()).toBe(0)
  lines[0].push("data: ord")
  lines[0].push("ers\n\ndata: people\n\n")
  await vi.advanceTimersByTimeAsync(500)
  expect(refreshes()).toBe(1)
  lines[0].push("data: orders\n\n")
  await vi.advanceTimersByTimeAsync(1_500)
  expect(refreshes()).toBe(1)
  await vi.advanceTimersByTimeAsync(1_000)
  expect(refreshes()).toBe(2)
})

test("a lost connection comes back and refreshes everything", async () => {
  const refreshes = start()
  await vi.advanceTimersByTimeAsync(0)
  lines[0].push(": ok\n\n")
  await vi.advanceTimersByTimeAsync(0)
  lines[0].close()
  await vi.advanceTimersByTimeAsync(1_000)
  expect(lines).toHaveLength(2)
  expect(refreshes()).toBe(0)
  lines[1].push(": ok\n\n")
  await vi.advanceTimersByTimeAsync(500)
  expect(refreshes()).toBe(1)
})

test("silence means the connection is dead", async () => {
  start()
  await vi.advanceTimersByTimeAsync(0)
  lines[0].push(": ok\n\n")
  await vi.advanceTimersByTimeAsync(45_000)
  lines[0].push(": ping\n\n")
  await vi.advanceTimersByTimeAsync(45_000)
  expect(lines).toHaveLength(1)
  await vi.advanceTimersByTimeAsync(20_000)
  expect(lines[0].signal.aborted).toBe(true)
  expect(lines).toHaveLength(2)
})

test("a hidden tab gives its connection back and catches up when shown", async () => {
  const refreshes = start()
  await vi.advanceTimersByTimeAsync(0)
  lines[0].push(": ok\n\n")
  await show(false)
  await vi.advanceTimersByTimeAsync(4_000)
  expect(lines[0].signal.aborted).toBe(false)
  await vi.advanceTimersByTimeAsync(60_000)
  expect(lines[0].signal.aborted).toBe(true)
  expect(lines).toHaveLength(1)
  await show(true)
  expect(lines).toHaveLength(2)
  lines[1].push(": ok\n\n")
  await vi.advanceTimersByTimeAsync(500)
  expect(refreshes()).toBe(1)
})

test("an ended login stops asking, a server restart does not", async () => {
  answer = () => new Response("", { status: 502 })
  start()
  await vi.advanceTimersByTimeAsync(4_000)
  expect(vi.mocked(fetch).mock.calls.length).toBe(3)
  answer = () => new Response("", { status: 401 })
  await vi.advanceTimersByTimeAsync(60_000)
  expect(vi.mocked(fetch).mock.calls.length).toBe(4)
})

test("leaving the page closes the connection for good", async () => {
  start()
  await vi.advanceTimersByTimeAsync(0)
  lines[0].push(": ok\n\n")
  stop()
  await vi.advanceTimersByTimeAsync(60_000)
  expect(lines[0].signal.aborted).toBe(true)
  expect(lines).toHaveLength(1)
})

test("only the changed section is asked again, and an open form waits", async () => {
  vi.useRealTimers()
  const client = new QueryClient()
  const asked: string[] = []
  const watch = (key: string, live?: boolean) =>
    new QueryObserver(client, {
      queryKey: [key, 1],
      queryFn: () => asked.push(key),
      ...(live === undefined ? {} : { meta: { live } }),
    }).subscribe(() => {})
  const watched = [watch("orders"), watch("parts"), watch("executor-operations", false)]
  await vi.waitFor(() => expect(client.isFetching()).toBe(0))
  asked.length = 0
  await refreshLive(client, ["orders"])
  expect(asked).toEqual(["orders"])
  asked.length = 0
  await refreshLive(client, ["people"])
  expect(asked).toEqual(["orders"])
  expect(client.getQueryState(["executor-operations", 1])?.isInvalidated).toBe(true)
  asked.length = 0
  await refreshLive(client)
  expect(asked.sort()).toEqual(["orders", "parts"])
  watched.forEach((leave) => leave())
})

test("a change during the very first load is not missed", async () => {
  vi.useRealTimers()
  const client = new QueryClient()
  let saved = "old"
  const answers: ((value: string) => void)[] = []
  const observer = new QueryObserver(client, {
    queryKey: ["orders"],
    queryFn: () => {
      const seen = saved
      return new Promise<string>((resolve) => answers.push(() => resolve(seen)))
    },
  })
  const leave = observer.subscribe(() => {})
  saved = "new"
  const done = refreshLive(client, ["orders"])
  answers[0]("")
  await vi.waitFor(() => expect(answers).toHaveLength(2))
  answers[1]("")
  await done
  expect(observer.getCurrentResult().data).toBe("new")
  leave()
})

test("a slow answer is shown before the next refresh starts", async () => {
  const client = new QueryClient()
  let version = 0
  let running = 0
  let most = 0
  const observer = new QueryObserver(client, {
    queryKey: ["orders"],
    queryFn: async () => {
      const seen = version
      running += 1
      most = Math.max(most, running)
      await new Promise((resolve) => setTimeout(resolve, 3_000))
      running -= 1
      return seen
    },
  })
  const leave = observer.subscribe(() => {})
  await vi.advanceTimersByTimeAsync(3_000)
  stop = connectLive("token", client)
  await vi.advanceTimersByTimeAsync(0)
  lines[0].push(": ok\n\n")
  for (let second = 1; second <= 60; second += 1) {
    version = second
    lines[0].push("data: orders\n\n")
    await vi.advanceTimersByTimeAsync(1_000)
    const shown = observer.getCurrentResult().data ?? 0
    if (second > 15) expect(second - shown).toBeLessThanOrEqual(14)
  }
  await vi.advanceTimersByTimeAsync(20_000)
  expect(observer.getCurrentResult().data).toBe(60)
  expect(most).toBe(1)
  leave()
})

test("an open form is not asked again when the change comes during its first load", async () => {
  vi.useRealTimers()
  const client = new QueryClient()
  let asked = 0
  const leave = new QueryObserver(client, {
    queryKey: ["executor-operations", 1],
    meta: { live: false },
    queryFn: async () => {
      asked += 1
      await new Promise((resolve) => setTimeout(resolve, 30))
      return asked
    },
  }).subscribe(() => {})
  await refreshLive(client, ["people"])
  await new Promise((resolve) => setTimeout(resolve, 100))
  expect(asked).toBe(1)
  expect(client.getQueryState(["executor-operations", 1])?.isInvalidated).toBe(true)
  leave()
})

test("a request that failed after a signal is repeated until it works", async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  let broken = false
  let value = "old"
  const observer = new QueryObserver(client, {
    queryKey: ["people"],
    queryFn: async () => {
      if (broken) throw new Error("502")
      return value
    },
  })
  const leave = observer.subscribe(() => {})
  stop = connectLive("token", client)
  await vi.advanceTimersByTimeAsync(0)
  lines[0].push(": ok\n\n")
  await vi.advanceTimersByTimeAsync(3_000)
  broken = true
  value = "new"
  lines[0].push("data: people\n\n")
  await vi.advanceTimersByTimeAsync(3_000)
  expect(observer.getCurrentResult()).toMatchObject({ data: "old", status: "error" })
  await vi.advanceTimersByTimeAsync(4_000)
  broken = false
  lines[0].push(": ping\n\n")
  await vi.advanceTimersByTimeAsync(12_000)
  expect(observer.getCurrentResult()).toMatchObject({ data: "new", status: "success" })
  leave()
})

test("the person learns that the connection is lost or the login has ended", async () => {
  const offline = vi.fn()
  const refused = vi.fn()
  answer = () => new Response("", { status: 502 })
  stop = connectLive("token", new QueryClient(), { offline, refused })
  await vi.advanceTimersByTimeAsync(14_000)
  expect(offline).not.toHaveBeenCalled()
  await vi.advanceTimersByTimeAsync(2_000)
  expect(offline).toHaveBeenLastCalledWith(true)
  answer = () => null
  await vi.advanceTimersByTimeAsync(12_000)
  lines[0].push(": ok\n\n")
  await vi.advanceTimersByTimeAsync(0)
  expect(offline).toHaveBeenLastCalledWith(false)
  expect(refused).not.toHaveBeenCalled()
  answer = () => new Response("", { status: 401 })
  lines[0].close()
  await vi.advanceTimersByTimeAsync(2_000)
  expect(refused).toHaveBeenCalledOnce()
})
