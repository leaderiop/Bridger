// How plugins start: from the change that makes one ready until it is active, or its build is discarded or has failed, and what makes an active one break (references/core behaviours 05, 10 and 14). `Ending` decides what becomes of a build; `Stops` clears what it leaves.
import { Cause, Context, Deferred, Duration, Effect, Exit, Option, Scope } from "effect"
import { correlated, correlation, following, origin, type Origin } from "./Attribution.js"
import type { ConfigSource } from "./ConfigSource.js"
import { unwantedOf, verdictOnBuild, type Unwanted } from "./Ending.js"
import { wholeMillis } from "./internal/duration.js"
import { only } from "./internal/only.js"
import { present } from "./internal/present.js"
import { onItsOwn, rescued } from "./internal/rescued.js"
import { HOST_CLOSED, TAKEN_AWAY, build, HOST_DIED, keeping, type BuildFailure, type CleanupLimits } from "./Lifecycle.js"
import { makePlaces } from "./Places.js"
import * as Plugin from "./Plugin.js"
import { mint, principalFor } from "./Principal.js"
import { watchHealth, type Watch } from "./PluginRuntime.js"
import type { Realm } from "./Realm.js"
import { madeRegistries } from "./internal/contributors.js"
import { become, buildOf, codeOf, isBuilding, isQueued, isUnderway, isUp, load, nameOf, OFF, pendingOf, type Activation, type Active, type Building, type Built, type Course, type Drive, type Owner, type Registration, type Status } from "./Registration.js"
import { refusalOf, type RefusalListShape } from "./RefusalList.js"
import { blockersOf, childrenOf, find, isClosing, isInstalled, isReady, isRequiredBy, missing, resolve, verdictOnSignal, type Registry, isOffered, untilClosing } from "./Resolver.js"
import type { Revisions, UnderLock, Why, Writer } from "./Revisions.js"
import type { Injection } from "./Injection.js"
import type { Scheduler } from "./Scheduler.js"
import type { Health, PluginFailure } from "./Snapshot.js"
import type { Stops } from "./Stops.js"
import { identified } from "./Telemetry.js"
import { about, up, type Transitions } from "./Transitions.js"
import type { Delivery } from "./Captures.js"

export interface Builds {
  /**
   * Part of every change: begins what can begin, in order of becoming ready, then of registration (BEH-BR-034). A closing host
   * has nothing left that waits or is queued. A build is part of the request that made its plugin ready, if there was one.
   */
  readonly startReady: (w: Writer) => Effect.Effect<void>
  /** That of a plugin that is about to be registered. */
  readonly firstStatus: (realm: Realm, def: Plugin.Installable, disabled: boolean) => Status
  /** To `starting` when all it requires is there, else to `waiting` (BEH-BR-057). */
  readonly land: (w: Writer, r: Registration, trigger: Why["trigger"]) => void
  /** The same for one that is turned on or gets another definition: without its code it becomes `dormant`. */
  readonly enter: (w: Writer, r: Registration, trigger: Why["trigger"]) => void
  /** Turns the plugin off if the refusal list does not let it start, which would have followed from `from`. */
  readonly turnsAway: (w: Writer, r: Registration, from: Origin) => boolean
  /** Has a dormant plugin start, or wait for what it requires. Its start then follows from the record `from`. */
  readonly rouse: (w: Writer, r: Registration, from: Origin) => Effect.Effect<void>
  /** Sets going what a plugin needs in the state it has just come to. */
  readonly follows: (w: Writer, r: Registration, status: Status) => void
  /** Runs `wait` without the place of that run's build, if it builds, as `Places.lend` does. */
  readonly lend: (owner: Owner) => <A, E>(wait: Effect.Effect<A, E>) => Effect.Effect<A, E>
  /** The same as `Places.leave` does: it goes on only with a place. */
  readonly leave: (owner: Owner) => <A, E>(wait: Effect.Effect<A, E>) => Effect.Effect<A, E>
}
export const makeBuilds = ({ activationScopes, buildTimeout, cleanup, concurrency, config, deliveryTo, injection, nextId, nextRecordId, refusalList, registry, revisions, runtimeOf, scheduler, staleFailureLimit, stallWarning, stops: { alone, beginStop, endUnborn, joinStop }, transitions: { failed, letGo, move, note, turnAway } }: {
  readonly registry: Registry
  readonly revisions: Revisions
  readonly transitions: Transitions
  readonly stops: Stops
  readonly scheduler: Scheduler
  /** What the build of a run gets of the host. `cause` is what the build follows from, `watch` what its own work is reported to. */
  readonly runtimeOf: (owner: Owner, cause: Origin, watch: Watch) => Context.Context<Plugin.Runtime>
  readonly deliveryTo: (owner: Owner) => Delivery
  readonly injection: Injection
  /** The scope of each run is one of these. */
  readonly activationScopes: Scope.Scope
  readonly config: ConfigSource
  /** `Infinity` for no limit. */
  readonly concurrency: number
  readonly buildTimeout: Duration.Duration
  readonly cleanup: CleanupLimits
  readonly staleFailureLimit: number
  readonly stallWarning: Duration.Input | "never"
  readonly nextId: Effect.Effect<string>
  /** Nothing when nobody records. */
  readonly nextRecordId: Effect.Effect<string | undefined>
  readonly refusalList: RefusalListShape | undefined
}): Builds => {
  const { plugins } = registry
  let activations = 0
  /** A change that is only what completes it. */
  const nothing = () => Effect.void
  const places = makePlaces({
    limit: concurrency,
    builds: () => Array.from(plugins.values()).flatMap(({ realm, status }) => isBuilding(status) ? [{ realm, place: status.place }] : []),
    queue: () => Array.from(plugins.values()).filter(({ status }) => isQueued(status)),
    isShared: () => registry.realms.size > 1,
    // Nothing that a snapshot shows changes, unless another build can begin.
    change: (isNeeded) => Effect.suspend(() => revisions.locked(({ commit }) => isNeeded() ? commit(nothing) : Effect.void))
  })

  // ---- what begins with a state
  const checkingHealth = (r: Registration, { leaving, running }: Active): Effect.Effect<void> => {
    const { healthCheck } = running
    if (!healthCheck) return Effect.void
    const show = (health: Health, tell: (w: Writer) => void) => revisions.locked(({ commit }) => isUp({ registration: r, running }) && running.health !== health ? commit((w) => Effect.sync(() => {
      tell(w)
      running.health = health
    })) : Effect.void)
    // Only getting worse is on record, as the root of what may follow.
    const degraded = correlated(undefined, nextId)(Effect.flatMap(correlation, (correlationId) => show("degraded", (w) => { note(w, "health-degraded", r, { correlationId }) })))
    return watchHealth(r, healthCheck, running, leaving, { show: (health) => health === "degraded" ? degraded : show(health, () => {}), fail: signal(r, running) })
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
    if (isInstalled(registry, r) && r.status === wait) w.event({ type: "plugin-stalled", ...about(r), missingServiceIds: missing(registry, r.realm, r.def), waitsFor: blockersOf(registry, r) })
  }).pipe(Effect.delay(stallWarning), Effect.forkIn(activationScopes), Effect.asVoid)
  /** What its manifest says that it adds, and it has not: such as one for a registry whose name is misspelt, which nobody would hear of. */
  const contributionsMissing = (r: Registration, { contributions }: Activation) =>
    (r.def.manifest?.contributions ?? []).filter((declared) => !Array.from(contributions).some(({ id, registry }) => id === declared.id && registry === declared.registry)).map(({ id, registry }) => ({ registry, id }))
  /** What the code of a lazy plugin takes part in and its manifest does not say: while the plugin sleeps nobody would know, and a rule of it be passed over. */
  const undeclaredBy = ({ def }: Registration, { contributions, listeners }: Activation): ReadonlyArray<string> => {
    if (!Plugin.isLazy(def)) return []
    const { activation = [], contributions: declared = [] } = def.manifest
    return [
      ...[...listeners].filter(({ key }) => key.mode !== "emit" && !activation.some((x) => x._tag === "OnEvent" && x.eventId === key.id)).map(({ key }) => `an OnEvent for ${key.id} in activation`),
      ...[...contributions].filter(({ id, registry }) => !declared.some((x) => x.id === id && x.registry === registry)).map(({ id, registry }) => `${id} of registry ${registry} in contributions`)
    ]
  }
  const tellUndeclared = (r: Registration, status: Active) => Effect.suspend(() => {
    const undeclared = [...new Set(undeclaredBy(r, status.running))]
    return undeclared.length === 0 ? Effect.void : identified(nameOf(r))(Effect.logWarning(`Bridger: the manifest of plugin ${r.def.id} lacks ${undeclared.join(", ")}: while the plugin sleeps it is passed over there`))
  })
  const watchContributions = (r: Registration, status: Active) => stallWarning === "never" || contributionsMissing(r, status.running).length === 0 ? Effect.void : revisions.report((w) => {
    const missing = r.status === status ? contributionsMissing(r, status.running) : []
    if (missing.length > 0) w.event({ type: "contributions-missing", ...about(r), contributions: missing })
  }).pipe(Effect.delay(stallWarning), Effect.forkIn(activationScopes), Effect.asVoid)
  /** A plugin that sleeps, and declares something for a registry that nobody has made: it shows nowhere, and nothing that needs the entry starts it. */
  const watchRegistries = (r: Registration, status: Status) => {
    const unmade = () => [...new Set((r.def.manifest?.contributions ?? []).map(({ registry }) => registry))].filter((name) => !madeRegistries.has(name))
    return stallWarning === "never" || unmade().length === 0 ? Effect.void : Effect.suspend(() => {
      const names = isInstalled(registry, r) && r.status === status ? unmade() : []
      return names.length === 0 ? Effect.void : identified(nameOf(r))(Effect.logWarning(`Bridger: plugin ${r.def.id} sleeps, and its manifest declares contributions to ${names.join(", ")}, which nobody has made so far: is the name the right one?`))
    }).pipe(Effect.delay(stallWarning), Effect.forkIn(activationScopes), Effect.asVoid)
  }
  /** What was given with its installation to wrap services that neither it nor a child of it uses: a name that is not the right one protects nothing. */
  const wrapsNothing = (r: Registration): ReadonlyArray<string> => {
    const family = (of: Registration): ReadonlyArray<Registration> => [of, ...childrenOf(registry, of).flatMap(family)]
    const used = new Set(family(r).flatMap(({ def }) => [...def.requires, ...def.optional ?? []]).map(({ key }) => key))
    // Those that its parent passes on may be for another child.
    const passedOn = r.parent?.registration.policy.mandatoryInterceptions ?? []
    const given = [...(r.interceptions.source === "install" ? r.interceptions.list : []), ...r.policy.mandatoryInterceptions.filter((x) => !passedOn.includes(x))]
    return [...new Set(given.map(({ key }) => key.key))].filter((key) => !used.has(key))
  }
  const watchInterceptions = (r: Registration, status: Active) => stallWarning === "never" || wrapsNothing(r).length === 0 ? Effect.void : Effect.suspend(() => {
    const unused = r.status === status ? wrapsNothing(r) : []
    return unused.length === 0 ? Effect.void : identified(nameOf(r))(Effect.logWarning(`Bridger: plugin ${r.def.id} was installed with an interception for ${unused.join(", ")}, which neither it nor a child of it uses: is the key the right one?`))
  }).pipe(Effect.delay(stallWarning), Effect.forkIn(activationScopes), Effect.asVoid)
  const follows: Builds["follows"] = (w, r, status) => {
    if (status.state === "waiting") w.after(watchForStall(r))
    if (status.state === "dormant") w.after(watchRegistries(r, status))
    if (status.state === "active") {
      const { running } = status, { refused, signal } = running
      // Either came during its build, or while a stop ran that was then aborted.
      if (signal) return w.after(revisions.locked((under) => breakDown(under, r, running, () => signal)))
      w.after(watchContributions(r, status))
      w.after(tellUndeclared(r, status))
      w.after(watchInterceptions(r, status))
      w.after(refused === undefined ? checkingHealth(r, status) : revisions.locked((under) => endRefused(under, r, running, refused)))
    }
  }

  // ---- from ready to active, discarded or failed
  const queued = (madeReadyIn?: Context.Context<never>): Status => ({ state: "starting", phase: "queued", activation: ++activations, revision: revisions.current() + 1, ...only("madeReadyIn", madeReadyIn) })
  const contextAfter = (from: Origin) => following(from)(Effect.context<never>())
  const firstStatus: Builds["firstStatus"] = (realm, def, disabled) => {
    if (disabled) return OFF
    if (Plugin.isLazy(def)) return { state: "dormant" }
    if (missing(registry, realm, def).length > 0) return { state: "waiting" }
    const reason = refusalOf(refusalList, { def, realm: realm.id })
    return reason === undefined ? queued() : { state: "disabled", by: "refusal-list", reason }
  }
  const turnsAway: Builds["turnsAway"] = (w, r, from) => {
    const reason = refusalOf(refusalList, { def: r.def, realm: r.realm.id })
    if (reason === undefined) return false
    turnAway(w, r, reason, from)
    move(w, r, { state: "disabled", by: "refusal-list", reason }, { trigger: "system" })
    return true
  }
  const land: Builds["land"] = (w, r, trigger) => {
    // A build that failed and was discarded ends its start; what follows is another one.
    if (isUnderway(r.status)) move(w, r, { state: "waiting" }, { trigger })
    if (!isReady(registry, r)) { if (r.status.state !== "waiting") move(w, r, { state: "waiting" }, { trigger }) }
    else if (r.status.state !== "starting" && !turnsAway(w, r, w.origin())) move(w, r, queued(), { trigger })
  }
  const enter: Builds["enter"] = (w, r, trigger) => {
    if (codeOf(r)) return land(w, r, trigger)
    // It leaves the start that it was to have.
    if (r.status.state === "starting") move(w, r, { state: "waiting" }, { trigger })
    if (r.status.state !== "dormant") move(w, r, { state: "dormant" }, { trigger })
  }
  const rouse: Builds["rouse"] = (w, r, from) => Effect.map(contextAfter(from), (after) => {
    move(w, r, missing(registry, r.realm, r.def).length > 0 ? { state: "waiting", since: from } : queued(after), { trigger: "system" })
  })
  const startReady: Builds["startReady"] = Effect.fnUntraced(function* (w) {
    /** The last of its providers to become active in this change. */
    const causeOf = (r: Registration) => w.events.findLast((draft) => {
      const provider = draft.type === "state-changed" && draft.to === "active" ? find(registry, draft.plugin) : undefined
      return provider !== undefined && isRequiredBy(provider, r)
    })
    for (const r of plugins.values()) if (r.status.state === "waiting" && isReady(registry, r) && !turnsAway(w, r, r.status.since ?? w.origin()))
      move(w, r, queued(r.status.since && (yield* contextAfter(r.status.since))), { trigger: "provider-return", ...only("causeSeq", causeOf(r)?.seq) })
    const here = yield* Effect.context<never>()
    const queue = Array.from(plugins.values()).flatMap((r) => isQueued(r.status) ? [{ r, realm: r.realm, status: r.status }] : [])
    // Also for those that find no place yet: each belongs to the change that made it ready.
    for (const { status } of queue) status.madeReadyIn ??= here
    queue.sort((a, b) => a.status.activation - b.status.activation)
    yield* places.admit(queue, ({ r, status: { activation: number, madeReadyIn = here, revision } }) => Effect.gen(function* () {
      const providers = new Map(r.def.requires.map(({ key }) => [key, present(resolve(registry, r.realm, key), `the provider of ${key}`)]))
      const running: Activation = { number, principal: principalFor(r, revision), providers, ...keeping(yield* Scope.fork(activationScopes, "sequential")), ended: yield* Deferred.make<void>(), leases: new Set(), listeners: new Set(), contributions: new Set(), registries: new Set(), reactive: [], background: [], health: "unknown", failedChecks: 0 }
      const building: Building = { state: "starting", phase: "building", activation: number, running, config: undefined, unwanted: Deferred.makeUnsafe(), place: { state: "held" } }
      mint({ registration: r, running })
      become(w, r, building)
      r.ranWith = new Map([...providers].flatMap(([id, { owner }]) => owner === "base" ? [] : [[id, nameOf(owner.registration)] as const]))
      w.event({ type: "build-started", ...about(r) })
      const activated: Effect.Effect<void> = Effect.updateContext(correlated(undefined, nextId)(activate(r, building)), () => madeReadyIn)
      w.after(Effect.andThen(scheduler.begins("build", nameOf(r), "system-start"), activated))
    }))
  })

  const driveFor = ({ under }: Unwanted): Drive => under.kind === "removal" ? under.drive : alone(under.origin)

  /** It is active with what it has built, as far as anybody can still tell, or it is discarded: then it closes at once, under the drive that this yields. */
  const publishBuilt = (r: Registration, running: Activation, built: Built, durationMs: number, mine: Origin) => revisions.locked(({ commit }): Effect.Effect<"broke" | "built" | Drive> => {
    const verdict = verdictOnBuild(registry, r, running, mine)
    switch (verdict.kind) {
      case "broke": return Effect.succeed("broke")
      case "discarded": return commit((w) => Effect.sync(() => {
        const { system, why } = verdict.unwanted, drive = driveFor(verdict.unwanted)
        buildFinished(w, r, "success", durationMs, true)
        move(w, r, { state: "stopping", running, built, phase: "closing", system, drive, course: { kind: "asked" }, awaitedBy: pendingOf(r) }, why)
        return drive
      }))
      case "goes up": return commit((w) => Effect.sync(() => {
        buildFinished(w, r, "success", durationMs, false)
        note(w, "system-start", r, mine)
        move(w, r, up(running, built), { trigger: "system" })
        return "built"
      }))
      // Discarded, a child would be lost to a parent that comes back.
      case "joins the stop": return commit((w) => Effect.sync(() => {
        const active = up(running, built)
        buildFinished(w, r, "success", durationMs, false)
        note(w, "system-start", r, mine)
        move(w, r, active, { trigger: "system" })
        joinStop(w, r, active, verdict.loss)
        return "built"
      }))
    }
  })
  /** It built without a failure of its own, and has reported itself broken meanwhile. */
  const brokeWhileBuilding = ({ signal }: Activation, otherwise = "unknown error"): BuildFailure => {
    const message = signal?.message ?? otherwise
    return { message, failure: { phase: "activation", code: "RuntimeFailed", message }, end: (clear) => Effect.as(clear, []) }
  }
  /** Says that the build has failed, and has what it leaves cleared. */
  const clearFailed = Effect.fnUntraced(function* (r: Registration, { config, running }: Building, broken: BuildFailure, durationMs: number, mine: Origin) {
    const { failure } = broken
    let unwanted: Unwanted | undefined, drive = alone(mine)
    yield* revisions.report((w) => {
      unwanted = unwantedOf(registry, r, running, mine)
      if (unwanted) drive = driveFor(unwanted)
      become(w, r, { state: "starting", phase: "clearing", activation: running.number, running, config, drive, awaitedBy: pendingOf(r) })
      if (failure.code === "ConfigInvalid") w.event({ type: "config-rejected", ...about(r), message: failure.message })
      buildFinished(w, r, failure.code === "BuildTimeout" ? "interrupted" : "failure", durationMs, unwanted !== undefined)
      // Nothing begins again of itself: the operation that waited for it decides.
      if (pendingOf(r)) letGo(w, r, "activation-failed")
    })
    // It has left its place.
    yield* places.refill
    yield* endUnborn(r, running, { kind: "failed", drive, broken, unwanted })
  })
  const buildOnce = Effect.fnUntraced(function* (r: Registration, building: Building): Effect.fn.Return<void> {
    const { running } = building, mine = yield* origin, owner: Owner = { registration: r, running }
    const [took, result] = yield* Effect.timed(build(r, building, runtimeOf(owner, mine, { fail: signal(r, running), mayRunAgain: mayRunAgain(r, running) }), { config, injection, buildTimeout, cleanup, cutShort: Effect.raceFirst(Effect.as(untilClosing(registry), HOST_CLOSED), Effect.as(Deferred.await(building.unwanted), TAKEN_AWAY)), delivery: deliveryTo(owner), isOffered: (id) => isOffered(registry, r.realm, id), keep: (code) => revisions.commit((w) => Effect.sync(() => { load(w, r, code) })) }))
    const durationMs = wholeMillis(took)
    if (Exit.isFailure(result)) return yield* clearFailed(r, building, Option.getOrElse(Exit.findErrorOption(result), () => brokeWhileBuilding(running)), durationMs, mine)
    const outcome = yield* publishBuilt(r, running, result.value, durationMs, mine)
    if (outcome === "built") return
    yield* outcome === "broke" ? clearFailed(r, building, brokeWhileBuilding(running), durationMs, mine) : endUnborn(r, running, { kind: "built", drive: outcome })
  })
  const activate = (r: Registration, building: Building): Effect.Effect<void> => rescued(buildOnce(r, building), Effect.suspend(() => {
    const { running } = building
    // Its build is over, however far it came: it is cleared like one that has failed.
    if (buildOf({ registration: r, running })) return rescued(Effect.flatMap(origin, (mine) => clearFailed(r, building, brokeWhileBuilding(running, HOST_DIED), 0, mine)), endUnborn(r, running, { kind: "died" }))
    // It is up, and only the news of that was lost.
    return isUp({ registration: r, running }) ? onItsOwn(revisions.commit(nothing)) : endUnborn(r, running, { kind: "died" })
  }))

  // ---- a plugin that breaks while it runs (behaviour 10)
  /** Stops a plugin for what has become of its own run, dependents first, unless another stop came before. `begun` puts that on record, as part of the change: as `root`, which all else follows from. */
  const stopItself = Effect.fnUntraced(function* ({ commit }: UnderLock, r: Registration, running: Activation, begun: (w: Writer, root: Origin) => readonly [Why, Course]): Effect.fn.Return<void> {
    const { status } = r
    if (status.state !== "active" || status.running !== running) return
    const root: Origin = { correlationId: yield* correlation, recordId: yield* nextRecordId }
    yield* following(root)(commit((w) => Effect.sync(() => { beginStop(w, r, status, alone(root), true, ...begun(w, root)) })))
  })
  /** One that reported itself broken. `signalled` yields its signal. */
  const breakDown = (under: UnderLock, r: Registration, running: Activation, signalled: (w: Writer) => NonNullable<Activation["signal"]>) => stopItself(under, r, running, (w, { correlationId, recordId }) => {
    const { message, seq } = signalled(w), failure: PluginFailure = { phase: "runtime", code: "RuntimeFailed", message }
    note(w, "runtime-failure", r, { correlationId }, failed(failure), recordId)
    return [{ trigger: "runtime-failure", ...only("causeSeq", seq) }, { kind: "broken", failure }]
  })
  /** One whose own work the refusal list does not let run again. */
  const endRefused = (under: UnderLock, r: Registration, running: Activation, reason: string) => stopItself(under, r, running, (w, { correlationId, recordId }) => {
    turnAway(w, r, reason, { correlationId }, recordId)
    return [{ trigger: "system" }, { kind: "refused", reason }]
  })
  /** Whether work of the plugin may run again after a failure. If not the plugin stops, as `disable` would have it. */
  const mayRunAgain = (r: Registration, running: Activation): Effect.Effect<boolean> => correlated(undefined, nextId)(revisions.locked((under) => {
    const reason = refusalOf(refusalList, { def: r.def, realm: r.realm.id })
    if (reason === undefined) return Effect.succeed(true)
    running.refused = reason
    return Effect.as(endRefused(under, r, running, reason), false)
  }))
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
    startReady, firstStatus, land, enter, turnsAway, rouse, follows,
    lend: (owner) => places.lend(() => buildOf(owner)),
    leave: (owner) => places.leave(() => buildOf(owner))
  }
}
