// What the compiler must allow and refuse of a host's own types.
import { Context, Effect, Layer, Schema, type Scope } from "effect"
import { expect, test } from "tstyche"
import { type DefinitionError, type RemoveAllFailed, type ReconcileError, AuditSink, IdGenerator, NextConfig, type NotActive, type ApplyRolledBack, type PartialApply, type ReconcileFailure, type ReconcileOptions, type ResolutionRefused, type IncompatibleEngine, Bridger, Desired, type DesiredPlugin, Interception, type Refusal, type ActivationFailed, type AuditUnavailable, type ConfigFingerprintUnavailable, OperationRejected, OperationGate, GateRefused, type HostEvent, type HostSnapshot, type CleanupError, type IncompatibleContract, type KeyMismatch, type ConfigInvalid, type Conflict, type DependencyCycle, type DrainTimeout, type DuplicatePlugin, type DuplicateProvider, type Host, type HostClosed, type InstallError, type InvalidDefinition, type LeaseRevoked, type LeaseTimeout, Plugin, type PluginHandle, type PluginId, type PluginInspection, type Failure, type RealmHandle, type ReplaceOptions, type ReplaceRolledBack, type ServiceUnavailable, type SettleTimeout, type Superseded, type UnknownPlugin, type UnknownRealm, type InvalidRealm, type DuplicateRealm, type RealmInUse, type WouldDeadlock } from "../../src/index.js"
import { TestHost } from "../../src/testing/TestHost.js"

declare const host: Bridger.Host
declare const handle: PluginHandle
declare const realm: RealmHandle
declare const placed: { readonly plugin: Plugin.Any; readonly realm: string }
declare const options: ReconcileOptions
declare const row: { readonly id: string; readonly plugin: Plugin.Any }

test("the host's key names its type, and what `make` and the key yield", () => {
  expect<Bridger.Host>().type.toBe<Host>()
  expect<Effect.Success<ReturnType<typeof Bridger.make>>>().type.toBe<Bridger.Host>()
  expect<Effect.Success<typeof Bridger.Host>>().type.toBe<Bridger.Host>()
})

test("a handle is not a reference: only its name can be given to an operation of the host", () => {
  expect(host.inspect).type.toBeCallableWith("a")
  expect(host.inspect).type.toBeCallableWith(handle.plugin)
  expect(host.inspect).type.not.toBeCallableWith(handle)
  expect(handle.plugin).type.toBe<PluginId>()
})

test("an inspection says of a state what the snapshot says of it", () => {
  type Seen<S extends string> = Extract<PluginInspection, { readonly state: S }>
  expect<Seen<"failed">["failure"]>().type.toBe<Failure>()
  expect<Seen<"waiting">["missingServiceIds"]>().type.toBe<ReadonlyArray<string>>()
  expect<Seen<"active">>().type.not.toHaveProperty("failure")
  expect<PluginInspection["leases"]>().type.toBe<number>()
  expect<PluginInspection["parked"]>().type.toBe<boolean>()
})

test("what goes with a state is there once that state is known, and only then", () => {
  type Changed<To extends string> = Extract<HostEvent, { readonly type: "state-changed"; readonly to: To }>
  expect<Changed<"stopping">["reason"]>().type.not.toBeAssignableFrom<undefined>()
  expect<Changed<"failed">["failure"]>().type.toBe<ActivationFailed["failure"]>()
  expect<Extract<HostEvent, { readonly type: "state-changed" }>>().type.not.toBeAssignableFrom<Omit<Changed<"stopping">, "reason">>()
  expect<Extract<ActivationFailed["failure"], { readonly phase: "cleanup" }>["causes"]>().type.toBe<ReadonlyArray<{ readonly message: string }>>()
  type Trail = HostSnapshot["audit"]
  expect<Trail>().type.toBeAssignableFrom<{ readonly state: "unwired" }>()
  expect<Trail>().type.not.toBeAssignableFrom<{ readonly state: "degraded" }>()
})

test("a gate answers with its own error, and who refused is told by the type", () => {
  const port = (answer: Effect.Effect<void, GateRefused>) => OperationGate.of({ authorize: () => answer })
  expect(port).type.toBeCallableWith(new GateRefused({ reason: "no" }))
  expect(port).type.not.toBeCallableWith(new OperationRejected({ operation: "remove", refusal: { by: "gate", reason: "no" } }))
  expect<Extract<OperationRejected["refusal"], { readonly by: "host" }>["reason"]>().type.toBe<"gate-timeout" | "gate-defect" | "caller-interrupted" | "definition-changed" | "config-changed">()
})

test("the phase and code of a failure are closed lists", () => {
  expect<ActivationFailed["failure"]["phase"]>().type.toBe<"load" | "build" | "activation" | "runtime" | "cleanup">()
  expect<ActivationFailed["failure"]["code"]>().type.toBe<"LoadFailed" | "InvalidDefinition" | "ManifestMismatch" | "BuildFailed" | "BuildTimeout" | "UndeclaredAccess" | "ConfigInvalid" | "KeyMismatch" | "InterceptionFailed" | "ResolutionRefused" | "NotProvided" | "RuntimeFailed" | "CleanupFailed">()
})

class Db extends Context.Service<Db, { readonly query: () => number }>()("types/Db") {}
class Log extends Context.Service<Log, string>()("types/Log") {}
declare const effectOf: <A, E, R>(effect: Effect.Effect<A, E, R>) => { readonly a: A; readonly e: E; readonly r: R }

test("a callback gets the services under the names of their keys, and keeps its own result, errors and requirements", () => {
  const call = effectOf(host.useAll({ db: Db, log: Log }, ({ db, log }) => {
    expect(db).type.toBe<{ readonly query: () => number }>()
    expect(log).type.toBe<string>()
    return Effect.andThen(Log, Effect.fail("mine" as const))
  }))
  expect(call.a).type.toBe<never>()
  expect(call.e).type.toBe<"mine" | HostClosed | ServiceUnavailable | KeyMismatch | ResolutionRefused | LeaseRevoked | LeaseTimeout>()
  expect(call.r).type.toBe<Log>()
  expect(host.useAll).type.not.toBeCallableWith({ db: 1 }, () => Effect.void)
  expect(effectOf(host.use(Db, (db) => Effect.succeed(db.query()))).a).type.toBe<number>()
})

test("a scoped lease needs a scope and cannot time out; a removal says all that can stop it", () => {
  const lease = effectOf(host.lease({ log: Log, db: Db }))
  expect(lease.a).type.toBe<{ readonly log: string; readonly db: { readonly query: () => number } }>()
  expect(lease.e).type.toBe<HostClosed | ServiceUnavailable | KeyMismatch | ResolutionRefused>()
  expect(lease.r).type.toBe<Scope.Scope>()
  expect(effectOf(host.remove("a")).e).type.toBe<Refusal | UnknownPlugin | CleanupError | DrainTimeout | WouldDeadlock | HostClosed>()
  expect(host.remove).type.not.toBeCallableWith(handle)
})

test("a realm takes the ids of its own plugins, and its calls may find that it is gone; the host's own realm is always there", () => {
  const defined = effectOf(host.defineRealm("tenant", { isolate: [Db] })), found = effectOf(host.realm("tenant"))
  expect(defined.a).type.toBe<RealmHandle>()
  expect(found.a).type.toBe<RealmHandle>()
  expect(found.e).type.toBe<UnknownRealm>()
  expect(realm.remove).type.toBeCallableWith("a")
  expect(effectOf(realm.lease({ log: Log })).e).type.toBe<HostClosed | ServiceUnavailable | KeyMismatch | ResolutionRefused | UnknownRealm>()
  expect(effectOf(realm.install(Plugin.group({ id: "suite" }, []))).e).type.toBe<InstallError | UnknownRealm>()
  expect(effectOf(host.install(Plugin.group({ id: "suite" }, []))).e).type.toBe<InstallError>()
  // One way to name a realm: the thing that was given for it.
  expect(host.use).type.not.toBeCallableWith(Log, Effect.succeed, { realm: "tenant" })
  expect(host.lease).type.not.toBeCallableWith({ log: Log }, { realm: "tenant" })
  expect(host.install).type.not.toBeCallableWith(Plugin.group({ id: "suite" }, []), { realm: "tenant" })
  expect(host.reconcile).type.not.toBeCallableWith([placed])
  expect(effectOf(host.awaitSettled(["a", { id: "b", realm: "tenant" }])).e).type.toBe<SettleTimeout | WouldDeadlock | HostClosed>()
  expect(effectOf(realm.awaitSettled(["a"])).e).type.toBe<SettleTimeout | WouldDeadlock | HostClosed | UnknownRealm>()
  expect(effectOf(host.requireActive(["a"])).e).type.toBe<NotActive | WouldDeadlock | HostClosed>()
  expect(effectOf(realm.requireActive(["a"], { timeout: "1 second" })).e).type.toBe<NotActive | WouldDeadlock | HostClosed | UnknownRealm>()
  // What a realm reports is what its handle takes. One of another realm is a defect.
  expect(realm.awaitSettled).type.toBeCallableWith([{ id: "b", realm: "tenant" }])
  expect(realm.remove).type.toBeCallableWith({ id: "b", realm: "tenant" })
  expect(host.awaitSettled).type.not.toBeCallableWith("a")
  // The definition in place of the id says which configuration fits.
  const tuned = Plugin.define({ id: "tuned", config: Schema.Struct({ port: Schema.Number }) }, () => Effect.void)
  expect(host.reconfigure).type.toBeCallableWith(tuned, NextConfig.value({ port: 1 }))
  expect(host.reconfigure).type.not.toBeCallableWith(tuned, NextConfig.value({ prot: 1 }))
  expect(host.reconfigure).type.toBeCallableWith("tuned", NextConfig.value({ prot: 1 }))
  expect(host.reconfigure).type.toBeCallableWith({ id: "tuned", realm: "tenant" }, NextConfig.source)
  expect(host.remove).type.toBeCallableWith(tuned)
  expect(host.reconcile).type.toBeCallableWith([], { prune: false })
  expect(host.reconcile).type.not.toBeCallableWith([], { prune: { drain: "1 second" } })
  expect(Desired.overlay).type.not.toBeCallableWith([], [placed])
  expect(effectOf(realm.reconcile([{ plugin: row.plugin }])).e).type.toBe<Exclude<Refusal, OperationRejected> | HostClosed | UnknownRealm>()
  expect(host.replace).type.not.toBeCallableWith(Plugin.group({ id: "suite" }, []), { config: NextConfig.source, realm: "tenant" })
})

test("an operation fails only with what its row of the legality tables allows", () => {
  type Stop = Refusal | UnknownPlugin | CleanupError | DrainTimeout | WouldDeadlock | HostClosed | Conflict | Superseded
  expect(effectOf(host.restart("a")).e).type.toBe<Stop>()
  expect(effectOf(handle.restart()).e).type.toBe<Stop>()
  expect(effectOf(host.disable("a")).e).type.toBe<Stop>()
  type Replace = Stop | DefinitionError | ConfigInvalid | ConfigFingerprintUnavailable
  const plain = Plugin.group({ id: "suite" }, []), limits: ReplaceOptions = {}
  expect(host.replace(plain)).type.toBe<Effect.Effect<PluginHandle<never>, Replace>>()
  expect(host.replace(plain, { config: NextConfig.source, drain: "forever" })).type.toBe<Effect.Effect<PluginHandle<never>, Replace>>()
  expect(realm.replace(plain, { config: NextConfig.source, rollback: plain })).type.toBe<Effect.Effect<PluginHandle<never>, Replace | ReplaceRolledBack | UnknownRealm>>()
  // It may have one.
  expect(host.replace(plain, { config: NextConfig.source, ...limits })).type.toBe<Effect.Effect<PluginHandle<never>, Replace | ReplaceRolledBack>>()
  expect(effectOf(host.reconfigure("a", NextConfig.value({ port: 1 }))).e).type.toBe<Stop | ConfigInvalid | ConfigFingerprintUnavailable>()
  expect(effectOf(host.enable("a")).e).type.toBe<Refusal | UnknownPlugin | Conflict | InvalidDefinition | IncompatibleEngine | DuplicatePlugin | DuplicateProvider | DependencyCycle | IncompatibleContract | WouldDeadlock | HostClosed>()
  expect(effectOf(host.retry("a")).e).type.toBe<Refusal | UnknownPlugin | Conflict | WouldDeadlock | HostClosed>()
  expect(effectOf(host.abort("a")).e).type.toBe<Refusal | UnknownPlugin | Conflict | HostClosed>()
  expect(effectOf(host.retryCleanup("a")).e).type.toBe<Refusal | UnknownPlugin | Conflict | CleanupError | WouldDeadlock | HostClosed>()
  expect(effectOf(host.defineRealm("tenant", { isolate: [Db] })).e).type.toBe<Refusal | InvalidRealm | DuplicateRealm | HostClosed>()
  expect(effectOf(host.retireRealm("tenant")).e).type.toBe<Refusal | UnknownRealm | RealmInUse | HostClosed>()
  expect(host.replace).type.not.toBeCallableWith("a")
  expect(effectOf(host.removeAll()).e).type.toBe<ReconcileError | RemoveAllFailed>()
  expect(effectOf(realm.removeAll({ drain: "forever" })).e).type.toBe<ReconcileError | RemoveAllFailed | UnknownRealm>()
  // The host can always be shut down, whatever the state of its audit trail.
  // The gate answers for each change of a list, so its refusal is in the report.
  expect(effectOf(host.reconcile([])).e).type.toBe<Exclude<Refusal, OperationRejected> | HostClosed>()
  // What only a call with `atomic` fails with, its type says only then.
  expect(effectOf(host.reconcile([], { atomic: false })).e).type.toBe<Exclude<Refusal, OperationRejected> | HostClosed>()
  expect(effectOf(host.reconcile([], { atomic: true, drain: "1 second" })).e).type.toBe<ReconcileFailure<true>>()
  expect(effectOf(host.reconcile([], options)).e).type.toBe<ReconcileFailure<true>>()
  expect<ReconcileFailure<true>>().type.toBe<Exclude<Refusal, OperationRejected> | HostClosed | ApplyRolledBack | PartialApply | WouldDeadlock>()
  expect(host.reconcile).type.not.toBeCallableWith([], { atomic: "yes" })
  expect(host.reconcile).type.not.toBeCallableWith([{ id: "a" }])
  expect(host.reconcile).type.toBeCallableWith([{ plugin: row.plugin, config: 1 }])
  // The plugin says what it is called: a row that has a name of its own does not pass for an entry.
  expect(host.reconcile).type.not.toBeCallableWith([row])
  expect(Desired.overlay).type.toBeCallableWith([{ plugin: row.plugin }], [{ plugin: row.plugin }, { id: "a", disabled: true }])
  expect(Desired.overlay).type.not.toBeCallableWith([{ plugin: row.plugin }], [row])
  // The entries alone are what the host is given.
  expect(host.reconcile).type.not.toBeCallableWith(Desired.overlay([], []))
  expect(host.reconcile).type.toBeCallableWith(Desired.overlay([], []).entries)
  // The gate is asked only about one that a plugin asks for.
  expect(effectOf(host.shutdown()).e).type.toBe<Exclude<Refusal, AuditUnavailable> | WouldDeadlock>()
  expect<Effect.Error<ReturnType<typeof host.acknowledgeAuditDegraded>>>().type.toBe<Refusal | HostClosed>()
  expect(host.acknowledgeAuditDegraded).type.not.toBeCallableWith()
  expect(host.acknowledgeAuditDegraded).type.not.toBeCallableWith({})
  expect(host.acknowledgeAuditDegraded).type.not.toBeCallableWith({ context: { actor: { id: "u-1", kind: "user" as const } } })
  expect(host.acknowledgeAuditDegraded).type.toBeCallableWith({ context: { actor: { id: "u-1", kind: "user" as const }, reason: "looked" } })
})

test("an interception is made for its key: it takes and gives that service, and no literal passes for one", () => {
  expect(Interception.make({ key: Db, wrap: (db) => ({ query: () => db.query() + 1 }) })).type.toBe<Interception<{ readonly query: () => number }>>()
  expect(Interception.make).type.not.toBeCallableWith({ key: Db, wrap: () => "no database" })
  expect(Interception.make).type.not.toBeCallableWith({ key: Db, wrap: (n: number) => n * 2 })
  const suite = Plugin.group({ id: "suite" }, [])
  expect(host.install).type.toBeCallableWith(suite, { interceptions: [Interception.make({ key: Log, wrap: (log) => log }), Interception.make({ id: "slow", key: Db, wrap: (db) => db })] })
  expect(host.install).type.not.toBeCallableWith(suite, { interceptions: [{ key: Db, wrap: (n: number) => n * 2 }] })
  expect(host.defineRealm).type.not.toBeCallableWith("tenant", { isolate: [], interceptions: [{ key: Db, wrap: (n: number) => n * 2 }] })
  expect(Bridger.make).type.toBeCallableWith({ interceptions: [Interception.make({ key: Db, wrap: (db) => db })] })
  expect(Bridger.make).type.not.toBeCallableWith({ interceptions: [{ key: Db, wrap: (n: number) => n * 2 }] })
})

test("a configuration has the encoded form of the plugin's own schema; where only `Any` is known, it can be anything", () => {
  const tuned = Plugin.fromLayer({ id: "tuned", requires: [], provides: [], config: Schema.Struct({ port: Schema.NumberFromString, host: Schema.optionalKey(Schema.String) }), build: Layer.empty })
  const plain = Plugin.group({ id: "suite" }, []), loaded: Plugin.Any = tuned
  expect(host.install).type.toBeCallableWith(tuned, { config: { port: "1" } })
  expect(host.install).type.toBeCallableWith(tuned)
  expect(host.install).type.not.toBeCallableWith(tuned, { config: { port: 1 } })
  expect(host.install).type.not.toBeCallableWith(tuned, { config: { port: "1", hots: "db" } })
  expect(host.install).type.not.toBeCallableWith(plain, { config: {} })
  expect(host.install).type.toBeCallableWith(loaded, { config: 1 })
  expect(host.replace).type.toBeCallableWith(tuned, { config: NextConfig.value({ port: "1" }), rollback: plain })
  expect(host.replace).type.not.toBeCallableWith(tuned, { config: NextConfig.value({ prot: "1" }) })
  expect(host.replace).type.not.toBeCallableWith(plain, { config: NextConfig.value({}) })
  expect(host.replace).type.toBeCallableWith(loaded, { config: NextConfig.value(1) })
})

test("each entry of a list has the configuration of its own plugin; one that is held apart from it can have any", () => {
  const tuned = Plugin.fromLayer({ id: "tuned", requires: [], provides: [], config: Schema.Struct({ port: Schema.Number, host: Schema.optionalKey(Schema.String) }), build: Layer.empty })
  const text = Plugin.fromLayer({ id: "text", requires: [], provides: [], config: Schema.String, build: Layer.empty }), plain = Plugin.group({ id: "suite" }, []), loaded: Plugin.Any = tuned
  expect(host.reconcile).type.toBeCallableWith([{ plugin: tuned, config: { port: 1 } }, { plugin: text, config: "x" }, { plugin: plain, disabled: true }, { plugin: tuned }, { plugin: loaded, config: 1 }])
  // The entry before it does not make up for it.
  expect(host.reconcile).type.not.toBeCallableWith([{ plugin: text, config: "x" }, { plugin: tuned, config: { port: "1" } }])
  expect(host.reconcile).type.not.toBeCallableWith([{ plugin: tuned, config: { port: 1, hots: "db" } }])
  expect(host.reconcile).type.not.toBeCallableWith([{ plugin: tuned, cofnig: { port: 1 } }])
  expect(host.reconcile).type.not.toBeCallableWith([{ plugin: plain, config: {} }])
  const kept: ReadonlyArray<DesiredPlugin> = [{ plugin: tuned, config: { port: 1 } }]
  expect(host.reconcile).type.toBeCallableWith(kept)
  expect(host.reconcile).type.toBeCallableWith([...kept, { plugin: tuned }])
  expect(host.reconcile).type.toBeCallableWith([tuned, text].map((plugin) => ({ plugin })), { scope: "mine" })
})

test("a replace says what the new version gets, as the old one's own configuration goes with it; one without a schema gets none", () => {
  const tuned = Plugin.fromLayer({ id: "tuned", requires: [], provides: [], config: Schema.Struct({ port: Schema.optionalKey(Schema.Number) }), build: Layer.empty })
  const plain = Plugin.group({ id: "suite" }, []), loaded: Plugin.Any = plain
  const { replace } = host
  expect(replace).type.not.toBeCallableWith(tuned)
  expect(replace).type.not.toBeCallableWith(tuned, { drain: "forever" })
  expect(replace).type.toBeCallableWith(tuned, { config: NextConfig.source, drain: "forever" })
  expect(replace).type.toBeCallableWith(plain)
  expect(replace).type.toBeCallableWith(plain, { config: NextConfig.source, drain: "forever" })
  // It may have one.
  expect(replace).type.not.toBeCallableWith(loaded)
  expect(replace).type.toBeCallableWith(loaded, { config: NextConfig.source })
  expect(realm.replace).type.not.toBeCallableWith(tuned)
})

test("every call that can stop a plugin says what its limit means, in one word; the error says what that came to", () => {
  const limits = { drain: "1 second", onDrainTimeout: "abort" } as const, suite = Plugin.group({ id: "suite" }, [])
  for (const call of [host.restart, host.remove, host.disable, realm.restart]) {
    expect(call).type.toBeCallableWith("a", limits)
    expect(call).type.not.toBeCallableWith("a", { force: true })
    expect(call).type.not.toBeCallableWith("a", { onDrainTimeout: "force" })
  }
  expect(host.replace).type.toBeCallableWith(suite, { config: NextConfig.source, ...limits })
  expect(host.reconfigure).type.toBeCallableWith("a", NextConfig.source, limits)
  expect(host.enable).type.not.toBeCallableWith("a", limits)
  expect(host.reconcile).type.toBeCallableWith([], { prune: false, ...limits })
  expect<Extract<DrainTimeout["stop"], { readonly state: "parked" }>["because"]>().type.toBe<"asked" | "provider-stopping" | "remove">()
  expect<Extract<DrainTimeout["stop"], { readonly state: "undone" }>>().type.not.toHaveProperty("because")
})

test("a reconfigure says what to: a value, or the source; what comes third is not taken for either", () => {
  const by = { context: { actor: { id: "ada", kind: "user" } } } as const
  expect(host.reconfigure).type.toBeCallableWith("a", NextConfig.value(undefined), by)
  expect(host.reconfigure).type.toBeCallableWith("a", NextConfig.source, by)
  expect(host.reconfigure).type.not.toBeCallableWith("a", by)
  expect(host.reconfigure).type.not.toBeCallableWith("a", undefined, by)
  expect(host.reconfigure).type.not.toBeCallableWith("a")
})

test("a configuration source is told the realm, and one that takes the id for all it gets does not compile", () => {
  const ofBoth = ({ id, realm }: { readonly id: string; readonly realm: string }) => Effect.succeed(`${realm}/${id}`), ofId = (id: string) => Effect.succeed(id)
  expect(Bridger.make).type.toBeCallableWith({ config: ofBoth })
  expect(Bridger.make).type.not.toBeCallableWith({ config: ofId })
  expect(host.defineRealm).type.toBeCallableWith("tenant", { isolate: [], config: ofBoth })
  expect(host.defineRealm).type.not.toBeCallableWith("tenant", { isolate: [], config: ofId })
})
test("the base yields all that it declares, and says which keys those are", () => {
  class Cache extends Context.Service<Cache, number>()("types/Cache") {}
  const log = Layer.effect(Log, Effect.fail("no log" as const)), needy = Layer.effect(Log, Effect.andThen(Cache, Effect.never))
  expect(Bridger.base({ provides: [Log], build: log })).type.toBe<Bridger.Base<"no log">>()
  expect(Bridger.base).type.not.toBeCallableWith({ provides: [Log, Cache], build: log })
  // It has no plugin to ask.
  expect(Bridger.base).type.not.toBeCallableWith({ provides: [Log], build: needy })
  // A context, a layer or a plain object does not say it, or was not compared.
  expect<Bridger.BridgerOptions<"no log">>().type.not.toBeAssignableFrom<{ base: typeof log }>()
  expect<Bridger.BridgerOptions>().type.not.toBeAssignableFrom<{ base: { provides: Plugin.Keys; build: Layer.Layer<never> } }>()
  expect(Bridger.make({ base: Bridger.base({ provides: [Log], build: log }) })).type.toBeAssignableTo<Effect.Effect<Bridger.Host, "no log", Scope.Scope>>()
})

test("a host that requires a port needs it from whoever makes it", () => {
  const requires = [OperationGate, AuditSink] as const, gate = Layer.succeed(OperationGate, { authorize: () => Effect.void })
  expect(Bridger.layer()).type.toBe<Layer.Layer<Bridger.Host>>()
  expect(Bridger.layer({ requires })).type.toBe<Layer.Layer<Bridger.Host, never, OperationGate | AuditSink>>()
  expect(Bridger.layer({ requires: [OperationGate] }).pipe(Layer.provide(gate))).type.toBe<Layer.Layer<Bridger.Host>>()
  expect(Layer.mergeAll(Bridger.layer({ requires: [OperationGate] }), gate)).type.not.toBeAssignableTo<Layer.Layer<Bridger.Host | OperationGate>>()
  expect(Bridger.make({ requires: [OperationGate] })).type.toBe<Effect.Effect<Bridger.Host, never, Scope.Scope | OperationGate>>()
  expect(TestHost.make({ requires: [OperationGate, IdGenerator] })).type.toBe<Effect.Effect<TestHost, never, Scope.Scope | OperationGate>>()
  expect(Bridger.layer).type.not.toBeCallableWith({ requires: [Bridger.Events] })
})

test("a handle knows the configuration of its plugin, and a list can hold the handles of different plugins", () => {
  const tuned = Plugin.define({ id: "tuned", config: Schema.Struct({ port: Schema.Number }) }, () => Effect.void)
  const mine = Effect.runSync(host.install(tuned)), none = Effect.runSync(host.install(Plugin.define({ id: "none" }, () => Effect.void)))
  type Next<H> = H extends PluginHandle<infer Raw> ? Raw : never
  expect<Next<typeof mine>>().type.toBe<{ readonly port: number }>()
  expect(mine.reconfigure(NextConfig.value({ port: 1 }), { drain: "forever" })).type.toBeAssignableTo<Effect.Effect<void, unknown>>()
  expect<Next<typeof none>>().type.toBe<never>()
  expect([mine, none]).type.toBeAssignableTo<ReadonlyArray<PluginHandle>>()
})

test("a change of an entry fits the configuration of its plugin, of which it may leave out any part", () => {
  const tuned = Plugin.fromLayer({ id: "tuned", requires: [], provides: [], config: Schema.Struct({ port: Schema.Number, deep: Schema.Struct({ on: Schema.Boolean, list: Schema.Array(Schema.Number) }) }), build: Layer.empty })
  expect(Desired.change).type.toBeCallableWith(tuned, { config: { deep: { on: true } } })
  expect(Desired.change).type.toBeCallableWith(tuned, { disabled: true })
  expect(Desired.change).type.not.toBeCallableWith(tuned, { config: { prot: 1 } })
  expect(Desired.change).type.not.toBeCallableWith(tuned, { config: { deep: { on: 1 } } })
})
