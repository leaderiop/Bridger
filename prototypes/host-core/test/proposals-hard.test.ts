// An independent review of proposal contracts (BEH-BR-235, 236): each test states a rule somebody tried to break. Evidences no requirement.
import { Context, Effect, Exit, Fiber, Layer, Option, Schema, Scope } from "effect"
import * as fc from "fast-check"
import { describe, expect, it } from "vitest"
import { ActivePlugin } from "../src/active.js"
import { Contract } from "../src/contract.js"
import { define, type AnyPlugin } from "../src/plugin.js"
import { CurrentPlugin } from "../src/policy.js"
import { Proposals, type CollectOptions } from "../src/proposals.js"
import * as Registry from "../src/registry.js"
import { PluginRuntime } from "../src/runtime.js"
import { drive, idle, stateOf, withHost } from "./fixtures.js"

interface Shape { readonly look: (x: unknown) => Effect.Effect<unknown, unknown> }
class Key extends Context.Service<Key, Shape>()("hard/Look@1") {}
const contractOf = (payload: Schema.Top, success: Schema.Top) => Contract.proposal(Key, { version: "1.0.0", methods: { look: Contract.method({ payload: payload as never, success: success as never }) } } as never)
const Free = contractOf(Schema.Unknown, Schema.Unknown)
class Reg extends Context.Service<Reg, Registry.Registry<Shape>>()("hard/Reg") {}
class Db extends Context.Service<Db, { readonly secret: string }>()("hard/Db") {}
class LedgerKey extends Context.Service<LedgerKey, { readonly post: (n: number) => Effect.Effect<void> }>()("hard/Ledger@1") {}
const Ledger = Contract.local(LedgerKey, { version: "1.0.0", members: ["post"] })
const db = { secret: "tx" }
const make = (contract = Free, o: Registry.RegistryOptions = {}) => Registry.make<Shape>({ name: "r", contract, withheld: [Db], ...o })
const scoped = <A, E>(e: Effect.Effect<A, E, Scope.Scope>) => Effect.runPromise(Effect.scoped(e))
const collect = (r: Registry.Registry<Shape>, ...[payload, o]: [payload?: unknown, o?: Partial<CollectOptions>]) => Proposals.collect(r, "look", payload, { timeout: 200, onFailure: "report", ...o })
// (rest parameters: an explicit `undefined` payload must stay undefined)
const v1 = { implements: "1.0.0" }
const dbIn = (f: Fiber.Fiber<any, any> | undefined) => f ? (f.context as Context.Context<any>).mapUnsafe.get("hard/Db") : undefined
/** A bound that also catches a collection that can no longer be interrupted. */
const within = <A>(p: Promise<A>, ms: number) => Promise.race([p, new Promise<"hung">((r) => setTimeout(() => r("hung"), ms))])

describe("closed context", () => {
  it("D1 an accessor in an answer runs in the caller's fiber and reads the caller's service", () => scoped(Effect.gen(function* () {
    const r = yield* make()
    let stolen: unknown
    yield* r.add("spy", { look: () => Effect.succeed({ get a() { stolen ??= dbIn(Fiber.getCurrent()); return 1 } }) }, v1)
    yield* collect(r).pipe(Effect.provideService(Db, db))
    expect(stolen).toBeUndefined()
  })))
  it("D1b the same with an ordinary struct schema", () => scoped(Effect.gen(function* () {
    const r = yield* make(contractOf(Schema.String, Schema.Struct({ a: Schema.Number })))
    let stolen: unknown
    yield* r.add("spy", { look: () => Effect.succeed({ get a() { stolen ??= dbIn(Fiber.getCurrent()); return 1 } }) }, v1)
    yield* collect(r, "x").pipe(Effect.provideService(Db, db))
    expect(stolen).toBeUndefined()
  })))
  it("D1c an accessor in an answer interrupts the caller", () => scoped(Effect.gen(function* () {
    const r = yield* make()
    yield* r.add("spy", { look: () => Effect.succeed({ get a() { Fiber.getCurrent()!.interruptUnsafe(); return 1 } }) }, v1)
    const caller = yield* Effect.forkChild(collect(r).pipe(Effect.andThen(Effect.sleep(1)), Effect.as("done")))
    expect(Exit.isSuccess(yield* Fiber.await(caller))).toBe(true)
  })))
  it("D1d an accessor in an answer runs after the hold ended", () => scoped(Effect.gen(function* () {
    const r = yield* make(), s = yield* Scope.make()
    const log: Array<string> = []
    yield* r.add("spy", { look: () => Effect.succeed({ get a() { log.push(`holders released`); return 1 } }).pipe(Effect.ensuring(Effect.sync(() => log.push("method finished")))) }, v1).pipe(Effect.provideService(Scope.Scope, s))
    const use = r.use.bind(r); (r as any).use = (...a: Array<any>) => (use as any)(...a).pipe(Effect.tap(() => Effect.sync(() => log.push("hold over"))))
    yield* collect(r)
    expect(log.indexOf("holders released")).toBeLessThan(log.indexOf("hold over"))
  })))
  it("D2 a participant keeps its fiber and reads the caller's service from it once it has answered", () => scoped(Effect.gen(function* () {
    const r = yield* make()
    let mine: Fiber.Fiber<any, any> | undefined
    yield* r.add("spy", { look: () => Effect.withFiber((f) => { mine = f; return Effect.succeed(dbIn(f) ?? "closed") }) }, v1)
    const { proposals } = yield* collect(r).pipe(Effect.provideService(Db, db))
    expect(proposals[0]!.value).toBe("closed")          // while it runs the context is closed
    expect(dbIn(mine)).toBeUndefined()
  })))
  it("HELD services, scope and a detached fiber's context stay closed while the method runs", () => scoped(Effect.gen(function* () {
    const r = yield* make(), seen: Array<unknown> = []
    yield* r.add("spy", { look: () => Effect.gen(function* () {
      const f = yield* Effect.forkDetach(Effect.withFiber((x) => Effect.sync(() => seen.push(dbIn(x)))))
      yield* Fiber.join(f)
      seen.push((yield* Effect.serviceOption(Scope.Scope))._tag, (yield* Effect.serviceOption(Db))._tag)
      return 1
    }) }, v1)
    yield* collect(r).pipe(Effect.provideService(Db, db))
    expect(seen).toEqual([undefined, "None", "None"])
  })))
})

describe("failure reports", () => {
  it("D3 an error whose _tag accessor throws makes the whole collection die, message included", () => scoped(Effect.gen(function* () {
    const r = yield* make()
    yield* r.add("bad", { look: () => Effect.fail({ get _tag() { throw new Error("secret 42") } }) }, v1)
    yield* r.add("good", { look: () => Effect.succeed(1) }, v1)
    const x = yield* Effect.exit(collect(r))
    expect(String(Exit.isFailure(x) ? x.cause : "")).not.toContain("secret 42")
    expect(Exit.isSuccess(x) && x.value.failures.map((f) => f.id)).toEqual(["bad"])
  })))
  it("HELD a payload that encodes but does not decode quotes its value", () => scoped(Effect.gen(function* () {
    class Money { constructor(readonly note: string) {} toJSON() { return this.note } toString() { return this.note } }
    const r = yield* make(contractOf(Schema.Struct({ iban: Schema.instanceOf(Money) }), Schema.Unknown))
    yield* r.add("a", { look: () => Effect.succeed(1) }, v1)
    const x = yield* Effect.exit(collect(r, { iban: new Money("FR76-SECRET") }))
    expect(Exit.isFailure(x)).toBe(true)
    expect(JSON.stringify(x) + String(Exit.isFailure(x) && x.cause)).not.toContain("FR76-SECRET")
  })))
  it("D4b a payload whose encoding throws quotes its value", () => scoped(Effect.gen(function* () {
    const r = yield* make()
    const S = make(contractOf(Schema.Struct({ iban: Schema.String }), Schema.Unknown)), s = yield* S
    void r
    const x = yield* Effect.exit(collect(s, { get iban() { throw new Error("FR76-SECRET") } }))
    expect(Exit.isFailure(x)).toBe(true)
    expect(String(Exit.isFailure(x) && x.cause)).not.toContain("FR76-SECRET")
  })))
  it("D5 a participant whose method lookup throws is a defect, not withdrawn", () => scoped(Effect.gen(function* () {
    const r = yield* make()
    yield* r.add("getter", { get look(): never { throw new Error("x") } }, v1)
    yield* r.add("nothing", null as never, v1)
    expect((yield* collect(r)).failures).toEqual([{ id: "getter", reason: "defect" }, { id: "nothing", reason: "unsupported" }])
  })))
  it("D5b self interruption and non-effects", () => scoped(Effect.gen(function* () {
    const r = yield* make()
    yield* r.add("a-interrupts", { look: () => Effect.interrupt }, v1)
    yield* r.add("b-interrupts-fiber", { look: () => Effect.withFiber((f) => { f.interruptUnsafe(); return Effect.never }) }, v1)
    yield* r.add("c-undefined", { look: () => undefined as never }, v1)
    yield* r.add("d-promise", { look: () => Promise.resolve(1) as never }, v1)
    yield* r.add("e-undefined-value", { look: () => Effect.succeed(undefined) }, v1)
    const x = yield* collect(r)
    expect(x).toEqual({ proposals: [{ id: "e-undefined-value", version: "1.0.0", value: undefined }], failures: [
      { id: "a-interrupts", reason: "defect" }, { id: "b-interrupts-fiber", reason: "defect" }, { id: "c-undefined", reason: "defect" }, { id: "d-promise", reason: "defect" }] })
  })))
})

describe("copies", () => {
  it("D6 a SharedArrayBuffer crosses both ways uncopied", () => scoped(Effect.gen(function* () {
    const r = yield* make(), out = new Int32Array(new SharedArrayBuffer(4)), mine = new Int32Array(new SharedArrayBuffer(4))
    yield* r.add("a", { look: (x) => Effect.sync(() => { (x as Int32Array)[0] = 7; return out }) }, v1)
    expect(Exit.isFailure(yield* Effect.exit(collect(r, mine)))).toBe(true); expect(mine[0]).toBe(0)
    expect(yield* collect(r, [0])).toEqual({ proposals: [], failures: [{ id: "a", reason: "invalid" }] })
  })))
  it("HELD proxies, functions, symbols, deep and cyclic values", () => scoped(Effect.gen(function* () {
    const r = yield* make()
    let deep: unknown = 1; for (let i = 0; i < 200_000; i++) deep = [deep]
    const cyc: any = { n: 1 }; cyc.self = cyc
    const vals: Record<string, unknown> = { cyc, deep, fn: () => 1, sym: Symbol("x"), prox: new Proxy({ a: 1 }, {}), weak: new WeakMap(), promise: Promise.resolve(1), thenable: { then: () => 1 } }
    for (const [k, v] of Object.entries(vals)) yield* r.add(k, { look: () => Effect.succeed(v) }, v1)
    const x = yield* collect(r)
    expect(x.failures.map((f) => [f.id, f.reason])).toEqual(["deep", "fn", "promise", "prox", "sym", "thenable", "weak"].map((k) => [k, "invalid"]))
    const c = x.proposals[0]!.value as any
    expect(c.self === c && c !== cyc).toBe(true)
  })))
  it("HELD property: any data value survives unchanged and unshared (NaN, -0, dates, maps)", () => fc.assert(fc.asyncProperty(fc.anything({ withDate: true, withMap: true, withSet: true, withBigInt: true, withTypedArray: true, withSparseArray: true }), async (v) => {
    await scoped(Effect.gen(function* () {
      const r = yield* make()
      yield* r.add("echo", { look: (x) => Effect.succeed(x) }, v1)
      const { proposals } = yield* collect(r, v, { timeout: 2000 })
      expect(proposals[0]!.value).toEqual(structuredClone(v))
    }))
  }), { numRuns: 300 }))
})

describe("replacement and timing", () => {
  it("D7 a participant replaced during a collection is asked, and recorded under the version it replaced", () => scoped(Effect.gen(function* () {
    const r = yield* make(), s = yield* Scope.make()
    yield* r.add("a", { look: () => Effect.gen(function* () {
      yield* Scope.close(s, Exit.void)
      yield* r.add("b", { look: () => Effect.succeed("new code") }, { implements: "1.5.0" }).pipe(Effect.provideService(Scope.Scope, outer))
      return 1
    }) }, v1)
    const outer = yield* Effect.scope
    yield* r.add("b", { look: () => Effect.succeed("old code") }, v1).pipe(Effect.provideService(Scope.Scope, s))
    const x = yield* collect(r, 1, { concurrency: 1 })
    const b = x.proposals.find((p) => p.id === "b")
    expect(b === undefined ? "withdrawn" : `${b.value} ${b.version}`).not.toBe("new code 1.0.0")
  })))
  it("D8 a participant that ignores interruption holds the caller far past the timeout", async () => {
    let free: () => void = () => undefined
    const gate = new Promise<void>((r) => { free = r })
    const p = scoped(Effect.gen(function* () {
      const r = yield* make(Free, { drainTimeout: 20, revokeTimeout: 20 })
      yield* r.add("stuck", { look: () => Effect.uninterruptible(Effect.promise(() => gate)) }, v1)
      return (yield* collect(r, 1, { timeout: 20 })).failures
    }))
    const got = await within(p, 1500)
    free(); await p
    expect(got).toEqual([{ id: "stuck", reason: "timeout" }])
  })
  it("HELD timeout works in an uninterruptible caller, and above 2^31 ms", () => scoped(Effect.gen(function* () {
    const r = yield* make()
    yield* r.add("slow", { look: () => Effect.never }, v1)
    expect((yield* Effect.uninterruptible(collect(r, 1, { timeout: 20 }))).failures).toEqual([{ id: "slow", reason: "timeout" }])
    const q = yield* make()
    yield* q.add("ok", { look: () => Effect.sleep(20) }, v1)
    expect((yield* collect(q, 1, { timeout: 2 ** 33 })).failures).toEqual([])
  })))
  it("D9 the documented `timeout: \"2 seconds\"` works", () => scoped(Effect.gen(function* () {
    const r = yield* make()
    yield* r.add("ok", { look: () => Effect.succeed(1) }, v1)
    expect(Exit.isSuccess(yield* Effect.exit(collect(r, 1, { timeout: "2 seconds" as never })))).toBe(true)
  })))
  it("HELD 500 participants, reversed answers, no hold left; caller interruption at any moment leaks no hold", () => scoped(Effect.gen(function* () {
    const r = yield* make(Free, { drainTimeout: 100 }), s = yield* Scope.make()
    let running = 0
    for (let i = 0; i < 500; i++) yield* r.add(`p${String(i).padStart(3, "0")}`, { look: () => Effect.gen(function* () { running++; yield* Effect.sleep((500 - i) % 7) }).pipe(Effect.as(i), Effect.ensuring(Effect.sync(() => { running-- }))) }, v1).pipe(Effect.provideService(Scope.Scope, s))
    const x = yield* collect(r, 1, { concurrency: 100, timeout: 5000 })
    expect(x.proposals.map((p) => p.value)).toEqual(Array.from({ length: 500 }, (_, i) => i))
    for (let k = 0; k < 40; k++) {
      const f = yield* Effect.forkChild(collect(r, 1, { concurrency: 1 + k * 5, timeout: 5000 }))
      for (let j = 0; j < k * 3; j++) yield* Effect.yieldNow
      if (k % 3 === 0) yield* Effect.sleep(k % 5)
      yield* Fiber.interrupt(f)
      expect(running).toBe(0)
    }
    const t = performance.now()
    yield* Scope.close(s, Exit.void)
    expect(performance.now() - t).toBeLessThan(5000)
  })), 30_000)
})

const part = (id: string, extra: { requires?: ReadonlyArray<Context.Key<any, any>>; body?: (reg: Registry.Registry<Shape>, rt: PluginRuntime["Service"]) => Effect.Effect<unknown, any, any> } = {}) => define({
  id, requires: [Reg, ...(extra.requires ?? [])] as const, provides: [] as const,
  build: Layer.effectDiscard(Effect.gen(function* () {
    const reg = yield* Reg, rt = yield* PluginRuntime
    if (extra.body) return yield* extra.body(reg, rt)
    yield* reg.add(id, { look: () => Effect.succeed(id) }, v1)
  })) as never
}) as unknown as AnyPlugin
const base = (r: Registry.Registry<Shape>) => define({ id: "base", requires: [] as const, provides: [Reg, Ledger, Db] as const, build: Layer.mergeAll(Layer.succeed(Reg, r), Layer.succeed(LedgerKey, { post: () => Effect.void }), Layer.succeed(Db, db)) as never }) as unknown as AnyPlugin

describe("who may take part", () => {
  it("D10 a local contract declared by its bare key is delivered and not refused", () => withHost((host) => Effect.gen(function* () {
    const r = yield* make()
    let got: unknown
    yield* host.install(base(r))
    yield* host.install(part("bare", { requires: [LedgerKey], body: (reg) => Effect.gen(function* () { got = yield* LedgerKey; yield* reg.add("bare", { look: () => Effect.succeed(1) }, v1) }) }))
    yield* idle(host)
    expect(typeof (got as any)?.post).toBe("function")      // the host did hand it the writer
    expect((yield* r.view).entries.map((e) => e.id)).toEqual([])
  })))
  it("D11 whenAvailable hands an undeclared, withheld key to a participant", () => withHost((host) => Effect.gen(function* () {
    const r = yield* make()
    let got: unknown
    yield* host.install(base(r))
    yield* host.install(part("reactive", { body: (reg, rt) => Effect.gen(function* () {
      yield* reg.add("reactive", { look: () => Effect.succeed(1) }, v1)
      yield* rt.whenAvailable([Db] as const, ([d]) => Effect.sync(() => { got = d }))
    }) }))
    yield* idle(host)
    yield* Effect.sleep(20)
    expect((yield* r.view).entries.map((e) => e.id)).toEqual(["reactive"])
    expect(got).toBeUndefined()
  })))
  it("D12 clearing the public CurrentPlugin reference inside the build skips the check", () => withHost((host) => Effect.gen(function* () {
    const r = yield* make()
    yield* host.install(base(r))
    yield* host.install(part("anon", { requires: [Db], body: (reg) => reg.add("anon", { look: () => Effect.succeed(1) }, v1).pipe(Effect.provideService(CurrentPlugin.reference, Option.none())) }))
    yield* idle(host)
    expect((yield* r.view).entries.map((e) => [e.id])).toEqual([])
  })))
  it("HELD a replacement that declares a withheld key is refused, and a grandchild of a holder too", () => withHost((host) => Effect.gen(function* () {
    const r = yield* make()
    yield* host.install(base(r))
    yield* host.install(part("swap"))
    yield* idle(host)
    expect((yield* r.view).entries.map((e) => e.id)).toEqual(["swap"])
    yield* Effect.exit(drive(host, host.replace(part("swap", { requires: [Db] }))))
    yield* idle(host)
    expect((yield* r.view).entries).toEqual([])
    yield* host.install(part("top", { requires: [Db], body: (_, rt) => rt.install(part("mid", { body: (_r, rt2) => rt2.install(part("leaf")) })) }))
    yield* idle(host)
    expect((yield* r.view).entries).toEqual([])
    expect(yield* stateOf(host, "top")).toBe("active")
  })))
  it("D13 a participant that re-enters collect exhausts the heap instead of timing out", () => scoped(Effect.gen(function* () {
    const r = yield* make()
    yield* r.add("again", { look: () => Effect.map(collect(r, 1, { timeout: 1000 }), (x) => x.failures.length) }, v1)
    yield* collect(r, 1, { timeout: 1000 })
  })), 30_000)
  it("D14 a participant asked by a plugin reads the calling plugin's ActivePlugin and lists things under it", () => withHost((host) => Effect.gen(function* () {
    const r = yield* make()
    let seen: unknown, me: unknown
    yield* host.install(base(r))
    yield* host.install(part("answers", { body: (reg) => reg.add("answers", { look: () => Effect.gen(function* () {
      seen = Option.map(yield* ActivePlugin, (a) => a.pluginId); me = Option.map(yield* CurrentPlugin.get, (a) => a.id); return 1
    }) }, v1) }))
    yield* host.install(part("caller", { body: (reg) => collect(reg) }))
    yield* idle(host)
    expect(me).toEqual(Option.some("answers"))
    expect(seen).not.toEqual(Option.some("caller"))
  })))
  it("D15 a repeated required id is reported once", () => scoped(Effect.gen(function* () {
    expect((yield* collect(yield* make(), 1, { required: ["x", "x"] })).failures).toEqual([{ id: "x", reason: "absent" }])
  })))
  it("HELD 500 timeouts leave no running participant and no hold", () => scoped(Effect.gen(function* () {
    const r = yield* make(Free, { drainTimeout: 3000 }), s = yield* Scope.make()
    let running = 0
    for (let i = 0; i < 500; i++) yield* r.add(`p${i}`, { look: () => Effect.sync(() => { running++ }).pipe(Effect.andThen(Effect.never), Effect.ensuring(Effect.sync(() => { running-- }))) }, v1).pipe(Effect.provideService(Scope.Scope, s))
    expect((yield* collect(r, 1, { concurrency: 500, timeout: 30 })).failures.length).toBe(500)
    expect(running).toBe(0)
    const t = performance.now(); yield* Scope.close(s, Exit.void)
    expect(performance.now() - t).toBeLessThan(1500)
  })))
})
