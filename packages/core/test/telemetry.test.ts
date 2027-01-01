// What a host tells the application's metrics, traces and logs (references/core behaviour 13, BEH-BR-116 and 117).
import { expect } from "@effect/vitest"
import { Cause, Context, Deferred, Effect, Exit, Fiber, Layer, Logger, Metric, Option, References, Schema, Scope, Tracer } from "effect"
import { TestClock } from "effect/testing"
import { Bridger, CurrentAnnotations, Event, Plugin } from "../src/index.js"
import { A, B, chain, closable, failureOf, holding, installed, service, settle, pass, the, containing } from "./support.js"
import { it } from "./watched.js"

/** Keeps every span, with the path of names above it. One that is known by its ids alone is found as a tracing system finds it. */
const traces = () => {
  const spans: Array<Tracer.Span> = []
  const known = (span: Tracer.AnySpan) => span._tag === "Span" ? span : spans.find(({ spanId, traceId }) => spanId === span.spanId && traceId === span.traceId)
  const path = (any: Tracer.AnySpan): string => { const span = known(any); return span ? `${Option.match(span.parent, { onNone: () => "", onSome: (p) => `${path(p)} / ` })}${span.name}${span.attributes.has("plugin") ? ` ${String(span.attributes.get("plugin"))}` : ""}` : "external" }
  return { spans, paths: () => spans.map(path), tracer: Tracer.make({ span: (options) => { const span = new Tracer.NativeSpan(options); spans.push(span); return span } }) }
}
interface Line { readonly level: string; readonly text: string; readonly plugin: unknown; readonly realm: unknown; readonly cause: string; readonly span: string | undefined }
const journal = () => {
  const lines: Array<Line> = []
  return { lines, layer: Logger.layer([Logger.make(({ cause, fiber, logLevel, message }) => {
    const { plugin, realm } = fiber.getRef(References.CurrentLogAnnotations), span = Context.getOption(fiber.context, Tracer.ParentSpan)
    lines.push({ level: logLevel, text: String(message), plugin, realm, cause: Cause.pretty(cause), span: Option.isSome(span) && span.value._tag === "Span" ? span.value.name : undefined })
  })]) }
}
/** The metrics of `run`, apart from those of other tests, by name and attributes; a duration as [how many, their sum]. */
const measured = <A, E, R>(run: (read: Effect.Effect<Record<string, unknown>>) => Effect.Effect<A, E, R>) => {
  const read = Effect.map(Metric.snapshot, (all) => Object.fromEntries(all.map((m) => {
    const { time_unit: _, ...attributes } = (m.attributes ?? {}), { state } = m
    return [[m.id, ...Object.values(attributes)].join(" "), "sum" in state ? [state.count, state.sum] : "value" in state ? state.value : "count" in state ? state.count : undefined]
  })))
  return Effect.provideService(run(read), Metric.MetricRegistry, new Map())
}

it.effect("BEH-BR-117: counts the plugins by state, for all hosts together, and none of a host that has closed", () => measured((read) => Effect.gen(function* () {
  const one = yield* installed([service("a", A, []), service("leaks", B, [], [], Effect.die("busy"))]), two = yield* installed([service("a", A, [])])
  yield* two.host.install(service("off", B, []), { disabled: true })
  expect(yield* read).toMatchObject({ "bridger.plugins active": 3, "bridger.plugins disabled": 1, "bridger.plugins starting": 0 })
  yield* one.host.plugin("a").remove()
  yield* Effect.exit(one.host.plugin("leaks").disable())
  expect(yield* read).toMatchObject({ "bridger.plugins active": 1, "bridger.plugins failed": 1, "bridger.plugins stopping": 0 })
  yield* one.close
  expect(yield* read).toMatchObject({ "bridger.plugins active": 1, "bridger.plugins failed": 0, "bridger.plugins disabled": 1 })
})))

it.effect("BEH-BR-117: counts transitions, builds and drain limits, and times leases, without naming a plugin", () => measured((read) => Effect.gen(function* () {
  const { host } = yield* installed([service("a", A, [])])
  yield* host.install(Plugin.fromLayer({ id: "slow", requires: [], provides: [] }, () => Layer.effectDiscard(Effect.andThen(Effect.sleep("2 seconds"), Effect.fail("no")))), { onFailure: "report" })
  yield* settle
  yield* pass("2 seconds")
  const gate = yield* Deferred.make<void>(), using = yield* holding(host, A, gate)
  yield* settle
  yield* pass("1 second")
  const parked = yield* Effect.forkChild(Effect.exit(host.plugin("a").restart({ drain: "3 seconds", onDrainTimeout: "park" })))
  yield* settle
  yield* pass("3 seconds")
  yield* Fiber.join(parked)
  const forced = yield* Effect.forkChild(host.plugin("a").restart({ drain: "5 seconds", onDrainTimeout: "revoke" }))
  yield* settle
  yield* pass("5 seconds")
  yield* Fiber.join(forced)
  yield* Fiber.join(using)
  yield* host.awaitIdle()
  const all = yield* read
  expect(all).toMatchObject({
    "bridger.plugin.build.duration success": [2, 0], "bridger.plugin.build.duration failure": [1, 2000],
    "bridger.plugin.transitions starting active system": 2, "bridger.plugin.transitions active stopping operator": 1, "bridger.plugin.transitions starting failed system": 1,
    "bridger.plugin.drain.timeouts parked": 1, "bridger.plugin.drain.timeouts revoked": 1,
    "bridger.lease.duration": [1, 9000], "bridger.lease.wait.duration": [2, 8000]
  })
  expect(Object.keys(all).filter((name) => /slow|\ba\b|default/.test(name))).toEqual([])
})))

it.effect("BEH-BR-117: a scoped lease is timed once, up to when it is given back or taken back", () => measured((read) => Effect.gen(function* () {
  const { host } = yield* installed([service("a", A, [])])
  yield* Effect.scoped(Effect.andThen(host.lease({ A }), TestClock.adjust("2 seconds")))
  expect(yield* read).toMatchObject({ "bridger.lease.duration": [1, 2000] })
  const scope = yield* Scope.make()
  yield* Effect.forkChild(Effect.andThen(Scope.provide(host.lease({ A }), scope), Effect.never))
  yield* settle
  const removing = yield* Effect.forkChild(host.plugin("a").remove({ drain: "3 seconds", onDrainTimeout: "revoke" }))
  yield* settle
  yield* pass("3 seconds")
  yield* Fiber.join(removing)
  yield* pass("10 seconds")
  yield* Scope.close(scope, Exit.void)
  expect(yield* read).toMatchObject({ "bridger.lease.duration": [2, 5000] })
})))

it.effect("BEH-BR-117: a plugin's own metrics, and those of a host, go where the application that made the host looks", () => measured((read) => Effect.gen(function* () {
  const { host } = yield* closable()
  const counting = Plugin.fromLayer({ id: "a", requires: [], provides: [] }, () => Layer.effectDiscard(Metric.update(Metric.counter("own"), 1)))
  yield* host.install(counting)
  yield* host.awaitIdle()
  yield* Effect.provideService(host.plugin("a").remove(), Metric.MetricRegistry, new Map())
  expect(yield* read).toMatchObject({ own: 1, "bridger.plugins active": 0 })
})))

it.effect("BEH-BR-116: builds, stops and leases are spans under the call that began them, and a plugin's own spans are under those", () => {
  const { paths, spans, tracer } = traces()
  return Effect.gen(function* () {
    const { host } = yield* closable()
    const own = Plugin.fromLayer({ id: "own", requires: [], provides: [] }, () => Layer.effectDiscard(Effect.gen(function* () {
      yield* Effect.addFinalizer(() => Effect.withSpan(Effect.void, "goodbye"))
      yield* Effect.withSpan(Effect.void, "hello")
      yield* (yield* Plugin.Runtime).background("sync", Effect.withSpan(Effect.void, "sync"))
    })))
    const [a, b] = chain()
    yield* host.install(the(b))
    yield* Effect.withSpan(Effect.andThen(host.install(the(a)), host.awaitIdle()), "boot")
    yield* host.install(own)
    yield* host.awaitIdle()
    yield* settle
    yield* Effect.withSpan(host.use(A, () => Effect.withSpan(Effect.void, "work")), "request")
    yield* Effect.scoped(host.lease({ A, B }))
    yield* Effect.withSpan(host.plugin("a").remove(), "undo")
    yield* host.plugin("own").remove()
    expect(paths()).toEqual([
      "boot", "boot / bridger.plugin.build a", "boot / bridger.plugin.build b",
      "bridger.plugin.build own", "bridger.plugin.build own / hello", "bridger.plugin.build own / sync",
      "request", "request / bridger.lease", "request / bridger.lease / work", "bridger.lease",
      "undo", "undo / bridger.plugin.stop a", "undo / bridger.plugin.stop b",
      "bridger.plugin.stop own",
      // Effect runs a finalizer in the context that registered it.
      "bridger.plugin.build own / goodbye"
    ])
    expect(Object.fromEntries(the(spans[1]).attributes)).toEqual({ plugin: "a", realm: "default", activation: 1 })
    expect(Object.fromEntries(the(spans[9]).attributes)).toEqual({ services: ["test/A", "test/B"], plugins: ["a", "b"] })
    expect(spans.filter((s) => s.status._tag !== "Ended")).toEqual([])
  }).pipe(Effect.provideService(Tracer.Tracer, tracer))
})

it.effect("BEH-BR-116: work that may outlive its cause knows that by its ids alone, and stays in its trace; an awaited listener has the span itself", () => {
  const { tracer } = traces(), Told = Event.emit<string>("test/told"), Asked = Event.parallel<string, unknown>("test/asked")
  const seen: Record<string, { readonly parent: Tracer.AnySpan | undefined; readonly frame: unknown }> = {}
  const look = (name: string) => Effect.contextWith((context: Context.Context<never>) => Effect.sync(() => { seen[name] = { parent: Context.getOrUndefined(context, Tracer.ParentSpan), frame: Context.get(context, References.CurrentStackFrame) } }))
  return Effect.gen(function* () {
    const { host } = yield* closable()
    let runtime!: Plugin.RuntimeShape
    yield* host.install(Plugin.define({ id: "p", requires: [Bridger.Events] }, () => Effect.gen(function* () {
      const events = yield* Bridger.Events
      runtime = yield* Plugin.Runtime
      yield* events.on(Told, () => look("emit"))
      yield* events.on(Asked, () => look("parallel"))
      yield* runtime.background("loop", look("background"))
      yield* runtime.checkHealth(look("health"), { every: "1 second" })
    }))).pipe(Effect.withSpan("boot"))
    const events = yield* host.use(Bridger.Events, Effect.succeed)
    yield* pass("1 second")
    const cause = yield* Effect.withSpan(Effect.gen(function* () {
      yield* events.emit(Told, "x")
      yield* events.parallel(Asked, "x")
      yield* runtime.start("job", look("start"), { onFailure: "ignore" })
      yield* settle
      return yield* Effect.currentSpan
    }), "cause")
    const { spanId, traceId } = cause
    for (const name of ["emit", "start"]) expect(seen[name]).toMatchObject({ parent: { _tag: "ExternalSpan", spanId, traceId }, frame: undefined })
    for (const name of ["background", "health"]) expect(seen[name]).toMatchObject({ parent: { _tag: "ExternalSpan" }, frame: undefined })
    expect(the(seen["parallel"]).parent).toBe(cause)
  }).pipe(Effect.provideService(Tracer.Tracer, tracer))
})

it.effect("BEH-BR-116: a span shows how its step went", () => {
  const { spans, tracer } = traces()
  return Effect.gen(function* () {
    const { host } = yield* installed([service("leaks", A, [], [], Effect.die("busy")), Plugin.fromLayer({ id: "bad", requires: [], provides: [] }, () => Layer.effectDiscard(Effect.fail("no")))])
    yield* Effect.exit(host.use(A, () => Effect.fail("mine")))
    yield* Effect.exit(host.plugin("leaks").remove())
    const exitOf = (name: string, plugin?: string) => spans.filter((s) => s.name === name && s.attributes.get("plugin") === plugin).map(({ status }) => status._tag === "Ended" ? status.exit : undefined)
    expect(exitOf("bridger.plugin.build", "leaks").map((x) => x && Exit.isSuccess(x))).toEqual([true])
    expect(exitOf("bridger.plugin.build", "bad").map((x) => x && failureOf(x))).toMatchObject([{ message: "no" }])
    expect(exitOf("bridger.lease").map((x) => x && failureOf(x))).toEqual(["mine"])
    expect(the(spans.find((s) => s.name === "bridger.plugin.stop")).attributes.get("leaks")).toBe(1)
  }).pipe(Effect.provideService(Tracer.Tracer, tracer))
})

it.effect("BEH-BR-116: every state change is logged, and every line of a plugin names it, whoever called", () => {
  const { layer, lines } = journal()
  let ill = false
  return Effect.gen(function* () {
    const { host } = yield* closable()
    const say = (text: string) => Effect.logInfo(text)
    yield* Effect.annotateLogs(host.install(Plugin.fromLayer({
      id: "a", requires: [], provides: [A]
    }, () => Layer.effect(A, Effect.gen(function* () {
        yield* say("building")
        yield* Effect.addFinalizer(() => say("closing"))
        yield* (yield* Plugin.Runtime).checkHealth(Effect.suspend(() => Effect.andThen(say("checking"), ill ? Effect.fail("ill") : Effect.void)), { every: "1 second", timeout: "1 second", failureThreshold: 2 })
        yield* (yield* Plugin.Runtime).background("sync", say("syncing"))
        return "a"
      })))), { plugin: "somebody else" })
    yield* host.awaitIdle()
    yield* settle
    ill = true
    yield* pass("1 second")
    yield* host.plugin("a").remove()
    const own = lines.map(({ text }) => text).filter((text) => !text.includes("this host has no"))
    expect(own).toEqual([
      "Bridger: plugin a is installed, starting", "building", "Bridger: plugin a went from starting to active (system)", "syncing",
      "checking", containing("health check failed: ill"), "Bridger: plugin a went from active to stopping (operator)", "closing", "Bridger: plugin a is removed"
    ])
    expect(lines.filter(({ text }) => !text.includes("this host has no")).filter((l) => l.plugin !== "a" || l.realm !== "default")).toEqual([])
    expect(lines.filter((l) => ["building", "syncing", "closing"].includes(l.text)).map((l) => l.span)).toEqual(["bridger.plugin.build", undefined, "bridger.plugin.build"])
  }).pipe(Effect.provide(layer))
})

it.effect("BEH-BR-116: also the stop of a build that was discarded, and a failure that somebody else reports", () => {
  const { layer, lines } = journal(), { paths, tracer } = traces()
  return Effect.gen(function* () {
    const { host } = yield* closable(), gate = yield* Deferred.make<void>()
    let runtime!: Plugin.RuntimeShape
    yield* host.install(Plugin.fromLayer({ id: "a", requires: [], provides: [] }, () => Layer.effectDiscard(Effect.andThen(Effect.map(Plugin.Runtime, (x) => { runtime = x }), Deferred.await(gate)))), { onFailure: "report" })
    yield* settle
    const restarting = yield* Effect.forkChild(host.plugin("a").restart())
    yield* settle
    yield* Deferred.succeed(gate, undefined)
    yield* Fiber.join(restarting)
    yield* host.awaitIdle()
    expect(paths()).toEqual(["bridger.plugin.build a", "bridger.plugin.stop a", "bridger.plugin.build a"])
    yield* runtime.reportFailure(Cause.fail("lost"))
    expect(lines.filter((l) => l.level === "Error")).toMatchObject([{ text: "Bridger: plugin a failed: lost", plugin: "a", realm: "default" }])
  }).pipe(Effect.provide(layer), Effect.provideService(Tracer.Tracer, tracer))
})

it.effect("BEH-BR-116, 103: the log has the full cause of a failure, but never what a configuration held", () => {
  const { layer, lines } = journal()
  const all: Array<unknown> = [], errors = () => lines.splice(0).filter((l) => l.level === "Error").map((l) => { all.push(l); return { text: l.text, plugin: l.plugin, cause: l.cause.split("\n")[0] } })
  return Effect.gen(function* () {
    const { host } = yield* closable({ config: () => Effect.fail("token s3cret is refused") })
    const deep = new Error("no database", { cause: new Error("connection refused") })
    yield* host.install(Plugin.fromLayer({ id: "bad", requires: [], provides: [] }, () => Layer.effectDiscard(Effect.fail(deep))), { onFailure: "report" })
    yield* host.awaitIdle()
    expect(the(lines.find((l) => l.level === "Error")).cause).toContain("connection refused")
    expect(errors()).toEqual([{ text: "Bridger: plugin bad did not start: no database", plugin: "bad", cause: "Error: no database" }])
    yield* host.install(service("leaks", A, [], [], Effect.die(new Error("busy"))))
    yield* host.awaitIdle()
    yield* Effect.exit(host.plugin("leaks").disable())
    expect(errors()).toEqual([{ text: "Bridger: plugin leaks: a finalizer failed", plugin: "leaks", cause: "Error: busy" }, { text: "Bridger: plugin leaks did not clean up: busy", plugin: "leaks", cause: "" }])
    yield* host.install(Plugin.fromLayer({ id: "secret", requires: [], provides: [], config: Schema.Struct({ token: Schema.String }) }, () => Layer.empty), { onFailure: "report" })
    yield* host.awaitIdle()
    expect(errors()).toEqual([{ text: "Bridger: plugin secret did not start: the source failed", plugin: "secret", cause: "" }])
    expect(JSON.stringify([all, lines, yield* host.snapshot])).not.toContain("s3cret")
  }).pipe(Effect.provide(layer))
})

it.effect("BEH-BR-081, 291: a missing service is told before the caller's labels are read, for a limit; they are read within the span of the lease", () => Effect.gen(function* () {
  const { host } = yield* installed([service("a", A, [])]), { layer, lines } = journal()
  const use = (key: Context.Key<A | B, string>) => Effect.exit(host.use(key, Effect.succeed, { timeout: "1 second" })).pipe(
    Effect.provideService(CurrentAnnotations, { get: () => Option.none(), keys: [] }), Effect.provide(layer))
  expect(failureOf(yield* use(B))).toMatchObject({ _tag: "ServiceUnavailable", serviceId: "test/B" })
  expect(lines).toEqual([])
  expect(yield* use(A)).toEqual(Exit.succeed("a"))
  expect(lines).toMatchObject([{ level: "Error", text: containing("CurrentAnnotations holds something"), span: "bridger.lease" }])
}))
