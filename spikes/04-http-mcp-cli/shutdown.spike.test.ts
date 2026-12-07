import { describe, it, expect } from "vitest"
import { Effect, Fiber, Layer } from "effect"
import { HttpRouter, HttpServerResponse } from "effect/http"
import { startRaw, startServer } from "./helpers.ts"

type Probe = { started: number; completed: number; interrupted: number }
const slowHandler = (p: Probe, ms: number) =>
  Effect.sync(() => { p.started++ }).pipe(
    Effect.andThen(Effect.sleep(ms)),
    Effect.andThen(Effect.sync(() => { p.completed++ })),
    Effect.onInterrupt(() => Effect.sync(() => { p.interrupted++ })),
    Effect.as(HttpServerResponse.text("done"))
  )
const clientGet = (url: string) => Effect.promise(() =>
  fetch(url).then(async (r) => ({ status: r.status, body: await r.text() })).catch((e) => ({ status: 0, body: String(e.cause?.code ?? e.message) })))

/** start server, begin a slow request, close the server scope mid-request, report what happened. */
const scenario = (start: (p: Probe) => Effect.Effect<{ url: string; close: Effect.Effect<void> }, any, any>, ms = 400) =>
  Effect.gen(function*() {
    const p: Probe = { started: 0, completed: 0, interrupted: 0 }
    const s = yield* start(p)
    const req = yield* Effect.forkChild(clientGet(s.url + "/slow"))
    while (p.started === 0) yield* Effect.sleep(5)
    const t0 = Date.now()
    yield* s.close
    const closeMs = Date.now() - t0
    const res = yield* Fiber.join(req)
    return { closeMs, res, ...p }
  }).pipe(Effect.map((r) => { console.log("shutdown", JSON.stringify(r)); return r }))
const run = <A>(e: Effect.Effect<A, any, any>) => Effect.runPromise(e as Effect.Effect<A>)

describe("graceful shutdown", () => {
  it("SPK-04-04a: raw HttpServer.serve handler is uninterruptible: shutdown waits for the slow request", async () => {
    const r = await run(scenario((p) => startRaw(slowHandler(p, 400))))
    expect(r.res).toEqual({ status: 200, body: "done" })
    expect(r.completed).toBe(1); expect(r.interrupted).toBe(0)
    expect(r.closeMs).toBeGreaterThan(250)
  })
  it("SPK-04-04b: Effect.interruptible handler is NOT interrupted at once on shutdown: gracefulShutdownTimeout (default 20s) is the drain window", async () => {
    const r = await run(scenario((p) => startRaw(Effect.interruptible(slowHandler(p, 400)))))
    expect(r.completed).toBe(1); expect(r.interrupted).toBe(0)
  })
  it("SPK-04-04c: with gracefulShutdownTimeout=100ms the interruptible handler is interrupted after the window; uninterruptible still finishes", async () => {
    const intr = await run(scenario((p) => startRaw(Effect.interruptible(slowHandler(p, 2000)), 0, { gracefulShutdownTimeout: 100 })))
    const unint = await run(scenario((p) => startRaw(slowHandler(p, 700), 0, { gracefulShutdownTimeout: 100 })))
    expect(intr.interrupted).toBe(1); expect(intr.completed).toBe(0)
    expect(intr.res.status).not.toBe(200)
    expect(unint.completed).toBe(1); expect(unint.res.status).toBe(200)
  })
  it("SPK-04-04d: HttpRouter routes are interruptible by default (interrupted after drain window), { uninterruptible: true } finishes", async () => {
    const opts = { gracefulShutdownTimeout: 100 }
    const dflt = await run(scenario((p) => startServer(HttpRouter.add("GET", "/slow", slowHandler(p, 2000)), undefined, 0, opts)))
    const unint = await run(scenario((p) => startServer(HttpRouter.add("GET", "/slow", slowHandler(p, 700), { uninterruptible: true }), undefined, 0, opts)))
    expect(dflt.interrupted).toBe(1)
    expect(unint.completed).toBe(1)
  })
  it("SPK-04-04e: HttpRouter-served handler: close with disablePreemptiveShutdown interrupts at once", async () => {
    const r = await run(scenario((p) => startServer(HttpRouter.add("GET", "/slow", slowHandler(p, 3000)), undefined, 0, { disablePreemptiveShutdown: true })))
    expect(r.interrupted).toBe(1)
    expect(r.closeMs).toBeLessThan(1500)
  })
})
