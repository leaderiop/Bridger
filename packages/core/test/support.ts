// What the tests of a running host share.
import { expect } from "@effect/vitest"
import { Cause, Context, Deferred, Effect, Exit, Layer, Logger, Predicate, Scope, Stream, type Duration } from "effect"
import { TestClock } from "effect/testing"
import { AuditSink, Bridger, ConfigFingerprinter, type ConfigFingerprintFailed, type FingerprintQuery, type GateRefused, OperationGate, type OperationRequest, HostEvent, HeldPlugins, HostSnapshot, type PluginId, type PluginRef, type PluginState, Plugin, type Actor, type AuditRecord, type AuditWriteFailed, type OperationOptions } from "../src/index.js"
import { checkDefinition } from "../src/internal/definition.js"
import { stillHeld } from "../src/Lease.js"
import { closeAfter } from "./watched.js"

export class A extends Context.Service<A, string>()("test/A") {}
export class B extends Context.Service<B, string>()("test/B") {}
export class C extends Context.Service<C, string>()("test/C") {}
export class D extends Context.Service<D, string>()("test/D") {}

/** What has to be there for the test to make sense. */
export const the = <X>(x: X): NonNullable<X> => {
  if (x === undefined || x === null) throw new Error("the test expected a value here")
  return x
}
export const id = (name: string) => ({ id: name, realm: "default" })
export const settle = Effect.gen(function* () { for (let i = 0; i < 40; i++) yield* Effect.yieldNow })
/** Lets time go by, once everything waits for it, and what follows happen. */
export const pass = (time: Duration.Input) => Effect.andThen(settle, Effect.andThen(TestClock.adjust(time), settle))
/** What a list has got since the last time. */
export const next = <X>(list: Array<X>) => Effect.andThen(settle, Effect.sync(() => list.splice(0)))
export const fork = <X, E, R>(effect: Effect.Effect<X, E, R>) => Effect.tap(Effect.forkChild(Effect.exit(effect), { startImmediately: true }), () => settle)
export const ann: Actor = { id: "u-1", kind: "user", display: "Ann" }
/** The context of a request by `ann`. */
export const by = (correlationId: string, reason?: string): OperationOptions & { readonly context: object } => ({ context: { actor: ann, correlationId, ...(reason !== undefined && { reason }) } })
/** As `by`, for a call that must say why. */
export const because = (correlationId: string, reason: string) => ({ context: { actor: ann, correlationId, reason } })
export const states = (s: HostSnapshot) => Object.fromEntries(s.plugins.map((p) => [p.id, p.state]))
export const entry = (host: Bridger.Host, name: string) => Effect.map(host.snapshot, (s) => s.plugins.find((p) => p.id === name))
/** A base of one service. */
export const based = <I, S>(key: Context.Key<I, S>, service: NoInfer<S>) => Bridger.base({ provides: [key], build: Layer.succeed(key, service) })
export const closable = (options?: Bridger.BridgerOptions) => Effect.gen(function* () {
  const scope = yield* Scope.make(), close = Scope.close(scope, Exit.void)
  yield* closeAfter(close)
  return { host: yield* Scope.provide(Bridger.make(options), scope), close }
})
/** Provides `key`; its finalizer logs, after reading everything the plugin requires. */
export const service = <I>(name: string, key: Context.Key<I, string>, requires: Plugin.Keys, log: Array<string> = [], onClose: Effect.Effect<void> = Effect.void): Plugin.Any => Plugin.fromLayer({
  id: name, requires, provides: [key] as const
}, () => Layer.effect(key, Effect.gen(function* () {
    const used: Array<string> = []
    for (const k of requires) used.push(String(yield* k))
    yield* Effect.addFinalizer(() => Effect.andThen(onClose, Effect.sync(() => { log.push(`${name} closed${used.length > 0 ? ` before ${used.join()}` : ""}`) })))
    return name
  })))
/** A definition as an untyped loader hands it over: nobody has checked that its parts fit. */
export const loaded = (given: Partial<Plugin.Any>): Plugin.Any => ({ ...Plugin.fromLayer({ id: "loaded", requires: [], provides: [] }, () => Layer.empty), ...given })
/** What code that nobody has checked passes for an `X`. */
export const untyped = <X>(x: unknown): X => {
  const passes = (given: unknown): given is X => given === x
  if (passes(x)) return x
  throw new Error("it always does")
}
/** Its build fails. */
export const broken = (name: string, message = "broken"): Plugin.Any => Plugin.fromLayer({ id: name, requires: [], provides: [] }, () => Layer.effectDiscard(Effect.fail(message)))
/** Provides `key` once `until` is over. */
export const rising = <I>(name: string, key: Context.Key<I, string>, until: Effect.Effect<void>): Plugin.Any => Plugin.fromLayer({ id: name, requires: [], provides: [key] as const }, () => Layer.effect(key, Effect.as(until, name)))
/** Provides `A`, told apart by its version and digest. */
export const digested = (version: string, build: Effect.Effect<string, string> = Effect.succeed(version)): Plugin.Any => Plugin.fromLayer({ id: "a", requires: [], provides: [A], meta: { version, digest: `sha-${version}` } }, () => Layer.effect(A, build))
/** b and c use a; d uses both. */
export const diamond = (log: Array<string> = []) => [service("a", A, [], log), service("b", B, [A], log), service("c", C, [A], log), service("d", D, [B, C], log)]
export const chain = (log: Array<string> = []) => [service("a", A, [], log), service("b", B, [A], log)]
/** Whatever becomes of them: a test may want one that fails. */
export const installed = (plugins: ReadonlyArray<Plugin.Any>, options?: Bridger.BridgerOptions) => Effect.gen(function* () {
  const { close, host } = yield* closable(options)
  for (const plugin of plugins) yield* host.install(plugin, { onFailure: "report" })
  yield* host.awaitIdle()
  return { host, close }
})
/** Holds a lease on `key` until `gate` opens; logs how the callback ended. */
export const holding = <I>(host: Bridger.Host, key: Context.Key<I, string>, gate: Deferred.Deferred<void>, log: Array<string> = []) =>
  Effect.forkChild(Effect.exit(host.use(key, (x) => Effect.as(Deferred.await(gate), x).pipe(Effect.onExit((exit) => Effect.sync(() => { log.push(Exit.isSuccess(exit) ? "callback done" : "callback interrupted") }))))))
export const failureOf = (exit: Exit.Exit<unknown, unknown>) => Exit.isFailure(exit) ? Cause.squash(exit.cause) : undefined
/** The ids of the plugins that the fiber still holds. */
export const heldIds = Effect.map(HeldPlugins, (holds) => Array.from(stillHeld(holds), ({ id }) => id).sort())
/** What a call fails with, whichever call it is. */
export const errorOf = (call: Effect.Effect<unknown, unknown>) => Effect.flip(call)
/** What vitest matches in part. Its own functions return `any`. */
export const containing = (text: string): unknown => expect.stringContaining(text)
export const matching = (pattern: RegExp): unknown => expect.stringMatching(pattern)
export const including = (fields: object): unknown => expect.objectContaining(fields)
/** `x`, but for what `change` says otherwise. */
export const changed = <X extends object>(x: X, change: Partial<X>): X => new Proxy(x, { get: (target, name): unknown => Reflect.get(Object.hasOwn(change, name) ? change : target, name) })
/** A field of something of which nothing is known. */
export const field = (x: unknown, name: string): unknown => Predicate.hasProperty(x, name) ? x[name] : undefined
/** The events from here on, by type, plugin and what sets them apart. */
export const recorder = (host: Bridger.Host) => Effect.gen(function* () {
  const seen: Array<HostEvent> = []
  yield* Effect.forkChild(Stream.runForEach(host.events, (e) => Effect.sync(() => { seen.push(e) })))
  yield* settle
  seen.length = 0
  return seen
})
export const brief = (e: HostEvent) => {
  const { type } = e, name = "plugin" in e && e.plugin ? ` ${e.plugin.id}` : ""
  if (type === "state-changed") return `${e.from}>${e.to}${name} ${e.trigger}`
  if (type === "config-updated") return `${type}${name} ${e.paths.join()}`
  if (type === "stop-aborted") return `${type}${name}${e.endsIntent ? ` ends ${e.endsIntent}` : ""}`
  if (type === "stop-resumed") return `${type}${name} ${e.by}${e.endsIntent ? ` ends ${e.endsIntent}` : ""}`
  if (type === "drain-timeout" || type === "stop-parked") return `${type}${name} ${e.leases}${e.target ? ` for ${e.target.id}` : ""}`
  if (type === "lease-revoked") return `${type}${name} ${e.leases}`
  if (type === "lease-timeout") return `${type}${name} ${e.serviceId}`
  if (type === "build-finished") return `${type}${name} ${e.outcome}${e.stale ? " stale" : ""}${e.discardedFailures ? ` ${e.discardedFailures}` : ""}`
  if (type === "build-flapping") return `${type}${name} ${e.discardedFailures}`
  return `${type}${name}`
}
/** Collects what a host hands over; `take` stands in for the store and may refuse, wait or die. */
export const audit = (take: (record: AuditRecord) => Effect.Effect<void, AuditWriteFailed> = () => Effect.void) => {
  const records: Array<AuditRecord> = []
  return { records, wired: Effect.provideService(AuditSink, { record: (r) => Effect.andThen(Effect.suspend(() => take(r)), Effect.sync(() => { records.push(r) })) }) }
}
/** Keeps what it is asked, and answers with `decide`. */
export const gate = (decide: (request: OperationRequest) => Effect.Effect<void, GateRefused> = () => Effect.void) => {
  const asked: Array<OperationRequest> = []
  return { asked, guarded: Effect.provideService(OperationGate, { authorize: (r) => Effect.suspend(() => { asked.push(r); return decide(r) }) }) }
}
interface Field { readonly path: string; readonly value: unknown }
export const stamp = (value: unknown) => `fp:${String(JSON.stringify(value)).replace(/[^A-Za-z0-9._:-]/g, "_")}`
/** Stamps all but `secret`, and keeps what it is asked; `answer` can say something else. */
export const fingerprints = (answer: (field: Field) => Effect.Effect<string, ConfigFingerprintFailed> = ({ value }) => Effect.succeed(stamp(value))) => {
  const selected: Array<FingerprintQuery & { readonly paths: ReadonlyArray<string> }> = [], asked: Array<FingerprintQuery & { readonly entries: ReadonlyArray<Field> }> = []
  return { selected, asked, stamped: Effect.provideService(ConfigFingerprinter, {
    forChange: (query) => Effect.sync(() => {
      const paths: Array<string> = [], entries: Array<Field> = []
      selected.push({ ...query, paths })
      return (path) => {
        // Once it has seen a value, it is asked about no other field.
        expect(entries).toEqual([])
        paths.push(path)
        return path === "secret" ? undefined : (value) => Effect.suspend(() => {
          if (entries.push({ path, value }) === 1) asked.push({ ...query, entries })
          return answer({ path, value })
        })
      }
    })
  }) }
}
/** "remove b completed", and what sets it apart. */
export const told = (r: AuditRecord) => [r.operation, r.target?.id, r.phase === "system" ? undefined : r.phase, r.noop && "noop", r.after?.state !== undefined && r.phase === "system" ? `>${r.after.state}` : undefined, r.configChange && `{${r.configChange.paths.join()}}`, r.error?._tag].filter((x) => x).join(" ")
/** Without the lines that tell the ordinary course of things. */
export const logged = () => {
  const lines: Array<string> = []
  return { lines, layer: Logger.layer([Logger.make(({ logLevel, message }) => { if (logLevel !== "Info") lines.push(`${logLevel} ${String(message)}`) })]) }
}
/** What is wrong with a definition by itself. */
export const problemOf = (def: Plugin.Installable): string | undefined => {
  const error = checkDefinition(def)
  return error && (error._tag === "InvalidDefinition" ? error.reason : `needs ${error.engine} ${error.range}`)
}
/** `plugin`, whose build also asks for this check. That gets what the plugin requires and provides. */
export const withHealth = (plugin: Plugin.Any, check: Effect.Effect<unknown, unknown, never> | Effect.Effect<unknown, unknown, unknown>, options: Plugin.HealthOptions = {}): Plugin.Any => ({
  ...plugin, build: Layer.effectContext(Effect.gen(function* () {
    const { checkHealth } = yield* Plugin.Runtime, services = Context.merge(yield* Effect.context<unknown>(), yield* Layer.build(plugin.build))
    // Not all of the context: with that the check would pass for the build.
    yield* checkHealth(Effect.asVoid(Effect.provideContext(check, Context.pick(...plugin.requires, ...plugin.provides)(services))), { every: "1 second", timeout: "1 second", failureThreshold: 1, ...options })
    return Context.pick(...plugin.provides)(services)
  }))
})
/** For `whenAvailable` called from outside the build, with keys that the plugin lists in `optional`: that alone is what the compiler asks for. */
export const listed = <X, E, R, I, S>(key: Context.Key<I, S>, effect: Effect.Effect<X, E, R>) => Effect.provideService(effect, Plugin.Optional(key), untyped<Plugin.OptionalService<S>>({}))
/** What became of these, and of what belongs to them, once none of them changes by itself any more. */
export const settledIn = <E>(of: { readonly awaitIdle: (options: { readonly plugins: ReadonlyArray<PluginRef>; readonly timeout?: Duration.Input }) => Effect.Effect<Pick<HostSnapshot, "plugins">, E>; readonly id?: string }, refs: ReadonlyArray<PluginRef>, options: { readonly timeout?: Duration.Input } = {}) =>
  Effect.map(of.awaitIdle({ ...options, plugins: refs }), ({ plugins }) => refs.flatMap((ref): ReadonlyArray<PluginId & { readonly state: PluginState | "uninstalled" }> => {
    const { id, realm = of.id ?? "default" } = typeof ref === "string" ? { id: ref } : ref, all = plugins.filter((x) => x.realm === realm && (x.id === id || x.id.startsWith(`${id}/`)))
    return all.length > 0 ? all : [{ id, realm, state: "uninstalled" as const }]
  }))
