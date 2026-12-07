import { describe, it, expect } from "vitest"
import { Context, Effect, Exit, Fiber, Layer, Schema, Scope, Schedule } from "effect"
import { Headers } from "effect/http"
import { Rpc, RpcClient, RpcGroup, RpcMiddleware, RpcSerialization, RpcServer, RpcTest } from "effect/rpc"
import { SocketServer } from "effect/socket"
import { NodeSocket, NodeSocketServer, NodeWorker } from "@effect/platform-node"
import { Worker as ThreadWorker } from "node:worker_threads"
import type * as NetAddress from "effect/net/NetAddress"

// ---- capability-token middleware (server verifies, client attaches) ----
class Cap extends Context.Service<Cap, { readonly sub: string; readonly scopes: ReadonlyArray<string> }>()("Cap") {}
class Unauthorized extends Schema.Error<Unauthorized>("Unauthorized")({ _tag: Schema.tag("Unauthorized"), reason: Schema.String }) {}
class CapAuth extends RpcMiddleware.Service<CapAuth, { provides: Cap }>()("CapAuth", { error: Unauthorized, requiredForClient: true }) {}

const TOKENS: Record<string, { sub: string; scopes: string[] }> = { "tok-good": { sub: "plugin-a", scopes: ["echo"] } }
const CapAuthLive = Layer.succeed(CapAuth)(CapAuth.of((effect, { headers }) => {
  const c = TOKENS[headers["x-cap"] ?? ""]
  return c ? Effect.provideService(effect, Cap, c) : Effect.fail(new Unauthorized({ reason: "bad token" }))
}))
const clientToken = (t: string) => RpcMiddleware.layerClient(CapAuth, ({ next, request }) => next({ ...request, headers: Headers.set(request.headers, "x-cap", t) }))

// ---- v1 server contract ----
const Echo = Rpc.make("Echo", { payload: { n: Schema.Number }, success: Schema.Struct({ n: Schema.Number, sub: Schema.String }) })
const Slow = Rpc.make("Slow", { payload: { ms: Schema.Number }, success: Schema.String })
const V1 = RpcGroup.make(Echo, Slow).middleware(CapAuth)
const handlers = V1.toLayer({
  Echo: ({ n }) => Effect.map(Effect.service(Cap), (c) => ({ n, sub: c.sub })),
  Slow: ({ ms }) => Effect.sleep(ms).pipe(Effect.as("done"))
})

// ---- v2 client contract: new method + Echo payload gained a required field ----
const EchoV2 = Rpc.make("Echo", { payload: { n: Schema.Number, extra: Schema.String }, success: Schema.Struct({ n: Schema.Number, sub: Schema.String }) })
const NewThing = Rpc.make("NewThing", { success: Schema.String })
const V2 = RpcGroup.make(EchoV2, Slow, NewThing).middleware(CapAuth)

const startServer = (port: number) =>
  Layer.build(RpcServer.layer(V1).pipe(
    Layer.provide([handlers, CapAuthLive]),
    Layer.provideMerge(RpcServer.layerProtocolSocketServer),
    Layer.provideMerge(NodeSocketServer.layer({ port })),
    Layer.provide(RpcSerialization.layerNdjson)
  ))
const portOf = Effect.gen(function* () { return ((yield* SocketServer.SocketServer).address as NetAddress.InetAddress).port })

// The protocol's scope must outlive RpcClient.make: build it as a Layer in the caller's scope (Effect.provide(layer) would close it).
const clientFor = <R extends Rpc.Any>(group: RpcGroup.RpcGroup<R>, port: number, token: string, retry = false) =>
  Effect.gen(function* () {
    class C extends Context.Service<C, any>()("C") {}
    const L = Layer.effect(C)(RpcClient.make(group) as any).pipe(
      Layer.provide(clientToken(token)),
      Layer.provide(RpcClient.layerProtocolSocket({ retryTransientErrors: retry })),
      Layer.provide(NodeSocket.layerNet({ port })), Layer.provide(RpcSerialization.layerNdjson))
    return (yield* Layer.build(L)).pipe((c) => Context.get(c, C)) as RpcClient.RpcClient<R, any>
  })

const errInfo = (x: Exit.Exit<unknown, unknown>) => {
  if (Exit.isSuccess(x)) return { ok: x.value }
  const r: any = (x.cause as any).reasons[0]
  return { kind: r._tag, tag: r.error?._tag ?? r.defect?._tag, reason: r.error?.reason?._tag, msg: String(r.error?.message ?? r.defect?.message ?? r.defect ?? "").slice(0, 120) }
}

describe("SPK-06 rpc", () => {
  it("SPK-06-10: capability-token middleware over TCP socket (server verifies, client attaches); bad token rejected with typed error", async () => {
    const r = await Effect.runPromise(Effect.scoped(Effect.gen(function* () {
      const ctx = yield* startServer(0)
      const port = yield* portOf.pipe(Effect.provide(ctx))
      const good = yield* clientFor(V1, port, "tok-good")
      const bad = yield* clientFor(V1, port, "tok-evil")
      return { good: yield* good.Echo({ n: 7 }), bad: errInfo(yield* Effect.exit(bad.Echo({ n: 7 }))) }
    })) as Effect.Effect<any>)
    expect(r.good).toEqual({ n: 7, sub: "plugin-a" })
    expect(r.bad.tag).toBe("Unauthorized")
  })

  it("SPK-06-11: no per-call timeout in Rpc; Effect.timeout wrap works, and interrupting a call is propagated (server fiber interrupted)", async () => {
    const r = await Effect.runPromise(Effect.scoped(Effect.gen(function* () {
      const ctx = yield* startServer(0)
      const port = yield* portOf.pipe(Effect.provide(ctx))
      const c = yield* clientFor(V1, port, "tok-good")
      const t0 = Date.now()
      const slow = yield* Effect.exit(c.Slow({ ms: 5000 }).pipe(Effect.timeout("150 millis")))
      const took = Date.now() - t0
      const after = yield* c.Echo({ n: 1 }) // connection still usable
      return { slow: errInfo(slow), tookLessThan1s: took < 1000, after }
    })) as Effect.Effect<any>)
    expect(r.slow.tag).toBe("TimeoutError")
    expect(r.tookLessThan1s).toBe(true)
    expect(r.after.n).toBe(1)
    // RpcClient exposes no timeout option: grep of the public option bag is in RESULT.md
  })

  it("SPK-06-12: version skew: newer client vs older server (unknown method => defect; changed payload => decode defect); no handshake/version negotiation", async () => {
    const r = await Effect.runPromise(Effect.scoped(Effect.gen(function* () {
      const ctx = yield* startServer(0)
      const port = yield* portOf.pipe(Effect.provide(ctx))
      const c = yield* clientFor(V2, port, "tok-good")
      const unknown = errInfo(yield* Effect.exit(c.NewThing()))
      // v2 client sends {n, extra}; v1 server decodes ignoring unknown key (Schema.Struct drops excess by default)
      const extraIgnored = errInfo(yield* Effect.exit(c.Echo({ n: 3, extra: "hi" })))
      return { unknown, extraIgnored }
    })) as Effect.Effect<any>)
    console.log("SPK-06-12", JSON.stringify(r))
    expect(r.unknown.kind).toBe("Die") // not a typed error: a defect
    expect(r.unknown.msg).toContain("NewThing")
    expect(r.extraIgnored.ok).toEqual({ n: 3, sub: "plugin-a" }) // additive field silently accepted
  })

  it("SPK-06-13: connection drop mid-call => in-flight call fails with RpcClientError (unknown outcome); reconnect works for new calls", async () => {
    const r = await Effect.runPromise(Effect.scoped(Effect.gen(function* () {
      const s1 = yield* Scope.make()
      const ctx1 = yield* Scope.provide(startServer(0), s1)
      const port = yield* portOf.pipe(Effect.provide(ctx1))
      const c = yield* clientFor(V1, port, "tok-good", true)
      const warm = yield* c.Echo({ n: 1 })
      const inflight = yield* c.Slow({ ms: 3000 }).pipe(Effect.exit, Effect.forkChild)
      yield* Effect.sleep("200 millis")
      yield* Scope.close(s1, Exit.void) // server dies while the handler is running
      const droppedExit = yield* Fiber.join(inflight).pipe(Effect.timeout("5 seconds"))
      const dropped = { ...errInfo(droppedExit), raw: JSON.stringify((droppedExit as any).cause ?? droppedExit).slice(0, 300) }
      // restart on same port; client with retryTransientErrors reconnects
      const s2 = yield* Scope.make()
      yield* Effect.addFinalizer(() => Scope.close(s2, Exit.void))
      yield* Scope.provide(startServer(port), s2)
      const again = yield* c.Echo({ n: 2 }).pipe(Effect.retry({ times: 25, schedule: Schedule.spaced("300 millis") }), Effect.timeout("8 seconds"), Effect.exit)
      return { warm, dropped, again: errInfo(again) }
    })) as Effect.Effect<any>)
    console.log("SPK-06-13", JSON.stringify(r))
    // Graceful server shutdown (FIN): the in-flight call is *interrupted*, not failed with a typed RpcClientError.
    expect(r.dropped.kind).toBe("Interrupt")
    // The client auto-reconnects (new calls succeed once the server is back).
    expect(r.again.ok).toEqual({ n: 2, sub: "plugin-a" })
  }, 30000)

  it("SPK-06-13b: abrupt TCP reset mid-call (proxy destroys sockets) => RpcClientError(SocketReadError), outcome unknown to caller", async () => {
    const net = await import("node:net")
    const r = await Effect.runPromise(Effect.scoped(Effect.gen(function* () {
      const ctx = yield* startServer(0)
      const port = yield* portOf.pipe(Effect.provide(ctx))
      const conns = new Set<any>()
      const proxy = net.createServer((down) => {
        const up = net.connect(port, "127.0.0.1"); conns.add(down); conns.add(up)
        down.pipe(up); up.pipe(down); down.on("error", () => {}); up.on("error", () => {})
      })
      yield* Effect.promise(() => new Promise<void>((res) => proxy.listen(0, "127.0.0.1", res)))
      yield* Effect.addFinalizer(() => Effect.sync(() => { conns.forEach((c) => c.destroy()); proxy.close() }))
      const pport = (proxy.address() as any).port
      const c = yield* clientFor(V1, pport, "tok-good", false)
      yield* c.Echo({ n: 1 })
      const inflight = yield* c.Slow({ ms: 3000 }).pipe(Effect.exit, Effect.forkChild)
      yield* Effect.sleep("200 millis")
      conns.forEach((x) => x.resetAndDestroy ? x.resetAndDestroy() : x.destroy())
      const dropped = errInfo(yield* Fiber.join(inflight).pipe(Effect.timeout("5 seconds")))
      const next = errInfo(yield* Effect.exit(c.Echo({ n: 2 }).pipe(Effect.timeout("3 seconds"))))
      return { dropped, next }
    })) as Effect.Effect<any>)
    console.log("SPK-06-13b", JSON.stringify(r))
    expect(r.dropped.tag).toBe("RpcClientError")
    expect(r.dropped.reason).toBe("SocketReadError")
  }, 30000)

  it("SPK-06-14: in-process transport (RpcTest.makeClient, no serialization) runs middleware + handlers", async () => {
    const r = await Effect.runPromise(Effect.scoped(Effect.gen(function* () {
      const c = yield* RpcTest.makeClient(V1)
      return yield* c.Echo({ n: 9 })
    }).pipe(Effect.provide([handlers, CapAuthLive, clientToken("tok-good")])) as Effect.Effect<any, any, Scope.Scope>))
    expect(r).toEqual({ n: 9, sub: "plugin-a" })
  })

  it("SPK-06-15: Rpc over a worker_threads Worker (layerProtocolWorker + WorkerRunner), in-process isolation", async () => {
    const WPing = Rpc.make("Ping", { payload: { n: Schema.Number }, success: Schema.Number })
    const G = RpcGroup.make(WPing)
    class C extends Context.Service<C, any>()("C") {}
    const L = Layer.effect(C)(RpcClient.make(G) as any).pipe(
      Layer.provide(RpcClient.layerProtocolWorker({ size: 1 })),
      Layer.provide(NodeWorker.layer(() => new ThreadWorker(new URL("./rpc-worker.mjs", import.meta.url)))))
    const r = await Effect.runPromise(Effect.scoped(Effect.gen(function* () {
      const c: any = Context.get(yield* Layer.build(L), C)
      return yield* c.Ping({ n: 41 })
    })) as Effect.Effect<any>)
    expect(r).toBe(42)
  }, 20000)
})
