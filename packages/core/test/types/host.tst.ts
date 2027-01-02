// What the compiler must allow and refuse of a host's own types.
import { Context, Effect, Layer, Schema, type Scope } from "effect"
import { expect, test } from "tstyche"
import { type DefinitionError, type IncompatibleEvent, type ListNotApplied, type OnListFailure, AuditSink, IdGenerator, type NotActive, type ApplyRolledBack, type PartialApply, type PlanStale, type ReconcileFailure, type ReconcilePlan, type ReconcileOptions, type ResolutionRefused, type IncompatibleEngine, Bridger, Desired, type DesiredPlugin, Interception, MandatoryInterception, type NamedInterception, type Refusal, type ActivationFailed, type AuditUnavailable, type ConfigFingerprintUnavailable, OperationRejected, OperationGate, GateRefused, type HostEvent, type HostSnapshot, type CleanupError, type IncompatibleContract, type KeyMismatch, type ConfigInvalid, type Conflict, type DependencyCycle, type DrainTimeout, type DuplicatePlugin, type DuplicateProvider, type Host, type HostClosed, type InstallError, type InvalidDefinition, type LeaseRevoked, type LeaseTimeout, Plugin, type PluginHandle, type PluginInspection, type Failure, type RealmHandle, type ReplaceOptions, type ReplaceRolledBack, type ServiceUnavailable, type SettleTimeout, type Superseded, type UnknownPlugin, type UnknownRealm, type InvalidRealm, type RealmMismatch, type RealmRetiring, type RealmInUse, type WouldDeadlock } from "../../src/index.js"
import { TestHost } from "../../src/testing/TestHost.js"

declare const host: Bridger.Host
declare const handle: PluginHandle
declare const realm: RealmHandle
declare const placed: { readonly plugin: Plugin.Any; readonly realm: string }
declare const options: ReconcileOptions
declare const plan: ReconcilePlan
declare const row: { readonly id: string; readonly plugin: Plugin.Any }

test("the host's key names its type, and what `make` and the key yield", () => {
  expect<Bridger.Host>().type.toBe<Host>()
  expect<Effect.Success<ReturnType<typeof Bridger.make>>>().type.toBe<Bridger.Host>()
  expect<Effect.Success<typeof Bridger.Host>>().type.toBe<Bridger.Host>()
})

test("a handle is a reference, as it has the name of its plugin", () => {
  for (const call of [host.plugin, realm.plugin]) {
    expect(call).type.toBeCallableWith("a")
    expect(call).type.toBeCallableWith({ id: "a", realm: "tenant" })
    expect(call).type.toBeCallableWith(handle)
  }
  expect(host.requireActive).type.toBeCallableWith(["a", handle, host.plugin("b")])
  expect(host.plugin("a")).type.toBe<PluginHandle>()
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
  expect<Extract<ActivationFailed["failure"], { readonly phase: "cleanup" }>["causes"]>().type.toBe<ReadonlyArray<{ readonly message: string; readonly label?: string }>>()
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
  expect<ActivationFailed["failure"]["code"]>().type.toBe<"LoadFailed" | "HandoffFailed" | "InvalidDefinition" | "ManifestMismatch" | "BuildFailed" | "BuildTimeout" | "UndeclaredAccess" | "ConfigInvalid" | "KeyMismatch" | "IncompatibleContract" | "InterceptionFailed" | "ResolutionRefused" | "NotProvided" | "RuntimeFailed" | "CleanupFailed">()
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
  expect(effectOf(host.plugin("a").remove()).e).type.toBe<Refusal | UnknownPlugin | CleanupError | DrainTimeout | WouldDeadlock | HostClosed>()
})

test("a realm takes the ids of its own plugins, and its calls may find that it is gone; the host's own realm is always there", () => {
  const defined = effectOf(host.realms.open("tenant", { isolate: [Db] })), found = effectOf(host.realms.get("tenant"))
  expect(defined.a).type.toBe<RealmHandle>()
  expect(found.a).type.toBe<RealmHandle>()
  expect(found.e).type.toBe<UnknownRealm>()
  expect(effectOf(realm.lease({ log: Log })).e).type.toBe<HostClosed | ServiceUnavailable | KeyMismatch | ResolutionRefused | UnknownRealm>()
  expect(effectOf(realm.install(Plugin.group({ id: "suite" }, []))).e).type.toBe<InstallError | UnknownRealm>()
  expect(effectOf(host.install(Plugin.group({ id: "suite" }, []))).e).type.toBe<InstallError>()
  // One way to name a realm: the thing that was given for it.
  expect(host.use).type.not.toBeCallableWith(Log, Effect.succeed, { realm: "tenant" })
  expect(host.lease).type.not.toBeCallableWith({ log: Log }, { realm: "tenant" })
  expect(host.install).type.not.toBeCallableWith(Plugin.group({ id: "suite" }, []), { realm: "tenant" })
  expect(host.reconcile).type.not.toBeCallableWith("shop", [placed])
  expect(effectOf(host.awaitIdle({ plugins: ["a", { id: "b", realm: "tenant" }] })).e).type.toBe<SettleTimeout | WouldDeadlock | HostClosed>()
  expect(effectOf(realm.awaitIdle({ plugins: ["a"] })).e).type.toBe<SettleTimeout | WouldDeadlock | HostClosed | UnknownRealm>()
  expect(effectOf(host.requireActive(["a"])).e).type.toBe<NotActive | WouldDeadlock | HostClosed>()
  expect(effectOf(realm.requireActive(["a"], { timeout: "1 second" })).e).type.toBe<NotActive | WouldDeadlock | HostClosed | UnknownRealm>()
  // What a realm reports is what its handle takes. One of another realm is a defect.
  expect(realm.awaitIdle).type.toBeCallableWith({ plugins: [{ id: "b", realm: "tenant" }] })
  expect(host.awaitIdle).type.not.toBeCallableWith("a")
  // The definition in place of the id says which configuration fits.
  const tuned = Plugin.define({ id: "tuned", config: Schema.Struct({ port: Schema.Number }) }, () => Effect.void)
  expect(host.plugin(tuned).reconfigure).type.toBeCallableWith({ config: { port: 1 } })
  expect(host.plugin(tuned).reconfigure).type.not.toBeCallableWith({ config: { prot: 1 } })
  expect(host.plugin("tuned").reconfigure).type.toBeCallableWith({ config: { prot: 1 } })
  // One of the two, and the value never beside the options.
  expect(host.plugin(tuned).reconfigure).type.not.toBeCallableWith({ config: { port: 1 }, configFrom: "source" })
  expect(host.plugin(tuned).reconfigure).type.not.toBeCallableWith({ port: 1 })
  expect(host.plugin(tuned).reconfigure).type.not.toBeCallableWith({ drain: 0 })
  expect(host.plugin(tuned).reconfigure).type.not.toBeCallableWith({ configFrom: "current" })
  expect(host.plugin("tuned").replace).type.toBeCallableWith(tuned, { configFrom: "current" })
  expect(host.plugin("tuned").replace).type.not.toBeCallableWith(tuned, { config: { port: 1 }, configFrom: "current" })
  expect(host.plugin({ id: "tuned", realm: "tenant" }).reconfigure).type.toBeCallableWith({ configFrom: "source" })
  expect(host.reconcile).type.toBeCallableWith("shop", [], { prune: false })
  expect(host.reconcile).type.not.toBeCallableWith("shop", [], { prune: { drain: "1 second" } })
  expect(Desired.overlay).type.not.toBeCallableWith([], [placed])
  expect(effectOf(realm.reconcile("default", [{ plugin: row.plugin }], { onFailure: "report" })).e).type.toBe<Exclude<Refusal, OperationRejected> | HostClosed | WouldDeadlock | UnknownRealm | RealmRetiring>()
  expect(host.plugin("a").replace).type.not.toBeCallableWith(Plugin.group({ id: "suite" }, []), { configFrom: "source", realm: "tenant" })
})

test("an operation fails only with what its row of the legality tables allows", () => {
  type Stop = Refusal | UnknownPlugin | CleanupError | DrainTimeout | WouldDeadlock | HostClosed | Conflict | Superseded
  expect(effectOf(host.plugin("a").restart()).e).type.toBe<Stop | NotActive>()
  expect(effectOf(handle.restart()).e).type.toBe<Stop | NotActive>()
  expect(effectOf(host.plugin("a").disable()).e).type.toBe<Stop>()
  type Replace = Stop | NotActive | DefinitionError | ConfigInvalid | ConfigFingerprintUnavailable
  const plain = Plugin.group({ id: "suite" }, []), limits: ReplaceOptions = {}
  expect(host.plugin("suite").replace(plain)).type.toBe<Effect.Effect<PluginHandle<never>, Replace>>()
  expect(host.plugin("suite").replace(plain, { configFrom: "source", drain: "forever" })).type.toBe<Effect.Effect<PluginHandle<never>, Replace>>()
  expect(realm.plugin("suite").replace(plain, { configFrom: "source", rollback: plain })).type.toBe<Effect.Effect<PluginHandle<never>, Replace | ReplaceRolledBack>>()
  // It may have one.
  expect(host.plugin("suite").replace(plain, { configFrom: "source", ...limits })).type.toBe<Effect.Effect<PluginHandle<never>, Replace | ReplaceRolledBack>>()
  expect(effectOf(host.plugin("a").reconfigure({ config: { port: 1 } })).e).type.toBe<Stop | NotActive | ConfigInvalid | ConfigFingerprintUnavailable>()
  expect(effectOf(host.plugin("a").enable()).e).type.toBe<Refusal | NotActive | UnknownPlugin | Conflict | InvalidDefinition | IncompatibleEngine | DuplicatePlugin | DuplicateProvider | DependencyCycle | IncompatibleContract | IncompatibleEvent | WouldDeadlock | HostClosed>()
  expect(effectOf(host.plugin("a").retry()).e).type.toBe<Refusal | NotActive | UnknownPlugin | Conflict | WouldDeadlock | HostClosed>()
  expect(effectOf(host.plugin("a").abort()).e).type.toBe<Refusal | UnknownPlugin | Conflict | HostClosed>()
  expect(effectOf(host.plugin("a").retryCleanup()).e).type.toBe<Refusal | UnknownPlugin | Conflict | CleanupError | WouldDeadlock | HostClosed>()
  expect(effectOf(host.realms.open("tenant", { isolate: [Db] })).e).type.toBe<Refusal | InvalidRealm | RealmMismatch | RealmRetiring | HostClosed>()
  expect(effectOf(realm.retire({ drain: "forever" })).e).type.toBe<Refusal | UnknownRealm | RealmInUse | HostClosed>()
  expect(host.plugin("a").replace).type.not.toBeCallableWith("a")
  // The host can always be shut down, whatever the state of its audit trail.
  // The gate answers for each change of a list, so its refusal is in the report.
  expect(effectOf(host.reconcile("default", [], { onFailure: "report" })).e).type.toBe<Exclude<Refusal, OperationRejected> | HostClosed | RealmRetiring | WouldDeadlock>()
  // What a call fails with depends on what it does about a failure; without a word it fails.
  expect(effectOf(host.reconcile("shop", [])).e).type.toBe<ReconcileFailure<"fail">>()
  expect(effectOf(host.plan("shop", [])).e).type.toBe<HostClosed | RealmRetiring>()
  expect(effectOf(realm.plan("shop", [], { onFailure: "undo", prune: false, retryFailed: true, drain: "forever", onDrainTimeout: "park" })).e).type.toBe<HostClosed | RealmRetiring | UnknownRealm>()
  // It changes nothing, so nobody has to answer for it, and it waits for no plugin.
  expect(host.plan).type.not.toBeCallableWith("shop", [], { context: {} })
  expect(host.plan).type.not.toBeCallableWith("shop", [], { timeout: "1 second" })
  expect(effectOf(host.reconcile("shop", [], { drain: "1 second", timeout: "1 second" })).e).type.toBe<ReconcileFailure<"fail">>()
  expect(effectOf(realm.reconcile("shop", [], { onFailure: "undo", timeout: "1 second" })).e).type.toBe<ReconcileFailure<"undo"> | UnknownRealm>()
  expect(effectOf(host.reconcile("shop", [], options)).e).type.toBe<ReconcileFailure<OnListFailure> | PlanStale>()
  expect<ReconcileFailure<"report">>().type.toBe<Exclude<Refusal, OperationRejected> | HostClosed | RealmRetiring | WouldDeadlock>()
  expect<ReconcileFailure<"fail">>().type.toBe<ReconcileFailure<"report"> | ListNotApplied>()
  expect<ReconcileFailure<"undo">>().type.toBe<ReconcileFailure<"report"> | ApplyRolledBack | PartialApply>()
  // Only a call that is to keep to a plan can find it stale.
  expect(effectOf(host.reconcile("shop", [], { expect: plan })).e).type.toBe<ReconcileFailure<"fail"> | PlanStale>()
  expect(effectOf(realm.reconcile("shop", [], { expect: plan, onFailure: "undo" })).e).type.toBe<ReconcileFailure<"undo"> | PlanStale | UnknownRealm>()
  expect<ReconcileFailure<"report", ReconcilePlan | undefined>>().type.toBe<ReconcileFailure<"report"> | PlanStale>()
  // It does not wait, so there is nothing to limit.
  expect(host.reconcile).type.not.toBeCallableWith("shop", [], { onFailure: "report", timeout: "1 second" })
  // A list has a name.
  expect(host.reconcile).type.not.toBeCallableWith([])
  expect(host.reconcile).type.not.toBeCallableWith("shop", [], { onFailure: "ignore" })
  expect(host.reconcile).type.not.toBeCallableWith("shop", [{ id: "a" }])
  expect(host.reconcile).type.toBeCallableWith("shop", [{ plugin: row.plugin, config: 1 }])
  // The plugin says what it is called: a row that has a name of its own does not pass for an entry.
  expect(host.reconcile).type.not.toBeCallableWith("shop", [row])
  expect(Desired.overlay).type.toBeCallableWith([{ plugin: row.plugin }], [{ plugin: row.plugin }, { id: "a", disabled: true }])
  expect(Desired.overlay).type.not.toBeCallableWith([{ plugin: row.plugin }], [row])
  // The entries alone are what the host is given.
  expect(host.reconcile).type.not.toBeCallableWith("shop", Desired.overlay([], []))
  expect(host.reconcile).type.toBeCallableWith("shop", Desired.overlay([], []).entries)
  // The gate is asked only about one that a plugin asks for.
  expect(effectOf(host.shutdown()).e).type.toBe<Exclude<Refusal, AuditUnavailable> | WouldDeadlock>()
  expect<Effect.Error<ReturnType<typeof host.audit.acknowledge>>>().type.toBe<Refusal | HostClosed>()
  expect(host.audit.acknowledge).type.not.toBeCallableWith()
  expect(host.audit.acknowledge).type.not.toBeCallableWith({})
  expect(host.audit.acknowledge).type.not.toBeCallableWith({ context: { actor: { id: "u-1", kind: "user" as const } } })
  expect(host.audit.acknowledge).type.toBeCallableWith({ context: { actor: { id: "u-1", kind: "user" as const }, reason: "looked" } })
})

test("an interception is made for its key: it takes and gives that service, and no literal passes for one", () => {
  expect(Interception.make(Db, () => ({ query: (next) => next() + 1 }))).type.toBe<Interception<{ readonly query: () => number }>>()
  expect(Interception.replace(Db, (db) => ({ query: () => db.query() + 1 }))).type.toBe<Interception<{ readonly query: () => number }>>()
  expect(MandatoryInterception.make(Db, () => ({}))).type.toBe<MandatoryInterception<{ readonly query: () => number }>>()
  expect(MandatoryInterception.make(Db, () => ({}), { id: "a", appliesTo: "all" })).type.toBe<NamedInterception<{ readonly query: () => number }>>()
  expect(Interception.make).type.not.toBeCallableWith(Db, () => ({ query: () => "no number" }))
  expect(Interception.replace).type.not.toBeCallableWith(Db, () => "no database")
  expect(Interception.replace).type.not.toBeCallableWith(Db, (n: number) => n * 2)
  const suite = Plugin.group({ id: "suite" }, [])
  expect(host.install).type.toBeCallableWith(suite, { interceptions: [Interception.make(Log, () => ({})), Interception.replace(Db, (db) => db, { id: "slow" })] })
  expect(host.install).type.not.toBeCallableWith(suite, { interceptions: [{ key: Db, wrap: (n: number) => n * 2 }] })
  expect(host.realms.open).type.not.toBeCallableWith("tenant", { isolate: [], interceptions: [{ key: Db, wrap: (n: number) => n * 2 }] })
  expect(Bridger.make).type.toBeCallableWith({ interceptions: [Interception.make(Db, () => ({}))] })
  expect(Bridger.make).type.not.toBeCallableWith({ interceptions: [{ key: Db, wrap: (n: number) => n * 2 }] })
})

test("a configuration has the encoded form of the plugin's own schema; where only `Any` is known, it can be anything", () => {
  const tuned = Plugin.fromLayer({ id: "tuned", requires: [], provides: [], config: Schema.Struct({ port: Schema.NumberFromString, host: Schema.optionalKey(Schema.String) }) }, () => Layer.empty)
  const plain = Plugin.group({ id: "suite" }, []), loaded: Plugin.Any = tuned
  expect(host.install).type.toBeCallableWith(tuned, { config: { port: "1" } })
  expect(host.install).type.toBeCallableWith(tuned)
  expect(host.install).type.not.toBeCallableWith(tuned, { config: { port: 1 } })
  expect(host.install).type.not.toBeCallableWith(tuned, { config: { port: "1", hots: "db" } })
  expect(host.install).type.not.toBeCallableWith(plain, { config: {} })
  expect(host.install).type.toBeCallableWith(loaded, { config: 1 })
  expect(host.plugin("a").replace).type.toBeCallableWith(tuned, { config: { port: "1" }, rollback: plain })
  expect(host.plugin("a").replace).type.not.toBeCallableWith(tuned, { config: { prot: "1" } })
  expect(host.plugin("a").replace).type.not.toBeCallableWith(plain, { config: {} })
  expect(host.plugin("a").replace).type.toBeCallableWith(loaded, { config: 1 })
})

test("each entry of a list has the configuration of its own plugin; one that is held apart from it can have any", () => {
  const tuned = Plugin.fromLayer({ id: "tuned", requires: [], provides: [], config: Schema.Struct({ port: Schema.Number, host: Schema.optionalKey(Schema.String) }) }, () => Layer.empty)
  const text = Plugin.fromLayer({ id: "text", requires: [], provides: [], config: Schema.String }, () => Layer.empty), plain = Plugin.group({ id: "suite" }, []), loaded: Plugin.Any = tuned
  expect(host.reconcile).type.toBeCallableWith("shop", [{ plugin: tuned, config: { port: 1 } }, { plugin: text, config: "x" }, { plugin: plain, disabled: true }, { plugin: tuned }, { plugin: loaded, config: 1 }])
  // The entry before it does not make up for it.
  expect(host.reconcile).type.not.toBeCallableWith("shop", [{ plugin: text, config: "x" }, { plugin: tuned, config: { port: "1" } }])
  expect(host.reconcile).type.not.toBeCallableWith("shop", [{ plugin: tuned, config: { port: 1, hots: "db" } }])
  expect(host.reconcile).type.not.toBeCallableWith("shop", [{ plugin: tuned, cofnig: { port: 1 } }])
  expect(host.reconcile).type.not.toBeCallableWith("shop", [{ plugin: plain, config: {} }])
  const kept: ReadonlyArray<DesiredPlugin> = [{ plugin: tuned, config: { port: 1 } }]
  expect(host.reconcile).type.toBeCallableWith("shop", kept)
  expect(host.reconcile).type.toBeCallableWith("shop", [...kept, { plugin: tuned }])
  expect(host.reconcile).type.toBeCallableWith("shop", [tuned, text].map((plugin) => ({ plugin })), { onFailure: "report" })
})

test("a replace says what the new version gets, as the old one's own configuration goes with it; one without a schema gets none", () => {
  const tuned = Plugin.fromLayer({ id: "tuned", requires: [], provides: [], config: Schema.Struct({ port: Schema.optionalKey(Schema.Number) }) }, () => Layer.empty)
  const plain = Plugin.group({ id: "suite" }, []), loaded: Plugin.Any = plain
  const { replace } = host.plugin("a")
  expect(replace).type.not.toBeCallableWith(tuned)
  expect(replace).type.not.toBeCallableWith(tuned, { drain: "forever" })
  expect(replace).type.toBeCallableWith(tuned, { configFrom: "source", drain: "forever" })
  expect(replace).type.toBeCallableWith(plain)
  expect(replace).type.toBeCallableWith(plain, { configFrom: "source", drain: "forever" })
  // It may have one.
  expect(replace).type.not.toBeCallableWith(loaded)
  expect(replace).type.toBeCallableWith(loaded, { configFrom: "source" })
  expect(realm.plugin("a").replace).type.not.toBeCallableWith(tuned)
})

test("every call that can stop a plugin says what its limit means, in one word; the error says what that came to", () => {
  const limits = { drain: "1 second", onDrainTimeout: "abort" } as const, suite = Plugin.group({ id: "suite" }, [])
  for (const call of [handle.restart, handle.remove, handle.disable]) {
    expect(call).type.toBeCallableWith(limits)
    expect(call).type.not.toBeCallableWith({ force: true })
    expect(call).type.not.toBeCallableWith({ onDrainTimeout: "force" })
  }
  expect(host.plugin("a").replace).type.toBeCallableWith(suite, { configFrom: "source", ...limits })
  expect(host.plugin("a").reconfigure).type.toBeCallableWith({ configFrom: "source", ...limits })
  expect(handle.enable).type.not.toBeCallableWith(limits)
  expect(host.reconcile).type.toBeCallableWith("shop", [], { prune: false, ...limits })
  expect<Extract<DrainTimeout["stop"], { readonly state: "parked" }>["because"]>().type.toBe<"asked" | "provider-stopping" | "remove" | "still-in-use">()
  expect<Extract<DrainTimeout["stop"], { readonly state: "undone" }>>().type.not.toHaveProperty("because")
})

test("a reconfigure says what to: a value, or the source; what comes third is not taken for either", () => {
  const by = { context: { actor: { id: "ada", kind: "user" } } } as const
  expect(host.plugin("a").reconfigure).type.toBeCallableWith({ config: undefined, ...by })
  expect(host.plugin("a").reconfigure).type.toBeCallableWith({ configFrom: "source", ...by })
  expect(host.plugin("a").reconfigure).type.not.toBeCallableWith(by)
  expect(host.plugin("a").reconfigure).type.not.toBeCallableWith(undefined, by)
  expect(host.plugin("a").reconfigure).type.not.toBeCallableWith()
})

test("a configuration source is told the realm, and one that takes the id for all it gets does not compile", () => {
  const ofBoth = ({ id, realm }: { readonly id: string; readonly realm: string }) => Effect.succeed(`${realm}/${id}`), ofId = (id: string) => Effect.succeed(id)
  expect(Bridger.make).type.toBeCallableWith({ config: ofBoth })
  expect(Bridger.make).type.not.toBeCallableWith({ config: ofId })
  expect(host.realms.open).type.toBeCallableWith("tenant", { isolate: [], config: ofBoth })
  expect(host.realms.open).type.not.toBeCallableWith("tenant", { isolate: [], config: ofId })
})
test("the base yields all that it declares, and says which keys those are", () => {
  class Cache extends Context.Service<Cache, number>()("types/Cache") {}
  const log = Layer.effect(Log, Effect.fail("no log" as const)), needy = Layer.effect(Log, Effect.andThen(Cache, Effect.never))
  expect(Bridger.base({ provides: [Log], build: log })).type.toBe<Bridger.Base<"no log">>()
  expect(Bridger.base).type.not.toBeCallableWith({ provides: [Log, Cache], build: log })
  // It has no plugin to ask.
  expect(Bridger.base).type.not.toBeCallableWith({ provides: [Log], build: needy })
  expect(Bridger.baseOf([Log, "a log"], [Db, { query: () => 1 }])).type.toBe<Bridger.Base>()
  expect(Bridger.baseOf).type.not.toBeCallableWith([Log, 1])
  expect(Bridger.baseOf).type.not.toBeCallableWith([Log, "a log"], [Db, "no db"])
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
  expect(mine.reconfigure({ config: { port: 1 }, drain: "forever" })).type.toBeAssignableTo<Effect.Effect<void, unknown>>()
  expect<Next<typeof none>>().type.toBe<never>()
  expect([mine, none]).type.toBeAssignableTo<ReadonlyArray<PluginHandle>>()
})

test("a change of an entry fits the configuration of its plugin, of which it may leave out any part", () => {
  const tuned = Plugin.fromLayer({ id: "tuned", requires: [], provides: [], config: Schema.Struct({ port: Schema.Number, deep: Schema.Struct({ on: Schema.Boolean, list: Schema.Array(Schema.Number) }) }) }, () => Layer.empty)
  expect(Desired.change).type.toBeCallableWith(tuned, { config: { deep: { on: true } } })
  expect(Desired.change).type.toBeCallableWith(tuned, { disabled: true })
  expect(Desired.change).type.not.toBeCallableWith(tuned, { config: { prot: 1 } })
  expect(Desired.change).type.not.toBeCallableWith(tuned, { config: { deep: { on: 1 } } })
})

test("a realm that goes only when it is empty takes no `drain`, as nothing stops for it", () => {
  for (const options of [{ plugins: "remove", drain: "forever" }, { drain: 0 }, { plugins: "refuse", context: { reason: "left" } }] as const) expect(realm.retire).type.toBeCallableWith(options)
  expect(realm.retire).type.not.toBeCallableWith({ plugins: "refuse", drain: 0 })
  expect(realm.retire).type.not.toBeCallableWith({ plugins: "keep" })
})
