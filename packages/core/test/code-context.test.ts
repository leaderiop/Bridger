// What the host lets a plugin's code see of whoever caused it to run, for each kind of run (BEH-BR-036, 088, 131, 144, 187, 292),
// and the code of its ports (BEH-BR-187, 192, 258, 273).
import { expect } from "@effect/vitest"
import { Context, Deferred, Effect, Exit, Layer, Option, Schema, Scope, Stream } from "effect"
import { Annotation, Annotations, AuditSink, Bridger, CallLog, CapabilityPolicy, ConfigFingerprinter, ContributionRegistry, CurrentActor, CurrentAnnotations, CurrentCorrelation, CurrentPlugin, CurrentRealm, CurrentTransition, Event, HeldPlugins, OperationGate, Plugin } from "../src/index.js"
import { CurrentDispatchChain, CurrentWaiters, nobodyWaits } from "../src/internal/inside.js"
import { ActivePlugin } from "../src/Registration.js"
import { heldIds, A, B, C, ann, closable, pass, service, settle, listed } from "./support.js"
import { it } from "./watched.js"

class Outside extends Context.Service<Outside, string>()("test/Outside") {}
class Starter extends Context.Service<Starter, { readonly start: Effect.Effect<void> }>()("test/Starter") {}
const label = (id: string, flows: ReadonlyArray<"events" | "audit">) => Annotation.key(id, { schema: Schema.String, combine: (_, b) => b, monotonic: false, flows })
const Shared = label("test/shared", ["events"]), Private = label("test/private", ["audit"])
const Emitted = Event.emit("test/emitted"), Asked = Event.parallel("test/asked")
const Wrapped = Event.waterfall("test/wrapped")

type Seen = Record<string, string>
const seeing = (seen: Seen, run: string) => Effect.gen(function* () {
  const orNone = (parts: ReadonlyArray<string>) => parts.length > 0 ? parts.join("+") : "-"
  const labels = (yield* CurrentAnnotations).keys.map((key) => key.replace("test/", ""))
  seen[run] ??= [
    `outside ${Option.isSome(yield* Effect.serviceOption(Outside)) ? "seen" : "-"}`,
    `owner ${Option.match(yield* ActivePlugin, { onNone: () => "-", onSome: ({ registration }) => registration.def.id })}`,
    `acts for ${Option.match(yield* CurrentPlugin.get, { onNone: () => "-", onSome: ({ id }) => id })}`,
    `step ${Option.match(yield* CurrentTransition, { onNone: () => "-", onSome: ({ id }) => id })}`,
    `held ${orNone(yield* heldIds)}`,
    `actor ${(yield* CurrentActor).id.replace("bridger:", "")}`, `labels ${orNone(labels)}`,
    `part of ${Option.getOrElse(yield* CurrentCorrelation.get, () => "-")}`,
    `after ${orNone(yield* CurrentDispatchChain)}`, `waited for by ${yield* Effect.map(CurrentWaiters, ({ listeners, registries }) => registries.size + listeners.length)}`
  ].join(", ")
})
const known = (request: string) => <X, E, R>(effect: Effect.Effect<X, E, R>) => effect.pipe(
  Effect.provideService(CurrentActor, ann), CurrentCorrelation.with(request),
  Effect.provideService(CurrentDispatchChain, [request]), Effect.provideService(CurrentWaiters, { ...nobodyWaits, registries: new Set([request]) }),
  Effect.provideService(CurrentAnnotations, Annotations.add(Annotations.add(Annotations.empty, Shared, "x"), Private, "y")))
/** Somebody with everything that a run could inherit: a service, an identity, labels, a correlation. */
const as = (request: string) => <X, E, R>(effect: Effect.Effect<X, E, R>) => known(request)(Effect.provideService(effect, Outside, "outside"))

it.effect("each kind of run sees this of what started it, and nothing else", () => Effect.gen(function* () {
  const seen: Seen = {}, look = (run: string) => seeing(seen, run)
  let reads = 0
  const { host, close } = yield* closable({ config: () => Effect.as(look(++reads === 1 ? "config, for a build" : "config, for reconfigure"), "x") })
  const work = (from: string) => Effect.gen(function* () {
    const { background, whenAvailable } = yield* Plugin.Runtime
    yield* background(`${from} background`, Effect.andThen(Effect.addFinalizer(() => look(`background, from ${from}: finalizer`)), Effect.andThen(look(`background, from ${from}`), Effect.never)))
    yield* listed(B, whenAvailable({ b: B }, () => look(`whenAvailable, from ${from}`)))
  })
  const p = Plugin.fromLayer({
    id: "p", requires: [A, Bridger.Events], optional: [B], provides: [Starter], config: Schema.String
  }, () => Layer.effect(Starter, Effect.gen(function* () {
      yield* look("build")
      const events = yield* Bridger.Events, scope = yield* Effect.scope, runtime = yield* Plugin.Runtime
      yield* Effect.addFinalizer(() => look("finalizer"))
      // Effect hands this one no context: it gets that of whoever closes the scope.
      yield* Scope.addFinalizer(scope, look("finalizer, by hand"))
      let emitted = 0, asked = 0
      yield* events.on(Emitted, () => look(++emitted === 1 ? "emit, from a build" : "emit"))
      yield* events.on(Asked, () => look(++asked === 1 ? "parallel, from a build" : "parallel"))
      yield* events.around(Wrapped, (next) => Effect.andThen(look("waterfall"), next))
      yield* events.emit(Emitted)
      yield* events.parallel(Asked)
      yield* work("a build")
      yield* runtime.checkHealth(look("health check"), { every: "1 second", timeout: "1 second", failureThreshold: 1 })
      return { start: work("a call").pipe(Effect.provideService(Plugin.Runtime, runtime), Scope.provide(scope)) }
    })))
  yield* as("install")(Effect.gen(function* () {
    for (const plugin of [service("a", A, []), service("b", B, []), service("holder", C, []), p]) yield* host.install(plugin)
  }))
  yield* host.awaitIdle()
  yield* pass("1 second")
  yield* as("request")(host.use(C, () => Effect.gen(function* () {
    yield* host.use(Starter, ({ start }) => start)
    yield* host.use(Bridger.Events, (events) => Effect.gen(function* () {
      yield* events.emit(Emitted)
      yield* events.parallel(Asked)
      yield* look("waterfall: final").pipe(events.waterfall(Wrapped))
    }))
    yield* settle
  })))
  yield* as("reconfigure")(host.plugin("p").reconfigure({ configFrom: "source" }))
  yield* as("reconfigure")(host.plugin("p").reconfigure({ config: "own" }))
  yield* host.awaitIdle()
  yield* close
  expect(seen).toMatchInlineSnapshot(`
    {
      "background, from a build": "outside -, owner p, acts for p, step -, held -, actor unattributed, labels -, part of -, after -, waited for by 0",
      "background, from a build: finalizer": "outside -, owner p, acts for p, step -, held -, actor unattributed, labels -, part of -, after -, waited for by 0",
      "background, from a call": "outside -, owner p, acts for p, step -, held -, actor unattributed, labels -, part of -, after -, waited for by 0",
      "background, from a call: finalizer": "outside -, owner p, acts for p, step -, held -, actor unattributed, labels -, part of -, after -, waited for by 0",
      "build": "outside -, owner p, acts for p, step p, held -, actor unattributed, labels -, part of install, after -, waited for by 0",
      "config, for a build": "outside -, owner p, acts for p, step p, held -, actor unattributed, labels -, part of install, after -, waited for by 0",
      "config, for reconfigure": "outside -, owner -, acts for -, step p, held -, actor unattributed, labels -, part of -, after reconfigure, waited for by 1",
      "emit": "outside -, owner p, acts for p, step -, held holder+p, actor unattributed, labels shared, part of request, after request+test/emitted, waited for by 1",
      "emit, from a build": "outside -, owner p, acts for p, step -, held p, actor unattributed, labels -, part of install, after test/emitted, waited for by 1",
      "finalizer": "outside -, owner p, acts for p, step p, held -, actor unattributed, labels -, part of reconfigure, after -, waited for by 0",
      "finalizer, by hand": "outside -, owner -, acts for p, step p, held -, actor unattributed, labels -, part of reconfigure, after -, waited for by 0",
      "health check": "outside -, owner p, acts for p, step -, held p, actor unattributed, labels -, part of -, after -, waited for by 0",
      "parallel": "outside -, owner p, acts for p, step -, held holder+p, actor unattributed, labels shared, part of request, after request+test/asked, waited for by 2",
      "parallel, from a build": "outside -, owner p, acts for p, step p, held p, actor unattributed, labels -, part of install, after test/asked, waited for by 1",
      "waterfall": "outside -, owner p, acts for p, step -, held holder+p, actor unattributed, labels shared, part of request, after request+test/wrapped, waited for by 2",
      "waterfall: final": "outside seen, owner -, acts for -, step -, held holder+p, actor u-1, labels private+shared, part of request, after request, waited for by 2",
      "whenAvailable, from a build": "outside -, owner p, acts for p, step -, held b, actor unattributed, labels -, part of -, after -, waited for by 0",
      "whenAvailable, from a call": "outside -, owner p, acts for p, step -, held b, actor unattributed, labels -, part of -, after -, waited for by 0",
    }
  `)
}))

class Given extends Context.Service<Given, string>()("test/Given") {}
class Greeter extends Context.Service<Greeter, { readonly greet: () => Effect.Effect<string> }>()("test/Greeter") {}
const greeter = Plugin.fromLayer({ id: "greeter", requires: [], provides: [Greeter], config: Schema.Struct({ n: Schema.Number }) }, () => Layer.succeed(Greeter, { greet: () => Effect.succeed("hello") }))
type Look = (port: string) => Effect.Effect<void>
/** A host with every port, each of which does `look`. */
const ported = (look: Look, asker: Look = look) => Effect.gen(function* () {
  const scope = yield* Scope.make()
  const host = yield* Bridger.make({ onClose: () => look("onClose") }).pipe(
    Effect.provideService(OperationGate, { authorize: () => asker("gate") }), Effect.provideService(ConfigFingerprinter, { forChange: () => Effect.as(asker("fingerprinter"), () => undefined) }),
    Effect.provideService(CapabilityPolicy, { resolve: ({ serviceId }) => Effect.as(asker("policy"), { serviceId, members: "all" }), changes: Stream.fromEffectDrain(Effect.andThen(look("changes"), Effect.never)) }),
    Effect.provideService(AuditSink, { record: () => look("audit") }), Effect.provideService(CallLog, { select: () => true, record: () => look("call log") }),
    Effect.provideService(Given, "given"), Scope.provide(scope))
  return { host, close: Scope.close(scope, Exit.void) }
})
/** Asks and tells each of them something. */
const calling = ({ host }: Effect.Success<ReturnType<typeof ported>>) => Effect.gen(function* () {
  yield* host.install(greeter, { config: { n: 1 } })
  // Not `awaitIdle`, which whoever holds a plugin may not ask for.
  yield* settle
  yield* host.use(Greeter, ({ greet }) => greet())
})
const everything = (made: Effect.Success<ReturnType<typeof ported>>) => Effect.andThen(calling(made), Effect.andThen(made.host.shutdown(), made.close))

it.effect("each port sees this of whoever caused it to run, and nothing else", () => Effect.gen(function* () {
  const seen: Seen = {}, hasGiven: Record<string, boolean> = {}, look: Look = (port) => Effect.andThen(seeing(seen, port), Effect.map(Effect.serviceOption(Given), (given) => { hasGiven[port] = Option.isSome(given) }))
  const made = yield* known("maker")(ported(look))
  yield* as("request")(calling(made)).pipe(Effect.provideService(HeldPlugins, [{ plugin: { id: "elsewhere", realm: "default" }, isOver: () => false }]))
  yield* as("shutdown")(Effect.andThen(made.host.shutdown(), made.close))
  yield* settle
  expect(Object.values(hasGiven)).toEqual(Array(7).fill(true))
  expect(seen).toMatchInlineSnapshot(`
    {
      "audit": "outside -, owner -, acts for -, step -, held -, actor unattributed, labels -, part of -, after -, waited for by 0",
      "call log": "outside -, owner -, acts for -, step -, held -, actor unattributed, labels -, part of -, after -, waited for by 0",
      "changes": "outside -, owner -, acts for -, step -, held -, actor unattributed, labels -, part of -, after -, waited for by 0",
      "fingerprinter": "outside -, owner -, acts for -, step -, held elsewhere, actor unattributed, labels -, part of -, after request, waited for by 1",
      "gate": "outside -, owner -, acts for -, step -, held elsewhere, actor u-1, labels -, part of request, after request, waited for by 1",
      "onClose": "outside -, owner -, acts for -, step -, held -, actor unattributed, labels -, part of -, after -, waited for by 0",
      "policy": "outside -, owner -, acts for -, step -, held elsewhere+greeter, actor unattributed, labels -, part of -, after request, waited for by 1",
    }
  `)
}))

it.effect("BEH-BR-258: what a port registers is the application's, also when a plugin makes the host and asks it for all that is done", () => Effect.gen(function* () {
  const registry = yield* ContributionRegistry.make<string>({ name: "test/ports" }), scope = yield* Effect.scope, owners: Record<string, string> = {}, over = yield* Deferred.make<void>()
  let n = 0
  const adds: Look = (port) => Effect.gen(function* () {
    const id = `e${++n}`
    yield* registry.add(id, port).pipe(Scope.provide(scope), Effect.orDie)
    owners[port] = (yield* registry.view).entries.find((x) => x.id === id)?.owner?.id ?? "nobody"
  })
  const { host } = yield* closable()
  yield* host.install(Plugin.fromLayer({ id: "maker", requires: [], provides: [] }, () => Layer.effectDiscard(Effect.flatMap(Plugin.Runtime, ({ background }) =>
    background("another host", Effect.andThen(Effect.flatMap(ported(adds), everything), Deferred.succeed(over, undefined)), { onFailure: "ignore" })))))
  yield* Deferred.await(over)
  yield* settle
  expect(owners).toEqual({ gate: "nobody", fingerprinter: "nobody", policy: "nobody", changes: "nobody", audit: "nobody", "call log": "nobody", onClose: "nobody" })
  yield* host.plugin("maker").remove()
  expect((yield* registry.view).entries).toHaveLength(n)
}))

it.effect("BEH-BR-145, 258: a port is in the realm of the application, also when a plugin of another realm causes it to run", () => Effect.gen(function* () {
  const realms: Record<string, string> = {}, look: Look = (port) => Effect.map(CurrentRealm.get, (realm) => { realms[port] = realm }), over = yield* Deferred.make<void>()
  const { host } = yield* closable(), made = yield* ported(look), tenant = yield* host.realms.open("tenant", { isolate: [A] })
  yield* tenant.install(Plugin.fromLayer({ id: "asker", requires: [], provides: [] }, () => Layer.effectDiscard(Effect.flatMap(Plugin.Runtime, ({ background }) =>
    background("asks", Effect.andThen(everything(made), Deferred.succeed(over, undefined)), { onFailure: "ignore" })))))
  yield* Deferred.await(over)
  yield* settle
  expect(realms).toEqual({ gate: "default", fingerprinter: "default", policy: "default", changes: "default", audit: "default", "call log": "default", onClose: "default" })
}))

it.effect("BEH-BR-088: a port that waits for what its caller holds is told so, and does not wait", () => Effect.gen(function* () {
  const { host: outer } = yield* closable(), ends: Record<string, string> = {}
  yield* outer.install(service("a", A, []))
  yield* outer.awaitIdle()
  const waits: Look = (port) => outer.plugin("a").restart().pipe(Effect.match({ onFailure: ({ _tag }) => _tag, onSuccess: () => "restarted" }), Effect.map((end) => { ends[port] = end }))
  const made = yield* ported(() => Effect.void, waits)
  yield* outer.use(A, () => calling(made))
  yield* made.close
  expect(ends).toEqual({ gate: "WouldDeadlock", fingerprinter: "WouldDeadlock", policy: "WouldDeadlock" })
}))

it.effect("a port may call another host that has no ports", () => Effect.gen(function* () {
  const { host: other } = yield* closable(), ends: Record<string, string> = {}
  yield* other.install(service("a", A, []))
  const calls: Look = (port) => Effect.map(Effect.exit(other.plugin("a").restart()), (exit) => { ends[port] = Exit.isSuccess(exit) ? "done" : String(exit.cause) })
  yield* Effect.flatMap(ported(calls), everything)
  yield* settle
  expect(ends).toEqual({ gate: "done", fingerprinter: "done", policy: "done", changes: "done", audit: "done", "call log": "done", onClose: "done" })
}))

it.effect("a policy that causes the very event which asks for it does not go round without an end", () => Effect.gen(function* () {
  let asked = 0, again: Effect.Effect<unknown> = Effect.void
  const { host } = yield* closable({ limits: { emitDepthCap: 3 } }).pipe(Effect.provideService(CapabilityPolicy, {
    resolve: ({ serviceId }) => Effect.as(Effect.suspend(() => ++asked > 50 ? Effect.void : again), { serviceId, members: "all" })
  }))
  yield* host.install(service("a", A, []))
  const events = yield* host.use(Bridger.Events, Effect.succeed)
  yield* events.on(Emitted, () => Effect.ignore(host.use(A, () => Effect.void)))
  again = events.emit(Emitted)
  asked = 0
  yield* again
  yield* settle
  expect(asked).toBe(3)
}))
