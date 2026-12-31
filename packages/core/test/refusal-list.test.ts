// A definition whose digest is refused does not start, whatever would start it (references/core BEH-BR-267; INV-BR-050, INV-BR-037).
import { describe, expect } from "@effect/vitest"
import { Context, Deferred, Effect, Exit, Fiber, Layer, Option, Schedule, Schema } from "effect"
import { Bridger, Event, InvalidDefinition, type OperationRequest, Plugin } from "../src/index.js"
import { TestHost } from "../src/testing/TestHost.js"
import { A, B, C, audit, brief, by, digested, entry, errorOf, fork, gate, holding, id, installed, logged, next, pass, recorder, service, settle, states, the, told, untyped } from "./support.js"
import { it } from "./watched.js"

const given = (plugin: Plugin.Any, digest: string): Plugin.Any => ({ ...plugin, meta: { version: "1.0.0", digest } })
const REASON = "refused-digest: revoked"
/** A host whose list refuses the digests in `bad`, with a trail and a gate that allows all. */
const guarded = (plugins: ReadonlyArray<Plugin.Any>, options?: Bridger.BridgerOptions) => Effect.gen(function* () {
  const bad = new Set<string>(), { asked, guarded } = gate(), { records, wired } = audit(), { layer: logger, lines } = logged(), logs = yield* Layer.build(logger)
  const { layer, subjects } = yield* TestHost.scriptedRefusalList(({ digest }) => bad.has(digest) ? Option.some("revoked") : Option.none())
  const { close, host } = yield* installed(plugins, options).pipe(Effect.provideContext(Context.merge(yield* Layer.build(layer), logs)), guarded, wired)
  yield* settle
  records.length = 0
  asked.length = 0
  return { asked, bad, close, host, lines, logs, records, subjects }
})
const isRefused = { state: "disabled", reason: "refused-digest" }
const rejected = (operation: OperationRequest["operation"], name = "a") => ({ _tag: "OperationRejected", operation, target: id(name), refusal: { by: "refusal-list", reason: REASON } })

describe("BEH-BR-267: what a call would start", () => {
  it.effect("is refused before the gate is asked: one record, and nothing has changed", () => Effect.gen(function* () {
    const { asked, bad, host, lines, logs, records } = yield* guarded([{ ...given(service("a", A, []), "one"), config: Schema.Struct({ x: Schema.optionalKey(Schema.Number) }) }], { config: () => Effect.succeed({}) }), before = yield* host.snapshot
    bad.add("one").add("two")
    const calls = { install: host.install(given(service("b", B, []), "two"), by("c", "why")), replace: host.plugin("a").replace(given(service("a", A, []), "two"), { configFrom: "source", ...by("c") }), restart: host.plugin("a").restart(by("c")), reconfigure: host.plugin("a").reconfigure({ config: { x: 1 }, ...by("c") }) }
    for (const operation of ["install", "replace", "restart", "reconfigure"] as const) {
      expect(yield* errorOf(Effect.provideContext<unknown, unknown, never, never>(calls[operation], logs))).toMatchObject(rejected(operation, operation === "install" ? "b" : "a"))
      expect(yield* next(records)).toMatchObject([{ operation, phase: "rejected", correlationId: "c", error: { _tag: "OperationRejected", message: REASON, refusedBy: "refusal-list" } }])
    }
    expect([asked, yield* host.snapshot]).toEqual([[], before])
    expect(lines).toEqual(["b", "a", "a", "a"].map((name, i) => `Warn Bridger: the refusal list keeps plugin ${name} from starting, digest ${i < 2 ? "two" : "one"}: revoked`))
  }))

  it.effect("is asked about as it would be started; what starts nothing is not, nor is what has no digest", () => Effect.gen(function* () {
    const a = service("a", A, []), { asked, host, subjects } = yield* guarded([given(a, "one"), service("plain", B, [])])
    /** Whether it succeeded, and the digests that the list was asked about for it. */
    const of = (call: Effect.Effect<unknown, unknown>) => Effect.gen(function* () {
      const before = (yield* subjects).length, exit = yield* Effect.exit(call)
      yield* host.awaitIdle()
      return [Exit.isSuccess(exit), ...(yield* subjects).slice(before).map(({ digest }) => digest)]
    })
    expect(yield* subjects).toEqual([{ id: "a", realm: "default", version: "1.0.0", digest: "one" }, { id: "a", realm: "default", version: "1.0.0", digest: "one" }])
    expect(yield* of(host.plugin("a").retry())).toEqual([true])
    expect(yield* of(host.plugin("a").enable())).toEqual([true])
    // Before the gate, and when it starts.
    expect(yield* of(host.plugin("a").restart())).toEqual([true, "one", "one"])
    expect(yield* of(host.plugin("a").disable())).toEqual([true])
    expect(yield* of(host.plugin("a").restart())).toEqual([false])
    expect(yield* of(host.plugin("a").reconfigure({ configFrom: "source" }))).toEqual([true])
    expect(yield* of(host.plugin("a").replace(given(a, "two"), { configFrom: "source" }))).toEqual([true])
    expect(yield* of(host.plugin("a").enable())).toEqual([true, "two", "two"])
    expect(yield* of(host.install(given(service("off", A, []), "off"), { disabled: true }))).toEqual([true])
    expect(yield* of(host.plugin("plain").restart())).toEqual([true])
    expect(yield* of(host.plugin("a").remove())).toEqual([true])
    expect(asked.map(({ operation }) => operation)).toEqual(["retry", "enable", "restart", "disable", "restart", "reconfigure", "replace", "enable", "install", "restart", "remove"])
  }))

  it.effect("is not what a run takes over while it goes on", () => Effect.gen(function* () {
    const a = Plugin.fromLayer({ id: "a", requires: [], provides: [A], config: Schema.Struct({ level: Schema.Number, port: Schema.Number }), volatile: ["level"] }, () => Layer.succeed(A, "a"))
    const { bad, host } = yield* guarded([given(a, "one")], { config: () => Effect.succeed({ level: 1, port: 1 }) })
    bad.add("one")
    yield* host.plugin("a").reconfigure({ config: { level: 2, port: 1 } })
    expect(yield* errorOf(host.plugin("a").reconfigure({ config: { level: 2, port: 2 } }))).toMatchObject(rejected("reconfigure"))
    expect(yield* entry(host, "a")).toMatchObject({ state: "active" })
  }))

  it.effect("that waits for a stop of the host is asked about before it waits", () => Effect.gen(function* () {
    const { bad, host } = yield* guarded([service("a", A, []), given(service("b", B, [A]), "b")]), open = yield* Deferred.make<void>()
    yield* holding(host, B, open)
    yield* fork(host.plugin("a").disable())
    expect(yield* entry(host, "b")).toMatchObject({ state: "stopping", reason: "dependency-loss" })
    bad.add("b")
    expect(yield* errorOf(host.plugin("b").restart())).toMatchObject(rejected("restart", "b"))
    yield* Deferred.succeed(open, undefined)
    yield* host.awaitIdle()
    // It lacks what it requires, so nothing has tried to start it.
    expect(yield* entry(host, "b")).toMatchObject({ state: "waiting" })
  }))

  it.effect("and is refused only after that was asked: the call has succeeded, and the plugin is off", () => Effect.gen(function* () {
    const { layer } = yield* TestHost.scriptedRefusalList((_, i) => i === 0 ? Option.none() : Option.some("revoked")), { records, wired } = audit()
    const { host } = yield* installed([]).pipe(Effect.provideContext(yield* Layer.build(layer)), wired), heard = yield* recorder(host), log: Array<string> = []
    yield* host.install(given(service("a", A, [], log), "one"), { ...by("c"), onFailure: "report" })
    expect(yield* entry(host, "a")).toMatchObject(isRefused)
    const [requested, refused, completed, ...more] = yield* next(records)
    expect([requested, completed, more]).toMatchObject([{ operation: "install", phase: "requested" }, { operation: "install", phase: "completed", after: { state: "disabled" } }, []])
    expect(refused).toMatchObject({ actor: { id: "bridger:system", kind: "system" }, operation: "start-refused", phase: "system", target: id("a"), causationId: requested?.recordId, correlationId: "c", after: { state: "disabled", digest: "one" }, error: { _tag: "DigestRefused", message: "digest refused: revoked" } })
    expect([refused?.before, refused?.reason, log]).toEqual([undefined, undefined, []])
    expect(yield* next(heard)).toMatchObject([{ type: "plugin-installed", state: "disabled" }])
  }))
})

describe("BEH-BR-267: what the host starts itself", () => {
  it.effect("a plugin whose provider returns stays off, and so do those that need it", () => Effect.gen(function* () {
    const log: Array<string> = [], { bad, host, records } = yield* guarded([service("a", A, []), given(service("b", B, [A], log), "b"), service("c", C, [B])])
    yield* host.plugin("a").disable()
    yield* next(records)
    log.length = 0
    bad.add("b")
    yield* host.plugin("a").enable(by("c"))
    yield* host.awaitIdle()
    expect(states(yield* host.snapshot)).toEqual({ a: "active", b: "disabled", c: "waiting" })
    const all = yield* next(records), start = the(all.find(({ operation }) => operation === "system-start")), refused = the(all.find(({ operation }) => operation === "start-refused"))
    expect(all.map(told)).toEqual(["enable a requested", "enable a completed", "system-start a >active", "start-refused b >disabled DigestRefused"])
    expect([refused.before?.state, refused.causationId, refused.correlationId]).toEqual(["waiting", start.causationId, "c"])
    expect(log).toEqual([])
  }))

  it.effect("a dormant plugin that is woken is turned off instead, also when it would only have waited", () => Effect.gen(function* () {
    let loads = 0
    const PING = Event.emit<number>("t/ping"), code = given(service("lazy", B, [A]), "lazy"), lazy = Plugin.lazy({
      manifest: { manifestVersion: 1, id: "lazy", version: "1.0.0", provides: [{ serviceId: "test/B" }], requires: [{ serviceId: "test/A" }], contributions: [{ registry: "menu", id: "x" }], activation: [{ _tag: "OnEvent", eventId: "t/ping" }] }, digest: "lazy", load: Effect.sync(() => { loads++; return code })
    })
    const { bad, host, records } = yield* guarded([]), heard = yield* recorder(host), wake = host.wake({ _tag: "OnEvent", eventId: "t/ping" }, { context: { correlationId: "w" } })
    yield* host.install(lazy)
    bad.add("lazy")
    yield* next(heard)
    yield* next(records)
    // It would only have waited: nothing provides `A`.
    expect(yield* wake).toEqual({ triggered: [] })
    expect(yield* entry(host, "lazy")).toMatchObject(isRefused)
    expect(yield* next(heard)).toMatchObject([{ type: "state-changed", from: "dormant", to: "disabled", reason: "refused-digest", trigger: "system" }])
    const [refused, ...more] = yield* next(records)
    expect([refused, more]).toMatchObject([{ operation: "start-refused", correlationId: "w", before: { state: "dormant" }, after: { state: "disabled" } }, []])
    expect(refused).not.toHaveProperty("causationId")
    expect((yield* host.link.declaredContributions("menu")).map(({ status }) => status)).toEqual(["refused"])
    // It is no longer woken, until a call turns it on again.
    bad.clear()
    expect(yield* wake).toEqual({ triggered: [] })
    yield* host.plugin("lazy").enable()
    expect(yield* entry(host, "lazy")).toMatchObject({ state: "dormant" })
    yield* host.use(Bridger.Events, (events) => events.emit(PING, 1))
    yield* settle
    expect([(yield* entry(host, "lazy"))?.state, loads]).toEqual(["waiting", 0])
    bad.add("lazy")
    const woken = the((yield* next(records)).find(({ operation }) => operation === "lazy-triggered"))
    yield* host.install(service("a", A, []), by("i"))
    yield* host.awaitIdle()
    // It follows from what woke it, not from the plugin that it had waited for.
    const late = the((yield* next(records)).find(({ operation }) => operation === "start-refused"))
    expect([late.correlationId === "i", late.causationId === woken.recordId]).toEqual([false, true])
    expect([(yield* entry(host, "lazy"))?.state, loads]).toEqual(["disabled", 0])
  }))

  it.effect("one that stops with its provider ends off, without a build", () => Effect.gen(function* () {
    const log: Array<string> = [], { bad, host } = yield* guarded([service("a", A, []), given(service("b", B, [A], log), "b")]), heard = yield* recorder(host)
    log.length = 0
    bad.add("b")
    yield* host.plugin("a").restart()
    yield* host.awaitIdle()
    expect([states(yield* host.snapshot), log]).toEqual([{ a: "active", b: "disabled" }, ["b closed before a"]])
    expect((yield* next(heard)).map(brief).filter((x) => x.includes(" b "))).not.toContain("build-started b")
  }))
})

describe("BEH-BR-267: work of a plugin that would run again", () => {
  for (const kind of ["background", "whenAvailable"] as const) it.effect(`${kind}: the plugin stops, those that need it first, and is off`, () => Effect.gen(function* () {
    const log: Array<string> = [], breaks = yield* Deferred.make<void>()
    let runs = 0
    const work = Effect.andThen(Effect.sync(() => { runs++ }), Effect.andThen(Deferred.await(breaks), Effect.fail("broke")))
    const a = given(Plugin.fromLayer({ id: "a", requires: [], provides: [A], optional: [B] }, () => Layer.effect(A, Effect.gen(function* () {
      const runtime = yield* Plugin.Runtime
      yield* kind === "background" ? runtime.background("work", work, { onFailure: "restart", schedule: Schedule.forever }) : runtime.whenAvailable({ b: B }, () => work, { name: "work", onFailure: "restart" })
      yield* Effect.addFinalizer(() => Effect.sync(() => { log.push("a closed") }))
      return "a"
    }))), "one")
    const { bad, host, records } = yield* guarded([service("b", B, []), a, service("c", C, [A], log)]), heard = yield* recorder(host), open = yield* Deferred.make<void>()
    log.length = 0
    bad.add("one")
    yield* holding(host, C, open)
    yield* settle
    yield* Deferred.succeed(breaks, undefined)
    yield* pass("1 second")
    expect(yield* entry(host, "a")).toMatchObject({ state: "stopping", reason: "refused-digest", next: "disabled" })
    yield* Deferred.succeed(open, undefined)
    yield* host.awaitIdle()
    expect([yield* entry(host, "a"), (yield* entry(host, "c"))?.state]).toMatchObject([isRefused, "waiting"])
    expect([log, runs]).toEqual([["c closed before a", "a closed"], 1])
    const all = yield* next(records), root = the(all[0])
    expect(all.map(told)).toEqual(["start-refused a >disabled DigestRefused", "system-stop c >waiting", "system-stop a >disabled"])
    expect(root).toMatchObject({ before: { state: "active" } })
    expect([root.causationId, ...all.slice(1).map(({ causationId }) => causationId)]).toEqual([undefined, root.recordId, root.recordId])
    expect((yield* next(heard)).map(brief)).toContain("active>stopping a system")
  }))

  it.effect("whenAvailable: only a run that follows a failed one is asked about", () => Effect.gen(function* () {
    let runs = 0
    const a = given(Plugin.fromLayer({ id: "a", requires: [], provides: [A], optional: [B] }, () => Layer.effect(A, Effect.gen(function* () {
      yield* (yield* Plugin.Runtime).whenAvailable({ b: B }, () => ++runs === 1 ? Effect.fail("broke") : Effect.void, { onFailure: "restart" })
      return "a"
    }))), "one")
    const { host, subjects } = yield* guarded([a]), asked = Effect.map(subjects, (all) => all.length), before = yield* asked
    yield* host.install(service("b", B, []))
    yield* settle
    expect([runs, (yield* asked) - before]).toEqual([1, 0])
    yield* pass("1 second")
    expect([runs, (yield* asked) - before]).toEqual([2, 1])
    yield* host.plugin("b").restart()
    yield* host.awaitIdle()
    yield* settle
    expect([runs, (yield* asked) - before]).toEqual([3, 1])
  }))

  it.effect("during its build: it comes up first, and an operation that waits for that stop finds it off", () => Effect.gen(function* () {
    const open = yield* Deferred.make<void>(), a = given(Plugin.fromLayer({ id: "a", requires: [], provides: [A] }, () => Layer.effect(A, Effect.gen(function* () {
      yield* (yield* Plugin.Runtime).background("work", Effect.fail("broke"), { onFailure: "restart", schedule: Schedule.forever })
      yield* Deferred.await(open)
      return "a"
    }))), "one")
    const { bad, host } = yield* guarded([])
    yield* host.install(a, { onFailure: "report" })
    yield* settle
    bad.add("one")
    yield* pass("1 second")
    const heard = yield* recorder(host)
    yield* Deferred.succeed(open, undefined)
    yield* host.awaitIdle()
    expect((yield* next(heard)).map(brief).filter((x) => x.includes(">"))).toEqual(["starting>active a system", "active>stopping a system", "stopping>disabled a system"])
    expect(yield* entry(host, "a")).toMatchObject(isRefused)
  }))

  it.effect("while a stop runs that is aborted: work that broke the plugin as well comes first, and it ends as failed", () => Effect.gen(function* () {
    const breaks = yield* Deferred.make<void>(), open = yield* Deferred.make<void>(), broken = Effect.andThen(Deferred.await(breaks), Effect.fail("broke"))
    const a = given(Plugin.fromLayer({ id: "a", requires: [], provides: [A] }, () => Layer.effect(A, Effect.gen(function* () {
      const { background } = yield* Plugin.Runtime
      yield* background("again", broken, { onFailure: "restart", schedule: Schedule.forever })
      yield* background("once", broken, { onFailure: "fail-plugin" })
      return "a"
    }))), "one")
    const { bad, host, records } = yield* guarded([a])
    yield* holding(host, A, open)
    yield* settle
    yield* fork(Effect.exit(host.plugin("a").disable({ drain: "1 second", onDrainTimeout: "park" })))
    yield* settle
    bad.add("one")
    yield* Deferred.succeed(breaks, undefined)
    yield* pass("2 seconds")
    yield* next(records)
    yield* host.plugin("a").abort()
    yield* settle
    yield* Deferred.succeed(open, undefined)
    yield* host.awaitIdle()
    expect(yield* entry(host, "a")).toMatchObject({ state: "failed" })
    expect((yield* next(records)).map(({ operation }) => operation)).not.toContain("start-refused")
  }))

  it.effect("an operation that waits for the stop meets the plugin as the list has left it", () => Effect.gen(function* () {
    const breaks = yield* Deferred.make<void>(), open = yield* Deferred.make<void>()
    const a = given(Plugin.fromLayer({ id: "a", requires: [], provides: [A] }, () => Layer.effect(A, Effect.gen(function* () {
      yield* (yield* Plugin.Runtime).background("work", Effect.andThen(Deferred.await(breaks), Effect.fail("broke")), { onFailure: "restart", schedule: Schedule.forever })
      return "a"
    }))), "one")
    const { bad, host } = yield* guarded([a])
    yield* holding(host, A, open)
    bad.add("one")
    yield* Deferred.succeed(breaks, undefined)
    yield* settle
    bad.clear()
    const restarting = yield* fork(host.plugin("a").restart())
    yield* Deferred.succeed(open, undefined)
    expect(yield* errorOf(Effect.flatten(Fiber.join(restarting)))).toMatchObject({ _tag: "Conflict", pending: "disabled" })
    expect(yield* entry(host, "a")).toMatchObject(isRefused)
  }))

  it.effect("BEH-BR-121: while it stops for that it mounts nothing", () => Effect.gen(function* () {
    const breaks = yield* Deferred.make<void>(), open = yield* Deferred.make<void>(), runtimes: Array<Plugin.RuntimeShape> = []
    const { bad, host } = yield* guarded([given(Plugin.fromLayer({ id: "a", requires: [], provides: [A] }, () => Layer.effect(A, Effect.gen(function* () {
      const runtime = yield* Plugin.Runtime
      runtimes.push(runtime)
      yield* runtime.background("work", Effect.andThen(Deferred.await(breaks), Effect.fail("broke")), { onFailure: "restart", schedule: Schedule.forever })
      return "a"
    }))), "one")])
    yield* holding(host, A, open)
    yield* settle
    bad.add("one")
    yield* Deferred.succeed(breaks, undefined)
    yield* settle
    expect(yield* errorOf(Effect.scoped(the(runtimes[0]).install(service("kid", B, []))))).toMatchObject({ _tag: "Conflict", ...id("a"), pending: "activation-over" })
    yield* Deferred.succeed(open, undefined)
    yield* host.awaitIdle()
  }))
})

it.effect("BEH-BR-267, 263: a child that is refused is not mounted: one event, and one record that shows no plugin", () => Effect.gen(function* () {
  const runtimes: Array<Plugin.RuntimeShape> = [], app = Plugin.fromLayer({ id: "app", requires: [], provides: [] }, () => Layer.effectDiscard(Effect.map(Plugin.Runtime, (runtime) => { runtimes.push(runtime) })))
  const { bad, host, records } = yield* guarded([app]), heard = yield* recorder(host), revision = (yield* host.snapshot).revision
  bad.add("kid")
  expect(yield* errorOf(Effect.scoped(the(runtimes[0]).install(given(service("kid", A, []), "kid"))))).toMatchObject({ _tag: "ChildNotAllowed", parentId: id("app"), childId: id("app/kid"), reason: REASON })
  const [refused, ...more] = yield* next(records)
  expect([refused, more]).toMatchObject([{ operation: "start-refused", phase: "system", target: id("app/kid"), error: { _tag: "DigestRefused" } }, []])
  expect(refused).not.toHaveProperty("before")
  expect(refused).not.toHaveProperty("after")
  expect(refused?.causationId).toBeDefined()
  expect((yield* next(heard)).map(({ type }) => type)).toEqual(["child-refused"])
  expect((yield* host.snapshot).revision).toBe(revision)
}))

describe("BEH-BR-071: a plugin that the list has turned off", () => {
  /** `a` is off, and its digest is allowed again. */
  const off = Effect.gen(function* () {
    const made = yield* guarded([service("b", B, []), given(service("a", A, [B]), "one")])
    made.bad.add("one")
    yield* made.host.plugin("b").restart()
    yield* made.host.awaitIdle()
    expect(yield* entry(made.host, "a")).toMatchObject(isRefused)
    made.bad.clear()
    return made
  })
  const state = (host: Bridger.Host) => Effect.map(Effect.andThen(host.awaitIdle(), entry(host, "a")), (a) => a?.state === "disabled" ? a.reason ?? "by a call" : a?.state)
  it.effect("retry and restart are refused, and a configuration is kept for later", () => Effect.gen(function* () {
    const { host } = yield* off
    for (const call of [host.plugin("a").retry({ onFailure: "report" }), host.plugin("a").restart({ onFailure: "report" })]) expect(yield* errorOf(call)).toMatchObject({ _tag: "Conflict", pending: "disabled" })
    yield* host.plugin("a").reconfigure({ configFrom: "source", onFailure: "report" })
    expect(yield* state(host)).toBe("refused-digest")
  }))
  it.effect("enable starts it, once the list allows that", () => Effect.gen(function* () {
    const { bad, host } = yield* off
    bad.add("one")
    expect(yield* errorOf(host.plugin("a").enable())).toMatchObject(rejected("enable"))
    expect(yield* state(host)).toBe("refused-digest")
    bad.clear()
    yield* host.plugin("a").enable()
    expect(yield* state(host)).toBe("active")
  }))
  it.effect("replace starts another definition, unless that is refused; after a disable it stays off", () => Effect.gen(function* () {
    const { bad, host } = yield* off, other = given(service("a", A, [B]), "two")
    bad.add("two")
    expect(yield* errorOf(host.plugin(other).replace(other, { configFrom: "source" }))).toMatchObject(rejected("replace"))
    bad.clear()
    yield* host.plugin(other).replace(other, { configFrom: "source" })
    expect(yield* state(host)).toBe("active")
    const again = (yield* off).host
    yield* again.plugin("a").disable()
    expect(yield* state(again)).toBe("by a call")
    yield* again.plugin(other).replace(other, { configFrom: "source" })
    expect(yield* state(again)).toBe("by a call")
  }))
  it.effect("replace checks the definition as one that starts", () => Effect.gen(function* () {
    const { host } = yield* off
    yield* host.install(service("other", A, []))
    expect(yield* errorOf(host.plugin("a").replace(given(service("a", A, [B]), "two"), { configFrom: "source" }))).toMatchObject({ _tag: "DuplicateProvider" })
    expect(yield* state(host)).toBe("refused-digest")
  }))
  it.effect("BEH-BR-154, 159: a list for reconcile counts it as one that is on", () => Effect.gen(function* () {
    const bad = new Set<string>(), { layer } = yield* TestHost.scriptedRefusalList(({ digest }) => bad.has(digest) ? Option.some("revoked") : Option.none()), { host } = yield* installed([]).pipe(Effect.provideContext(yield* Layer.build(layer)))
    const b = { plugin: digested("b") }, a = { plugin: given(service("x", B, [A]), "x") }
    yield* host.reconcile("default", [a, b], { onFailure: "report" })
    yield* host.awaitIdle()
    bad.add("x")
    yield* host.plugin("a").restart()
    yield* host.awaitIdle()
    expect(yield* entry(host, "x")).toMatchObject(isRefused)
    expect(yield* host.reconcile("default", [a, b], { onFailure: "report" })).toMatchObject({ unchanged: [id("x"), id("a")], enabled: [], disabled: [], rejected: [] })
    // Off by the list for reconcile is something else.
    expect(yield* host.reconcile("default", [{ ...a, disabled: true }, b], { onFailure: "report" })).toMatchObject({ disabled: [id("x")] })
    expect((yield* entry(host, "x"))).not.toHaveProperty("reason")
    expect(yield* host.reconcile("default", [a, b], { onFailure: "report" })).toMatchObject({ enabled: [], rejected: [{ ...id("x"), reason: rejected("enable", "x") }] })
  }))
})

it.effect("BEH-BR-267: an answer that is none refuses, for \"policy-defect\"", () => Effect.gen(function* () {
  for (const answer of ["die", Option.some(""), untyped<Option.Option<string>>(Option.some(1)), untyped<Option.Option<string>>(undefined), untyped<Option.Option<string>>("no"), untyped<Option.Option<string>>({ _tag: "None" })] as const) {
    const { layer } = yield* TestHost.scriptedRefusalList(() => answer), { host } = yield* installed([]).pipe(Effect.provideContext(yield* Layer.build(layer)))
    expect(yield* errorOf(host.install(given(service("a", A, []), "one")))).toMatchObject({ refusal: { reason: "refused-digest: policy-defect" } })
  }
}))

it.effect("BEH-BR-267, INV-BR-037: with `requireDigest` no definition is let in without one, and without a list none is refused", () => Effect.gen(function* () {
  const { host } = yield* installed([], { requireDigest: true }), plain = service("a", A, []), why = new InvalidDefinition({ id: "a", reason: "digest required" })
  expect(yield* errorOf(host.install(plain))).toEqual(why)
  expect(yield* errorOf(host.install(plain, { disabled: true }))).toEqual(why)
  yield* host.install(given(plain, "one"))
  expect(yield* errorOf(host.plugin(plain).replace(plain, { configFrom: "source" }))).toMatchObject(why)
  const { host: free } = yield* installed([given(plain, "one")])
  expect([(yield* host.audit.controls).wired.refusalList, (yield* entry(free, "a"))?.state]).toEqual([false, "active"])
}))
