// Who asks for a change, why, and as part of what (references/core behaviour 22, BEH-BR-185 to 192).
import { expect } from "@effect/vitest"
import { Cause, Deferred, Effect, Exit, Fiber, Layer, Option, Scope, Stream, Tracer, type Context, Struct, Schema } from "effect"
import { TestClock } from "effect/testing"
import { Actor, Bridger, CurrentActor, CurrentCorrelation, IdGenerator, Plugin, type OperationContext, type OperationOptions } from "../src/index.js"
import { A, B, chain, closable, failureOf, holding, installed, logged, service, settle, ann, field, loaded, pass } from "./support.js"
import { it } from "./watched.js"

const by = (actor: Actor, reason?: string): OperationOptions => ({ context: { actor, ...(reason !== undefined && { reason }) } })
const correlate = (correlationId: string): { readonly context: OperationContext } => ({ context: { actor: ann, correlationId } })
type Call = (host: Bridger.Host, options?: OperationOptions) => Effect.Effect<unknown, { readonly _tag: string }>
/** Every call that changes something. None but `install`, `disable` and `shutdown` of an active "a" would; the rest are refused before that shows. */
const calls = {
  install: (host: Bridger.Host, options?: OperationOptions) => host.install(service("new", B, []), options),
  remove: (host: Bridger.Host, options?: OperationOptions) => host.plugin("a").remove(options),
  replace: (host: Bridger.Host, options?: OperationOptions) => host.plugin("a").replace(service("a", A, []), { configFrom: "source", ...options }),
  reconfigure: (host: Bridger.Host, options?: OperationOptions) => host.plugin("a").reconfigure({ configFrom: "source", ...options }),
  restart: (host: Bridger.Host, options?: OperationOptions) => host.plugin("a").restart(options),
  disable: (host: Bridger.Host, options?: OperationOptions) => host.plugin("a").disable(options),
  enable: (host: Bridger.Host, options?: OperationOptions) => host.plugin("a").enable(options),
  retry: (host: Bridger.Host, options?: OperationOptions) => host.plugin("a").retry(options),
  abort: (host: Bridger.Host, options?: OperationOptions) => host.plugin("a").abort(options),
  retryCleanup: (host: Bridger.Host, options?: OperationOptions) => host.plugin("a").retryCleanup(options),
  shutdown: (host: Bridger.Host, options?: OperationOptions) => host.shutdown(options)
}
const each = Struct.keys(calls).map((name): readonly [keyof typeof calls, Call] => [name, calls[name]])
const tagOf = (call: Effect.Effect<unknown, { readonly _tag: string }>) => Effect.map(Effect.exit(call), (exit) => field(failureOf(exit), "_tag"))

it.effect("INV-BR-025, BEH-BR-186, 189: a call without the actor or the reason the host requires is refused and changes nothing", () => Effect.gen(function* () {
  for (const [operation, call] of each) {
    const options = { attribution: { require: true, requireReason: [operation] } }
    const { host } = yield* operation === "install" ? closable(options) : Effect.provideService(installed([service("a", A, [])], options), CurrentActor, ann)
    const before = yield* host.snapshot
    for (const actor of [Actor.unattributed, Actor.system, { id: "bridger:me", kind: "user" } as const, { id: " ", kind: "user" } as const])
      expect(yield* Effect.flip(call(host, by(actor, "because"))), `${operation} by ${actor.id}`).toMatchObject({ _tag: "Unattributed", operation })
    expect(yield* Effect.flip(call(host))).toMatchObject({ _tag: "Unattributed", operation })
    for (const reason of [undefined, "", " \n"]) expect(yield* Effect.flip(call(host, by(ann, reason)))).toMatchObject({ _tag: "ReasonRequired", operation })
    expect(yield* host.snapshot).toBe(before)
    expect(["Unattributed", "ReasonRequired"]).not.toContain(yield* tagOf(call(host, by(ann, "because"))))
  }
}))

it.effect("BEH-BR-189: without a policy only an actor that cannot be recorded honestly is refused", () => Effect.gen(function* () {
  for (const [operation, call] of each) {
    const { host } = yield* installed([service("a", A, [])])
    for (const actor of [Actor.system, { id: "bridger:me", kind: "user" } as const, { id: "", kind: "user" } as const])
      expect(yield* Effect.flip(call(host, by(actor)))).toMatchObject({ _tag: "Unattributed", operation })
    expect(yield* tagOf(call(host, by(Actor.unattributed)))).not.toBe("Unattributed")
  }
}))

it.effect("BEH-BR-187: a context counts as a whole instead of the current actor, which a handle's operations read too", () => Effect.gen(function* () {
  const { host } = yield* closable({ attribution: { require: true } })
  const handle = yield* Effect.provideService(host.install(service("a", A, [])), CurrentActor, ann)
  yield* Effect.provideService(host.awaitIdle(), CurrentActor, ann)
  expect(yield* Effect.flip(Effect.provideService(handle.restart(by(Actor.unattributed)), CurrentActor, ann))).toMatchObject({ _tag: "Unattributed", operation: "restart" })
  expect(yield* Effect.flip(handle.remove())).toMatchObject({ _tag: "Unattributed", operation: "remove" })
  yield* handle.restart(by(ann))
  yield* handle.remove(by(ann))
}))

it.effect("BEH-BR-188: a closed host says so first, and attribution comes before the plugin is looked up", () => Effect.gen(function* () {
  const { close, host } = yield* closable({ attribution: { require: true } })
  expect(yield* Effect.flip(host.plugin("nobody").remove())).toMatchObject({ _tag: "Unattributed" })
  expect(yield* Effect.flip(host.plugin("nobody").remove(by(ann)))).toMatchObject({ _tag: "UnknownPlugin" })
  yield* close
  expect(yield* Effect.flip(host.plugin("nobody").remove())).toMatchObject({ _tag: "HostClosed" })
}))

it.effect("BEH-BR-108, 110, 189: the end of the scope needs nobody's name; a shutdown does, also one that would join, until there is a report", () => Effect.gen(function* () {
  const options = { attribution: { require: true, requireReason: ["shutdown"] } } as const, log: Array<string> = []
  const one = yield* closable(options)
  yield* one.host.install(service("a", A, [], log), by(ann))
  yield* one.host.awaitIdle()
  yield* one.close
  expect(log).toEqual(["a closed"])
  const { host } = yield* closable(options)
  yield* host.install(service("a", A, []), by(ann))
  yield* host.awaitIdle()
  yield* holding(host, A, yield* Deferred.make<void>())
  yield* settle
  const closing = yield* Effect.forkChild(host.shutdown({ timeout: "1 second", ...by(ann, "maintenance") }))
  yield* settle
  expect(yield* Effect.flip(host.shutdown(by(ann)))).toMatchObject({ _tag: "ReasonRequired" })
  yield* TestClock.adjust("1 second")
  const report = yield* Fiber.join(closing)
  expect(yield* host.shutdown()).toBe(report)
}))

it.effect("BEH-BR-011: a policy that names no operation is refused at construction", () => Effect.gen(function* () {
  // @ts-expect-error no operation has that name
  const exit = yield* Effect.exit(closable({ attribution: { requireReason: ["remove", "instal"] } }))
  expect(String(failureOf(exit))).toContain(`BridgerOptions.attribution.requireReason names "instal"`)
}))

/** What the code of a plugin finds: who, and as part of what. */
const probe = (seen: Array<string>, where: string) => Effect.gen(function* () {
  const { id } = yield* CurrentActor
  seen.push(`${where}: ${id === Actor.unattributed.id ? "nobody" : id}, ${Option.getOrElse(yield* CurrentCorrelation.get, () => "nothing")}`)
})

it.effect("BEH-BR-187: a plugin never sees who acted; its build and its cleanup see what they are part of, and what goes on afterwards is part of nothing", () => Effect.gen(function* () {
  const seen: Array<string> = [], late = yield* Deferred.make<void>()
  const watched = <I>(name: string, key: Context.Key<I, string>, requires: Plugin.Keys): Plugin.Any => Plugin.fromLayer({ id: name, requires, provides: [key] }, () => Layer.effect(key, Effect.gen(function* () {
    yield* probe(seen, `${name} builds`)
    yield* Effect.addFinalizer(() => probe(seen, `${name} closes`))
    return name
  })))
  const a: Plugin.Any = Plugin.fromLayer({ id: "a", requires: [], provides: [A] }, () => Layer.effect(A, Effect.gen(function* () {
    yield* probe(seen, "a builds")
    yield* Effect.addFinalizer(() => probe(seen, "a closes"))
    yield* (yield* Plugin.Runtime).checkHealth(probe(seen, "a is checked"), { every: "1 second", timeout: "1 second", failureThreshold: 1 })
    yield* (yield* Plugin.Runtime).background("sync", probe(seen, "a works"))
    yield* Effect.forkScoped(Effect.andThen(Deferred.await(late), probe(seen, "a goes on")))
    return "a"
  })))
  const { host } = yield* closable()
  const next = () => Effect.andThen(settle, Effect.sync(() => seen.splice(0)))
  yield* Effect.provideService(CurrentCorrelation.with("request-0")(host.install(watched("b", B, [A]))), CurrentActor, ann)
  expect(yield* next()).toEqual([])
  yield* host.install(a, correlate("request-1"))
  expect(yield* next()).toEqual(["a builds: nobody, request-1", "a works: nobody, nothing", "b builds: nobody, request-1"])
  yield* Deferred.succeed(late, undefined)
  yield* TestClock.adjust("1 second")
  expect(yield* next()).toEqual(["a goes on: nobody, nothing", "a is checked: nobody, nothing"])
  yield* CurrentCorrelation.with("request-2")(host.plugin("a").restart())
  expect(yield* next()).toEqual(["b closes: nobody, request-2", "a closes: nobody, request-2", "a builds: nobody, request-2", "a goes on: nobody, nothing", "a works: nobody, nothing", "b builds: nobody, request-2"])
  yield* Effect.provideService(CurrentCorrelation.with("request-3")(host.use(A, () => probe(seen, "a caller"))), CurrentActor, ann)
  expect(yield* next()).toEqual(["a caller: u-1, request-3"])
  yield* host.shutdown(correlate("request-4"))
  expect(yield* next()).toEqual(["b closes: nobody, request-4", "a closes: nobody, request-4"])
}))

it.effect("BEH-BR-187, 199: a child that goes with its scope closes as part of its mount, whoever closes that; one that is unmounted, as part of the request", () => Effect.gen(function* () {
  const seen: Array<string> = []
  let runtime!: Plugin.RuntimeShape
  const { host } = yield* closable()
  yield* host.install(loaded({ id: "app", build: Layer.effectDiscard(Effect.map(Plugin.Runtime, (x) => { runtime = x })) }), correlate("mount"))
  yield* host.awaitIdle()
  const kid = loaded({ id: "kid", build: Layer.effectDiscard(Effect.addFinalizer(() => probe(seen, "closes"))) })
  for (const by of ["scope", "unmount"] as const) {
    const scope = yield* Scope.make(), handle = yield* Scope.provide(runtime.mount(kid), scope)
    yield* handle.requireActive()
    yield* CurrentCorrelation.with("closer")(by === "scope" ? Scope.close(scope, Exit.void) : handle.unmount({ context: { actor: ann, correlationId: "request" } }))
    expect(seen.splice(0)).toEqual([`closes: nobody, ${by === "scope" ? "mount" : "request"}`])
  }
}))

it.effect("BEH-BR-187: also a failed build, a discarded one, and a cleanup that is tried again", () => Effect.gen(function* () {
  const seen: Array<string> = [], gate = yield* Deferred.make<void>()
  let tries = 0
  const plugin = (end: Effect.Effect<void, string>) => Plugin.fromLayer({ id: "a", requires: [], provides: [] }, () => Layer.effectDiscard(Effect.gen(function* () {
    yield* Effect.addFinalizer(() => Effect.andThen(probe(seen, "closes"), Effect.suspend(() => ++tries === 3 ? Effect.die("busy") : Effect.void)))
    yield* end
  })))
  const { host } = yield* closable()
  yield* host.install(plugin(Effect.fail("no")), { ...correlate("one"), onFailure: "report" })
  yield* host.awaitIdle()
  yield* host.plugin("a").replace(plugin(Deferred.await(gate)), { configFrom: "source", ...correlate("two"), onFailure: "report" })
  yield* settle
  const removing = yield* Effect.forkChild(Effect.exit(host.plugin("a").disable(correlate("three"))))
  yield* settle
  yield* Deferred.succeed(gate, undefined)
  yield* Fiber.join(removing)
  yield* host.plugin("a").enable({ ...correlate("four"), onFailure: "report" })
  yield* host.awaitIdle()
  yield* Effect.exit(host.plugin("a").disable(correlate("five")))
  yield* host.plugin("a").retryCleanup(correlate("six"))
  yield* host.install(loaded({ id: "b", provides: [A], build: Layer.effectDiscard(Effect.addFinalizer(() => probe(seen, "closes"))) }), { ...correlate("seven"), onFailure: "report" })
  yield* host.awaitIdle()
  expect((yield* host.plugin("b").inspect).state).toBe("failed")
  expect(seen).toEqual(["one", "three", "five", "six", "seven"].map((x) => `closes: nobody, ${x}`))
}))

it.effect("BEH-BR-187: also what still runs of a build that took too long, and is told to end", () => Effect.gen(function* () {
  const seen: Array<string> = []
  const { host } = yield* closable({ timeouts: { build: "1 second" } })
  // Part of the change that wants it gone, if there is one.
  for (const [ask, expected] of [[Effect.void, "early"], [host.plugin("a").disable(correlate("late")), "late"]] as const) {
    yield* host.install(loaded({ id: "a", build: Layer.effectDiscard(Effect.never.pipe(Effect.onInterrupt(() => probe(seen, "ends")))) }), { ...correlate("early"), onFailure: "report" })
    yield* settle
    yield* Effect.forkChild(ask)
    yield* pass("1 second")
    expect(seen.splice(0)).toEqual([`ends: nobody, ${expected}`])
    yield* host.plugin("a").remove()
  }
}))

it.effect("BEH-BR-187: what follows a build whose plugin has to go is part of the change that wants it gone", () => Effect.gen(function* () {
  for (const fails of [false, true]) for (const [change, expected, requires = [A]] of [
    [(host: Bridger.Host) => host.plugin("a").restart(correlate("late")), ["a closes: nobody, late", "a builds: nobody, late"]],
    [(host: Bridger.Host) => host.plugin("p").remove(correlate("late")), ["a closes: nobody, late"]],
    [(host: Bridger.Host) => host.shutdown(correlate("late")), ["a closes: nobody, late"]],
    [(host: Bridger.Host) => host.shutdown(correlate("late")), ["a closes: nobody, late"], []]
  ] as const) {
    const seen: Array<string> = [], gate = yield* Deferred.make<void>()
    const { host } = yield* installed([service("p", A, [])])
    // Registers its finalizer in the activation's scope, which Effect does not close when the build fails.
    const a = loaded({ id: "a", requires, provides: fails ? [B] : [], build: Layer.effectDiscard(Effect.gen(function* () {
      yield* probe(seen, "a builds")
      yield* Effect.addFinalizer(() => probe(seen, "a closes"))
      yield* Deferred.await(gate)
    })) })
    yield* host.install(a, { ...correlate("early"), onFailure: "report" })
    yield* settle
    const changing = yield* Effect.forkChild(Effect.exit(change(host)))
    yield* settle
    yield* Deferred.succeed(gate, undefined)
    yield* Fiber.join(changing)
    yield* settle
    expect(seen.slice(0, 1 + expected.length)).toEqual(["a builds: nobody, early", ...expected])
  }
}))

it.effect("BEH-BR-187: a build that had to wait for its turn belongs to its own request, not to the one that made room", () => {
  const spans: Array<Tracer.Span> = []
  return Effect.gen(function* () {
    const seen: Array<string> = [], gate = yield* Deferred.make<void>(), { host } = yield* closable({ limits: { concurrency: 1 } })
    const slow = (name: string) => Plugin.fromLayer({ id: name, requires: [], provides: [] }, () => Layer.effectDiscard(Effect.andThen(probe(seen, name), Deferred.await(gate))))
    yield* Effect.withSpan(host.install(slow("a"), { ...correlate("first"), onFailure: "report" }), "first")
    yield* Effect.withSpan(host.install(slow("b"), { ...correlate("second"), onFailure: "report" }), "second")
    yield* settle
    expect(seen).toEqual(["a: nobody, first"])
    yield* Deferred.succeed(gate, undefined)
    yield* host.awaitIdle()
    expect(seen).toEqual(["a: nobody, first", "b: nobody, second"])
    expect(spans.filter((s) => s.name === "bridger.plugin.build").map((s) => Option.map(s.parent, (p) => p._tag === "Span" ? p.name : ""))).toEqual([Option.some("first"), Option.some("second")])
  }).pipe(Effect.provideService(Tracer.Tracer, Tracer.make({ span: (options) => { const span = new Tracer.NativeSpan(options); spans.push(span); return span } })))
})

it.effect("BEH-BR-187: a runtime failure is part of the request that found out, and like the end of the scope of something new without one", () => Effect.gen(function* () {
  const seen: Array<string> = []
  let made = 0
  const { close, host } = yield* closable().pipe(Effect.provideService(IdGenerator, { next: Effect.sync(() => `id-${++made}`) }))
  let runtime!: Plugin.RuntimeShape
  yield* host.install(Plugin.fromLayer({ id: "a", requires: [], provides: [] }, () => Layer.effectDiscard(Effect.gen(function* () {
    runtime = yield* Plugin.Runtime
    yield* Effect.addFinalizer(() => probe(seen, "closes"))
    // Effect hands this one no context: it runs in that of the close.
    yield* Scope.addFinalizer(yield* Effect.scope, probe(seen, "by hand"))
    // Begun while the build goes on, which it is not part of.
    yield* runtime.background("sync", probe(seen, "works"))
    yield* settle
  }))), correlate("one"))
  yield* host.awaitIdle()
  yield* CurrentCorrelation.with("request")(runtime.reportFailure(Cause.fail("lost")))
  yield* settle
  yield* host.plugin("a").retry(correlate("two"))
  yield* host.awaitIdle()
  yield* runtime.reportFailure(Cause.fail("lost"))
  yield* settle
  yield* host.plugin("a").retry(correlate("three"))
  yield* host.awaitIdle()
  yield* close
  expect(seen.filter((x) => x.startsWith("closes"))).toEqual(["closes: nobody, request", "closes: nobody, id-2", "closes: nobody, id-3"])
  expect(seen.filter((x) => x.startsWith("by hand"))).toEqual(["by hand: nobody, request", "by hand: nobody, id-2", "by hand: nobody, id-3"])
  expect(seen.filter((x) => x.startsWith("works"))).toEqual(Array(3).fill("works: nobody, nothing"))
}))

it.effect("BEH-BR-185, 187: every call has a correlation: the one given, the current one, or a new one", () => Effect.gen(function* () {
  let made = 0
  const { host } = yield* closable().pipe(Effect.provideService(IdGenerator, { next: Effect.sync(() => `id-${++made}`) }))
  const seen: Array<string> = []
  const own = (name: string) => Plugin.fromLayer({ id: name, requires: [], provides: [] }, () => Layer.effectDiscard(probe(seen, name)))
  const install = (name: string, correlationId?: string) => host.install(own(name), correlationId === undefined ? {} : correlate(correlationId))
  yield* CurrentCorrelation.with("current")(Effect.all([install("a", "given"), install("b"), install("c", "")]))
  yield* install("d")
  yield* CurrentCorrelation.with("current")(CurrentCorrelation.with("")(install("e")))
  yield* install("f", "a\uD800b \u{1F600}")
  yield* host.awaitIdle()
  expect(seen.map((x) => x.split(", ")[1])).toEqual(["given", "current", "current", "id-2", "id-3", "a\uFFFDb \u{1F600}"])
}))

it.effect("BEH-BR-191: a plugin that changes the host answers for it itself, as part of the request that built it", () => Effect.gen(function* () {
  const seen: Array<string> = [], refused: Array<unknown> = [], { host } = yield* closable({ attribution: { require: true } })
  const child = Plugin.fromLayer({ id: "child", requires: [], provides: [] }, () => Layer.effectDiscard(probe(seen, "child")))
  yield* host.install(Plugin.fromLayer({ id: "a", requires: [Bridger.Host], provides: [] }, () => Layer.effectDiscard(Effect.gen(function* () {
    const inner = yield* Bridger.Host
    refused.push(yield* Effect.flip(inner.install(child)))
    yield* Effect.orDie(inner.install(child, by({ id: "a", kind: "service" })))
  }))), correlate("request"))
  yield* host.awaitIdle()
  expect(refused).toMatchObject([{ _tag: "Unattributed", operation: "install" }])
  expect(seen).toEqual(["child: nobody, request"])
}))

it.effect("BEH-BR-118, 192: only an inspection shows the correlation of what is under way; no event, snapshot, log or error shows any of it", () => {
  const { layer, lines } = logged()
  return Effect.gen(function* () {
    const { host } = yield* installed(chain()), context = { actor: { id: "secret-actor", kind: "user", display: "secret-name" }, reason: "secret-reason", correlationId: "secret-id" } as const
    yield* holding(host, A, yield* Deferred.make<void>())
    yield* settle
    const failed = yield* Effect.forkChild(Effect.flip(host.plugin("a").restart({ drain: "1 second", context })))
    yield* settle
    expect((yield* host.plugin("a").inspect).pending).toEqual({ operation: "restart", cold: false, correlationId: "secret-id" })
    const during = yield* host.snapshot
    yield* TestClock.adjust("1 second")
    const error = yield* Fiber.join(failed)
    yield* Effect.exit(host.install(service("x", B, [], [], Effect.die("busy")), { context }))
    const report = yield* host.shutdown({ timeout: "1 second", context }).pipe(Effect.forkChild)
    yield* settle
    yield* TestClock.adjust("1 second")
    expect(JSON.stringify([during, error, yield* Fiber.join(report), yield* Stream.runCollect(host.events), lines])).not.toContain("secret")
  }).pipe(Effect.provide(layer))
})

it("BEH-BR-337: an actor that is narrowed is a service that tells for whom it works", () => {
  const ada: Actor = { id: "u-1", kind: "user", display: "Ada" }, task = Actor.narrow(ada, "task-7", "Research"), step = Actor.narrow(task, "step-1")
  expect([task, step]).toEqual([{ id: "u-1/task-7", kind: "service", display: "Research" }, { id: "u-1/task-7/step-1", kind: "service" }])
  expect("display" in step).toBe(false)
  for (const actor of [ada, task, step]) expect(Actor.isWithin(actor, ada)).toBe(true)
  // Neither the other way round, nor for an id that only begins like it.
  for (const [actor, ancestor] of [[ada, task], [{ ...ada, id: "u-10" }, ada], [Actor.narrow({ ...ada, id: "u-10" }, "task-7"), ada], [Actor.narrow(ada, "task-70"), task]] as const) expect(Actor.isWithin(actor, ancestor)).toBe(false)
})

it("BEH-BR-337: a segment that would hide where it begins, and an actor of the host's own, are not narrowed", () => {
  for (const segment of ["", "a/b", "/"]) expect(() => Actor.narrow(ann, segment)).toThrow(/^Actor\.narrow: the segment ".*" is empty or contains "\/"$/)
  for (const actor of [Actor.system, Actor.unattributed]) expect(() => Actor.narrow(actor, "x")).toThrow(`Actor.narrow: ${actor.id} is no actor of the application`)
})

it("BEH-BR-185: an application can store an actor, and read it back", () => {
  const stored = Schema.fromJsonString(Schema.Struct({ approvedBy: Actor })), agent = Actor.narrow(ann, "task-7")
  expect(Schema.decodeUnknownSync(stored)(Schema.encodeSync(stored)({ approvedBy: agent }))).toEqual({ approvedBy: agent })
  expect(() => Schema.decodeUnknownSync(Actor)({ id: "u-1", kind: "robot" })).toThrow("kind")
})
