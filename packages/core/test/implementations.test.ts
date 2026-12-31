// Several implementations of one contract in one place: checked, called through one service, and asked for proposals (references/core BEH-BR-168, 233, 235 and 236).
import { expect } from "@effect/vitest"
import { Annotation, Bridger, Broker, Contract, ContributionRegistry, ContributionUnavailable, CurrentActor, HostLink, Plugin, Proposals } from "../src/index.js"
import { Context, Deferred, Effect, Exit, Fiber, Layer, Option, Schema, Scope, Stream } from "effect"
import { ann, containing, closable, entry, errorOf, failureOf, field, fork, id, pass, settle, untyped } from "./support.js"
import { it } from "./watched.js"

interface OrderShape {
  readonly place: (order: { readonly n: number }) => Effect.Effect<string, string>
  readonly status: (order: string) => Effect.Effect<string>
}
class Order extends Context.Service<Order, OrderShape>()("test/Order@2") {}
const place = Contract.method({ payload: Schema.Struct({ n: Schema.Number }), success: Schema.String, error: Schema.String }), status = Contract.method({ payload: Schema.String, success: Schema.String })
const ordering = Contract.make(Order, { version: "2.3.0", methods: { place, status } })
const shop = (name: string): OrderShape => ({ place: ({ n }) => Effect.succeed(`${name} ${n}`), status: (order) => Effect.succeed(`${name} has ${order}`) })
const ids = (reader: ContributionRegistry.RegistryReader<OrderShape>) => Effect.map(reader.view, ({ entries }) => entries.map((x) => x.id))
/** What one says who has a copy of the contract at that version. */
const has = (version: string) => ({ implements: Contract.make(Order, { version, methods: { place, status } }) })
/** Adds in a scope of its own, and yields what closes that. */
const added = <E>(adding: Effect.Effect<void, E, Scope.Scope>) => Effect.gen(function* () {
  const scope = yield* Scope.make()
  yield* Scope.provide(adding, scope)
  return Scope.close(scope, Exit.void)
})

it.effect("INV-BR-049, BEH-BR-233: a registry with a contract takes only what says that it implements it", () => Effect.gen(function* () {
  const registry = yield* ContributionRegistry.make({ name: "shops", contract: ordering, range: "^2.1" })
  const refused = (claim: ContributionRegistry.ImplementationOptions<OrderShape>) => Effect.scoped(Effect.flip(registry.add("x", shop("x"), claim)))
  const mismatch = { _tag: "IncompatibleContract", serviceId: "test/Order@2", dependent: { registry: "shops" }, provider: "application", required: "^2.1", missingMethods: [], mismatchedMethods: [] }
  const none = yield* refused(untyped({}))
  expect(none).toMatchObject(mismatch)
  expect(none).not.toHaveProperty("provided")
  expect(yield* refused(has("2.0.9"))).toMatchObject({ ...mismatch, provided: "2.0.9" })
  // One of another service says nothing of this one, though its methods are the same.
  const other = yield* refused({ implements: Contract.make(Context.Service<OrderShape, OrderShape>("test/Other@2"), { version: "2.3.0", methods: { place, status } }) })
  expect(other).toMatchObject(mismatch)
  expect(other).not.toHaveProperty("provided")
  expect(yield* refused(untyped({ implements: Contract.at(ordering, "2.3.0", { methods: ["place"] }) }))).toMatchObject({ ...mismatch, provided: "2.3.0", missingMethods: ["status"] })
  const drifted = Contract.makeUnchecked(Order, { version: "2.4.0", methods: { place: status, status } })
  for (const claim of [drifted, Contract.at(drifted, "2.3.0", { methods: ["place", "status"] })]) expect(yield* refused({ implements: claim })).toMatchObject({ ...mismatch, mismatchedMethods: ["place"] })
  expect(yield* registry.view).toEqual({ revision: 0, entries: [] })
  yield* registry.add("acme", shop("acme"), has("2.4.0"))
  yield* registry.add("beta", shop("beta"), { implements: Contract.at(ordering, "2.1.4", { methods: ["place"] }), priority: 1 })
  expect((yield* registry.view).entries).toMatchObject([{ id: "acme", version: "2.4.0", methods: ["place", "status"] }, { id: "beta", version: "2.1.4", methods: ["place"] }])
  // Without a range all of the major: one that was built before a minor version added to the contract still fits.
  const any = yield* ContributionRegistry.make({ contract: ordering })
  yield* any.add("x", shop("x"), has("2.0.0"))
  expect(yield* Effect.flip(any.add("y", shop("y"), { implements: drifted }))).toMatchObject({ required: "^2", mismatchedMethods: ["place"] })
}))

it.effect("BEH-BR-233: a plugin is named with its realm, and its build fails", () => Effect.gen(function* () {
  const registry = yield* ContributionRegistry.make({ contract: ordering, range: "^2.1" }), { host } = yield* closable()
  yield* host.install(Plugin.fromLayer({ id: "old", requires: [], provides: [] }, () => Layer.effectDiscard(Effect.flip(registry.add("x", shop("x"), has("2.0.0"))).pipe(Effect.flatMap((error) => Effect.fail(JSON.stringify("provider" in error && error.provider)))))), { onFailure: "report" })
  yield* host.awaitIdle()
  expect(yield* entry(host, "old")).toMatchObject({ state: "failed", failure: { message: JSON.stringify(id("old")) } })
}))

it.effect("BEH-BR-233: within a range there are only those of its versions, however one looks or uses", () => Effect.gen(function* () {
  const registry = yield* ContributionRegistry.make({ contract: ordering, range: "^2.1" }), newer = yield* registry.within("^2.3"), seen: Array<ReadonlyArray<string>> = []
  yield* fork(Stream.runForEach(newer.changes, ({ entries }) => Effect.sync(() => { seen.push(entries.map((x) => x.id)) })))
  const closeOld = yield* added(registry.add("old", shop("old"), has("2.1.0")))
  const closeNew = yield* added(registry.add("new", shop("new"), has("2.3.1")))
  yield* settle
  expect([yield* ids(registry), yield* ids(newer), (yield* newer.view).revision, seen.at(-1)]).toEqual([["new", "old"], ["new"], 2, ["new"]])
  expect([Option.isSome(yield* newer.get("new")), Option.isSome(yield* newer.get("old"))]).toEqual([true, false])
  expect(yield* newer.useAll(({ entries }) => Effect.succeed(entries.map((x) => x.id)))).toEqual(["new"])
  expect(yield* newer.use("new", ({ status }) => status("1"))).toBe("new has 1")
  for (const call of [newer.use("old", () => Effect.void), Effect.scoped(newer.acquire("old")), Effect.scoped(newer.acquire("none"))]) expect(yield* errorOf(call)).toMatchObject({ _tag: "ContributionUnavailable" })
  // It holds what it uses, and nothing else.
  const open = yield* Deferred.make<void>(), using = yield* fork(newer.useAll(() => Deferred.await(open))), closing = yield* fork(closeNew)
  yield* closeOld
  expect(closing.pollUnsafe()).toBeUndefined()
  yield* Deferred.succeed(open, undefined)
  yield* Fiber.join(using)
  yield* Fiber.join(closing)
  expect(yield* ids(newer)).toEqual([])
}))

it.effect("BEH-BR-166: what is acquired stays until the scope closes, or is taken back from its fiber", () => Effect.gen(function* () {
  const registry = yield* ContributionRegistry.make<string>({ name: "registry", drainTimeout: "5 seconds" })
  const close = yield* added(registry.add("a", "value", {})), scope = yield* Scope.make()
  expect(yield* Scope.provide(registry.acquire("a"), scope)).toBe("value")
  const closing = yield* fork(close)
  expect(closing.pollUnsafe()).toBeUndefined()
  yield* Scope.close(scope, Exit.void)
  yield* Fiber.join(closing)
  const again = yield* added(registry.add("a", "value", {})), holder = yield* fork(Effect.scoped(Effect.andThen(registry.acquire("a"), Effect.never)))
  const ending = yield* fork(again)
  yield* pass("5 seconds")
  yield* Fiber.join(ending)
  expect(Exit.hasInterrupts(yield* Fiber.await(holder))).toBe(true)
}))

it.effect("BEH-BR-233, 235: what makes no sense is a defect that names the registry", () => Effect.gen(function* () {
  const dies = (call: Effect.Effect<unknown, unknown, Scope.Scope>, message: string) => Effect.gen(function* () { expect(failureOf(yield* Effect.exit(call))).toMatchObject({ message: containing(message) }) })
  const invalid = Contract.makeUnchecked(Order, { version: "3.0.0", methods: { place } })
  yield* dies(ContributionRegistry.make({ name: "r", contract: invalid }), "registry r: version 3.0.0 is not of the major")
  yield* dies(ContributionRegistry.make({ name: "r", contract: ordering, range: "^3" }), "registry r: ^3 is not of the major")
  yield* dies(ContributionRegistry.make({ name: "r", contract: ordering, range: "2" }), "registry r: \"2\" is not a range")
  yield* dies(ContributionRegistry.make({ name: "r", contract: ordering, withheld: [] }), "registry r: withheld")
  const plain = yield* ContributionRegistry.make<string>({ name: "p" }), registry = yield* ContributionRegistry.make({ name: "r", contract: ordering })
  const wider = { priority: 1, implements: ordering }
  yield* dies(plain.add("a", "x", wider), "registry p: it has no contract that a could implement")
  for (const more of [{ range: "^1" }, { withheld: [] }]) yield* dies(ContributionRegistry.make<string>({ name: "p", ...more }), "registry p: it has no contract")
  yield* dies(registry.within("^3"), "registry r: ^3")
  const at = (version: string, methods: ReadonlyArray<string> = ["place"]) => ({ implements: Contract.at(ordering, version, { methods: untyped<never>(methods) }) }), about = "registry r: what a implements: contract test/Order@2: "
  for (const [claim, problem] of [[at("2.3.0", []), "the methods at 2.3.0 are none"], [at("2.1.0", ["more"]), "the methods at 2.1.0 are none, or not all"], [at("2.4.0"), "version 2.4.0 is above 2.3.0"], [at("3.0.0"), "\"3.0.0\" is not a version of its major"], [has("2.3"), "\"2.3\" is not a version"], [{ implements: untyped<typeof ordering>(ordering.range("^2")) }, "a range stands in provides"]] as const)
    yield* dies(registry.add("a", shop("a"), claim), about + problem)
  expect((yield* registry.view).entries).toEqual([])
}))

// ---- one service over many
it.effect("BEH-BR-168: a call goes to the one chosen for it, and exchanging one restarts nobody", () => Effect.gen(function* () {
  const { registry, service } = yield* Broker.make(ContributionRegistry.pointOf(ordering), { unavailable: Effect.die }), { host } = yield* closable({ base: Bridger.base({ provides: [ordering], build: Layer.succeed(ordering, service) }) })
  const none = yield* Effect.exit(service.status("1")).pipe(Effect.map(failureOf))
  expect(none).toMatchObject({ _tag: "ContributionUnavailable", id: "test/Order@2" })
  let starts = 0
  yield* host.install(Plugin.fromLayer({ id: "till", requires: [ordering], provides: [] }, () => Layer.effectDiscard(Effect.sync(() => { starts++ }))))
  const close = yield* added(registry.add("a", shop("a"), { ...has("2.3.0"), priority: 2 }))
  expect(yield* service.place({ n: 1 })).toBe("a 1")
  yield* added(registry.add("b", { ...shop("b"), place: () => Effect.fail("sold out") }, { ...has("2.3.0"), priority: 1 }))
  expect([yield* service.status("1"), yield* errorOf(service.place({ n: 1 }))]).toEqual(["b has 1", "sold out"])
  yield* close
  yield* host.awaitIdle()
  expect(starts).toBe(1)
}))

it.effect("BEH-BR-168: a selector sees the view and the call; an id that is not there is none", () => Effect.gen(function* () {
  const byArgument = yield* Broker.make(ContributionRegistry.pointOf(ordering, { accepts: "^2.1" }), { unavailable: Effect.die, select: Broker.byKey(({ args: [order], method }) => method === "status" && typeof order === "string" ? order : undefined) })
  for (const name of ["a", "b"]) yield* added(byArgument.registry.add(name, shop(name), has("2.2.0")))
  expect([yield* byArgument.service.status("a"), yield* byArgument.service.status("b")]).toEqual(["a has a", "b has b"])
  expect(failureOf(yield* Effect.exit(byArgument.service.status("c")))).toMatchObject({ _tag: "ContributionUnavailable", id: "test/Order@2" })
  expect(failureOf(yield* Effect.exit(byArgument.service.place({ n: 1 })))).toMatchObject({ _tag: "ContributionUnavailable", id: "test/Order@2" })
}))

it.effect("BEH-BR-168: one that leaves between the choice and the call is replaced once; one that fails is not", () => Effect.gen(function* () {
  let leave: Effect.Effect<void> = Effect.void, choices = 0
  const { registry, service } = yield* Broker.make(ContributionRegistry.pointOf(ordering), { unavailable: Effect.die, select: ({ entries }) => { choices++; Effect.runFork(leave); return Broker.first({ entries, revision: 0 }, { method: "", args: [], realm: "" }) } })
  const close = yield* added(registry.add("a", shop("a"), has("2.3.0")))
  const closeB = yield* added(registry.add("b", { ...shop("b"), status: () => untyped<never>(Effect.fail(new ContributionUnavailable({ id: "its own" }))) }, has("2.3.0")))
  leave = close
  expect(yield* service.place({ n: 1 })).toBe("b 1")
  expect(choices).toBe(2)
  leave = Effect.void
  expect(yield* errorOf(service.status("1"))).toMatchObject({ id: "its own" })
  expect(choices).toBe(3)
  yield* added(registry.add("c", shop("c"), has("2.3.0")))
  leave = closeB
  // The first choice after that is of c.
  expect(yield* service.place({ n: 2 })).toBe("c 2")
}))

it.effect("BEH-BR-168: a call keeps its implementation until it is done, and a stream until it has ended", () => Effect.gen(function* () {
  interface TailShape { readonly tail: (from: number) => Stream.Stream<number>; readonly wait: (x: void) => Effect.Effect<string> }
  const Tail = Context.Service<TailShape, TailShape>("test/Tail@1"), open = yield* Deferred.make<void>(), seen: Array<number> = []
  const contract = Contract.make(Tail, { version: "1.0.0", methods: { tail: Contract.method({ payload: Schema.Number, success: Schema.Number, stream: true }), wait: Contract.method({ payload: Schema.Void, success: Schema.String }) } })
  const { registry, service } = yield* Broker.make(ContributionRegistry.pointOf(contract), { unavailable: Effect.die, drainTimeout: "5 seconds" })
  const impl: TailShape = { tail: (from) => Stream.concat(Stream.make(from, from + 1), Stream.fromEffect(Effect.as(Deferred.await(open), 9))), wait: () => Effect.as(Deferred.await(open), "done") }
  const close = yield* added(registry.add("a", impl, { implements: contract }))
  const reading = yield* fork(Stream.runForEach(service.tail(1), (n) => Effect.sync(() => { seen.push(n) }))), waiting = yield* fork(service.wait())
  const closing = yield* fork(close)
  yield* Fiber.interrupt(waiting)
  yield* settle
  expect([seen, closing.pollUnsafe()]).toEqual([[1, 2], undefined])
  expect(failureOf(yield* Effect.exit(Stream.runDrain(service.tail(1))))).toMatchObject({ _tag: "ContributionUnavailable" })
  yield* Deferred.succeed(open, undefined)
  yield* Fiber.join(reading)
  yield* Fiber.join(closing)
  expect(seen).toEqual([1, 2, 9])
  const odd = Contract.makeUnchecked(Context.Service<object, object>("test/Odd@1"), { version: "1.0.0", methods: { a: status, b: status, c: { ...status, stream: true } } })
  const broken = yield* Broker.make(ContributionRegistry.pointOf(odd), { unavailable: Effect.die }), of = (name: string): unknown => untyped<() => unknown>(Reflect.get(broken.service, name))()
  yield* added(broken.registry.add("x", { a: 1, b: () => 1, c: () => 1 }, { implements: odd }))
  for (const [name, message] of [["a", "broker test/Odd@1: a of the implementation is no function"], ["b", "returned no Effect"]] as const) expect(failureOf(yield* Effect.exit(untyped<Effect.Effect<unknown>>(of(name))))).toMatchObject({ message: containing(message) })
  expect(failureOf(yield* Effect.exit(Stream.runDrain(untyped<Stream.Stream<unknown>>(of("c")))))).toMatchObject({ message: containing("returned no Stream") })
}))

it.effect("BEH-BR-168: when nobody answers, a call fails as its owner says, and what an implementation answers stays its own", () => Effect.gen(function* () {
  class Down extends Schema.TaggedError<Down>()("Down", { why: Schema.String, method: Schema.String }) {}
  interface PayShape { readonly pay: (n: number) => Effect.Effect<string, Down>; readonly fees: (n: number) => Stream.Stream<number, Down> }
  const paying = Contract.make(Context.Service<PayShape>("test/Pay@1"), { version: "1.0.0", methods: { pay: Contract.method({ payload: Schema.Number, success: Schema.String, error: Down }), fees: Contract.method({ payload: Schema.Number, success: Schema.Number, error: Down, stream: true }) } })
  const { registry, service } = yield* Broker.make(ContributionRegistry.pointOf(paying), { drainTimeout: 1, unavailable: ({ _tag }, { method }) => Effect.fail(new Down({ why: _tag, method })) })
  expect(yield* errorOf(service.pay(1))).toEqual(new Down({ why: "ContributionUnavailable", method: "pay" }))
  expect(yield* errorOf(Stream.runDrain(service.fees(1)))).toEqual(new Down({ why: "ContributionUnavailable", method: "fees" }))
  const close = yield* added(registry.add("a", { pay: (n) => n > 5 ? Effect.fail(new Down({ why: "its own", method: "pay" })) : Effect.never, fees: () => Stream.empty }, { implements: paying }))
  expect(yield* errorOf(service.pay(9))).toEqual(new Down({ why: "its own", method: "pay" }))
  const paid = yield* fork(service.pay(1))
  yield* settle
  const closing = yield* fork(close)
  yield* pass("1 millis")
  expect(failureOf(yield* Fiber.join(paid))).toEqual(new Down({ why: "LeaseRevoked", method: "pay" }))
  yield* Fiber.join(closing)
}))

// ---- proposals
interface ReviewShape { readonly review: (order: { readonly n: number; readonly at: Date }) => Effect.Effect<ReadonlyArray<string>, Refusal> }
class Refusal extends Schema.TaggedError<Refusal>()("Refusal", { why: Schema.String }) {}
class Review extends Context.Service<Review, ReviewShape>()("test/Review@1") {}
const reviewing = Contract.proposal(Review, { version: "1.0.0", methods: { review: Contract.method({ payload: Schema.Struct({ n: Schema.Number, at: Schema.Date }), success: Schema.Array(Schema.String), error: Refusal }) } })
class Db extends Context.Service<Db, string>()("test/Db") {}
class Tx extends Context.Service<Tx, string>()("test/Tx@1") {}
const transactions = Contract.local(Tx, { version: "1.0.0", members: untyped<never>(["length"]) })
const order = { n: 1, at: new Date(5) }, yes = { implements: reviewing }
const says = (...lines: ReadonlyArray<string>): ReviewShape => ({ review: () => Effect.succeed(lines) })
const reviewers = ContributionRegistry.make({ name: "reviews", contract: reviewing, withheld: [Db], drainTimeout: "1 minute" })

it.effect("BEH-BR-235: whoever declares a way to write may not propose, nor may what it mounts", () => Effect.gen(function* () {
  const registry = yield* reviewers, { host } = yield* closable({ base: Bridger.base({ provides: [Db, transactions], build: Layer.merge(Layer.succeed(Db, "db"), Layer.succeed(Tx, "tx")) }) })
  const adding = (name: string) => Layer.effectDiscard(registry.add(name, says(name), yes))
  const proposer = (name: string, requires: Plugin.Keys, optional: Plugin.Keys = []): Plugin.Any => ({ ...Plugin.fromLayer({ id: name, requires: [], provides: [] }, () => adding(name)), requires, optional })
  for (const [name, requires, optional, barred] of [["db", [Db], [], "test/Db"], ["maybe", [], [Db], "test/Db"], ["tx", [transactions], [], "test/Tx@1"], ["range", [transactions.range("^1")], [], "test/Tx@1"], ["bare", [Tx], [], "test/Tx@1"]] as const) {
    yield* host.install(proposer(name, requires, optional), { onFailure: "report" })
    yield* host.awaitIdle()
    expect(yield* entry(host, name)).toMatchObject({ state: "failed", failure: { message: `plugin ${name} may not contribute reviews/${name}: whoever proposes must not declare ${barred}: put this in a plugin of its own, or have the contract say \`participants: "open"\`` } })
  }
  const parent = Plugin.fromLayer({ id: "parent", requires: [Db], provides: [] }, () => Layer.effectDiscard(Effect.flatMap(Plugin.Runtime, ({ install }) => install(proposer("kid", [])))))
  yield* host.install(parent)
  yield* host.install(proposer("fine", []))
  yield* host.awaitIdle()
  expect([(yield* entry(host, "parent/kid"))?.state, (yield* entry(host, "fine"))?.state]).toEqual(["failed", "active"])
  yield* registry.add("application", says("app"), yes)
  expect((yield* registry.view).entries.map((x) => x.id)).toEqual(["application", "fine"])
}))

it.effect("BEH-BR-236: everybody is asked with a copy, and the answers come in the order of the view", () => Effect.gen(function* () {
  const registry = yield* reviewers, got: Array<unknown> = [], outside: Array<unknown> = []
  const slow: ReviewShape = { review: (given) => Effect.gen(function* () {
    got.push(given)
    outside.push(yield* Effect.serviceOption(Db), (yield* CurrentActor).id, (yield* Annotation.current).get(Annotation.Deadline))
    yield* Effect.sleep("1 second")
    return ["slow"]
  }) }
  const answer = ["quick"]
  yield* registry.add("a", slow, { ...yes, priority: -1 })
  yield* registry.add("b", { review: (given) => Effect.sync(() => { got.push(given); return answer }) }, yes)
  const asking = yield* fork(Proposals.collect(registry, "review", order, { timeout: "2 seconds", required: ["a", "b"] }).pipe(Effect.provideService(Db, "open transaction"), Effect.provideService(CurrentActor, ann)))
  yield* pass("1 second")
  const exit = yield* Fiber.join(asking)
  expect(exit).toEqual(Exit.succeed({ failures: [], proposals: [{ id: "a", version: "1.0.0", value: ["slow"] }, { id: "b", version: "1.0.0", value: ["quick"] }] }))
  expect(got).toEqual([order, order])
  expect([got[0] === got[1], got[0] === order, Exit.isSuccess(exit) && exit.value.proposals[1]?.value === answer]).toEqual([false, false, false])
  expect(outside).toEqual([Option.none(), "bridger:unattributed", Option.none()])
}))

it.effect("BEH-BR-236: who does not answer is told with the reason alone, and then there is no proposal unless the caller wants it so", () => Effect.gen(function* () {
  const registry = yield* reviewers, shared = new SharedArrayBuffer(4)
  const bad: Readonly<Record<string, ReviewShape["review"] | undefined>> = {
    defect: () => Effect.die(new TypeError("secret")), failed: () => Effect.fail(new Refusal({ why: "secret" })), invalid: () => Effect.succeed(untyped<never>([1])), late: () => Effect.never,
    ends: () => Effect.interrupt, noEffect: () => untyped<never>(5), reads: () => Effect.succeed(new Proxy(["x"], { get: () => { throw new Error("secret") } })), shared: () => Effect.succeed(untyped<never>([shared])),
    throws: () => { throw new Error("secret") }, unsupported: undefined, needs: () => untyped<never>(Effect.map(Db, (x) => [x]))
  }
  for (const [name, review] of Object.entries(bad)) yield* registry.add(name, untyped<ReviewShape>({ review }), yes)
  yield* registry.add("good", says("fine"), yes)
  const collecting = yield* fork(Proposals.collect(registry, "review", order, { timeout: "1 second", required: ["missing", "good", "missing"], onFailure: "report" }))
  yield* pass("1 second")
  const exit = yield* Fiber.join(collecting)
  if (Exit.isFailure(exit)) throw new Error("it reports")
  expect(exit.value.proposals).toEqual([{ id: "good", version: "1.0.0", value: ["fine"] }])
  expect(Object.fromEntries(exit.value.failures.map(({ id, reason, tag }) => [id, tag === undefined ? reason : `${reason} ${tag}`]))).toEqual({
    missing: "absent", defect: "defect", ends: "defect", failed: "failed Refusal", invalid: "invalid", late: "timeout", noEffect: "defect", reads: "invalid", shared: "invalid", throws: "defect", unsupported: "unsupported", needs: "defect"
  })
  const refusing = yield* fork(Proposals.collect(registry, "review", order, { timeout: "1 second" }))
  yield* pass("1 second")
  const refused = failureOf(yield* Fiber.join(refusing))
  expect(refused).toMatchObject({ _tag: "ProposalsFailed", registry: "reviews", method: "review" })
  expect(JSON.stringify(refused)).not.toContain("secret")
}))

it.effect("BEH-BR-236: one that does not let go keeps the caller for a second and its own removal until it ends", () => Effect.gen(function* () {
  const registry = yield* reviewers, open = yield* Deferred.make<void>()
  const close = yield* added(registry.add("stuck", { review: () => Effect.uninterruptible(Effect.as(Deferred.await(open), [])) }, yes))
  const collecting = yield* fork(Proposals.collect(registry, "review", order, { timeout: "1 second" }))
  yield* pass("1999 millis")
  expect(collecting.pollUnsafe()).toBeUndefined()
  yield* pass("1 millis")
  expect(failureOf(yield* Fiber.join(collecting))).toMatchObject({ failures: [{ id: "stuck", reason: "timeout" }] })
  const interrupted = yield* Effect.forkChild(Proposals.collect(registry, "review", order, { timeout: "1 hour" }))
  yield* settle
  const ending = yield* fork(Fiber.interrupt(interrupted))
  yield* pass("1 second")
  expect(ending.pollUnsafe()).toBeDefined()
  const closing = yield* fork(close)
  expect(closing.pollUnsafe()).toBeUndefined()
  yield* Deferred.succeed(open, undefined)
  yield* Fiber.join(closing)
}))

it.effect("BEH-BR-236: one that leaves, or is exchanged, while it waits for its turn is not asked", () => Effect.gen(function* () {
  for (const again of [false, true]) {
    const registry = yield* reviewers, open = yield* Deferred.make<void>()
    yield* registry.add("a", { review: () => Effect.as(Deferred.await(open), ["a"]) }, yes)
    const close = yield* added(registry.add("b", says("old"), yes))
    const collecting = yield* fork(Proposals.collect(registry, "review", order, { timeout: "1 minute", concurrency: 1, onFailure: "report" }))
    yield* close
    if (again) yield* registry.add("b", says("new"), yes)
    yield* Deferred.succeed(open, undefined)
    expect(yield* Fiber.join(collecting)).toEqual(Exit.succeed({ proposals: [{ id: "a", version: "1.0.0", value: ["a"] }], failures: [{ id: "b", reason: "withdrawn" }] }))
  }
}))

it.effect("BEH-BR-236: what the caller does wrong is a defect that quotes nothing", () => Effect.gen(function* () {
  const registry = yield* reviewers, plain = yield* ContributionRegistry.make({ contract: ordering })
  const dies = (call: Effect.Effect<unknown, unknown>, message: string) => Effect.gen(function* () { expect(failureOf(yield* Effect.exit(call))).toMatchObject({ message }) })
  yield* dies(Proposals.collect(registry, "review", { n: untyped<never>("secret"), at: new Date(0) }, { timeout: "1 second" }), "proposals: the payload of review in registry reviews does not fit its schema")
  for (const timeout of [0, Infinity]) yield* dies(Proposals.collect(registry, "review", order, { timeout }), "proposals: timeout must be a positive finite duration")
  yield* dies(Proposals.collect(registry, "review", order, { timeout: 1, concurrency: 0 }), "proposals: concurrency must be a positive integer")
  yield* dies(Proposals.collect(plain, "status", "1", { timeout: 1 }), "proposals: registry test/Order/implementations@2 has no proposal contract with a method status")
  yield* dies(Proposals.collect(registry, untyped<never>("toString"), untyped<never>(order), { timeout: 1 }), "proposals: registry reviews has no proposal contract with a method toString")
  yield* registry.add("loop", { review: () => Effect.as(Effect.orDie(Proposals.collect(registry, "review", order, { timeout: "1 second" })), []) }, yes)
  expect(yield* errorOf(Proposals.collect(registry, "review", order, { timeout: "1 second" }))).toMatchObject({ failures: [{ id: "loop", reason: "defect" }] })
}))

it.effect("BEH-BR-236: what passes is data: nobody can change what another gets, and shared memory does not pass", () => Effect.gen(function* () {
  interface AnyShape { readonly ask: (x: unknown) => Effect.Effect<unknown> }
  const Any = Context.Service<AnyShape, AnyShape>("test/Any@1"), contract = Contract.proposal(Any, { version: "1.0.0", methods: { ask: Contract.method({ payload: Schema.Unknown, success: Schema.Unknown }) } })
  const registry = yield* ContributionRegistry.make({ contract }), memory = new SharedArrayBuffer(4)
  const ask = (name: string, answer: (x: unknown) => unknown) => registry.add(name, { ask: (x) => Effect.sync(() => answer(x)) }, { implements: contract })
  yield* ask("a", (x) => { if (Array.isArray(x)) x.push("a"); return x })
  yield* ask("b", (x) => x)
  for (const [name, value] of Object.entries({ shared: memory, view: new Uint8Array(memory), inMap: new Map([["x", { y: memory }]]), inSet: new Set([memory]), code: () => 1 })) yield* ask(`c ${name}`, () => value)
  const { failures, proposals } = yield* Proposals.collect(registry, "ask", ["given"], { timeout: "1 second", onFailure: "report" })
  expect(proposals.map(({ id, value }) => [id, value])).toEqual([["a", ["given", "a"]], ["b", ["given"]]])
  expect(failures.map(({ reason }) => reason)).toEqual(Array.from({ length: 5 }, () => "invalid"))
  expect(failureOf(yield* Effect.exit(Proposals.collect(registry, "ask", memory, { timeout: "1 second" })))).toMatchObject({ message: containing("does not fit its schema") })
}))

it.effect("BEH-BR-236: who is asked speaks for no plugin", () => Effect.gen(function* () {
  const { host } = yield* closable(), registry = yield* reviewers, other = yield* ContributionRegistry.make<string>({ name: "registry" }), seen: Array<unknown> = []
  yield* registry.add("a", { review: () => Effect.scoped(Effect.andThen(Effect.orDie(other.add("x", "x")), Effect.map(other.view, ({ entries }) => { seen.push(entries.map(({ owner }) => owner)); return [] }))) }, yes)
  yield* host.install(Plugin.fromLayer({ id: "asks", requires: [], provides: [] }, () => Layer.effectDiscard(Proposals.collect(registry, "review", order, { timeout: "1 second" }))))
  yield* host.awaitIdle()
  expect(seen).toEqual([[undefined]])
}))

it.effect("BEH-BR-236: who is asked keeps what the caller holds, and has the caller's deadline", () => Effect.gen(function* () {
  const { host } = yield* closable(), registry = yield* reviewers, seen: Array<unknown> = []
  yield* registry.add("a", { review: () => Effect.gen(function* () {
    seen.push(field(failureOf(yield* Effect.exit(host.plugin("db").remove())), "_tag"))
    return yield* Effect.never
  }) }, yes)
  yield* host.install(Plugin.fromLayer({ id: "db", requires: [], provides: [Db] }, () => Layer.succeed(Db, "db")))
  yield* host.awaitIdle()
  const asking = yield* fork(host.use(Db, () => Proposals.collect(registry, "review", order, { timeout: "20 seconds", onFailure: "report" })).pipe(Annotation.add(Annotation.Deadline, { at: 5000 })))
  yield* pass("5 seconds")
  expect(seen).toEqual(["WouldDeadlock"])
  expect(yield* Fiber.join(asking)).toEqual(Exit.succeed({ proposals: [], failures: [{ id: "a", reason: "timeout" }] }))
}))

it.effect("BEH-BR-236: whoever sleeps and declares something for the registry is started first; a veto counts also when its plugin does not run", () => Effect.gen(function* () {
  interface RuleShape { readonly judge: (n: number) => Effect.Effect<string> }
  const Rule = Context.Service<RuleShape>("test/Rule@1"), judge = Contract.method({ payload: Schema.Number, success: Schema.String })
  const judging = Contract.proposal(Rule, { version: "1.0.0", methods: { judge } }), rules = yield* ContributionRegistry.make({ name: "rules", contract: judging })
  const { host } = yield* closable()
  const rule = (name: string, role?: "veto", build: Effect.Effect<void, string> = Effect.void) => Plugin.lazy({
    manifest: { manifestVersion: 1, id: name, version: "1.0.0", provides: [], requires: [], contributions: [{ registry: "rules", id: name, ...(role && { role }) }] },
    load: Effect.succeed(Plugin.fromLayer({ id: name, requires: [], provides: [], meta: { version: "1.0.0" } }, () => Layer.effectDiscard(Effect.andThen(build, rules.add(name, { judge: (n) => Effect.succeed(`${name} ${n}`) }, { implements: judging })))))
  })
  const [acme, beta] = [yield* host.realms.open("acme", { isolate: [] }), yield* host.realms.open("beta", { isolate: [] })]
  yield* host.install(rule("limit", "veto"))
  yield* host.install(rule("hint"))
  yield* host.install(rule("plain"))
  yield* acme.install(rule("acme-only", "veto"))
  const collected = (realm: string) => Proposals.collect(rules.forRealm(realm), "judge", 1, { timeout: "1 second" }).pipe(Effect.provideService(HostLink.reference, Option.some(host.link)))
  const said = (...names: ReadonlyArray<string>) => ({ failures: [], proposals: names.map((id) => ({ id, version: "1.0.0", value: `${id} 1` })) })
  expect(yield* collected("beta")).toEqual(said("hint", "limit", "plain"))
  const there = yield* host.awaitIdle({ everyRealm: true })
  expect(Object.fromEntries(there.plugins.map((x) => [x.id, x.state]))).toEqual({ limit: "active", hint: "active", plain: "active", "acme-only": "dormant" })
  expect(yield* collected("acme")).toEqual(said("acme-only", "hint", "limit", "plain"))
  yield* host.plugin("hint").remove()
  yield* host.plugin("plain").remove()
  // Off or broken is not "allowed" either. The report leaves it to the caller, and removing the plugin ends it.
  yield* host.plugin("limit").disable()
  const reported = yield* Proposals.collect(rules.forRealm("beta"), "judge", 1, { timeout: "1 second", onFailure: "report", required: ["limit"] }).pipe(Effect.provideService(HostLink.reference, Option.some(host.link)))
  expect(reported).toEqual({ failures: [{ id: "limit", plugin: { id: "limit", realm: "default" }, reason: "absent" }], proposals: [] })
  yield* host.plugin("limit").remove()
  expect(yield* collected("beta")).toEqual({ failures: [], proposals: [] })
  yield* beta.install(rule("broken", "veto", Effect.fail("no disk")))
  yield* beta.wake({ _tag: "OnContribution", registry: "rules", id: "broken" })
  yield* host.awaitIdle({ everyRealm: true })
  expect(yield* errorOf(collected("beta"))).toMatchObject({ failures: [{ id: "broken", reason: "absent" }] })
}))

it.effect("BEH-BR-236: code that a host runs knows of its vetoes by itself", () => Effect.gen(function* () {
  const proposing = Contract.proposal(Order, { version: "2.3.0", methods: { place, status } }), registry = yield* ContributionRegistry.make({ name: "orders", contract: proposing }), { host } = yield* closable()
  yield* host.install(Plugin.lazy({ manifest: { manifestVersion: 1, id: "limit", version: "1.0.0", provides: [], requires: [], contributions: [{ registry: "orders", id: "limit", role: "veto" }] }, load: Effect.never }))
  const collect = Proposals.collect(registry, "status", "x", { timeout: "1 second" })
  const asking = yield* fork(errorOf(host.use(Bridger.Events, () => collect)))
  yield* pass("1 second")
  expect(yield* yield* Fiber.join(asking)).toMatchObject({ failures: [{ id: "limit", reason: "absent" }] })
  expect(yield* collect).toEqual({ failures: [], proposals: [] })
}))
