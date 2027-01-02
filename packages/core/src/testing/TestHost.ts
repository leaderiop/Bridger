// `@bridger/core/testing`: the host of production, with faults to inject and stand-ins for the ports, and one whose steps go on when a test says so (references/core behaviour 21). For tests only.
import { Cause, Clock, Context, Deferred, Effect, Equal, Exit, Fiber, Layer, Option, Stream, type Duration, type Scope } from "effect"
import { AccessPolicy, type AccessDecision, type AccessRequest } from "../AccessPolicy.js"
import { callFor } from "../Attribution.js"
import { AuditSink, AuditWriteFailed, type AuditRecord } from "../Audit.js"
import * as Bridger from "../Bridger.js"
import { CallLog, type CallEntry, type OnFailure } from "../CallLog.js"
import { CapabilityPolicy, type Grant, type ResolutionRequest } from "../Capability.js"
import type { Host } from "../Host.js"
import { ResolutionRefused } from "../Errors.js"
import { IdGenerator } from "../IdGenerator.js"
import { CurrentInjection, type HandoffStep, type Injection } from "../Injection.js"
import type { Gate, GateDecision } from "../Gate.js"
import { OperationGate, type OperationRequest } from "../OperationGate.js"
import * as Plugin from "../Plugin.js"
import { RefusalList, type RefusalSubject } from "../RefusalList.js"
import { keyOf } from "../Realm.js"
import { nameIn } from "../Reference.js"
import { CurrentScheduler, type Scheduler, type StepOwner } from "../Scheduler.js"
import { DEFAULT, type HostSnapshot, type PluginId, type PluginRef } from "../Snapshot.js"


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

type Anywhere = "loadFails" | "buildFails" | "stopFails" | "holdLease" | "runtimeFailure"
/** A step of a plugin's handoff. */
export type HandoffPart = "export" | "upgrade" | "import"
export type Fault =
  | { readonly kind: Anywhere; readonly plugin: PluginId }
  | { readonly kind: "handoffFails" | "handoffHangs"; readonly plugin: PluginId; readonly part: HandoffPart }
  | { readonly kind: "handoffWaits"; readonly plugin: PluginId; readonly part: HandoffPart; readonly time: Duration.Input }
const faultOf = (kind: Anywhere) => (ref: PluginRef): Fault => ({ kind, plugin: nameIn(DEFAULT, ref) })
/**
 * What `TestHost.inject` can do to a plugin. It takes the way of the real failure, and its message begins with "injected fault".
 * It reaches the plugin of that name in this host whoever installed it: the test, a list, or a plugin that mounts it, whose
 * child is "<parent>/<child>".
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
  runtimeFailure: faultOf("runtimeFailure"),
  /** That part of every handoff of it fails, and the plugin's own code for it does not run. */
  handoffFails: (ref: PluginRef, part: HandoffPart): Fault => ({ kind: "handoffFails", plugin: nameIn(DEFAULT, ref), part }),
  /** That part does not end, so that it meets `timeouts.handoff`. */
  handoffHangs: (ref: PluginRef, part: HandoffPart): Fault => ({ kind: "handoffHangs", plugin: nameIn(DEFAULT, ref), part }),
  /** That part begins only after this time. */
  handoffWaits: (ref: PluginRef, part: HandoffPart, time: Duration.Input): Fault => ({ kind: "handoffWaits", plugin: nameIn(DEFAULT, ref), part, time })
}
const injected = (kind: Fault["kind"]) => new Error(`injected fault: ${kind}`)

/**
 * The host of production, for a test: plugins start and stop by themselves, so application code runs on it as it is. `inject` makes one of them
 * fail, and ids are counted. All time is that of the `Clock`, so run it under `TestClock`. For a test of an order, or of what
 * happens in the middle of something, there is `SteppedHost`.
 */
export interface TestHost extends Host {
  /**
   * The fault lasts until the scope closes, and is at work when this returns, or from when its plugin runs. If no plugin of its name was in the host until then, that dies: the test would
   * else pass although it has tested nothing. When what ran in the scope has failed already, only that is told.
   */
  readonly inject: (fault: Fault) => Effect.Effect<void, never, Scope.Scope>
}
/**
 * A `TestHost` in which nothing goes on by itself: a call records what it wants, and every build, stop and wait
 * that follows is held until the test steps it. So a call that waits for a stop or a build has to be forked, stepped, and joined;
 * `replace`, `restart`, `reconfigure`, `enable` and `retry` wait for no build with `onFailure: "report"`.
 *
 * `step`, `pending` and `runUntilIdle` first let the host settle: until its revision and the held steps have not changed for 64
 * turns of the fiber scheduler. Work that needs real time, or that waits for the `TestClock`, is not seen until that has passed.
 *
 * `awaitIdle` waits for steps like any call: in the test's own
 * fiber it never ends, where `runUntilIdle` does, and after a second or two of real time a warning names what is held. Once the scope closes all goes on without steps; but its limits are still those of
 * the clock, so a lease that is held then holds up the end of the test.
 */
export interface SteppedHost extends TestHost {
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
}

/** `canGoOn`: whether what it waits for has come, if it is a wait. */
interface Held { readonly step: PendingStep; readonly canGoOn: () => boolean; readonly goOn: Deferred.Deferred<void> }

const shown = ({ step: { kind, plugin } }: Held) => `${kind}:${plugin.id}`
const HINT_AFTER = 1000
/** That of the machine: the one of a test stands still. */
const sleepReally = (ms: number) => Effect.provideService(Effect.sleep(ms), Clock.Clock, Clock.Clock.defaultValue())

/** Holds what a host hands it. */
const makeSteps = () => {
  const held: Array<Held> = []
  let isHolding = true, stepped = 0
  const drop = (item: Held) => { const at = held.indexOf(item); if (at >= 0) held.splice(at, 1) }
  const letGo = (item: Held) => Effect.suspend(() => { stepped++; drop(item); return Deferred.succeed(item.goOn, undefined) })
  /** Listed for as long as `run` takes. */
  const listed = <A>(kind: PendingStep["kind"], plugin: PluginId, waiter: PluginId | undefined, owner: StepOwner, canGoOn: () => boolean, run: (goesOn: Effect.Effect<void>) => Effect.Effect<A>) => Effect.flatMap(callFor(waiter ?? plugin), (call) => {
    const step: PendingStep = { kind, plugin, ...(waiter && { waiter }), owner: call?.operation ?? owner, ...(call && { correlationId: call.correlationId }), parked: false }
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
  /** A test that waits for what it has to step itself hangs, and its time limit does not say why. Ends when it has said so once. */
  const hint = Effect.gen(function* () {
    for (let last: { readonly first: Held | undefined; readonly stepped: number } | undefined; ;) {
      yield* sleepReally(HINT_AFTER)
      const [first] = held
      if (first && last?.first === first && last.stepped === stepped) return yield* Effect.logWarning(`SteppedHost: the test has stepped nothing for ${HINT_AFTER} ms, and this is held until it does: ${held.map(shown).join(", ")}. Call runUntilIdle or step; what waits for the host has to be forked before that`)
      last = { first, stepped }
    }
  })
  return {
    scheduler, held, letGo, hint,
    endHolding: Effect.suspend(() => { isHolding = false; return Effect.forEach([...held], letGo, { discard: true }) })
  }
}

/** Puts the faults into the plugins of a host; `within` then is that host. */
const makeFaults = () => {
  /** Each with whether the host has had its plugin since it was injected. */
  const active = new Set<{ readonly fault: Fault; hasFound: boolean }>()
  /** The latest build of each plugin. */
  const builds = new Map<string, { readonly provides: Plugin.Keys; readonly runtime: Plugin.RuntimeShape }>()
  /** Of those that fail one load only. */
  const hasFailed = new Set<Fault>()
  const failing = (kind: Fault["kind"], plugin: PluginId) => Array.from(active).some(({ fault }) => fault.kind === kind && Equal.equals(fault.plugin, plugin))
  const injection: Injection = {
    isHere: (plugin) => { for (const x of active) if (Equal.equals(x.fault.plugin, plugin)) x.hasFound = true },
    loadOf: (plugin, { load }) => Effect.suspend(() => {
      const once = Array.from(active).find(({ fault }) => fault.kind === "loadFails" && Equal.equals(fault.plugin, plugin) && !hasFailed.has(fault))
      if (!once) return load
      hasFailed.add(once.fault)
      return Effect.fail(injected("loadFails"))
    }),
    layerOf: (plugin, { build, provides }) => Layer.unwrap(Effect.gen(function* () {
      if (failing("buildFails", plugin)) return yield* Effect.fail(injected("buildFails"))
      builds.set(keyOf(plugin), { provides, runtime: yield* Plugin.Runtime })
      // Added first, so it runs after those of the plugin.
      yield* Effect.addFinalizer(() => Effect.suspend(() => failing("stopFails", plugin) ? Effect.die(injected("stopFails")) : Effect.void))
      return build
    })),
    handoffOf: <A, E>(plugin: PluginId, step: HandoffStep, code: Effect.Effect<A, E>) => Effect.suspend((): Effect.Effect<A, unknown> => {
      for (const { fault } of active) if ("part" in fault && fault.part === step && Equal.equals(fault.plugin, plugin)) switch (fault.kind) {
        case "handoffFails": return Effect.fail(injected(fault.kind))
        case "handoffHangs": return Effect.never
        case "handoffWaits": return Effect.delay(code, fault.time)
      }
      return code
    })
  }
  const within = (host: Host): TestHost["inject"] => {
    /** Its latest build, at each snapshot in which it is active. */
    const ups = (plugin: PluginId) => host.changes.pipe(
      Stream.filter(({ plugins }) => plugins.some((x) => x.id === plugin.id && x.realm === plugin.realm && x.state === "active")),
      Stream.flatMap(() => Stream.fromIterable(Option.toArray(Option.fromUndefinedOr(builds.get(keyOf(plugin)))))))
    /** In a fiber of its own, which a revocation interrupts. */
    const hold = (plugin: PluginId, provides: Plugin.Keys, isHeld: Effect.Effect<unknown>) => Effect.flatMap(Effect.forkChild(Effect.scoped(
      host.realms.get(plugin.realm).pipe(Effect.flatMap((realm) => realm.lease(Object.fromEntries(provides.map((key) => [key.key, key])))), Effect.andThen(isHeld), Effect.andThen(Effect.never))
    )), Fiber.await)
    /** What it does by itself for as long as it lasts, beside what `injection` does. `begun`: it has done that once, or could not. */
    const acting = ({ kind, plugin }: Fault, begun: Effect.Effect<unknown>): Effect.Effect<void> => {
      switch (kind) {
        case "loadFails": case "buildFails": case "stopFails": case "handoffFails": case "handoffHangs": case "handoffWaits": return Effect.asVoid(begun)
        // The next snapshot is looked at once the lease is gone.
        case "holdLease": return Stream.runForEach(ups(plugin), ({ provides }) => Effect.andThen(hold(plugin, provides, begun), begun))
        case "runtimeFailure": return Stream.runForEach(Stream.take(ups(plugin), 1), ({ runtime }) => Effect.andThen(runtime.reportFailure(Cause.fail(injected(kind))), begun))
      }
    }
    return (fault) => Effect.gen(function* () {
      const { kind, plugin } = fault
      const there = (yield* host.snapshot).plugins.find(({ id, realm }) => Equal.equals({ id, realm }, plugin)), begun = yield* Deferred.make<void>()
      const mine = { fault, hasFound: there !== undefined }
      yield* Effect.acquireRelease(Effect.sync(() => { active.add(mine) }), (_, exit) => Effect.suspend(() => {
        active.delete(mine)
        // What has failed already says more than this would.
        return mine.hasFound || Exit.isFailure(exit) ? Effect.void : Effect.die(new Error(`Fault.${kind}: no plugin ${JSON.stringify(plugin.id)} was in realm ${JSON.stringify(plugin.realm)} while the fault lasted`))
      }))
      const fiber = yield* Effect.forkScoped(acting(fault, Deferred.succeed(begun, undefined)))
      // The next line of the test finds the fault at work. `acting` ends before only when the host closes.
      if (there?.state === "active") yield* Effect.raceFirst(Deferred.await(begun), Fiber.await(fiber))
    })
  }
  return { injection, within }
}

type Make<H> = <EBase = never, const Requires extends ReadonlyArray<Bridger.Port> = readonly []>(options?: Bridger.BridgerOptions<EBase, Requires>) => Effect.Effect<H, EBase, Scope.Scope | Exclude<Plugin.IdentifiersOf<Requires>, IdGenerator>>
type LayerOf<H> = <EBase = never, const Requires extends ReadonlyArray<Bridger.Port> = readonly []>(options?: Bridger.BridgerOptions<EBase, Requires>) => Layer.Layer<Host | H, EBase, Exclude<Plugin.IdentifiersOf<Requires>, IdGenerator | Scope.Scope>>

const make: Make<TestHost> = Effect.fnUntraced(function* (options) {
  const { injection, within } = makeFaults()
  const ids = Option.getOrElse(yield* Effect.serviceOption(IdGenerator), () => counter("test-"))
  const host = yield* Bridger.make(options).pipe(Effect.provideService(CurrentInjection, injection), Effect.provideService(IdGenerator, ids))
  return { ...host, inject: within(host) }
})
const makeStepped: Make<SteppedHost> = Effect.fnUntraced(function* (options) {
  const { endHolding, held, hint, letGo, scheduler } = makeSteps()
  const host = yield* Effect.provideService(make(options), CurrentScheduler, scheduler)
  // Added after those of the host, so it runs before them: nobody can step the end of a scope.
  yield* Effect.addFinalizer(() => endHolding)
  yield* Effect.forkScoped(hint)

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
  /** A parked stop is part of the call whose operation it still carries out, if there is one. */
  const parked = ({ plugins }: HostSnapshot) => Effect.forEach(plugins.flatMap((x) => x.state === "stopping" && x.parked ? [x] : []), ({ id, realm, reason }) =>
    Effect.map(Effect.option(host.plugin({ id, realm }).inspect), (seen): PendingStep => {
      const pending = Option.getOrUndefined(seen)?.pending
      return { kind: "stop", plugin: { id, realm }, owner: reason, ...(pending && { correlationId: pending.correlationId }), parked: true }
    }))
  const pending = Effect.andThen(settled, Effect.map(Effect.flatMap(host.snapshot, parked), (stops): ReadonlyArray<PendingStep> => [...held.map(({ step }) => step), ...stops]))
  const runUntilIdleWith: SteppedHost["runUntilIdleWith"] = Effect.fnUntraced(function* ({ maxSteps = 1000 }) {
    for (let steps = 0; ; steps++) {
      const item = yield* next()
      if (!item) return yield* host.snapshot
      if (steps >= maxSteps) return yield* Effect.die(new Error(`runUntilIdle: not idle after ${maxSteps} steps; pending: ${held.map(shown).join(", ")}`))
      yield* letGo(item)
    }
  })
  return {
    ...host, pending, runUntilIdleWith, runUntilIdle: runUntilIdleWith({}),
    step: advance(),
    stepPlugin: (ref) => advance(({ plugin }) => Equal.equals(plugin, nameIn(DEFAULT, ref)))
  }
})

const counter = (prefix: string): IdGenerator["Service"] => {
  let n = 0
  return { next: Effect.sync(() => `${prefix}${++n}`) }
}

/** What makes a `TestHost`, and stand-ins for the ports. */
export interface TestHostTools {
  /** Uses the `IdGenerator` that the test provides, else a counter of its own: "test-1", which is the host's id, "test-2" and so on. */
  readonly make: Make<TestHost>
  /** The same as `Bridger.Host`, for code that asks for that, and as `TestHost`, for the test. */
  readonly layer: LayerOf<TestHost>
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
  /** TEST FIXTURE. As `scriptedGate`, for a `Gate` of the application's own requests. */
  readonly scriptedGateOf: <Req>(decide: (request: Req, index: number) => GateDecision<Req> | "die" | "hang") => Effect.Effect<{
    readonly gate: Gate<Req>
    readonly requests: Effect.Effect<ReadonlyArray<Req>>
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
}
const scriptedGateOf: TestHostTools["scriptedGateOf"] = <Req>(decide: (request: Req, index: number) => GateDecision<Req> | "die" | "hang") => Effect.sync(() => {
  const requests: Array<Req> = []
  const gate: Gate<Req> = {
    decide: (request) => Effect.suspend(() => {
      const answer = decide(request, requests.push(request) - 1)
      switch (answer) {
        case "hang": return Effect.never
        case "die": return Effect.die(new Error("the scripted gate was told to die"))
        default: return Effect.succeed(answer)
      }
    })
  }
  return { gate, requests: Effect.sync(() => [...requests]) }
})
/** Also a key: `yield* SteppedHost` gives the host of `SteppedHost.layer`. The stand-ins for the ports are those of `TestHost`. */
export const SteppedHost: Context.Service<SteppedHost, SteppedHost> & { readonly make: Make<SteppedHost>; readonly layer: LayerOf<SteppedHost> } = Object.assign(Context.Service<SteppedHost>("@bridger/core/testing/SteppedHost"), {
  make: makeStepped,
  layer: ((options) => Layer.effectContext(Effect.map(makeStepped(options), (host) => Context.add(Context.make(Bridger.Host, host), SteppedHost, host)))) satisfies LayerOf<SteppedHost>
})
/** Also a key: `yield* TestHost` gives the host of `TestHost.layer`. */
export const TestHost: Context.Service<TestHost, TestHost> & TestHostTools = Object.assign<Context.Service<TestHost, TestHost>, TestHostTools>(Context.Service<TestHost>("@bridger/core/testing/TestHost"), {
  make,
  layer: (options) => Layer.effectContext(Effect.map(make(options), (host) => Context.add(Context.make(Bridger.Host, host), TestHost, host))),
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
  scriptedGate: (decide) => Effect.map(scriptedGateOf<OperationRequest>((request, index) => {
    const answer = decide(request, index)
    switch (answer) {
      case "allow": return { _tag: "Allow" }
      case "hang": case "die": return answer
      default: return { _tag: "Refuse", reason: answer.refuse }
    }
  }), ({ gate, requests }) => ({ layer: Layer.succeed(OperationGate, OperationGate.fromGate(gate)), requests })),
  scriptedGateOf,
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
})
