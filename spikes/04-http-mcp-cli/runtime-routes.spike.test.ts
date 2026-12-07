import { describe, it, expect } from "vitest"
import { Effect, Fiber, Layer, Schema } from "effect"
import { HttpRouter, HttpServerResponse } from "effect/http"
import { HttpApi, HttpApiBuilder, HttpApiEndpoint, HttpApiGroup } from "effect/http-api"
import { makeRegistry } from "./registry.ts"
import { startServer } from "./helpers.ts"

const pluginApi = (id: string) => HttpApi.make(`plugin-${id}`).add(
  HttpApiGroup.make(id).add(
    HttpApiEndpoint.get("hello", "/hello", { success: Schema.String }),
    HttpApiEndpoint.get("slow", "/slow", { success: Schema.String })
  ).prefix(`/plugins/${id}`))
const pluginHandlers = (api: ReturnType<typeof pluginApi>, id: string, version: string, slowMs = 0) =>
  HttpApiBuilder.group(api, id, (h) => Effect.succeed(h
    .handle("hello", () => Effect.succeed(`hello from ${id} ${version}`))
    .handle("slow", () => Effect.sleep(slowMs).pipe(Effect.as(`slow done ${version}`)))))

const runP = Effect.runPromise as (e: Effect.Effect<any, any, any>) => Promise<any>
describe("runtime routes", () => {
  it("SPK-04-02b: catch-all + mutable registry: mount after start, 404 after unload, hot-replace, drain in-flight, live OpenAPI", async () => {
    await runP(Effect.gen(function*() {
      const reg = yield* makeRegistry
      const s = yield* startServer(reg.routes)
      const get = (p: string) => Effect.promise(async () => { const r = await fetch(s.url + p); return { status: r.status, body: await r.text() } })
      expect((yield* get("/plugins/a/hello")).status).toBe(404) // not mounted yet
      const A = pluginApi("a")
      yield* reg.mount("a", A, pluginHandlers(A, "a", "v1", 300) as any)
      expect(yield* get("/plugins/a/hello")).toEqual({ status: 200, body: '"hello from a v1"' })
      expect(Object.keys((yield* reg.mergedDoc).paths)).toEqual(["/plugins/a/hello", "/plugins/a/slow"])
      // unload while a request is in flight: in-flight completes, new requests 404, unmount waits for drain
      const inflight = yield* Effect.forkChild(get("/plugins/a/slow"))
      yield* Effect.sleep(80)
      const t0 = Date.now()
      yield* reg.unmount("a")
      const drainedAfter = Date.now() - t0
      const res = yield* Fiber.await(inflight)
      expect(res._tag).toBe("Success")
      console.log("in-flight result", (res as any).value, "drain waited ms", drainedAfter)
      expect((res as any).value.status).toBe(200)
      expect(drainedAfter).toBeGreaterThan(100)
      expect((yield* get("/plugins/a/hello")).status).toBe(404)
      expect(Object.keys((yield* reg.mergedDoc).paths)).toEqual([])
      // hot replace v1 -> v2 without dropping the listener
      const A1 = pluginApi("a"); yield* reg.mount("a", A1, pluginHandlers(A1, "a", "v1"))
      const A2 = pluginApi("a"); yield* reg.mount("a", A2, pluginHandlers(A2, "a", "v2"))
      expect((yield* get("/plugins/a/hello")).body).toBe('"hello from a v2"')
      // doc is served live from the same registry
      const doc = yield* Effect.promise(() => fetch(s.url + "/openapi.json").then((r) => r.json())) as any
      expect(Object.keys(doc.paths)).toContain("/plugins/a/hello")
      yield* s.close
    }))
  })

  const poll = (url: string, stop: { v: boolean }, tally: { ok: number; fail: number; codes: Record<string, number> }) =>
    (async () => {
      while (!stop.v) {
        await fetch(url, { headers: { connection: "close" } }).then((r) => { tally.ok++; tally.codes[r.status] = (tally.codes[r.status] ?? 0) + 1 }).catch((e) => { tally.fail++; const c = String(e.cause?.code ?? e.message); tally.codes[c] = (tally.codes[c] ?? 0) + 1 })
        await new Promise((r) => setTimeout(r, 5))
      }
    })()

  it("SPK-04-02a: rebuild-the-layer by restarting the listener: in-flight request survives, but new requests are refused during the swap", async () => {
    const tally = { ok: 0, fail: 0, codes: {} as Record<string, number> }
    const stop = { v: false }
    const out = await runP(Effect.gen(function*() {
      const mk = (v: string, port = 0) => {
        const A = pluginApi("a")
        return startServer(HttpApiBuilder.layer(A).pipe(Layer.provide(pluginHandlers(A, "a", v, 300))), undefined, port)
      }
      const s1 = yield* mk("v1")
      const polling = poll(s1.url + "/plugins/a/hello", stop, tally)
      yield* Effect.sleep(100)
      const slow = yield* Effect.forkChild(Effect.promise(() => fetch(s1.url + "/plugins/a/slow", { headers: { connection: "close" } }).then((r) => r.status)))
      yield* Effect.sleep(50)
      const t0 = Date.now()
      yield* s1.close // graceful: waits for in-flight
      const s2 = yield* mk("v2", s1.port)
      const swapMs = Date.now() - t0
      yield* Effect.sleep(100)
      stop.v = true; yield* Effect.promise(() => polling)
      const slowStatus = yield* Fiber.join(slow)
      const body = yield* Effect.promise(() => fetch(s2.url + "/plugins/a/hello").then((r) => r.text()))
      yield* s2.close
      return { swapMs, slowStatus, body }
    }))
    console.log("restart-listener swap", out, tally)
    expect(out.slowStatus).toBe(200)
    expect(out.body).toContain("v2")
    expect(tally.fail).toBeGreaterThan(0) // downtime window: connections refused while the old server drains and the new one starts
  })

  it("SPK-04-02b2: registry hot-swap under continuous load: zero refused/failed requests across mount, replace, unmount (404 only after unload)", async () => {
    const tally = { ok: 0, fail: 0, codes: {} as Record<string, number> }
    const stop = { v: false }
    await runP(Effect.gen(function*() {
      const reg = yield* makeRegistry
      const s = yield* startServer(reg.routes)
      const A = pluginApi("a"); yield* reg.mount("a", A, pluginHandlers(A, "a", "v1"))
      const polling = poll(s.url + "/plugins/a/hello", stop, tally)
      for (let i = 0; i < 5; i++) {
        yield* Effect.sleep(30)
        const N = pluginApi("a"); yield* reg.mount("a", N, pluginHandlers(N, "a", `v${i + 2}`))
      }
      yield* Effect.sleep(30)
      yield* reg.unmount("a")
      yield* Effect.sleep(30)
      stop.v = true; yield* Effect.promise(() => polling)
      yield* s.close
    }))
    console.log("registry hot-swap", tally)
    expect(tally.fail).toBe(0)
    expect(tally.codes["200"]).toBeGreaterThan(10)
    expect(tally.codes["404"]).toBeGreaterThan(0) // only after unmount
  })

  it("SPK-04-02c: HttpRouter service accepts router.add AFTER the server started, but has no remove: cannot unload", async () => {
    let router: HttpRouter.HttpRouter | undefined
    const capture = HttpRouter.use((r) => Effect.sync(() => { router = r }))
    const boot = HttpRouter.add("GET", "/boot", HttpServerResponse.text("boot"))
    await runP(Effect.gen(function*() {
      const s = yield* startServer(Layer.mergeAll(boot, capture))
      const st = (p: string) => Effect.promise(() => fetch(s.url + p).then((r) => r.status))
      expect(yield* st("/late")).toBe(404)
      yield* (router!.add("GET", "/late", HttpServerResponse.text("late")) as Effect.Effect<void>)
      expect(yield* st("/late")).toBe(200)
      expect(Object.keys(router!).filter((k) => /remove|delete|off/i.test(k))).toEqual([])
      expect(yield* st("/late")).toBe(200) // still served: nothing can retract it
      yield* s.close
    }))
  })
})
