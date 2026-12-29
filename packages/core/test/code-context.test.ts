// What the host lets a plugin's code see of whoever caused it to run, for each kind of run (BEH-BR-036, 088, 131, 144, 187, 292).
import { expect } from "@effect/vitest"
import { Context, Effect, Layer, Option, Schema, Scope } from "effect"
import { NextConfig, Annotation, Annotations, Bridger, CurrentActor, CurrentAnnotations, CurrentCorrelation, CurrentPlugin, CurrentTransition, Event, HeldPlugins, Plugin } from "../src/index.js"
import { ActivePlugin } from "../src/Registration.js"
import { A, B, C, ann, closable, pass, service, settle } from "./support.js"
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
    `held ${orNone([...(yield* HeldPlugins)].map(({ id }) => id).sort())}`,
    `actor ${(yield* CurrentActor).id.replace("bridger:", "")}`, `labels ${orNone(labels)}`,
    `part of ${Option.getOrElse(yield* CurrentCorrelation.get, () => "-")}`
  ].join(", ")
})
/** Somebody with everything that a run could inherit: a service, an identity, labels, a correlation. */
const as = (request: string) => <X, E, R>(effect: Effect.Effect<X, E, R>) => effect.pipe(
  Effect.provideService(Outside, "outside"), Effect.provideService(CurrentActor, ann), CurrentCorrelation.with(request),
  Effect.provideService(CurrentAnnotations, Annotations.add(Annotations.add(Annotations.empty, Shared, "x"), Private, "y")))

it.effect("each kind of run sees this of what started it, and nothing else", () => Effect.gen(function* () {
  const seen: Seen = {}, look = (run: string) => seeing(seen, run)
  let reads = 0
  const { host, close } = yield* closable({ config: () => Effect.as(look(++reads === 1 ? "config, for a build" : "config, for reconfigure"), "x") })
  const work = (from: string, b: Plugin.OptionalService<string>) => Effect.gen(function* () {
    const { background, whenAvailable } = yield* Plugin.Runtime
    yield* background(`${from} background`, Effect.andThen(Effect.addFinalizer(() => look(`background, from ${from}: finalizer`)), Effect.andThen(look(`background, from ${from}`), Effect.never)))
    yield* whenAvailable({ b }, () => look(`whenAvailable, from ${from}`))
  })
  const p = Plugin.fromLayer({
    id: "p", requires: [A, Bridger.Events], optional: [B], provides: [Starter], config: Schema.String, health: { check: look("health check"), every: "1 second", timeout: "1 second", failureThreshold: 1 },
    build: Layer.effect(Starter, Effect.gen(function* () {
      yield* look("build")
      const events = yield* Bridger.Events, scope = yield* Effect.scope, runtime = yield* Plugin.Runtime, b = yield* Plugin.Optional(B)
      yield* Effect.addFinalizer(() => look("finalizer"))
      // Effect hands this one no context: it gets that of whoever closes the scope.
      yield* Scope.addFinalizer(scope, look("finalizer, by hand"))
      let emitted = 0, asked = 0
      yield* events.on(Emitted, () => look(++emitted === 1 ? "emit, from a build" : "emit"))
      yield* events.on(Asked, () => look(++asked === 1 ? "parallel, from a build" : "parallel"))
      yield* events.around(Wrapped, (next) => Effect.andThen(look("waterfall"), next))
      yield* events.emit(Emitted)
      yield* events.parallel(Asked)
      yield* work("a build", b)
      return { start: work("a call", b).pipe(Effect.provideService(Plugin.Runtime, runtime), Scope.provide(scope)) }
    }))
  })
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
  yield* as("reconfigure")(host.reconfigure("p", NextConfig.source))
  yield* as("reconfigure")(host.reconfigure("p", NextConfig.value("own")))
  yield* host.awaitIdle()
  yield* close
  expect(seen).toMatchInlineSnapshot(`
    {
      "background, from a build": "outside -, owner p, acts for p, step -, held -, actor unattributed, labels -, part of -",
      "background, from a build: finalizer": "outside -, owner p, acts for p, step -, held -, actor unattributed, labels -, part of -",
      "background, from a call": "outside -, owner p, acts for p, step -, held -, actor unattributed, labels -, part of -",
      "background, from a call: finalizer": "outside -, owner p, acts for p, step -, held -, actor unattributed, labels -, part of -",
      "build": "outside -, owner p, acts for p, step p, held -, actor unattributed, labels -, part of install",
      "config, for a build": "outside -, owner p, acts for p, step p, held -, actor unattributed, labels -, part of install",
      "config, for reconfigure": "outside -, owner -, acts for -, step p, held -, actor unattributed, labels -, part of -",
      "emit": "outside -, owner p, acts for p, step -, held holder+p, actor unattributed, labels shared, part of request",
      "emit, from a build": "outside -, owner p, acts for p, step -, held p, actor unattributed, labels -, part of install",
      "finalizer": "outside -, owner p, acts for p, step p, held -, actor unattributed, labels -, part of reconfigure",
      "finalizer, by hand": "outside -, owner -, acts for p, step p, held -, actor unattributed, labels -, part of reconfigure",
      "health check": "outside -, owner p, acts for p, step -, held p, actor unattributed, labels -, part of -",
      "parallel": "outside -, owner p, acts for p, step -, held holder+p, actor unattributed, labels shared, part of request",
      "parallel, from a build": "outside -, owner p, acts for p, step p, held p, actor unattributed, labels -, part of install",
      "waterfall": "outside -, owner p, acts for p, step -, held holder+p, actor unattributed, labels shared, part of request",
      "waterfall: final": "outside seen, owner -, acts for -, step -, held holder+p, actor u-1, labels private+shared, part of request",
      "whenAvailable, from a build": "outside -, owner p, acts for p, step -, held b, actor unattributed, labels -, part of -",
      "whenAvailable, from a call": "outside -, owner p, acts for p, step -, held b, actor unattributed, labels -, part of -",
    }
  `)
}))
