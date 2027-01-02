// How an operation on an installed plugin goes, from the check before its request is recorded to its outcome (references/core behaviours 07, 08 and 22). `Legality` says what it comes to, `Configuration` what becomes of the value it brings; `Stops` does what stops something for it.
import { Deferred, Effect, Equal, Exit, Fiber, Option, Stream, type Duration } from "effect"
import { brokenBy, changeOf, downAmong, type Change, type Down } from "./Aftermath.js"
import type { Builds } from "./Builds.js"
import { CurrentTransition, stepsHere } from "./CodeContext.js"
import { asFound, askedOf, broughtBack, keep, leavesRunning, moveOf, type Configurations, type Found, type Reads } from "./Configuration.js"
import { ConfigInvalid, HostClosed, InvalidDefinition, OperationRejected, ReplaceRolledBack, UnknownPlugin, WouldDeadlock, whyBroken, whyDown, type ConfigFingerprintUnavailable, type Conflict, type DefinitionError, type OperationError, type Refusal } from "./Errors.js"
import type { StopOptions } from "./Handle.js"
import type { Handoffs } from "./Handoff.js"
import { limitOf } from "./internal/duration.js"
import { only } from "./internal/only.js"
import { failingAs, type ErrorOf } from "./internal/operationErrors.js"
import { isStop, letsStart, verdictOn, verdictOnAbort, type Asked, type AtRest, type Given, type Verdict } from "./Legality.js"
import { DONE, done, NOOP, outdated, type Ask, type Call, type Oversight } from "./Oversight.js"
import type * as Plugin from "./Plugin.js"
import { awaitBuild, become, canReturn, configOf, conflict, isCold, isOver, leakOf, nameOf, OFF, rollbackOf, runOf, turnedOffBy, type Flight, type Leaked, type Outcome, type Registration, type Request, type WayBack } from "./Registration.js"
import { callerIn, type Caller } from "./Reentrancy.js"
import type { Startable } from "./RefusalList.js"
import { present } from "./internal/present.js"
import { checkAgain, inactiveOf, isClosing, isInstalled, relyingOn, type Registry } from "./Resolver.js"
import type { Revisions, UnderLock, Why, Writer } from "./Revisions.js"
import type { Scheduler } from "./Scheduler.js"
import type { PluginId } from "./Snapshot.js"
import type { Settling } from "./Settling.js"
import { stepOf, untilBuilt, type Stops } from "./Stops.js"
import { about, type Transitions } from "./Transitions.js"
import { isUnsettled } from "./Observation.js"

export interface Operations {
  /** The call that could take a `replace` back has ended: the state that waited for that goes, unless a build of the plugin is still to have it. */
  readonly endWayBack: (r: Registration, mine: WayBack) => Effect.Effect<void>
  /** Has an operation approved, recorded and carried out, whatever has to stop or be waited for first. `find` is asked again after every wait: by then the plugin may be gone, or be another installation. */
  readonly operate: <R extends Given>(ask: Ask, request: R, find: () => Registration | undefined, target: PluginId, options?: StopOptions) => Effect.Effect<Registration, ErrorOf<R["operation"]>>
  /** Undoes a parked stop, of which nothing has closed yet. It decides and changes in one step, so it waits for nothing (BEH-BR-074). */
  readonly abort: (ask: Ask, target: PluginId, find: () => Registration | undefined) => Effect.Effect<void, Refusal | UnknownPlugin | Conflict | HostClosed>
  /** For a change that is taken back: starts those again that have failed meanwhile, and tells who is still down then. `look` waits until all is at rest, and tells who is down as of that moment. */
  readonly revive: (askFor: (r: Registration) => Ask, look: Effect.Effect<ReadonlyArray<Down>, HostClosed>) => Effect.Effect<ReadonlyArray<Down>, HostClosed>
  /** What the call would have start, as things are. A value that a run can take over starts nothing. */
  readonly startedBy: (find: () => Registration | undefined, given: Given) => (found: Found) => Startable | undefined
  /** For the end of a stop: does what the operation in flight comes to. The plugin is as the stop has left it. */
  readonly fulfil: (w: Writer, r: Registration, verdict: AtRest, unchecked?: Request) => Exit.Exit<void, OperationError>
}
export const makeOperations = ({ configurations, drainTimeout, enter, handoffs, land, lending, registry, revisions, scheduler, settling, stops: { beginStop, cleanAgain, resume, takeOver, undo }, transitions: { configure, forget, installedAs, letGo, move, redefine }, undoing }: {
  readonly registry: Registry
  readonly revisions: Revisions
  readonly transitions: Transitions
  readonly stops: Stops
  readonly scheduler: Scheduler
  readonly configurations: Configurations
  readonly undoing: Oversight["undoing"]
  readonly drainTimeout: Duration.Duration
  readonly handoffs: Pick<Handoffs, "giveUp" | "isOnItsWay" | "redefines" | "sweep">
  readonly land: Builds["land"]
  readonly enter: Builds["enter"]
  readonly settling: Pick<Settling, "rest">
  /** Runs a wait without the place of the build that the calling fiber is part of, if it is. */
  readonly lending: <A, E>(wait: Effect.Effect<A, E>) => Effect.Effect<A, E>
}): Operations => {
  /** The definition that it brings; without one that of the plugin counts. */
  const definitionOf = (request: Given) => request.operation === "replace" ? request.def : undefined
  const coldOf = (request: Given): true | undefined => "cold" in request ? request.cold : undefined
  /** Why a definition that it brings cannot take the place of the one that is there. */
  const unfit = (r: Registration, request: Given) => {
    if (request.operation !== "replace") return undefined
    const { def, wayBack } = request, rollback = rollbackOf(wayBack), check = (def: Plugin.Installable) => checkAgain(registry, r, def, turnedOffBy(r.status) === "operator")
    return check(def) ?? (rollback && (rollback.def.id !== r.def.id ? new InvalidDefinition({ id: rollback.def.id, reason: `the definition to roll back to is not one of ${r.def.id}` }) : check(rollback.def)))
  }
  /** Carries out what an operation comes to when nothing of the plugin runs: the refusal, a change to make, or nothing to do. */
  const changeFor = (r: Registration, verdict: AtRest, trigger: Why["trigger"]): Conflict | DefinitionError | ((w: Writer) => void) | undefined => {
    switch (verdict.kind) {
      case "refused": return conflict(r, verdict)
      case "nothing": return undefined
      case "forgets": return (w) => forget(w, r)
      case "disables": return (w) => move(w, r, OFF, { trigger })
      case "enables": return checkAgain(registry, r, r.def, false) ?? ((w) => enter(w, r, trigger))
      case "stores": return (w) => configure(w, r, verdict.config)
      case "starts": return (w) => {
        if (verdict.config) configure(w, r, verdict.config)
        land(w, r, trigger)
      }
      case "replaces": return (w) => {
        const { config, def, wayBack } = verdict.request
        // What it was woken for was meant for the other one.
        letGo(w, r, "ended")
        handoffs.redefines(w, r, def)
        if (wayBack) r.wayBack = { asked: wayBack, override: r.override }
        else delete r.wayBack
        redefine(w, r, def)
        r.discardedFailures = 0
        configure(w, r, config)
        if (turnedOffBy(r.status) !== "operator") enter(w, r, trigger)
      }
    }
  }

  /** For the end of a stop: the plugin is as that has left it. */
  const fulfil = (w: Writer, r: Registration, verdict: AtRest, unchecked?: Request): Exit.Exit<void, OperationError> => {
    const step = (unchecked && unfit(r, unchecked)) ?? changeFor(r, verdict, "system")
    if (typeof step !== "function") return step === undefined ? Exit.void : Exit.fail(step)
    step(w)
    return Exit.void
  }

  /** One call of an operation while it is being decided, which can take several rounds: each wait begins another one. */
  interface Asking {
    readonly call: Call
    readonly given: Given
    readonly limits: Required<Pick<StopOptions, "drain" | "onDrainTimeout">>
    readonly by: "operator" | "system"
    /** The plugin whose build or finalizer makes the call. */
    readonly step: Option.Option<PluginId>
    /** With those that wait for that one in turn. */
    readonly steps: ReadonlyArray<PluginId>
    readonly caller: Caller
    readonly outcome: Flight["outcome"]
    /** Whose stop, begun by the host, or whose cleanup it has waited for. */
    awaited: Registration | undefined
    /** The plugin as it was found last. Whatever succeeds has found one. */
    found: Registration | undefined
    /** The configurations as they were read last. */
    reads: Reads
    /** Held while it reads that: later calls on the plugin wait for it. */
    turn: { readonly r: Registration; readonly done: Deferred.Deferred<void> } | undefined
  }
  /** The way back of a `replace` that names one, and what decides whether it is taken. */
  interface Guarded { readonly rollback: WayBack; readonly change: Change; readonly cold: true | undefined }
  /** The same once there is such a plugin. */
  interface AskingOf extends Asking { readonly request: Asked; readonly guarded: Guarded | undefined }
  type Attempt = Effect.Effect<Outcome<void, OperationError>, OperationError>
  /** Yields what is left to wait for once the operation is recorded: from there on it no longer depends on the caller. */
  type Decided = Effect.Effect<Attempt, OperationError>
  /** Only under `lock`, or once the call has nothing left to decide: whoever waits for the turn comes after it. */
  const endTurn = (asking: Asking) => {
    if (!asking.turn) return
    delete asking.turn.r.configuring
    Deferred.doneUnsafe(asking.turn.done, Exit.void)
    asking.turn = undefined
  }
  /** Nothing of that name is installed. A child that this call has waited for went with its parent, which is what a removal wanted. */
  const notThere = ({ awaited, given }: Asking, asked: PluginId): Decided => {
    if (given.operation !== "remove" || !awaited?.parent) return Effect.fail(new UnknownPlugin(asked))
    const leak = leakOf(awaited)
    return leak ? Effect.fail(leak) : Effect.succeed(Effect.succeed(NOOP))
  }
  /** What is wrong with the call itself, whatever the plugin does just now. */
  const refusalOf = ({ request, step }: AskingOf, r: Registration): OperationError | undefined => {
    const refused = unfit(r, request)
    if (refused) return refused
    // It waits for a build, which may need the place that the build around this call takes.
    return request.operation === "replace" && rollbackOf(request.wayBack) && Option.isSome(step) ? new WouldDeadlock(step.value) : undefined
  }
  /** The call ends with why its configuration cannot count; of one that does not fit there is an event too. */
  const refuse = (report: UnderLock["report"], r: Registration, error: ConfigInvalid | ConfigFingerprintUnavailable) =>
    Effect.andThen(error instanceof ConfigInvalid ? report((w) => { w.event({ type: "config-rejected", ...about(r), message: error.message }) }) : Effect.void, Effect.fail(error))
  /** Has the configuration that the call brings read, refused, or applied if nothing has to stop for that. Nothing when it goes with the operation. */
  const configured = ({ commit, report }: UnderLock, asking: AskingOf, r: Registration, verdict: Verdict, again: Attempt): Decided | undefined => {
    const { by, call, reads, request } = asking, cold = isStop(request) && isCold(request)
    // What a rollback brings back the plugin has had before.
    if (by === "system") return undefined
    const settled = configurations.settle(r, request, reads, verdict.kind === "stores")
    switch (settled.kind) {
      case "unread": {
        const done = Deferred.makeUnsafe<void>()
        asking.turn = { r, done }
        r.configuring = done
        return Effect.succeed(Effect.flatMap(call.waits(settled.read), (more) => { asking.reads = { ...asking.reads, ...more }; return again }))
      }
      case "refused": return refuse(report, r, settled.error)
      case "changes nothing": {
        keep(r, settled.config)
        return Effect.succeed(Effect.succeed(NOOP))
      }
      // A revision of its own: else a plan made before it could not be told from one made after it.
      case "in place": {
        const { config, updates } = settled
        return Effect.as(commit((w) => Effect.suspend(() => {
          configure(w, r, config)
          if (!updates) {
            // It is for a run to come, which is to start cold.
            if (cold) handoffs.giveUp(w, r, call.origin)
            return Effect.void
          }
          w.event({ type: "config-updated", ...about(r), paths: updates.paths })
          return updates.apply
        })), Effect.succeed(DONE))
      }
      case "goes with the operation": return undefined
    }
  }
  const cleanupRetried = (lock: UnderLock, { outcome }: AskingOf, r: Registration, { failure, leaks, of }: Leaked): Decided => {
    const cleaned = Deferred.makeUnsafe<void>()
    become(lock, r, { state: "failed", phase: "cleaning", of, failure, over: cleaned })
    return Effect.as(Effect.forkDetach(cleanAgain(r, of, leaks, cleaned, outcome)), Deferred.await(outcome))
  }
  /** Whatever follows the operation is the host's to finish, like the operation itself. */
  const accepted = ({ call, guarded, limits }: AskingOf, r: Registration, then: Attempt): Decided => {
    if (!guarded) return Effect.succeed(then)
    const followed = Effect.flatMap(then, (outcome) => Exit.isFailure(outcome.exit) ? Effect.succeed(outcome) : Effect.map(Effect.exit(Effect.ensuring(guard(call, r, guarded, limits), endWayBack(r, guarded.rollback))), (exit) => ({ ...outcome, exit })))
    return Effect.map(Effect.forkDetach(followed), Fiber.join)
  }
  const carriedOut = ({ commit }: UnderLock, asking: AskingOf, r: Registration, write: (w: Writer) => void, then: Attempt): Decided => Effect.andThen(commit((w) => Effect.sync(() => write(w))), accepted(asking, r, then))
  const flightOf = ({ call, limits: { drain, onDrainTimeout }, outcome }: Asking, r: Registration, request: Request): Flight =>
    ({ request, origin: call.origin, target: r, expiry: Effect.sleep(limitOf(drain)), onDrainTimeout, outcome, over: Deferred.makeUnsafe(), settled: false })
  /** With "revoke" a build of the plugin itself gets the time to drain too, and is interrupted then: what it makes would be thrown away. */
  const endsBuildLater = ({ limits: { drain, onDrainTimeout } }: Asking, { status }: Registration): Effect.Effect<void> => onDrainTimeout !== "revoke" || status.state !== "starting" || status.phase !== "building" ? Effect.void
    : Effect.asVoid(Effect.forkDetach(Effect.andThen(Effect.sleep(limitOf(drain)), Deferred.succeed(status.unwanted, undefined))))
  /** The verdict brings what each case needs. */
  const byVerdict = (under: UnderLock, asking: AskingOf, r: Registration, verdict: Exclude<Verdict, { readonly kind: "going" | "waits" }>): Decided => {
    const { by, outcome } = asking, ends = Deferred.await(outcome)
    switch (verdict.kind) {
      case "stops": return carriedOut(under, asking, r, (w) => beginStop(w, r, verdict.status, flightOf(asking, r, verdict.request), false, { trigger: "operator" }), ends)
      case "awaits build": return Effect.suspend(() => { awaitBuild(under, verdict.status, flightOf(asking, r, verdict.request)); return Effect.andThen(endsBuildLater(asking, r), accepted(asking, r, ends)) })
      case "joins": return Effect.map(endsBuildLater(asking, r), () => {
        const { flight } = verdict
        flight.request = verdict.request
        return Effect.map(Deferred.await(flight.outcome), ({ exit }) => ({ exit, how: { as: "joined", by: flight.origin } }))
      })
      case "overtakes": return carriedOut(under, asking, r, (w) => takeOver(w, verdict.flight, flightOf(asking, r, verdict.request)), ends)
      case "resumes": {
        const { met, request, status } = verdict, config = configOf(request), configFrom = config && moveOf(r, config, definitionOf(request))
        return carriedOut(under, asking, r, (w) => resume(w, r, status, { asked: "operator", flight: flightOf(asking, r, request) }),
          Effect.map(ends, (outcome) => ({ ...outcome, resumes: met?.flight.origin.recordId, configChange: config?.change, configFrom })))
      }
      case "cleans": return cleanupRetried(under, asking, r, verdict.status)
      case "refused": case "nothing": case "forgets": case "disables": case "enables": case "stores": case "starts": case "replaces": {
        const next = changeFor(r, verdict, by)
        if (typeof next === "function") return carriedOut(under, asking, r, next, Effect.succeed(DONE))
        if (next) return Effect.fail(next)
        return Effect.succeed(Effect.succeed(NOOP))
      }
    }
  }
  /** A call for a cold start makes an end of a state that is on its way, before anybody else can have a use for it. That is all a `restart` does to a plugin that is yet to build. */
  const startingCold = (under: UnderLock, asking: AskingOf, r: Registration, verdict: Parameters<typeof byVerdict>[3]): Decided => {
    const { call: { origin }, request } = asking, decided = () => byVerdict(under, asking, r, verdict)
    if (verdict.kind === "refused" || !isStop(request) || !isCold(request) || !handoffs.isOnItsWay(r)) return decided()
    return Effect.andThen(under.report((w) => { handoffs.giveUp(w, r, origin) }), verdict.kind === "nothing" ? Effect.succeed(Effect.succeed(DONE)) : Effect.suspend(decided))
  }
  /** What a call waits for that cannot be decided yet. */
  const untilDecided = (r: Registration, status: Extract<Verdict, { readonly kind: "waits" }>["status"]): Effect.Effect<void> => {
    switch (status.state) {
      case "stopping": return stepOf(r, status.running)
      case "starting": return untilBuilt(revisions, { registration: r, running: status.running })
      case "failed": return Deferred.await(status.over)
    }
  }
  const decide = Effect.fnUntraced(function* (call: Call, given: Given, find: () => Registration | undefined, asked: PluginId, { drain = drainTimeout, onDrainTimeout = "abort" }: StopOptions = {}, by: Asking["by"] = "operator") {
    const { operation } = given
    const asking: Asking = {
      call, given, limits: { drain, onDrainTimeout }, by, step: yield* CurrentTransition, steps: yield* stepsHere, caller: yield* callerIn(registry),
      outcome: Deferred.makeUnsafe(), awaited: undefined, found: undefined, reads: call, turn: undefined
    }
    const attempt: Attempt = Effect.flatten(revisions.locked((under): Decided => {
      endTurn(asking)
      if (isClosing(registry)) return Effect.fail(new HostClosed())
      const r = find()
      if (r === undefined) return notThere(asking, asked)
      call.finds?.(r)
      // What a rollback brings back keeps what was recorded of it when it was stored.
      const request = by === "system" ? askedOf(r, given) : asFound(r, given, call), rollback = request.operation === "replace" ? rollbackOf(request.wayBack) : undefined, now: AskingOf = Object.assign(asking, { found: r, request, guarded: request.operation === "replace" && rollback ? { rollback, change: changeOf(registry, r, "replace"), cold: request.cold } : undefined })
      /** For what an earlier call does with the plugin, or a stop or a cleanup that has to end first. */
      const waits = (wait: Effect.Effect<void>) => call.waits(scheduler.waits(nameOf(r), nameOf(r), operation, wait))
      const reason = outdated(call, r)
      if (reason) return Effect.fail(new OperationRejected({ operation, target: nameOf(r), refusal: { by: "host", reason } }))
      // Only code that its own source runs holds up the read: a lease does not, nor does the step of another plugin.
      if (r.configuring) return asking.steps.some((x) => Equal.equals(x, nameOf(r))) ? Effect.fail(new WouldDeadlock(nameOf(r))) : Effect.succeed(Effect.andThen(waits(Deferred.await(r.configuring)), attempt))
      const verdict = verdictOn(registry, r, request)
      if (verdict.kind === "going") return Effect.fail(conflict(r, { pending: "remove" }))
      const refused = refusalOf(now, r)
      if (refused) return Effect.fail(refused)
      const settled = configured(under, now, r, verdict, attempt)
      if (settled) return settled
      // One that stops nothing waits only for a step that already runs.
      if ((isStop(request) || verdict.kind === "waits") && asking.caller.holdsUp("stop")(r)) return Effect.fail(new WouldDeadlock(nameOf(r)))
      if (verdict.kind !== "waits") return startingCold(under, now, r, verdict)
      asking.awaited = r
      return Effect.succeed(Effect.andThen(waits(untilDecided(r, verdict.status)), attempt))
    }))
    const end = yield* Effect.ensuring(attempt, Effect.sync(() => endTurn(asking)))
    return { ...end, exit: Exit.map(end.exit, () => present(asking.found, `the plugin of ${operation}`)) }
  })
  /** What a call can be refused for before its request is recorded (BEH-BR-188, step 4). All of it is asked again when the call is decided. */
  const checked = Effect.fnUntraced(function* (find: () => Registration | undefined, asked: PluginId, request: Given): Effect.fn.Return<Found, OperationError> {
    const r = find()
    if (r === undefined) return yield* new UnknownPlugin(asked)
    const refused = unfit(r, request)
    if (refused) return yield* refused
    return yield* Effect.catch(configurations.prepare(r, request), (error) => refuse(revisions.report, r, error))
  })
  const startedBy: Operations["startedBy"] = (find, given) => (found) => {
    const r = find()
    if (!r) return undefined
    const request = asFound(r, given, found), verdict = verdictOn(registry, r, request)
    if (!letsStart(r, request, verdict) || leavesRunning(configurations.settle(r, request, found, false))) return undefined
    return { def: definitionOf(request) ?? r.def, realm: r.realm.id }
  }
  /** `ErrorOf` is what the tables of behaviour 08 leave possible for the operation, which the compiler cannot read from them. */
  const operate = <R extends Given>(ask: Ask, request: R, find: () => Registration | undefined, target: PluginId, options?: StopOptions) => {
    const operation: R["operation"] = request.operation, def = definitionOf(request)
    return lending(ask(operation, { target, installed: installedAs(find), ...only("def", def), cold: coldOf(request), check: checked(find, target, request), starts: startedBy(find, request) }, (call) => decide(call, request, find, target, options))).pipe(failingAs(operation))
  }
  /** Why it is not up, when that is not for time or for whoever turned it off to change: it failed, or waits for what nobody is about to bring. */
  const failureOf = (r: Registration): ReplaceRolledBack["failure"] | undefined => {
    switch (r.status.state) {
      case "failed": return r.status.failure
      case "waiting": {
        const why = isUnsettled(registry)(r) ? undefined : inactiveOf(registry, r)
        return why?.state === "waiting" ? { state: "waiting", waitsFor: why.waitsFor } : undefined
      }
      case "dormant": case "starting": case "active": case "stopping": case "disabled": return undefined
    }
  }
  /** Whether it is still open how the first activation has begun. Never of a cleanup that runs again: it had failed before. It cannot wait for one that waits for `caller`. */
  const isUndecided = (r: Registration, caller: Caller): boolean => {
    const { status } = r
    switch (status.state) {
      case "starting": return true
      // It was up, or came up only to stop with what it uses, which may stay parked for ever. Any other stop may be that of a build that was discarded, and ends.
      case "stopping": return !canReturn(status)
      case "waiting": return isUnsettled(registry)(r) && !caller.holdsUp("rest")(r)
      case "dormant": case "active": case "failed": case "disabled": return false
    }
  }
  /** What the first activation with this definition comes to: its failure, if it is one. Also ends when the plugin gets another one, or goes. Only right after the swap: begun later, it takes what followed for that. */
  const restOf = (r: Registration, isStill: () => boolean, caller: Caller): Effect.Effect<ReplaceRolledBack["failure"] | undefined> => revisions.changes.pipe(
    Stream.filter(() => !isInstalled(registry, r) || !isStill() || !isUndecided(r, caller)), Stream.runHead,
    Effect.map(() => isInstalled(registry, r) && isStill() ? failureOf(r) : undefined))
  /** Once each: nobody else would, and it was no failure of theirs. */
  const revive: Operations["revive"] = (askFor, look) => Effect.flatMap(look, (down) => {
    const failed = down.filter(({ why }) => why.state === "failed"), again = Effect.forEach(failed, ({ r }) => Effect.exit(
      operate(askFor(r), { operation: "retry" }, () => isInstalled(registry, r) && r.status.state === "failed" ? r : undefined, nameOf(r))), { discard: true })
    return failed.length === 0 ? Effect.succeed(down) : Effect.andThen(again, look)
  })
  const endWayBack: Operations["endWayBack"] = (r, mine) => revisions.report((w) => {
    if (r.wayBack?.asked !== mine) return
    delete r.wayBack
    handoffs.sweep(w)
  })
  /** Follows a `replace` that names a fallback: should `def` fail to start, or break one of those that ran with the old one, that takes its place, once (BEH-BR-049). */
  const guard = Effect.fnUntraced(function* (call: Call, r: Registration, { change, cold, rollback: asked }: Guarded, limits: StopOptions): Effect.fn.Return<void, OperationError> {
    const isMine = () => r.wayBack?.asked === asked, override = isMine() ? r.wayBack?.override : undefined, caller = yield* callerIn(registry)
    /** The plugin has its outcome; this waits for what comes up after it (BEH-BR-049), unless the run is over, and tells of that moment. Without a run nothing does. One that waits for a plugin that the caller holds comes up only after the call. */
    const followed = <A>(tell: () => A) => Effect.suspend((): Effect.Effect<A, HostClosed> => {
      const running = runOf(r)
      return running ? Effect.map(settling.rest(() => isOver({ registration: r, running }) ? [] : relyingOn(registry, r), Effect.sync(tell), { onStuck: "pass over" }), ({ told }) => told) : Effect.sync(tell)
    })
    /** Without those that still move: they wait for the caller, and what becomes of them shows only after the call. */
    const broken = () => downAmong(registry, brokenBy(registry, [change]).forGood)
    const toldOf = (all: ReadonlyArray<Down>) => all.map(({ why }) => why)
    /** Why the new definition does not stand, as things are. */
    const amiss = (): ReplaceRolledBack["failure"] | undefined => {
      const broke = broken()
      return failureOf(r) ?? (broke.length > 0 ? { state: "active", broke: toldOf(broke) } : undefined)
    }
    const own = yield* scheduler.waits(nameOf(r), nameOf(r), "replace", restOf(r, isMine, caller))
    // What another call has put in its place is not this one's to wait for.
    const failure = own ?? (isMine() ? yield* followed(() => isMine() ? amiss() : undefined) : undefined)
    if (isClosing(registry)) return yield* new HostClosed()
    if (!failure) return
    // Only while it is still this failure: what others have done to the plugin meanwhile stands.
    const target = nameOf(r), find = () => isInstalled(registry, r) && isMine() && amiss() ? r : undefined
    // The wait begins with the swap: until the outcome is on record the plugin may long have been up, and gone on from there.
    const step = (call: Call) => Effect.flatMap(decide(call, { operation: "replace", def: asked.def, config: { override }, ...only("cold", cold) }, find, target, limits, "system"),
      (outcome) => Effect.map(Effect.forkDetach(restOf(r, () => r.def === asked.def, caller)), (rest) => ({ ...outcome, exit: Exit.map(outcome.exit, () => rest) })))
    // A change like any other, as the call that asked for it: else a `replace` that fails on purpose would bring in what no gate has seen.
    const back = yield* Effect.exit(Effect.flatMap(
      undoing(call)("replace", { target, installed: installedAs(() => r), def: asked.def, cold, check: Effect.suspend(() => find() ? Effect.succeed(broughtBack(r, { override }, asked.def)) : Effect.fail(new UnknownPlugin(target))), starts: () => ({ def: asked.def, realm: target.realm }) }, step),
      Fiber.join))
    if (isClosing(registry)) return yield* new HostClosed()
    /** Why the fallback does not run now; nothing when it does. */
    const problem = (): string | undefined => {
      if (Exit.isSuccess(back)) return back.value && whyDown(back.value)
      const error = Exit.findErrorOption(back)
      if (Option.isNone(error)) return "defect"
      return error.value._tag === "UnknownPlugin" ? "another call changed the plugin first" : error.value.message
    }
    const message = problem()
    if (message !== undefined || r.def !== asked.def) return yield* new ReplaceRolledBack({ ...target, failure, rollback: message === undefined ? { state: "restored" } : { state: "failed", message } })
    const broke = yield* revive(() => undoing(call), followed(broken))
    if (isClosing(registry)) return yield* new HostClosed()
    return yield* new ReplaceRolledBack({ ...target, failure, rollback: broke.length === 0 ? { state: "restored" } : { state: "failed", message: whyBroken(toldOf(broke)) } })
  })
  const abort: Operations["abort"] = (ask, target, find) => ask("abort", {
    target, installed: installedAs(find), check: Effect.suspend(() => find() ? Effect.void : Effect.fail(new UnknownPlugin(target)))
  }, (call) => Effect.map(revisions.commit((w): Effect.Effect<void, UnknownPlugin | Conflict | HostClosed | OperationRejected> => {
    if (isClosing(registry)) return Effect.fail(new HostClosed())
    const r = find()
    if (r === undefined) return Effect.fail(new UnknownPlugin(target))
    const reason = outdated(call, r)
    if (reason) return Effect.fail(new OperationRejected({ operation: "abort", target: nameOf(r), refusal: { by: "host", reason } }))
    const verdict = verdictOnAbort(registry, r)
    if (verdict.kind === "refused") return Effect.fail(conflict(r, verdict))
    undo(w, verdict.back, call.origin)
    return Effect.void
  }), done))
  return { operate, abort, endWayBack, fulfil, revive, startedBy }
}
