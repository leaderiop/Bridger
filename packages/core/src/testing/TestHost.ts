// `@bridger/core/testing`: the host of production, whose steps go on when a test says so, with faults to inject and stand-ins for the ports (references/core behaviour 21). For tests only.
import { Cause, Deferred, Effect, Equal, Fiber, Layer, Option, Stream, type Scope } from "effect"
import { AccessPolicy, type AccessDecision, type AccessRequest } from "../AccessPolicy.js"
import { callFor } from "../Attribution.js"
import { AuditSink, AuditWriteFailed, type AuditRecord } from "../Audit.js"
import * as Bridger from "../Bridger.js"
import { CallLog, type CallEntry, type OnFailure } from "../CallLog.js"
import { CapabilityPolicy, ResolutionRefused, type Grant, type ResolutionRequest } from "../Capability.js"
import type { Host, RealmHandle, ReplaceOptions } from "../Host.js"
import { IdGenerator } from "../IdGenerator.js"
import { GateRefused, OperationGate, type OperationRequest } from "../OperationGate.js"
import * as Plugin from "../Plugin.js"
import { RefusalList, type RefusalSubject } from "../RefusalList.js"
import { DEFAULT, keyOf } from "../Realm.js"
import { CurrentScheduler, type Scheduler, type StepOwner } from "../Scheduler.js"
import { only } from "../internal/only.js"
import type { HostSnapshot, PluginId, PluginRef } from "../Snapshot.js"

const idOf = (ref: PluginRef): PluginId => typeof ref === "string" ? { id: ref, realm: DEFAULT } : ref

/** Something that the host would do now, or a wait that would end, if the test let it. */
export interface PendingStep {
  /** "wait": a call, or the stop of a provider or a parent, waits for what `plugin` does. A cleanup that runs again is a "stop". */
  readonly kind: "build" | "stop" | "wait"
  readonly plugin: PluginId
  /** Of a "wait": the plugin that the call is about, or whose stop waits. */
  readonly waiter?: PluginId
  /** The operation that a call asked of this very plugin, or what it follows from, such as "dependency-loss" or "system-start". */
  readonly owner: StepOwner
  /** That of the call; absent when no call asked for it. */
  readonly correlationId?: string
  /** A stop that gave up on its leases. No `step` advances it: a call, the stop of a provider or the close of the host does. */
  readonly parked: boolean
}

export type Fault = { readonly kind: "loadFails" | "buildFails" | "stopFails" | "holdLease" | "runtimeFailure"; readonly plugin: PluginId }
const faultOf = (kind: Fault["kind"]) => (ref: PluginRef): Fault => ({ kind, plugin: idOf(ref) })
/**
 * What `TestHost.inject` can do to a plugin. It takes the way of the real failure, and its message begins with "injected fault".
 * It reaches what was installed through the `TestHost` or one of its realms; not a child that a plugin mounts, nor a plugin
 * that another one installs.
 */
export const Fault = {
  /** The next load of a lazy plugin fails. */
  loadFails: faultOf("loadFails"),
  /** Every build fails. */
  buildFails: faultOf("buildFails"),
  /** Every close of its scope fails, after the plugin's own finalizers. */
  stopFails: faultOf("stopFails"),
  /** While it is active, somebody holds a lease on all it provides, until that is revoked. */
  holdLease: faultOf("holdLease"),
  /** It reports itself broken once: now, or when it is next active. */
  runtimeFailure: faultOf("runtimeFailure")
}
const injected = ({ kind }: Fault) => new Error(`injected fault: ${kind}`)

/**
 * The host of production, except that nothing goes on by itself: a call records what it wants, and every build, stop and wait
 * that follows is held until the test steps it. So a call that waits for a stop has to be forked, stepped, and joined.
 *
 * `step`, `pending` and `runUntilIdle` first let the host settle: until its revision and the held steps have not changed for 64
 * turns of the fiber scheduler. Work that needs real time, or that waits for the `TestClock`, is not seen until that has passed.
 *
 * All time is that of the `Clock`, so run it under `TestClock`. `awaitIdle` waits for steps like any call: in the test's own
 * fiber it never ends, where `runUntilIdle` does. Once the scope closes all goes on without steps; but its limits are still those of
 * the clock, so a lease that is held then holds up the end of the test.
 */
export interface TestHost extends Host {
  /** Advances the first pending item that can go on, until the host settles again. `false` when none can without the clock or a lease. */
  readonly step: Effect.Effect<boolean>
  /** The same for the items of one plugin; a wait is one of the plugin that it waits for. */
  readonly stepPlugin: (ref: PluginRef) => Effect.Effect<boolean>
  /** In the order in which they arose, parked stops last. A build for which `concurrency` leaves no place is not among them yet. */
  readonly pending: Effect.Effect<ReadonlyArray<PendingStep>>
  /** Steps until nothing can go on. */
  readonly runUntilIdle: Effect.Effect<HostSnapshot>
  /** Dies when something still can after `maxSteps` steps; `runUntilIdle` allows 1000. */
  readonly runUntilIdleWith: (options: { readonly maxSteps?: number }) => Effect.Effect<HostSnapshot>
  /** The fault lasts until the scope closes. */
  readonly inject: (fault: Fault) => Effect.Effect<void, never, Scope.Scope>
}

/** `canGoOn`: whether what it waits for has come, if it is a wait. */
interface Held { readonly step: PendingStep; readonly canGoOn: () => boolean; readonly goOn: Deferred.Deferred<void> }

/** Holds what a host hands it. */
const makeSteps = () => {
  const held: Array<Held> = [], stops = new Map<string, PendingStep>()
  let isHolding = true
  const drop = (item: Held) => { const at = held.indexOf(item); if (at >= 0) held.splice(at, 1) }
  const letGo = (item: Held) => Effect.suspend(() => { drop(item); return Deferred.succeed(item.goOn, undefined) })
  /** Listed for as long as `run` takes. */
  const listed = <A>(kind: PendingStep["kind"], plugin: PluginId, waiter: PluginId | undefined, owner: StepOwner, canGoOn: () => boolean, run: (goesOn: Effect.Effect<void>) => Effect.Effect<A>) => Effect.flatMap(callFor(waiter ?? plugin), (call) => {
    const step: PendingStep = { kind, plugin, ...(waiter && { waiter }), owner: call?.operation ?? owner, ...(call && { correlationId: call.correlationId }), parked: false }
    if (kind === "stop") stops.set(keyOf(plugin), step)
    if (!isHolding) return run(Effect.void)
    const item: Held = { step, canGoOn, goOn: Deferred.makeUnsafe() }
    held.push(item)
    return Effect.ensuring(run(Deferred.await(item.goOn)), Effect.sync(() => drop(item)))
  })
  const scheduler: Scheduler = {
    begins: (kind, plugin, owner) => listed(kind, plugin, undefined, owner, () => true, (goesOn) => goesOn),
    waits: (on, waiter, owner, wait) => Effect.suspend(() => {
      let hasCome = false
      return listed("wait", on, waiter, owner, () => hasCome, (goesOn) => Effect.tap(wait, () => { hasCome = true; return goesOn }))
    })
  }
  return {
    scheduler, held, letGo,
    /** The stop of the plugin that began last. */
    stopOf: (plugin: PluginId) => stops.get(keyOf(plugin)),
    endHolding: Effect.suspend(() => { isHolding = false; return Effect.forEach([...held], letGo, { discard: true }) })
  }
}

/** The faults, and the definitions that they can reach. */
const makeFaults = (host: Host) => {
  const active = new Set<Fault>()
  /** The latest build of each plugin. */
  const builds = new Map<string, { readonly provides: Plugin.Keys; readonly runtime: Plugin.RuntimeShape }>()
  /** One for each definition and realm: to a `reconcile` and a rollback, another object is another definition. */
  const reachable = new WeakMap<Plugin.Installable, Map<string, Plugin.Installable>>()
  const failing = (kind: Fault["kind"], plugin: PluginId) => Array.from(active).find((fault) => fault.kind === kind && Equal.equals(fault.plugin, plugin))
  const reach = (def: Plugin.Installable, realm: string): Plugin.Installable => {
    const known = reachable.get(def)?.get(realm)
    if (known) return known
    const plugin = { id: def.id, realm }, reached = Plugin.isLazy(def) ? reachLazy(def, plugin) : reachCode(def, plugin)
    reachable.set(def, (reachable.get(def) ?? new Map<string, Plugin.Installable>()).set(realm, reached))
    return reached
  }
  // The host refuses what is no definition, and says why.
  const reachCode = (def: Plugin.Any, plugin: PluginId): Plugin.Any => Layer.isLayer(def.build) ? { ...def, build: buildOf(def, plugin) } : def
  // Made anew: a copy would read its keys before the host has checked the manifest.
  const reachLazy = ({ holdTimeout, idle, load, manifest, meta: { digest } }: Plugin.Lazy, plugin: PluginId) => Plugin.lazy({
    manifest, holdTimeout, ...only("digest", digest), ...only("idle", idle),
    load: Effect.suspend(() => {
      const broken = failing("loadFails", plugin)
      if (!broken) return Effect.map(load, (code) => Plugin.isLazy(code) ? code : reachCode(code, plugin))
      active.delete(broken)
      return Effect.fail(injected(broken))
    })
  })
  const buildOf = (def: Plugin.Any, plugin: PluginId) => Layer.unwrap(Effect.gen(function* () {
    const broken = failing("buildFails", plugin)
    if (broken) return yield* Effect.fail(injected(broken))
    builds.set(keyOf(plugin), { provides: def.provides, runtime: yield* Plugin.Runtime })
    // Added first, so it runs after those of the plugin.
    yield* Effect.addFinalizer(() => Effect.suspend(() => {
      const stuck = failing("stopFails", plugin)
      return stuck ? Effect.die(injected(stuck)) : Effect.void
    }))
    return def.build
  }))
  /** Its latest build, at each snapshot in which it is active. */
  const ups = (plugin: PluginId) => host.changes.pipe(
    Stream.filter(({ plugins }) => plugins.some((x) => x.id === plugin.id && x.realm === plugin.realm && x.state === "active")),
    Stream.flatMap(() => Stream.fromIterable(Option.toArray(Option.fromUndefinedOr(builds.get(keyOf(plugin)))))))
  /** In a fiber of its own, which a revocation interrupts. */
  const hold = (plugin: PluginId, provides: Plugin.Keys) => Effect.flatMap(Effect.forkChild(Effect.scoped(
    host.realm(plugin.realm).pipe(Effect.flatMap((realm) => realm.lease(Object.fromEntries(provides.map((key) => [key.key, key])))), Effect.andThen(Effect.never))
  )), Fiber.await)
  const inject: TestHost["inject"] = (fault) => {
    const { kind, plugin } = fault
    switch (kind) {
      case "loadFails": case "buildFails": case "stopFails": return Effect.acquireRelease(
        Effect.sync(() => { const mine = { ...fault }; active.add(mine); return mine }), (mine) => Effect.sync(() => { active.delete(mine) })).pipe(Effect.asVoid)
      // The next snapshot is looked at once the lease is gone.
      case "holdLease": return Effect.asVoid(Effect.forkScoped(Stream.runForEach(ups(plugin), ({ provides }) => hold(plugin, provides))))
      case "runtimeFailure": return Effect.asVoid(Effect.forkScoped(Stream.runForEach(Stream.take(ups(plugin), 1), ({ runtime }) => runtime.reportFailure(Cause.fail(injected(fault))))))
    }
  }
  return { reach, inject }
}

const make = <EBase = never>(options?: Bridger.BridgerOptions<EBase>): Effect.Effect<TestHost, EBase, Scope.Scope> => Effect.gen(function* () {
  const { endHolding, held, letGo, scheduler, stopOf } = makeSteps()
  const ids = Option.getOrElse(yield* Effect.serviceOption(IdGenerator), () => counter("test-"))
  const host = yield* Bridger.make(options).pipe(Effect.provideService(CurrentScheduler, scheduler), Effect.provideService(IdGenerator, ids))
  // Added after those of the host, so it runs before them: nobody can step the end of a scope.
  yield* Effect.addFinalizer(() => endHolding)
  const { inject, reach } = makeFaults(host)

  const sight = Effect.map(host.snapshot, ({ revision }) => ({ revision, held: held.map((item) => ({ item, canGoOn: item.canGoOn() })) }))
  const settled = Effect.gen(function* () {
    let last = yield* sight
    const isSame = (now: typeof last) => now.revision === last.revision && now.held.length === last.held.length && now.held.every(({ canGoOn, item }, i) => item === last.held[i]?.item && canGoOn === last.held[i].canGoOn)
    for (let quiet = 0; quiet < 64; quiet++) {
      yield* Effect.yieldNow
      const now = yield* sight
      if (!isSame(now)) { last = now; quiet = 0 }
    }
  })
  /** The first that can go on, now that the host has settled. */
  const next = (isMeant: (step: PendingStep) => boolean = () => true) => Effect.map(settled, () => held.find(({ canGoOn, step }) => canGoOn() && isMeant(step)))
  const advance = (isMeant?: (step: PendingStep) => boolean) => Effect.flatMap(next(isMeant), (item) => item ? Effect.as(Effect.andThen(letGo(item), settled), true) : Effect.succeed(false))
  const pending = Effect.map(Effect.andThen(settled, host.snapshot), ({ plugins }): ReadonlyArray<PendingStep> => [
    ...held.map(({ step }) => step),
    ...plugins.flatMap(({ id, realm, ...x }): ReadonlyArray<PendingStep> => {
      const plugin = { id, realm }
      return x.state === "stopping" && x.parked ? [{ ...stopOf(plugin) ?? { kind: "stop", plugin, owner: x.reason }, parked: true }] : []
    })
  ])
  const runUntilIdleWith: TestHost["runUntilIdleWith"] = ({ maxSteps = 1000 }) => Effect.gen(function* () {
    for (let steps = 0; ; steps++) {
      const item = yield* next()
      if (!item) return yield* host.snapshot
      if (steps >= maxSteps) return yield* Effect.die(new Error(`runUntilIdle: not idle after ${maxSteps} steps; pending: ${held.map(({ step: { kind, plugin } }) => `${kind}:${plugin.id}`).join(", ")}`))
      yield* letGo(item)
    }
  })
  const reaching = (realm: RealmHandle): RealmHandle => ({
    ...realm,
    install: (def, options) => realm.install(reach(def, realm.id), options),
    replace: (def, options) => realm.replace(reach(def, realm.id), reachingBack(options, realm.id))
  })
  const reachingBack = <Raw>(options: ReplaceOptions<Raw> = {}, realm: string): ReplaceOptions<Raw> =>
    options.onFailure === undefined || options.onFailure === "stay-failed" ? options : { ...options, onFailure: { rollback: reach(options.onFailure.rollback, realm) } }
  return {
    ...host, inject, pending, runUntilIdleWith, runUntilIdle: runUntilIdleWith({}),
    step: advance(),
    stepPlugin: (ref) => advance(({ plugin }) => Equal.equals(plugin, idOf(ref))),
    install: (def, options) => host.install(reach(def, DEFAULT), options),
    replace: (def, options) => host.replace(reach(def, DEFAULT), reachingBack(options, DEFAULT)),
    reconcile: (desired, options) => host.reconcile(desired.map((entry) => ({ ...entry, plugin: reach(entry.plugin, entry.realm ?? DEFAULT) })), options),
    defineRealm: (id, options, operation) => Effect.map(host.defineRealm(id, options, operation), reaching),
    realm: (id) => Effect.map(host.realm(id), reaching)
  }
})

const counter = (prefix: string): IdGenerator["Service"] => {
  let n = 0
  return { next: Effect.sync(() => `${prefix}${++n}`) }
}

export const TestHost: {
  /** Uses the `IdGenerator` that the test provides, else a counter of its own: "test-1", which is the host's id, "test-2" and so on. */
  readonly make: typeof make
  /** The same as `Bridger.Host`, for code that asks for that. Who has to step it needs `make`. */
  readonly layer: <EBase = never>(options?: Bridger.BridgerOptions<EBase>) => Layer.Layer<Host, EBase>
  /**
   * `prefix` and 1, 2, 3, ... in the order of the calls. Two hosts with one prefix draw the same values: give each its own when
   * they write to one sink, or when their records are compared as one trail. Never for production. Dies on an empty prefix,
   * whose bare numbers any other counter repeats.
   */
  readonly counterIdGenerator: (prefix?: string) => Layer.Layer<IdGenerator>
  /**
   * TEST FIXTURE. Keeps records in the memory of the process, without a limit, for as long as the test does. It offers no
   * storage, retention, durability, access control or review: it is not where an audit trail begins.
   *
   * `behave` says what each attempt does; the default is "store". "store-and-hang" keeps the record and never answers, so the host
   * cannot know. A record that it has already is taken again and not stored twice; another one with the same `recordId` is kept too.
   */
  readonly memoryAuditSink: (options?: { readonly behave?: (attempt: number, record: AuditRecord) => "store" | "fail" | "die" | "hang" | "store-and-hang" }) => Effect.Effect<{
    readonly layer: Layer.Layer<AuditSink>
    /** In the order in which they came. */
    readonly records: Effect.Effect<ReadonlyArray<AuditRecord>>
    readonly attempts: Effect.Effect<number>
  }>
  /**
   * TEST FIXTURE. Answers as `decide` says, and keeps what it was asked; `index` counts from 0. It is no way to approve anything,
   * so there is none that allows all: a test that wants that has to say so.
   */
  readonly scriptedGate: (decide: (request: OperationRequest, index: number) => "allow" | { readonly refuse: string } | "die" | "hang") => Effect.Effect<{
    readonly layer: Layer.Layer<OperationGate>
    readonly requests: Effect.Effect<ReadonlyArray<OperationRequest>>
  }>
  /** TEST FIXTURE. As `scriptedGate`, for the `AccessPolicy`: there is none that allows all. A `decide` that throws has denied. */
  readonly scriptedAccessPolicy: (decide: (request: AccessRequest, index: number) => AccessDecision) => Effect.Effect<{
    readonly layer: Layer.Layer<AccessPolicy>
    readonly requests: Effect.Effect<ReadonlyArray<AccessRequest>>
  }>
  /** TEST FIXTURE. As `scriptedGate`, for the `RefusalList`: there is none that refuses nothing. "die" throws, which refuses too. */
  readonly scriptedRefusalList: (refused: (subject: RefusalSubject, index: number) => Option.Option<string> | "die") => Effect.Effect<{
    readonly layer: Layer.Layer<RefusalList>
    readonly subjects: Effect.Effect<ReadonlyArray<RefusalSubject>>
  }>
  /** TEST FIXTURE. As `scriptedGate`, for the `CapabilityPolicy`: there is none that grants all. */
  readonly scriptedCapabilityPolicy: (resolve: (request: ResolutionRequest, index: number) => Grant | { readonly refuse: string } | "die" | "hang") => Effect.Effect<{
    readonly layer: Layer.Layer<CapabilityPolicy>
    readonly requests: Effect.Effect<ReadonlyArray<ResolutionRequest>>
  }>
  /**
   * TEST FIXTURE. Has the calls of every service recorded, and keeps the entries in the memory of the process: it is no record of who has read what.
   * `behave` says what each attempt does; the default is "store".
   */
  readonly memoryCallLog: (options?: { readonly behave?: (attempt: number, entry: CallEntry) => "store" | "die" | "hang"; readonly onFailure?: OnFailure; readonly queue?: number }) => Effect.Effect<{
    readonly layer: Layer.Layer<CallLog>
    /** In the order in which they came. */
    readonly entries: Effect.Effect<ReadonlyArray<CallEntry>>
  }>
} = {
  make,
  layer: (options) => Layer.effect(Bridger.Host, make(options)),
  counterIdGenerator: (prefix = "test-") => Layer.sync(IdGenerator, () => {
    if (prefix === "") throw new Error("TestHost.counterIdGenerator: the prefix is empty")
    return counter(prefix)
  }),
  memoryAuditSink: (options) => Effect.sync(() => {
    const stored: Array<AuditRecord> = []
    let attempts = 0
    const record: AuditSink["Service"]["record"] = (given) => Effect.suspend((): ReturnType<AuditSink["Service"]["record"]> => {
      attempts++
      if (stored.some((x) => Equal.equals(x, given))) return Effect.void
      switch (options?.behave?.(attempts, given) ?? "store") {
        case "store": stored.push(given); return Effect.void
        case "store-and-hang": stored.push(given); return Effect.never
        case "hang": return Effect.never
        case "fail": return Effect.fail(new AuditWriteFailed({ message: "memoryAuditSink: told to fail" }))
        case "die": return Effect.die(new Error("memoryAuditSink: told to die"))
      }
    })
    return { layer: Layer.succeed(AuditSink, { record }), records: Effect.sync(() => [...stored]), attempts: Effect.sync(() => attempts) }
  }),
  scriptedGate: (decide) => Effect.sync(() => {
    const requests: Array<OperationRequest> = []
    const authorize: OperationGate["Service"]["authorize"] = (request) => Effect.suspend(() => {
      const answer = decide(request, requests.push(request) - 1)
      switch (answer) {
        case "allow": return Effect.void
        case "hang": return Effect.never
        case "die": return Effect.die(new Error("scriptedGate: told to die"))
        default: return Effect.fail(new GateRefused({ reason: answer.refuse }))
      }
    })
    return { layer: Layer.succeed(OperationGate, { authorize }), requests: Effect.sync(() => [...requests]) }
  }),
  scriptedAccessPolicy: (decide) => Effect.sync(() => {
    const requests: Array<AccessRequest> = []
    return { layer: Layer.succeed(AccessPolicy, { decide: (request) => decide(request, requests.push(request) - 1) }), requests: Effect.sync(() => [...requests]) }
  }),
  scriptedRefusalList: (refused) => Effect.sync(() => {
    const subjects: Array<RefusalSubject> = []
    return {
      layer: Layer.succeed(RefusalList, { refused: (subject) => {
        const answer = refused(subject, subjects.push(subject) - 1)
        if (answer === "die") throw new Error("scriptedRefusalList: told to die")
        return answer
      } }),
      subjects: Effect.sync(() => [...subjects])
    }
  }),
  scriptedCapabilityPolicy: (answer) => Effect.sync(() => {
    const requests: Array<ResolutionRequest> = []
    const resolve: CapabilityPolicy["Service"]["resolve"] = (request) => Effect.suspend(() => {
      const given = answer(request, requests.push(request) - 1)
      if (given === "hang") return Effect.never
      if (given === "die") return Effect.die(new Error("scriptedCapabilityPolicy: told to die"))
      return "refuse" in given ? Effect.fail(new ResolutionRefused({ serviceId: request.serviceId, consumer: "", reason: given.refuse })) : Effect.succeed(given)
    })
    return { layer: Layer.succeed(CapabilityPolicy, { resolve }), requests: Effect.sync(() => [...requests]) }
  }),
  memoryCallLog: ({ behave, ...options } = {}) => Effect.sync(() => {
    const entries: Array<CallEntry> = []
    let attempts = 0
    const record: CallLog["Service"]["record"] = (entry) => Effect.suspend((): Effect.Effect<void> => {
      switch (behave?.(++attempts, entry) ?? "store") {
        case "store": entries.push(entry); return Effect.void
        case "hang": return Effect.never
        case "die": return Effect.die(new Error("memoryCallLog: told to die"))
      }
    })
    return { layer: Layer.succeed(CallLog, { select: () => true, record, ...options }), entries: Effect.sync(() => [...entries]) }
  })
}
