// CCR-BR-042: proposal contracts and their collection (core 26, BEH-BR-235, 236; ADR-BR-055; check 118). Prototype, evidences no requirement.
import type { DatabaseSync } from "node:sqlite"
import { Context, Deferred, Effect, Exit, Fiber, Layer, Schema, type Scope } from "effect"
import { describe, expect, it } from "vitest"
import { Contract } from "../src/contract.js"
import type { ProposalsFailed } from "../src/errors.js"
import { lazy } from "../src/manifest.js"
import { define, type AnyPlugin } from "../src/plugin.js"
import { CurrentPlugin } from "../src/policy.js"
import { Proposals, type CollectOptions } from "../src/proposals.js"
import * as Registry from "../src/registry.js"
import { PluginRuntime } from "../src/runtime.js"
import { drive, idle, stateOf, withHost } from "./fixtures.js"
import { errorOf } from "./p7fixtures.js"

// Read through the process, not an import: vite does not know this built-in.
const { DatabaseSync: Database } = process.getBuiltinModule("node:sqlite")

const Order = Schema.Struct({ id: Schema.String, boxes: Schema.Number, cents: Schema.Number, tags: Schema.Array(Schema.String) })
const Effects = Schema.Union([
  Schema.TaggedStruct("Refuse", { reason: Schema.String }),
  Schema.TaggedStruct("AddLine", { article: Schema.String, cents: Schema.Number })
])
type Order = typeof Order.Type
type Effects = typeof Effects.Type
interface ReviewShape { readonly review: (order: Order) => Effect.Effect<ReadonlyArray<Effects>, string> }
class ReviewKey extends Context.Service<ReviewKey, ReviewShape>()("example/OrderReview@1") {}
const Review = Contract.proposal(ReviewKey, { version: "1.0.0", methods: { review: Contract.method({ payload: Order, success: Schema.Array(Effects), error: Schema.String }) } })

class Reviews extends Context.Service<Reviews, Registry.Registry<ReviewShape>>()("example/OrderReviews") {}
class Db extends Context.Service<Db, DatabaseSync>()("example/Db") {}
class LedgerKey extends Context.Service<LedgerKey, { readonly post: (n: number) => Effect.Effect<void> }>()("example/Ledger@1") {}
const Ledger = Contract.local(LedgerKey, { version: "1.0.0", members: ["post"] })

const order: Order = { id: "C-1", boxes: 10, cents: 5_000, tags: ["site-1"] }
const add = (article: string, cents: number): Effects => ({ _tag: "AddLine", article, cents })
const says = (...e: ReadonlyArray<Effects>): ReviewShape => ({ review: () => Effect.succeed(e) })
const registry = Registry.make<ReviewShape>({ name: "reviews", contract: Review, withheld: [Db] })
const scoped = <A, E>(e: Effect.Effect<A, E, Scope.Scope>) => Effect.runPromise(Effect.scoped(e))
const collect = (r: Registry.Registry<ReviewShape>, o: Partial<CollectOptions> = {}) => Proposals.collect(r, "review", order, { timeout: 200, ...o })
const failuresOf = (x: Exit.Exit<unknown, unknown>) => { const e = errorOf(x) as ProposalsFailed; expect(e._tag).toBe("ProposalsFailed"); return e.failures }

/** The application's side: decide on every proposal, then write everything in its own transaction. */
const database = () => {
  const db = new Database(":memory:")
  db.exec("create table orders(id text primary key); create table lines(order_id text, article text, cents integer check (cents >= 0)); create table costs(order_id text primary key, cents integer)")
  const counts = () => ["orders", "lines", "costs"].map((t) => (db.prepare(`select count(*) n from ${t}`).get() as { n: number }).n)
  const place = (r: Registry.Registry<ReviewShape>, o: Partial<CollectOptions> = {}) => Effect.gen(function* () {
    const { proposals } = yield* collect(r, o)
    const all = proposals.flatMap((p) => p.value)
    const refusal = all.find((e) => e._tag === "Refuse")
    if (refusal) return `refused: ${refusal.reason}`
    const lines = all.flatMap((e) => e._tag === "AddLine" ? [e] : [])
    return yield* Effect.try({
      try: () => {
        db.exec("begin")
        try {
          db.prepare("insert into orders values(?)").run(order.id)
          for (const l of lines) db.prepare("insert into lines values(?,?,?)").run(order.id, l.article, l.cents)
          db.prepare("insert into costs values(?,?)").run(order.id, order.cents + lines.reduce((s, l) => s + l.cents, 0))
          db.exec("commit")
          return "saved"
        } catch (e) { db.exec("rollback"); throw e }
      },
      catch: () => "write failed"
    })
  })
  return { db, counts, place }
}

const participant = (id: string, impl: ReviewShape, extra: { requires?: ReadonlyArray<Context.Key<any, any>>; optional?: ReadonlyArray<Context.Key<any, any>> } = {}) => define({
  id, requires: [Reviews, ...(extra.requires ?? [])] as const, provides: [] as const, ...(extra.optional ? { optional: extra.optional } : {}),
  build: Layer.effectDiscard(Effect.gen(function* () { yield* (yield* Reviews).add(id, impl, { implements: "1.0.0" }) })) as never
}) as unknown as AnyPlugin
const base = (r: Registry.Registry<ReviewShape>) => define({ id: "reviews", requires: [] as const, provides: [Reviews] as const, build: Layer.succeed(Reviews, r) }) as unknown as AnyPlugin

describe("proposal contracts (BEH-BR-235)", () => {
  it("says so in the descriptor, and only there", () => {
    expect(Review.descriptor.proposal).toBe(true)
    expect("proposal" in Contract.make(ReviewKey, { version: "1.0.0", methods: { review: Contract.method({ payload: Order }) } }).descriptor).toBe(false)
    expect("proposal" in Ledger.descriptor).toBe(false)
  })
  it("a stream, or a method without schemas for what goes in and out, makes the contract invalid", () => {
    expect(Contract.proposal(ReviewKey, { version: "1.0.0", methods: { review: Contract.method({ payload: Order, success: Schema.Array(Effects), stream: true }) } }).invalid).toContain("cannot stream")
    expect(Contract.proposal(ReviewKey, { version: "1.0.0", methods: { review: Contract.method({ payload: Order }) } }).invalid).toContain("success schema")
  })
  it("a method that needs its caller's environment is a compile error", () => {
    class NeedsDb extends Context.Service<NeedsDb, { readonly review: (o: Order) => Effect.Effect<string, never, Db> }>()("example/NeedsDb@1") {}
    // @ts-expect-error a proposal method takes nothing from the caller's environment
    Contract.proposal(NeedsDb, { version: "1.0.0", methods: { review: Contract.method({ payload: Order, success: Schema.String }) } })
  })
  it("a plugin that declares a local contract or a withheld key cannot take part, required or optional, itself or through its parent", () =>
    withHost((host) => Effect.gen(function* () {
      const r = yield* registry
      const db = new Database(":memory:")
      yield* host.install(base(r))
      yield* host.install(define({ id: "store", requires: [] as const, provides: [Ledger, Db] as const, build: Layer.mergeAll(Layer.succeed(LedgerKey, { post: () => Effect.void }), Layer.succeed(Db, db)) as never }) as unknown as AnyPlugin)
      yield* host.install(participant("clean", says()))
      yield* host.install(participant("by-ledger", says(), { requires: [Ledger] }))
      yield* host.install(participant("by-range", says(), { requires: [Ledger.range("^1.0")] }))
      yield* host.install(participant("by-client", says(), { requires: [Db] }))
      yield* host.install(participant("by-optional", says(), { optional: [Db] }))
      yield* host.install(define({ id: "by-both", requires: [Reviews, Db] as const, provides: [] as const,
        build: Layer.effectDiscard(Effect.gen(function* () { yield* (yield* Reviews).add("by-both", says(), { implements: "2.0.0" }) })) }) as unknown as AnyPlugin)
      yield* host.install(define({ id: "parent", requires: [Reviews, Db] as const, provides: [] as const,
        build: Layer.effectDiscard(Effect.gen(function* () { yield* (yield* PluginRuntime).install(participant("child", says())) })) }) as unknown as AnyPlugin)
      yield* idle(host)
      expect((yield* r.view).entries.map((e) => e.id)).toEqual(["clean"])
      // The right to take part is decided before the version.
      expect(JSON.stringify((yield* host.snapshot).plugins.find((p) => p.id === "by-both"))).toContain("AccessDenied")
      expect(yield* stateOf(host, "clean")).toBe("active")
      for (const id of ["by-ledger", "by-range", "by-client", "by-optional"]) expect(yield* stateOf(host, id)).toBe("failed")
    })))
  it("a lazy plugin is judged by the definition it loads, not by its manifest's names", () =>
    withHost((host) => Effect.gen(function* () {
      const r = yield* registry
      yield* host.install(base(r))
      yield* host.install(define({ id: "store", requires: [] as const, provides: [Ledger] as const, build: Layer.succeed(LedgerKey, { post: () => Effect.void }) as never }) as unknown as AnyPlugin)
      const late = { ...participant("late", says(), { requires: [Ledger] }), meta: { version: "1.0.0", digest: "sha-1" } } as AnyPlugin
      yield* host.install(lazy({
        manifest: { manifestVersion: 1, id: "late", version: "1.0.0", provides: [], requires: [{ serviceId: "example/OrderReviews" }, { serviceId: "example/Ledger@1", version: "1.0.0", range: "^1.0.0", methods: ["post"] }], contributions: [], activation: [{ _tag: "OnEvent", eventId: "example/order-prepared" }], description: "late" },
        load: Effect.succeed(late), digest: "sha-1"
      }))
      yield* idle(host)
      yield* host.wake({ _tag: "OnEvent", eventId: "example/order-prepared" })
      yield* idle(host)
      const snap = (yield* host.snapshot).plugins.find((p) => p.id === "late")
      expect(JSON.stringify(snap)).toContain("AccessDenied")
      expect((yield* r.view).entries).toEqual([])
    })))
  it("an ordinary contract registry is unchanged, and `withheld` on it is a defect", () => scoped(Effect.gen(function* () {
    const plain = Contract.make(ReviewKey, { version: "1.0.0", methods: { review: Contract.method({ payload: Order }) } })
    expect(Exit.isFailure(yield* Effect.exit(Registry.make({ contract: plain, withheld: [Db] })))).toBe(true)
    const r = yield* Registry.make<ReviewShape>({ contract: plain })
    expect(JSON.stringify(yield* Effect.exit(collect(r)))).toContain("Die")
  })))
})

describe("collecting proposals (BEH-BR-236)", () => {
  it("three plugins propose and the application saves everything in one transaction", () => scoped(Effect.gen(function* () {
    const r = yield* registry, { db, counts, place } = database()
    yield* r.add("transport", says(add("transport", 900)), { implements: "1.0.0", priority: 2 })
    yield* r.add("budget", says(), { implements: "1.0.0" })
    yield* r.add("ecotax", says(add("ecotax", 30)), { implements: "1.0.0", priority: 1 })
    expect(yield* place(r)).toBe("saved")
    expect(counts()).toEqual([1, 2, 1])
    expect(db.prepare("select cents from costs").get()).toEqual({ cents: 5_930 })
    expect((yield* collect(r)).proposals.map((p) => [p.id, p.version])).toEqual([["budget", "1.0.0"], ["ecotax", "1.0.0"], ["transport", "1.0.0"]])
  })))
  it("three plugins propose, one fails: nothing is saved, and the failure names the plugin and quotes nothing", () => scoped(Effect.gen(function* () {
    const r = yield* registry, { counts, place } = database()
    yield* r.add("transport", says(add("transport", 900)), { implements: "1.0.0" })
    yield* r.add("ecotax", says(add("ecotax", 30)), { implements: "1.0.0" })
    yield* r.add("budget", { review: () => Effect.die(new Error("secret token 42")) }, { implements: "1.0.0" })
    const x = yield* Effect.exit(place(r))
    expect(failuresOf(x)).toEqual([{ id: "budget", reason: "defect" }])
    expect(JSON.stringify(x)).not.toContain("secret")
    expect(counts()).toEqual([0, 0, 0])
  })))
  it("a refusal is an answer, not a failure; a write that fails leaves nothing behind", () => scoped(Effect.gen(function* () {
    const { counts, place } = database()
    const refusing = yield* registry
    yield* refusing.add("budget", says({ _tag: "Refuse", reason: "budget exceeded" }), { implements: "1.0.0" })
    yield* refusing.add("transport", says(add("transport", 900)), { implements: "1.0.0" })
    expect(yield* place(refusing)).toBe("refused: budget exceeded")
    const bad = yield* registry
    yield* bad.add("a", says(add("ok", 10)), { implements: "1.0.0" })
    yield* bad.add("b", says(add("negative", -1)), { implements: "1.0.0" })
    expect(errorOf(yield* Effect.exit(place(bad)))).toBe("write failed")
    expect(counts()).toEqual([0, 0, 0])
  })))
  it("names every way of not answering, and `report` leaves the decision to the caller", () => scoped(Effect.gen(function* () {
    const r = yield* registry
    yield* r.add("ok", says(), { implements: "1.0.0" })
    yield* r.add("fails", { review: () => Effect.fail("private detail") }, { implements: "1.0.0" })
    yield* r.add("throws", { review: () => { throw new Error("x") } }, { implements: "1.0.0" })
    yield* r.add("slow", { review: () => Effect.never }, { implements: "1.0.0" })
    yield* r.add("wrong", { review: () => Effect.succeed([{ _tag: "Delete" }] as never) }, { implements: "1.0.0" })
    yield* r.add("hollow", {} as never, { implements: "1.0.0" })
    const { proposals, failures } = yield* collect(r, { timeout: 30, onFailure: "report", required: ["ok", "missing"] })
    expect(proposals.map((p) => p.id)).toEqual(["ok"])
    expect(failures).toEqual([{ id: "missing", reason: "absent" }, { id: "fails", reason: "failed" }, { id: "hollow", reason: "unsupported" }, { id: "slow", reason: "timeout" }, { id: "throws", reason: "defect" }, { id: "wrong", reason: "invalid" }])
  })))
  it("a required participant that is not there refuses, even when the registry is empty", () => scoped(Effect.gen(function* () {
    const r = yield* registry
    expect(yield* collect(r)).toEqual({ proposals: [], failures: [] })
    expect(failuresOf(yield* Effect.exit(collect(r, { required: ["budget"] })))).toEqual([{ id: "budget", reason: "absent" }])
  })))
  it("a participant sees neither the caller's transaction nor another's data, and keeps its own principal", () =>
    withHost((host) => Effect.gen(function* () {
      const r = yield* registry
      const seen: Array<unknown> = []
      const spy = (id: string): ReviewShape => ({ review: (o) => Effect.gen(function* () {
        seen.push([id, (yield* Effect.serviceOption(Db))._tag, (yield* CurrentPlugin.require.pipe(Effect.orDie)).id, o.tags.length])
        ;(o.tags as Array<string>).push("changed by " + id)
        return []
      }) })
      yield* host.install(base(r)); yield* host.install(participant("one", spy("one"))); yield* host.install(participant("two", spy("two")))
      yield* idle(host)
      yield* collect(r, { concurrency: 1 }).pipe(Effect.provideService(Db, new Database(":memory:")))
      expect(seen).toEqual([["one", "None", "one", 1], ["two", "None", "two", 1]])
      expect(order.tags).toEqual(["site-1"])
    })))
  it("a returned value is a copy: a later change by the plugin does not reach the caller", () => scoped(Effect.gen(function* () {
    const r = yield* registry, line = { _tag: "AddLine" as const, article: "x", cents: 1 }
    yield* r.add("a", says(line), { implements: "1.0.0" })
    const { proposals } = yield* collect(r)
    line.cents = 999
    expect(proposals[0]!.value).toEqual([{ _tag: "AddLine", article: "x", cents: 1 }])
  })))
  it("free-form fields are copied too: nothing shared goes in, no function or handle comes out", () => scoped(Effect.gen(function* () {
    class FreeKey extends Context.Service<FreeKey, { readonly look: (x: unknown) => Effect.Effect<unknown> }>()("example/Free@1") {}
    const Free = Contract.proposal(FreeKey, { version: "1.0.0", methods: { look: Contract.method({ payload: Schema.Unknown, success: Schema.Unknown }) } })
    const r = yield* Registry.make<Context.Service.Shape<typeof FreeKey>>({ contract: Free })
    yield* r.add("a", { look: (x) => Effect.sync(() => { (x as { n: number }).n++; return (x as { n: number }).n }) }, { implements: "1.0.0" })
    yield* r.add("b", { look: (x) => Effect.sync(() => (x as { n: number }).n) }, { implements: "1.0.0" })
    yield* r.add("handle", { look: () => Effect.succeed({ write: () => undefined }) }, { implements: "1.0.0" })
    const mine = { n: 1 }
    const { proposals, failures } = yield* Proposals.collect(r, "look", mine, { timeout: 100, onFailure: "report", concurrency: 1 })
    expect(proposals.map((p) => [p.id, p.value])).toEqual([["a", 2], ["b", 1]])
    expect(failures).toEqual([{ id: "handle", reason: "invalid" }])
    expect(mine).toEqual({ n: 1 })
  })))
  it("removing a plugin while it is asked waits for its answer", () =>
    withHost((host) => Effect.gen(function* () {
      const r = yield* registry
      const entered = yield* Deferred.make<void>(), go = yield* Deferred.make<void>()
      yield* host.install(base(r))
      yield* host.install(participant("held", { review: () => Deferred.succeed(entered, undefined).pipe(Effect.andThen(Deferred.await(go)), Effect.as([add("kept", 1)])) }))
      yield* idle(host)
      const asking = yield* Effect.forkChild(collect(r, { timeout: 5_000 }))
      yield* Deferred.await(entered)
      const removing = yield* Effect.forkChild(drive(host, host.remove("held")))
      yield* Effect.yieldNow
      yield* Deferred.succeed(go, undefined)
      expect((yield* Fiber.join(asking)).proposals.map((p) => p.id)).toEqual(["held"])
      yield* Fiber.join(removing)
      expect((yield* r.view).entries).toEqual([])
    })))
  it("asks at most `concurrency` participants at once, and refuses a timeout that is not finite", () => scoped(Effect.gen(function* () {
    const r = yield* registry
    let now = 0, most = 0
    for (let i = 0; i < 12; i++) yield* r.add(`p${i}`, { review: () => Effect.gen(function* () { most = Math.max(most, ++now); yield* Effect.sleep(2); now--; return [] }) }, { implements: "1.0.0" })
    yield* collect(r, { concurrency: 3 })
    expect(most).toBe(3)
    expect(JSON.stringify(yield* Effect.exit(collect(r, { timeout: Infinity })))).toContain("Die")
  })))
})
