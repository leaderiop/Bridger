// How plugins start: from the change that makes one ready until it is active, or its build is discarded or has failed, and what makes an active one break (references/core behaviours 05, 10 and 14). `Ending` decides what becomes of a build; `Stops` clears what it leaves.
import { Cause, Context, Deferred, Duration, Effect, Exit, Option, Scope } from "effect"
import { correlated, correlation, following, origin, type Origin } from "./Attribution.js"
import type { ConfigSource } from "./Configuration.js"
import { unwantedOf, verdictOnBuild, type Unwanted } from "./Ending.js"
import { wholeMillis } from "./internal/duration.js"
import { only } from "./internal/only.js"
import { present } from "./internal/present.js"
import { onItsOwn, rescued } from "./internal/rescued.js"
import { build, closeFailed, HOST_DIED, keeping, remainsOf, type BuildFailure } from "./Lifecycle.js"
import { makePlaces } from "./Places.js"
import type * as Plugin from "./Plugin.js"
import { watchHealth, type Fail } from "./PluginRuntime.js"
import type { Realm } from "./Realm.js"
import { become, buildOf, isBuilding, isQueued, isUnderway, isUp, nameOf, pendingOf, type Activation, type Active, type Building, type Built, type Drive, type Owner, type Registration, type Status } from "./Registration.js"
import { find, isClosing, isInstalled, isRequiredBy, missing, resolve, verdictOnSignal, type Registry } from "./Resolver.js"
import type { Revisions, UnderLock, Why, Writer } from "./Revisions.js"
import type { Health, PluginFailure } from "./Snapshot.js"
import type { Stops } from "./Stops.js"
import { identified } from "./Telemetry.js"
import { about, up, type Transitions } from "./Transitions.js"

export interface Builds {
  /**
   * Part of every change: begins what can begin, in order of becoming ready, then of registration (BEH-BR-034). A closing host
   * has nothing left that waits or is queued. A build names what it follows from, so a change that makes a plugin ready is part
   * of a request (`correlated`): without one its build dies before it has begun.
   */
  readonly startReady: (w: Writer) => Effect.Effect<void>
  /** That of a plugin that is about to be registered. */
  readonly firstStatus: (realm: Realm, def: Plugin.Any, disabled: boolean) => Status
  /** To `starting` when all it requires is there, else to `waiting` (BEH-BR-057). */
  readonly land: (w: Writer, r: Registration, trigger: Why["trigger"]) => void
  /** Sets going what a plugin needs in the state it has just come to. */
  readonly follows: (w: Writer, r: Registration, status: Status) => void
  /** Runs `wait` without the place of that run's build, if it builds, as `Places.lend` does. */
  readonly lend: (owner: Owner) => <A, E>(wait: Effect.Effect<A, E>) => Effect.Effect<A, E>
  /** The same as `Places.leave` does: it goes on only with a place. */
  readonly leave: (owner: Owner) => <A, E>(wait: Effect.Effect<A, E>) => Effect.Effect<A, E>
}
export const makeBuilds = ({ activationScopes, buildTimeout, closeTimeout, concurrency, config, isRecorded, nextId, nextRecordId, registry, revisions, runtimeOf, staleFailureLimit, stallWarning, stops: { alone, beginStop, clear, discard, ended, giveUpOn }, transitions: { failed, move, note } }: {
  readonly registry: Registry
  readonly revisions: Revisions
  readonly transitions: Transitions
  readonly stops: Stops
  /** What the build of a run gets of the host. `cause` is what the build follows from, `fail` how its code reports the run broken. */
  readonly runtimeOf: (owner: Owner, cause: Origin, fail: Fail) => Context.Context<Plugin.Runtime>
  /** The scope of each run is one of these. */
  readonly activationScopes: Scope.Scope
  readonly config: ConfigSource
  /** `Infinity` for no limit. */
  readonly concurrency: number
  readonly buildTimeout: Duration.Duration
  readonly closeTimeout: Duration.Duration
  readonly staleFailureLimit: number
  readonly stallWarning: Duration.Input | "never"
  readonly nextId: Effect.Effect<string>
  /** Nothing when nobody records. */
  readonly nextRecordId: Effect.Effect<string | undefined>
  /** Whether somebody records. */
  readonly isRecorded: boolean
}): Builds => {
  const { plugins } = registry
  let activations = 0
  /** A change that is only what completes it. */
  const nothing = () => Effect.void
  const places = makePlaces({
    limit: concurrency,
    builds: () => Array.from(plugins.values(), ({ status }) => status).filter(isBuilding),
    isAnyQueued: () => Array.from(plugins.values()).some(({ status }) => isQueued(status)),
    // Nothing that a snapshot shows changes, unless another build can begin.
    change: (isNeeded) => Effect.suspend(() => revisions.locked(({ commit }) => isNeeded() ? commit(nothing) : Effect.void))
  })

  // ---- what begins with a state
  const checkingHealth = (r: Registration, { built, leaving, running }: Active): Effect.Effect<void> => {
    const { health: check } = r.def
    if (!check) return Effect.void
    const show = (health: Health, tell: (w: Writer) => void) => revisions.locked(({ commit }) => isUp({ registration: r, running }) && running.health !== health ? commit((w) => Effect.sync(() => {
      tell(w)
      running.health = health
    })) : Effect.void)
    // Only getting worse is on record, as the root of what may follow.
    const degraded = correlated(undefined, nextId)(Effect.flatMap(correlation, (correlationId) => show("degraded", (w) => { note(w, "health-degraded", r, { correlationId }) })))
    return watchHealth(r, check, running, Context.merge(built.services, built.captured), leaving, { show: (health) => health === "degraded" && isRecorded ? degraded : show(health, () => {}), fail: signal(r, running) })
  }
  const buildFinished = (w: Writer, r: Registration, outcome: "success" | "failure" | "interrupted", durationMs: number, stale: boolean) => {
    r.lastBuildMs = durationMs
    const discarded = stale && outcome !== "success"
    if (discarded) r.discardedFailures++
    else if (!stale) r.discardedFailures = 0
    w.event({ type: "build-finished", ...about(r), outcome, durationMs, ...(stale && { stale }), ...(discarded && { discardedFailures: r.discardedFailures }) })
    if (discarded && !isClosing(registry) && r.discardedFailures >= staleFailureLimit) w.event({ type: "build-flapping", ...about(r), discardedFailures: r.discardedFailures })
  }
  /** Reports a plugin that still waits, uninterrupted, once `stallWarning` has passed. Ends with the host at the latest. */
  const watchForStall = (r: Registration, wait = r.status) => stallWarning === "never" ? Effect.void : revisions.report((w) => {
    if (isInstalled(registry, r) && r.status === wait) w.event({ type: "plugin-stalled", ...about(r), missingServiceIds: missing(registry, r.realm, r.def) })
  }).pipe(Effect.delay(stallWarning), Effect.forkIn(activationScopes), Effect.asVoid)
  const follows: Builds["follows"] = (w, r, status) => {
    if (status.state === "waiting") w.after(watchForStall(r))
    if (status.state === "active") {
      const { running } = status, { signal } = running
      // Its own failure came while a stop ran that was then aborted.
      w.after(signal ? revisions.locked((under) => breakDown(under, r, running, () => signal)) : checkingHealth(r, status))
    }
  }

  // ---- from ready to active, discarded or failed
  const queued = (): Status => ({ state: "starting", phase: "queued", activation: ++activations })
  const firstStatus: Builds["firstStatus"] = (realm, def, disabled) => disabled ? { state: "disabled" } : missing(registry, realm, def).length > 0 ? { state: "waiting" } : queued()
  const land: Builds["land"] = (w, r, trigger) => {
    // A build that failed and was discarded ends its start; what follows is another one.
    if (isUnderway(r.status)) move(w, r, { state: "waiting" }, { trigger })
    if (missing(registry, r.realm, r.def).length > 0) { if (r.status.state !== "waiting") move(w, r, { state: "waiting" }, { trigger }) }
    else if (r.status.state !== "starting") move(w, r, queued(), { trigger })
  }
  const startReady: Builds["startReady"] = (w) => Effect.gen(function* () {
    /** The last of its providers to become active in this change. */
    const causeOf = (r: Registration) => w.events.findLast((draft) => {
      const provider = draft.type === "state-changed" && draft.to === "active" ? find(registry, draft.plugin) : undefined
      return provider !== undefined && isRequiredBy(provider, r)
    })
    for (const r of plugins.values()) if (r.status.state === "waiting" && missing(registry, r.realm, r.def).length === 0)
      move(w, r, queued(), { trigger: "provider-return", ...only("causeSeq", causeOf(r)?.seq) })
    const here = yield* Effect.context<never>()
    const queue = Array.from(plugins.values()).flatMap((r) => isQueued(r.status) ? [{ r, status: r.status }] : [])
    // Also for those that find no place yet: each belongs to the change that made it ready.
    for (const { status } of queue) status.madeReadyIn ??= here
    queue.sort((a, b) => a.status.activation - b.status.activation)
    yield* places.admit(queue, ({ r, status: { activation: number, madeReadyIn = here } }) => Effect.gen(function* () {
      const providers = new Map(r.def.requires.map(({ key }) => [key, present(resolve(registry, r.realm, key), `the provider of ${key}`)]))
      const running: Activation = { number, providers, ...keeping(yield* Scope.fork(activationScopes, "sequential")), ended: yield* Deferred.make<void>(), leases: new Set(), listeners: new Set(), reactive: [], background: [], health: "unknown", failedChecks: 0 }
      const building: Building = { state: "starting", phase: "building", activation: number, running, config: undefined, place: { state: "held" } }
      become(w, r, building)
      w.event({ type: "build-started", ...about(r) })
      w.after(Effect.updateContext(activate(r, building), () => madeReadyIn))
    }))
  })

  const driveFor = ({ under }: Unwanted): Drive => under.kind === "removal" ? under.drive : alone(under.origin)

  /** It is active with what it has built, or stops at once: then under the drive that this yields. */
  const publishBuilt = (r: Registration, running: Activation, built: Built, durationMs: number, mine: Origin) => revisions.locked(({ commit }): Effect.Effect<"broke" | "active" | Drive> => {
    const verdict = verdictOnBuild(registry, r, running, mine)
    switch (verdict.kind) {
      case "broke": return Effect.succeed("broke")
      case "discarded": return commit((w) => Effect.sync(() => {
        const { system, why } = verdict.unwanted, drive = driveFor(verdict.unwanted)
        buildFinished(w, r, "success", durationMs, true)
        move(w, r, { state: "stopping", running, built, phase: "closing", system, drive, childGone: false, awaitedBy: pendingOf(r) }, why)
        return drive
      }))
      case "goes up": return commit((w) => Effect.sync(() => {
        buildFinished(w, r, "success", durationMs, false)
        note(w, "system-start", r, mine)
        move(w, r, up(running, built), { trigger: "system" })
        return "active"
      }))
    }
  })
  /** It built without a failure of its own, and has reported itself broken meanwhile. */
  const brokeWhileBuilding = ({ signal }: Activation, otherwise = "unknown error"): BuildFailure => {
    const message = signal?.message ?? otherwise
    return { message, failure: { phase: "activation", code: "RuntimeFailed", message }, end: (clear) => Effect.as(clear, []) }
  }
  /** Clears what a failed build leaves: its children, then its scope. */
  const clearFailed = (r: Registration, { config, running }: Building, broken: BuildFailure, durationMs: number, mine: Origin) => Effect.gen(function* () {
    const { failure } = broken
    let unwanted: Unwanted | undefined, drive = alone(mine)
    yield* revisions.report((w) => {
      unwanted = unwantedOf(registry, r, running, mine)
      if (unwanted) drive = driveFor(unwanted)
      become(w, r, { state: "starting", phase: "clearing", activation: running.number, running, config, drive, awaitedBy: pendingOf(r) })
      if (failure.code === "ConfigInvalid") w.event({ type: "config-rejected", ...about(r), message: failure.message })
      buildFinished(w, r, failure.code === "BuildTimeout" ? "interrupted" : "failure", durationMs, unwanted !== undefined)
    })
    // It has left its place.
    yield* places.refill
    const leaks = yield* following(drive.origin)(closeFailed(r, running, broken, clear(r, drive), closeTimeout))
    // A discarded build has not failed its plugin; what it leaked has.
    const remains = unwanted && leaks.length === 0 ? remainsOf(undefined, []) : remainsOf(failure, leaks)
    yield* following(drive.origin)(ended(r, running, remains, unwanted?.why))
  })
  const buildOnce = (r: Registration, building: Building): Effect.Effect<void> => Effect.gen(function* () {
    const { running } = building, mine = yield* origin, owner: Owner = { registration: r, running }
    const [took, result] = yield* Effect.timed(build(r, building, runtimeOf(owner, mine, signal(r, running)), { config, buildTimeout, closeTimeout }))
    const durationMs = wholeMillis(took)
    if (Exit.isFailure(result)) return yield* clearFailed(r, building, Option.getOrElse(Exit.findErrorOption(result), () => brokeWhileBuilding(running)), durationMs, mine)
    const outcome = yield* publishBuilt(r, running, result.value, durationMs, mine)
    if (outcome === "active") return
    yield* outcome === "broke" ? clearFailed(r, building, brokeWhileBuilding(running), durationMs, mine) : discard(r, running, outcome)
  })
  const activate = (r: Registration, building: Building): Effect.Effect<void> => rescued(buildOnce(r, building), Effect.suspend(() => {
    const { running } = building
    // Its build is over, however far it came: it is cleared like one that has failed.
    if (buildOf({ registration: r, running })) return rescued(Effect.flatMap(origin, (mine) => clearFailed(r, building, brokeWhileBuilding(running, HOST_DIED), 0, mine)), giveUpOn(r, running))
    // It is up, and only the news of that was lost.
    return isUp({ registration: r, running }) ? onItsOwn(revisions.commit(nothing)) : giveUpOn(r, running)
  }))

  // ---- a plugin that breaks while it runs (behaviour 10)
  /** Stops a plugin that reported itself broken, dependents first, unless another stop came before. `signalled` yields its signal, as part of the change. */
  const breakDown = ({ commit }: UnderLock, r: Registration, running: Activation, signalled: (w: Writer) => NonNullable<Activation["signal"]>): Effect.Effect<void> => Effect.gen(function* () {
    const { status } = r
    if (status.state !== "active" || status.running !== running) return
    // A root: what follows names this very record.
    const correlationId = yield* correlation, from: Origin = { correlationId, recordId: yield* nextRecordId }
    yield* following(from)(commit((w) => Effect.sync(() => {
      const { message, seq } = signalled(w), failure: PluginFailure = { phase: "runtime", code: "RuntimeFailed", message }
      note(w, "runtime-failure", r, { correlationId }, failed(failure), from.recordId)
      beginStop(w, r, status, alone(from), true, { trigger: "runtime-failure", ...only("causeSeq", seq) }, failure)
    })))
  })
  /** The first signal of an activation counts (BEH-BR-091). One that comes during the build fails it; one that comes during a stop changes nothing, unless that is aborted. */
  const signal = (r: Registration, running: Activation) => (message: string, cause: Cause.Cause<unknown>) => Effect.andThen(
    identified(nameOf(r))(Effect.logError(`Bridger: plugin ${r.def.id} failed: ${message}`, cause)),
    // Part of the request that found out, if one did (BEH-BR-199).
    correlated(undefined, nextId)(revisions.locked((under) => {
      const signalled = (w: Writer) => running.signal = { message, seq: w.event({ type: "runtime-failure", ...about(r), message }) }
      switch (verdictOnSignal(registry, { registration: r, running }).kind) {
        case "ignored": return Effect.void
        case "fails the build": return Effect.sync(() => { running.signal = { message } })
        case "breaks down": return breakDown(under, r, running, signalled)
        case "is kept": return under.report(signalled)
      }
    })))

  return {
    startReady, firstStatus, land, follows,
    lend: (owner) => places.lend(() => buildOf(owner)),
    leave: (owner) => places.leave(() => buildOf(owner))
  }
}
