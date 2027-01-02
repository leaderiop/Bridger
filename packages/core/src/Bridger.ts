// How a host comes into existence (references/core behaviour 02).
import { Brand, ConfigProvider, Context, Deferred, Duration, Effect, Layer, Option, Struct, type Scope } from "effect"
import type { Arrangement } from "./Arrangement.js"
import { AccessPolicy } from "./AccessPolicy.js"
import { Events as EventsKey } from "./EventBus.js"
import type { AttributionPolicy } from "./Attribution.js"
import { AuditSink } from "./Audit.js"
import { ConfigFingerprinter } from "./ConfigFingerprinter.js"
import { makeAuditWriter, showing, type AuditWriter } from "./AuditWriter.js"
import { CallLog } from "./CallLog.js"
import { makeCallLogWriter, QUEUE, type CallLogWriter } from "./CallLogWriter.js"
import { CapabilityPolicy } from "./Capability.js"
import { wiredIn } from "./CodeContext.js"
import type { CloseTail } from "./Controls.js"
import { makeHost, type Host as HostInterface } from "./Host.js"
import { defaultIdGenerator, IdGenerator } from "./IdGenerator.js"
import type { Interceptions, MandatoryInterceptions, NamedInterception } from "./Interception.js"
import { isPositiveFinite, limitOf } from "./internal/duration.js"
import { LISTENER_CONCURRENCY } from "./HostLink.js"
import { keysProblem } from "./internal/definition.js"
import { isCount } from "./internal/isCount.js"
import { checkNames, type Names } from "./internal/options.js"
import { OperationGate } from "./OperationGate.js"
import type { ConfigSource } from "./ConfigSource.js"
import type { IdentifiersOf, Keys } from "./Plugin.js"
import { HOST_SERVICE } from "./Realm.js"
import { RefusalList } from "./RefusalList.js"
import { withService, type BaseServices } from "./Resolver.js"
import { Mutation, type CloseReport } from "./Snapshot.js"

/** Of this package. A manifest can ask for a range of it. */
export { VERSION as version } from "./internal/version.js"

/** The key of the host, and its type: `yield* Bridger.Host` gives a `Bridger.Host`. */
export const Host = Context.Service<HostInterface>(HOST_SERVICE)
export type Host = HostInterface

/** The event bus, which every host provides to its plugins. */
export const Events = EventsKey

interface Made extends Brand.Brand<"@bridger/core/Bridger.Base"> {}
const made = Brand.nominal<Made>()({})
interface Given<Provides extends Keys, Identifiers, E> {
  /**
   * The key of each service: a plugin that asks with another key object of the same id gets a `KeyMismatch`. With a version,
   * such as `Contract.make(…)` or `Contract.at(…)`, a plugin that requires one is only installed if that fits. What `build` has beyond these no plugin can use.
   */
  readonly provides: Provides
  /** Built before any plugin starts and released after the last one stops. What `Layer.succeed` holds stays the caller's to release. */
  readonly build: Layer.Layer<Identifiers, E>
}
/** The application's own services, declared as those of a plugin are. */
export interface Base<out E = never> extends Given<Keys, never, E>, Made {}
/** The only way to one: here the compiler checks that `build` yields all that `provides` declares. */
export const base = <const Provides extends Keys, E = never>(given: Given<Provides, IdentifiersOf<Provides>, E>): Base<E> => ({ provides: given.provides, build: given.build, ...made })

/** Each key with its service. */
type Pairs<K extends Keys> = { readonly [I in keyof K]: readonly [key: K[I], service: K[I] extends Context.Key<infer _I, infer S> ? S : never] }
/**
 * A base of services that are there already: `Bridger.baseOf([Logger, { log }], [Clock, clock])`. The host releases none of them.
 * For one that has to be built, or released, there is `base`.
 */
export const baseOf = <const K extends Keys>(...services: Pairs<K>): Base =>
  ({ provides: services.map(([key]) => key), build: Layer.succeedContext(Context.makeUnsafe<unknown>(new Map(services.map(([{ key }, service]) => [key, service])))), ...made })

/** Those that only `make` reads. */
const OF_ONE_HOST = [AuditSink, CallLog, CapabilityPolicy, ConfigFingerprinter, IdGenerator, OperationGate, RefusalList] as const
const PORTS = [AccessPolicy, ...OF_ONE_HOST] as const
/** What a host uses when it is there, and runs without when it is not. */
export type Port = (typeof PORTS)[number]

/** How long each step may take. */
export interface Timeouts {
  /** Per build. Default 60 seconds. */
  readonly build?: Duration.Input
  /** How long closing one activation may take, and how long whoever was interrupted to let something go has to end, such as a call of a listener that was removed. Default 30 seconds. */
  readonly close?: Duration.Input | "forever"
  /** How long a stopping plugin waits for its leases, and a `remove` for a dependent that is building. `remove` can say otherwise. So long too the calls of a listener whose own scope closes may go on. Default 30 seconds. */
  readonly drain?: Duration.Input | "forever"
  /**
   * How long the whole close of the host may take. Builds are interrupted at once, and leases taken back after half of it; then each cleanup gets half of
   * what is left, or `close` if that is less, so that one that hangs leaves time for the others. Default 60 seconds.
   */
  readonly shutdown?: Duration.Input
  /** How long each step of a plugin's handoff may take: to take the state out, to upgrade and decode it, and to put it in. Past that the next run starts without the state, or, if it was being put in, does not start. Default 5 seconds. */
  readonly handoff?: Duration.Input
  /** How long the operation gate may take to decide; after that it has refused. Default 60 seconds. */
  readonly gate?: Duration.Input | "forever"
  /** How long a change waits for the audit sink to take the record of its request before it is refused. Default 10 seconds. */
  readonly audit?: Duration.Input
  /** How long the configuration fingerprinter may take for one call; after that the call fails. Default 5 seconds. */
  readonly fingerprint?: Duration.Input
  /** How long the capability policy may take for one service; after that it has refused. Default 5 seconds. */
  readonly capability?: Duration.Input
  /** How long the call log may take for one entry, and a closing host waits for what is left. Default 1 second. */
  readonly callLog?: Duration.Input
}
/** What an application seldom has to change. */
export interface Limits {
  /** Concurrent builds; stops are not limited. Default 4. */
  readonly concurrency?: number | "unbounded"
  /**
   * How many calls of one listener may be in flight under `emit`, or of one observer, and how many listeners `parallel` runs at once, unless the listener or the event says otherwise. Default 64.
   * Also how many calls of one listener, extension or rule may still run after their time was up, as they ignore their interruption: until one of those ends, the next call fails at once.
   */
  readonly listenerConcurrency?: number
  /** How deep dispatches from within listeners may nest. Default 16. */
  readonly emitDepthCap?: number
  /** How many events `Host.events` keeps, for a subscriber that falls behind and for one that arrives late. Default 1024. */
  readonly eventBuffer?: number
  /** After how many failed builds in a row, each discarded because a provider left, `build-flapping` reports the plugin. Default 3. */
  readonly staleFailureLimit?: number
  /** How long a plugin may wait for a provider before a `plugin-stalled` event reports it. Default 30 seconds. */
  readonly stallWarning?: Duration.Input | "never"
}

export interface BridgerOptions<EBase = never, Requires extends ReadonlyArray<Port> = readonly []> {
  /**
   * The ports that this application relies on: `[OperationGate, AuditSink]`. They become requirements of `make` and `layer`, so the
   * compiler refuses a host that they do not reach. Without this, a host that finds no gate allows every change, and one that finds no sink records none.
   * `Layer.mergeAll(Bridger.layer(), gate)` compiles, and the host does not have the gate: then a change that somebody asks for where the gate is provided dies,
   * and says so. Where the caller does not have the gate either, only this tells.
   */
  readonly requires?: Requires
  /** The application's own services, available to every plugin, as `Bridger.base(…)` declares them. */
  readonly base?: Base<EBase>
  /**
   * For an application with tenants, each in a realm of its own: the services that they share, which are the only ones that
   * plugins may provide in the "default" realm. A plugin that provides or requires any other is refused, unless its realm
   * isolates it or `base` has it. So nothing that was meant for a tenant ends up with all. `[]`: they share `base` alone.
   * Default: anything may be provided there.
   */
  readonly shared?: Keys
  /**
   * For every plugin of the host, whatever its realm and whoever mounted it, in this order, before those of its realm and
   * those that came with its installation: such as a log of every query. The application's own `Host.use`, `useAll` and `lease` give the service without them; for a policy, use `mandatoryInterceptions`.
   */
  readonly interceptions?: Interceptions
  /** Around every service that the host gives to anybody, outside all else that wraps it. */
  readonly mandatoryInterceptions?: MandatoryInterceptions
  /** Those that an entry of a list for `Host.reconcile` can name in `mandatoryInterceptionIds`. They apply only where they are named. */
  readonly interceptionCatalog?: ReadonlyArray<NamedInterception<unknown>>
  /** Refuses every definition without `meta.digest`, also as a child, as a `RefusalList` cannot name one. Default false. */
  readonly requireDigest?: boolean
  /** Where plugins' configuration comes from, for every realm that has no source of its own: a provider read under each plugin's id, or a function of the id and the realm. Default: the ambient `ConfigProvider`. */
  readonly config?: ConfigSource
  /**
   * Gets the report of the close, once, whether `shutdown` or the end of the host's scope began it. The scope, but not
   * `shutdown`, waits for it; what it throws is logged.
   */
  readonly onClose?: (report: CloseReport) => Effect.Effect<void>
  /** What a call must say about who asks for a change, and why. Default: nothing. */
  readonly attribution?: AttributionPolicy
  /** Rewrites every text that a plugin's own failure puts into an audit record, which may quote a secret. Default: as it is. */
  readonly auditMessage?: (message: string) => string
  /** What the application makes of the entries that plugins add to registries, also to one that a plugin has made: `ContributionRegistry.arrangement(name, …)` renames, moves or hides them. Several for one registry follow each other. */
  readonly arrange?: ReadonlyArray<Arrangement>
  readonly timeouts?: Timeouts
  readonly limits?: Limits
}

const OPTIONS: Names<BridgerOptions> = {
  requires: true, base: true, shared: true, interceptions: true, mandatoryInterceptions: true, interceptionCatalog: true,
  requireDigest: true, config: true, onClose: true, attribution: true, auditMessage: true, arrange: true, timeouts: true, limits: true
}
const ATTRIBUTION: Names<AttributionPolicy> = { require: true, requireReason: true }

type Domains<T> = { readonly [K in keyof Required<T>]: readonly [accepts: (value: NonNullable<T[K]>) => boolean, domain: string] }
const FINITE = [isPositiveFinite, "a positive finite duration"] as const, orForever = [(v: Duration.Input | "forever") => v === "forever" || isPositiveFinite(v), `a positive finite duration or "forever"`] as const
const COUNT = [isCount, "a positive integer"] as const
const TIMEOUTS: Domains<Timeouts> = { build: FINITE, close: orForever, drain: orForever, shutdown: FINITE, gate: orForever, audit: FINITE, handoff: FINITE, fingerprint: FINITE, capability: FINITE, callLog: FINITE }
const LIMITS: Domains<Limits> = {
  concurrency: [(v) => v === "unbounded" || isCount(v), `a positive integer or "unbounded"`], listenerConcurrency: COUNT, emitDepthCap: COUNT, eventBuffer: COUNT, staleFailureLimit: COUNT,
  stallWarning: [(v) => v === "never" || isPositiveFinite(v), `a positive finite duration or "never"`]
}
const TIMEOUT_NAMES: Names<Timeouts> = { build: true, close: true, drain: true, shutdown: true, gate: true, audit: true, handoff: true, fingerprint: true, capability: true, callLog: true }
const LIMIT_NAMES: Names<Limits> = { concurrency: true, listenerConcurrency: true, emitDepthCap: true, eventBuffer: true, staleFailureLimit: true, stallWarning: true }
/** The first value of `given` that its domain does not take, or a name that there is not. */
const outOf = <T extends object>(what: string, names: Names<T>, domains: Domains<T>, given: T | undefined) => {
  checkNames(`BridgerOptions.${what}`, names, given)
  if (!given) return undefined
  for (const name of Struct.keys(domains)) {
    const value = given[name]
    if (value !== undefined && value !== null && !domains[name][0](value)) return `BridgerOptions.${what}.${String(name)} must be ${domains[name][1]}`
  }
  return undefined
}

/** A misconfigured host is a programming error: it dies, and is never clamped to something nobody asked for. */
const checkOptions = (options: BridgerOptions<unknown, ReadonlyArray<Port>>) => Effect.suspend(() => {
  checkNames("BridgerOptions", OPTIONS, options)
  checkNames("BridgerOptions.attribution", ATTRIBUTION, options.attribution)
  if (options.requireDigest !== undefined && typeof options.requireDigest !== "boolean") return Effect.die(new Error("BridgerOptions.requireDigest must be true or false"))
  const wrong = outOf("timeouts", TIMEOUT_NAMES, TIMEOUTS, options.timeouts) ?? outOf("limits", LIMIT_NAMES, LIMITS, options.limits)
  if (wrong !== undefined) return Effect.die(new Error(wrong))
  const broken = options.base && keysProblem("provides", options.base.provides)
  if (broken !== undefined) return Effect.die(new Error(`BridgerOptions.base: ${broken}`))
  const named = new Set<string>()
  for (const { id } of options.interceptionCatalog ?? []) {
    if (typeof id !== "string" || id === "" || named.has(id)) return Effect.die(new Error(`BridgerOptions.interceptionCatalog must have an id of its own for each entry, and ${JSON.stringify(id)} is none`))
    named.add(id)
  }
  // A misspelt name would switch the control off without a word.
  const unknown = options.attribution?.requireReason?.find((name) => !Mutation.literals.includes(name))
  if (unknown !== undefined) return Effect.die(new Error(`BridgerOptions.attribution.requireReason names ${JSON.stringify(unknown)}, which is not an operation`))
  return Effect.void
})

/** The types say this already, to whoever does not go around them. */
const checkPorts = (requires: ReadonlyArray<Port>) => Effect.forEach(requires, (port) => Effect.gen(function* () {
  if (!PORTS.some((known) => known === port)) return yield* Effect.die(new Error(`BridgerOptions.requires names ${port.key}, which is no port of the host`))
  if (Option.isNone(yield* Effect.serviceOption(Context.Service<unknown>(port.key)))) return yield* Effect.die(new Error(`BridgerOptions.requires names ${port.key}, which nobody provides to the host`))
}), { discard: true })

const buildBase = Effect.fnUntraced(function*<E>({ build, provides }: Base<E>): Effect.fn.Return<BaseServices, E, Scope.Scope> {
  const services = yield* Layer.build(build), keys = new Map(provides.map((key) => [key.key, key]))
  const absent = [...keys.keys()].filter((id) => !services.mapUnsafe.has(id)), unlisted = [...services.mapUnsafe.keys()].filter((id) => id !== Layer.CurrentMemoMap.key && !keys.has(id))
  if (absent.length > 0) return yield* Effect.die(new Error(`BridgerOptions.base did not build ${absent.join(", ")}`))
  if (unlisted.length > 0) yield* Effect.logWarning(`Bridger: the base also builds ${unlisted.join(", ")}, which it does not list in \`provides\`: no plugin can use it`)
  return { keys, services }
})

/** As it was given. */
const shownLimit = (limit: Duration.Duration): Duration.Duration | "forever" => Duration.isFinite(limit) ? limit : "forever"

/** The host lives as long as the scope. Fails only when a `Layer` base does. */
export const make = <EBase = never, const Requires extends ReadonlyArray<Port> = readonly []>(options: BridgerOptions<EBase, Requires> = {}): Effect.Effect<Host, EBase, Scope.Scope | IdentifiersOf<Requires>> => Effect.gen(function* () {
  yield* checkOptions(options)
  yield* checkPorts(options.requires ?? [])
  // Without the ports: they are for this host, and the code of one may well call another, which would take them for its own that it was not given.
  const ambient = yield* Effect.context<never>(), wired = wiredIn(Context.omit(...OF_ONE_HOST)(ambient))
  const generator = yield* Effect.serviceOption(IdGenerator), sink = yield* Effect.serviceOption(AuditSink), gate = yield* Effect.serviceOption(OperationGate), access = yield* Effect.serviceOption(AccessPolicy), refusalList = yield* Effect.serviceOption(RefusalList), fingerprinter = yield* Effect.serviceOption(ConfigFingerprinter), capabilities = yield* Effect.serviceOption(CapabilityPolicy), callLog = yield* Effect.serviceOption(CallLog)
  const { next } = Option.getOrElse(generator, () => defaultIdGenerator), hostId = yield* next
  // A step of the host that nobody waits for may need one, and would be lost with it (BEH-BR-210).
  const nextId = Effect.catchCause(next, (cause) => Effect.andThen(Effect.logError("Bridger: the IdGenerator failed; the default gives this identifier", cause), defaultIdGenerator.next))
  const { timeouts = {}, limits: { concurrency = 4, emitDepthCap = 16, eventBuffer = 1024, listenerConcurrency = LISTENER_CONCURRENCY, staleFailureLimit = 3, stallWarning = "30 seconds" } = {} } = options
  const auditTimeout = Duration.fromInputUnsafe(timeouts.audit ?? "10 seconds"), gateTimeout = timeouts.gate === "forever" ? "forever" : Duration.fromInputUnsafe(timeouts.gate ?? "60 seconds")
  const fingerprintTimeout = Duration.fromInputUnsafe(timeouts.fingerprint ?? "5 seconds"), resolutionTimeout = Duration.fromInputUnsafe(timeouts.capability ?? "5 seconds"), callLogTimeout = Duration.fromInputUnsafe(timeouts.callLog ?? "1 second")
  // Added before all else, so they run last: once the plugins have stopped and the base is released, the sink gets what is left.
  const closed = yield* Deferred.make<CloseTail>()
  let audit: AuditWriter | undefined
  yield* Effect.addFinalizer(() => Deferred.succeed(closed, showing(audit, "lastNumbered", "lastWritten")))
  if (Option.isSome(sink)) audit = yield* makeAuditWriter({ sink: wired(sink.value), hostId, nextId, timeout: Duration.toMillis(auditTimeout) })
  let calls: CallLogWriter | undefined
  if (Option.isSome(callLog)) {
    const { onFailure = "drop", queue = QUEUE } = callLog.value
    if (onFailure !== "drop" && onFailure !== "refuse") return yield* Effect.die(new Error(`CallLog.onFailure must be "drop" or "refuse"`))
    if (!isCount(queue)) return yield* Effect.die(new Error("CallLog.queue must be a positive integer"))
    calls = yield* makeCallLogWriter({ log: wired(callLog.value), nextId, timeout: callLogTimeout })
  }
  const lacks = [...(Option.isSome(gate) ? [] : ["OperationGate, so nobody approves a change"]), ...(Option.isSome(sink) ? [] : ["AuditSink, so none is recorded"])]
  if (lacks.length > 0) yield* Effect.logInfo(`Bridger: this host has no ${lacks.join(", and no ")}. One that you have provided does not reach it: name it in \`requires\`, and the compiler sees that`)
  const own = yield* buildBase(options.base ?? base({ provides: [], build: Layer.empty }))
  const limits = {
    concurrency: concurrency === "unbounded" ? Infinity : concurrency, buildTimeout: Duration.fromInputUnsafe(timeouts.build ?? "60 seconds"),
    closeTimeout: limitOf(timeouts.close ?? "30 seconds"), drainTimeout: limitOf(timeouts.drain ?? "30 seconds"), handoffTimeout: Duration.fromInputUnsafe(timeouts.handoff ?? "5 seconds"), shutdownTimeout: Duration.fromInputUnsafe(timeouts.shutdown ?? "60 seconds")
  }
  return yield* makeHost({
    hostId,
    withoutPorts: PORTS.map(({ key }) => key).filter((id) => !ambient.mapUnsafe.has(id)),
    controls: { hostId, wired: { audit: audit !== undefined, gate: Option.isSome(gate), fingerprinter: Option.isSome(fingerprinter), accessPolicy: Option.isSome(access), refusalList: Option.isSome(refusalList), capabilityPolicy: Option.isSome(capabilities), callLog: Option.isSome(callLog) }, attribution: { require: options.attribution?.require ?? false, requireReason: options.attribution?.requireReason ?? [] }, 
      timeouts: { build: limits.buildTimeout, close: shownLimit(limits.closeTimeout), drain: shownLimit(limits.drainTimeout), shutdown: limits.shutdownTimeout, gate: gateTimeout, audit: auditTimeout, handoff: limits.handoffTimeout, fingerprint: fingerprintTimeout, capability: resolutionTimeout, callLog: callLogTimeout },
      limits: { concurrency, listenerConcurrency, emitDepthCap, eventBuffer, staleFailureLimit, stallWarning: stallWarning === "never" ? stallWarning : Duration.fromInputUnsafe(stallWarning) }, requireDigest: options.requireDigest ?? false, shared: options.shared ? options.shared.map(({ key }) => key).sort() : "anything", idGenerator: Option.isSome(generator) ? "provided" : "default", closed: Deferred.await(closed) },
    base: (host) => withService(own, Host, host),
    interceptions: [...options.interceptions ?? []],
    mandatoryInterceptions: [...options.mandatoryInterceptions ?? []],
    catalog: new Map((options.interceptionCatalog ?? []).map((interception) => [interception.id, interception])),
    shared: options.shared ? new Set(options.shared.map(({ key }) => key)) : "anything",
    config: options.config ?? (yield* ConfigProvider.ConfigProvider),
    ...limits,
    nextId,
    attribution: options.attribution ?? {},
    audit,
    gate: Option.getOrUndefined(Option.map(gate, wired)),
    access: Option.getOrUndefined(access),
    refusalList: Option.getOrUndefined(refusalList),
    capabilities: Option.getOrUndefined(Option.map(capabilities, wired)),
    callLog: calls,
    resolutionTimeout,
    requireDigest: options.requireDigest ?? false,
    fingerprinter: Option.getOrUndefined(Option.map(fingerprinter, wired)),
    auditMessage: options.auditMessage ?? ((message) => message),
    onClose: wired(options.onClose ?? (() => Effect.void)),
    staleFailureLimit,
    eventBuffer,
    listenerConcurrency,
    emitDepthCap,
    stallWarning,
    arrange: options.arrange ?? []
  })
})

/** The primary constructor: `make`, owned by the layer's scope. */
export const layer = <EBase = never, const Requires extends ReadonlyArray<Port> = readonly []>(options?: BridgerOptions<EBase, Requires>): Layer.Layer<Host, EBase, Exclude<IdentifiersOf<Requires>, Scope.Scope>> => Layer.effect(Host, make(options))
