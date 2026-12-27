// CCR-RM-013: a guest in a locked process and its outbound requests (remote 09, BEH-RM-074, 075; ADR-RM-012). Real processes, real loopback HTTP. Evidences no requirement.
import { createServer, type IncomingMessage } from "node:http"
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { build } from "esbuild"
import { Context, Effect, Exit, Redacted, Schema, type Scope } from "effect"
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { Contract } from "../src/contract.js"
import { runIsolationConformance } from "../src/isolation-conformance.js"
import { makeOutbound, outboundCallbacks, type OutboundRule } from "../src/outbound.js"
import { openProcess, processProbe, type ProcessOptions } from "../src/process-adapter.js"
import { remoteProxy } from "../src/remoteproxy.js"
import type { LogEntry } from "../src/session.js"
import { drive, idle, stateOf, withHost } from "./fixtures.js"
import { errorOf } from "./p7fixtures.js"
import type { TestHost } from "../src/testing.js"

const Any = Schema.Unknown, Text = { payload: Any, success: Schema.String }
interface SupplierShape { readonly [m: string]: (x?: unknown) => Effect.Effect<string, { readonly _tag: string; readonly outcome: string }> }
class SupplierKey extends Context.Service<SupplierKey, SupplierShape>()("example/Supplier@1") {}
const Supplier = Contract.makeUnchecked(SupplierKey as never, { version: "1.0.0", methods: Object.fromEntries(["order", "routes", "spin", "die", "lie"].map((m) => [m, Contract.method(Text)])) } as never) as any

let guest = "", dir = "", origin = "", port = 0
const got: Array<{ url: string; auth: string | undefined; body: string }> = []
const read = async (r: IncomingMessage) => { let s = ""; for await (const c of r) s += c; return s }
const server = createServer(async (req, res) => {
  got.push({ url: req.url!, auth: req.headers.authorization, body: await read(req) })
  if (req.url === "/orders/moved") return void res.writeHead(302, { location: "/admin" }).end()
  if (req.url === "/orders/big") return void res.end("x".repeat(5_000))
  if (req.url === "/orders/slow") return
  res.setHeader("content-type", "application/json"); res.setHeader("set-cookie", "session=1"); res.end('{"accepted":true}')
})
beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "bridger-locked-")); writeFileSync(join(dir, "outside.mjs"), "export default 1")
  const out = await build({ entryPoints: [fileURLToPath(new URL("./locked-guest.ts", import.meta.url))], bundle: true, write: false, format: "esm", platform: "node", minify: true })
  guest = out.outputFiles[0]!.text
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r)); port = (server.address() as { port: number }).port; origin = `http://127.0.0.1:${port}`
})
afterAll(() => { server.closeAllConnections(); server.close(); rmSync(dir, { recursive: true, force: true }) })

const alive = (pid: number) => { try { process.kill(pid, 0); return true } catch { return false } }
/** The plugin installed in a real host, on the real clock. */
const withSupplier = <A>(body: (s: { readonly call: (m: string, x?: unknown) => Effect.Effect<string, any>; readonly host: TestHost; readonly ends: Array<string>; readonly log: Array<LogEntry>; readonly active: Effect.Effect<void, any> }) => Effect.Effect<A, any, Scope.Scope>, o: { code?: string; process?: ProcessOptions; rules?: ReadonlyArray<Partial<OutboundRule>>; handshakeTimeout?: number; callTimeout?: number } = {}) =>
  withHost((host) => Effect.scoped(Effect.gen(function* () {
    const ends: Array<string> = [], log: Array<LogEntry> = []
    const outbound = makeOutbound({ timeout: 300, maxResponseBytes: 2_000, rules: (o.rules ?? [{}]).map((r) => ({ origin, methods: ["POST"], paths: ["/orders/"], credentials: { authorization: Redacted.make("Bearer top-secret") }, ...r })) })
    const dial = openProcess(o.code ?? guest, { launcher: (c, a) => o.process?.launcher ? o.process.launcher(c, a) : [c, a], ...o.process })
    yield* host.install(remoteProxy({ id: "supplier", contract: Supplier, accepts: "^1.0", dial, heartbeat: { every: 100, missed: 5 }, backoff: 50, onEnd: (w) => ends.push(w), log: (e) => Effect.sync(() => { log.push(e) }),
      callbacks: outboundCallbacks(outbound), ...(o.handshakeTimeout ? { handshakeTimeout: o.handshakeTimeout } : {}), ...(o.callTimeout ? { callTimeout: o.callTimeout } : {}) }))
    const active = Effect.gen(function* () { for (let i = 0; i < 150; i++) { yield* idle(host); if ((yield* stateOf(host, "supplier/session")) === "active") return; yield* Effect.sleep(20) } throw new Error("the session never opened") })
    const call = (m: string, x?: unknown) => host.use(Supplier as never, (s: SupplierShape) => s[m]!(x)) as Effect.Effect<string, any>
    return yield* body({ call, host, ends, log, active })
  })) as never) as Promise<A>

describe("a guest in a locked process (BEH-RM-074)", () => {
  it("passes the six isolation cases against real processes", async () => {
    const cases: Array<Promise<void>> = []
    const suite = runIsolationConformance("@bridger/process", processProbe(), { register: (_n, f) => { cases.push(f()) } })
    await Promise.all(cases)
    expect(suite.manifest().results.map((r) => r.outcome)).toEqual(Array(6).fill("withheld"))
  }, 30_000)
  it("serves its contract, and every route out but the stated one is closed", () => withSupplier((s) => Effect.gen(function* () {
    yield* s.active
    const r = JSON.parse(yield* s.call("routes", { file: join(dir, "outside.mjs"), pid: process.pid, port })) as Record<string, string>
    expect(Object.keys(r).filter((k) => r[k] === "reached")).toEqual(["hold memory outside the heap"])
    expect(Object.keys(r).length).toBe(27)
    expect(readdirSync(dir)).toEqual(["outside.mjs"])
  })), 30_000)
  it("does not run a guest on a Node whose permission model leaves the network open (before 25)", async () => {
    const older = "data:text/javascript," + encodeURIComponent(`Object.defineProperty(process, "allowedNodeEnvironmentFlags", { value: new Set() })`)
    const answer = (process: ProcessOptions) => Effect.runPromise(Effect.scoped(Effect.flatMap(openProcess(`export default (c) => c.send("ran")`, process), (c) => Effect.raceFirst(c.receive, Effect.as(c.closed!, "closed")))))
    expect(await answer({})).toBe("ran")
    expect(await answer({ launcher: (c, a) => [c, ["--import", older, ...a]] })).toBe("closed")
  })
  it("the same routes are open without the lock, so the list above measures something", async () => {
    const code = `export default (c) => { const o = []; const t = (n, f) => { try { f(); o.push(n) } catch {} }; t("fs", () => process.getBuiltinModule("node:fs").readdirSync("/")); t("sqlite", () => new (process.getBuiltinModule("node:sqlite").DatabaseSync)(${JSON.stringify(join(dir, "open.db"))}).exec("create table t(a)")); c.send(o.join()) }`
    const reached = await Effect.runPromise(Effect.scoped(Effect.flatMap(openProcess(code, { launcher: (c, a) => [c, a.filter((x) => x !== "--permission" && x !== "--no-experimental-sqlite")] }), (c) => c.receive)))
    rmSync(join(dir, "open.db"))
    expect(reached).toBe("fs,sqlite")
  })
  it("an endless loop is cut, a crash is noticed at once, and the link starts a fresh process each time", () => withSupplier((s) => Effect.gen(function* () {
    yield* s.active
    expect(errorOf(yield* Effect.exit(s.call("spin")))).toMatchObject({ _tag: "SessionLost", outcome: "unknown" })
    yield* Effect.sleep(50); yield* s.active
    expect(errorOf(yield* Effect.exit(s.call("die")))).toMatchObject({ _tag: "SessionLost", outcome: "unknown" })
    yield* Effect.sleep(50); yield* s.active
    expect(s.ends).toEqual(["heartbeat-missed", "transport-closed"])
    expect(yield* stateOf(s.host, "supplier")).toBe("active")
  })), 30_000)
  it("an answer outside the contract never reaches a dependent", () => withSupplier((s) => Effect.gen(function* () {
    yield* s.active
    expect(errorOf(yield* Effect.exit(s.call("lie")))).toMatchObject({ _tag: "WireDecodeError", outcome: "unknown" })
  })), 30_000)
  it("the process ends with its scope, even in an endless loop", async () => {
    const pid = Number(await Effect.runPromise(Effect.scoped(Effect.flatMap(openProcess(`export default (c) => { c.send(String(process.pid)); setTimeout(() => { for (;;) {} }, 1) }`), (c) => c.receive))))
    expect(pid).toBeGreaterThan(0)
    for (let i = 0; i < 100 && alive(pid); i++) await new Promise((r) => setTimeout(r, 20))
    expect(alive(pid)).toBe(false)
  })
  it("a guest that never answers, or whose module does not load, is given up and tried again; the host stays usable", async () => {
    let started = 0
    const count: ProcessOptions = { launcher: (c, a) => { started++; return [c, a] } }
    for (const code of [`export default () => {}; setInterval(() => {}, 1000)`, `import "left-pad"`]) {
      started = 0
      await withSupplier((s) => Effect.gen(function* () {
        for (let i = 0; i < 100 && started < 2; i++) { yield* idle(s.host); yield* Effect.sleep(20) }
        expect(started).toBeGreaterThanOrEqual(2)
        expect(yield* stateOf(s.host, "supplier")).toBe("active")
        yield* drive(s.host, s.host.remove("supplier"))
      }), { code, process: count, handshakeTimeout: 200 })
    }
  }, 30_000)
  it("starting and ending many guests leaves no process, pipe or listener behind", async () => {
    const cycle = () => Effect.runPromise(Effect.scoped(Effect.flatMap(openProcess(`export default (c) => c.send(String(process.pid))`), (c) => c.receive)))
    const count = () => [(process as any)._getActiveHandles().length, process.listenerCount("exit")]
    await cycle(); await new Promise((r) => setTimeout(r, 200)); const before = count(), pids: string[] = []
    for (let i = 0; i < 5; i++) pids.push(...await Promise.all(Array.from({ length: 8 }, cycle)))
    await new Promise((r) => setTimeout(r, 300)); expect(count()).toEqual(before); expect(pids.filter((p) => alive(Number(p)))).toEqual([])
  }, 30_000)
  it("a frame above the limit closes the connection", async () => {
    const x = await Effect.runPromise(Effect.scoped(Effect.flatMap(openProcess(`export default (c) => c.send("x".repeat(2 ** 21)); setInterval(() => {}, 1000)`), (c) => Effect.raceFirst(Effect.as(c.receive, "received"), Effect.as(c.closed!, "closed")))))
    expect(x).toBe("closed")
  })
  it.skipIf(process.platform !== "darwin")("runs inside a boundary the operator puts around it", () => withSupplier((s) => Effect.gen(function* () {
    yield* s.active
    expect(yield* s.call("order", { ref: "A", url: `${origin}/orders/new` })).toContain("accepted")
  }), { process: { launcher: (c, a) => ["/usr/bin/sandbox-exec", ["-p", "(version 1)(allow default)(deny network*)(deny file-write*)(deny signal (target others))", c, ...a]] } }), 30_000)
})

describe("outbound requests (BEH-RM-075)", () => {
  it("the host sends the request and adds the credential; the guest never sees it, and is given no cookie", () => withSupplier((s) => Effect.gen(function* () {
    yield* s.active; got.length = 0
    const r = yield* s.call("order", { ref: "C-1", url: `${origin}/orders/new` })
    expect(JSON.parse(r)).toEqual({ status: 200, headers: { "content-type": "application/json" }, body: '{"accepted":true}' })
    expect(got).toEqual([{ url: "/orders/new", auth: "Bearer top-secret", body: '{"ref":"C-1"}' }])
    expect(JSON.stringify(s.log)).not.toContain("top-secret")
    expect(s.log.filter((e) => e.direction === "inbound").map((e) => e.method)).toEqual(["request"])
  })), 30_000)
  const ask = (o: Partial<OutboundRule>, r: { method?: string; url: string; headers?: Record<string, string>; body?: string }, more: { maxRequestBytes?: number } = {}) =>
    Effect.runPromise(Effect.exit(makeOutbound({ timeout: 300, maxResponseBytes: 2_000, ...more, rules: [{ origin, methods: ["POST"], paths: ["/orders/", "/ping"], credentials: { authorization: Redacted.make("Bearer top-secret") }, ...o }] }).request({ method: "POST", ...r })))
  it("sends nothing outside the rules", async () => {
    got.length = 0
    const no: Array<[string, { method?: string; url: string; headers?: Record<string, string>; body?: string }]> = [
      ["origin", { url: "https://elsewhere.example/orders/new" }], ["origin", { url: `http://127.0.0.1:${port + 1}/orders/new` }], ["origin", { url: "file:///etc/hosts" }], ["origin", { url: "not a url" }],
      ["origin", { url: `http://127.0.0.1:${port}@elsewhere.example/orders/` }], ["origin", { url: `http://me:pw@127.0.0.1:${port}/orders/new` }],
      ["path", { url: `${origin}/admin` }], ["path", { url: `${origin}/orders/../admin` }], ["path", { url: `${origin}/orders/%2e%2e/admin` }], ["path", { url: `${origin}/orders/..%2fadmin` }], ["path", { url: `${origin}/ping/x` }], ["path", { url: `${origin}/ordersX` }],
      ["method", { method: "DELETE", url: `${origin}/orders/new` }], ["method", { method: "post", url: `${origin}/orders/new` }],
      ["header", { url: `${origin}/orders/new`, headers: { Authorization: "mine" } }], ["header", { url: `${origin}/orders/new`, headers: { host: "elsewhere" } }], ["header", { url: `${origin}/orders/new`, headers: { "content-type": "a\r\nx: y" } }],
      ["size", { url: `${origin}/orders/new`, body: "x".repeat(50) }]
    ]
    for (const [reason, r] of no) expect(errorOf(await ask({}, r, { maxRequestBytes: 20 })), JSON.stringify(r)).toMatchObject({ _tag: "OutboundRefused", reason })
    expect(got).toEqual([])
  })
  it("a redirect is returned, not followed; a listed header passes", async () => {
    got.length = 0
    const x = await ask({ headers: ["Idempotency-Key"] }, { url: `${origin}/orders/moved`, headers: { "idempotency-key": "k1" } })
    expect(Exit.isSuccess(x) && x.value.status).toBe(302)
    expect(got.map((g) => g.url)).toEqual(["/orders/moved"])
  })
  it("once sent, a slow, oversized or lost answer is `unknown`, sent once and never repeated", async () => {
    got.length = 0
    for (const p of ["slow", "big"]) expect(errorOf(await ask({}, { url: `${origin}/orders/${p}` }))).toMatchObject({ _tag: "OutboundUnknown" })
    expect(got.map((g) => g.url)).toEqual(["/orders/slow", "/orders/big"])
  })
})
