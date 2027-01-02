// Carries out how plugins stop and how their runs end: under the limits of whoever asked for it, and as `Ending` decides (references/core behaviours 06 to 08; ADR-BR-038).
import { Deferred, Duration, Effect, Exit, Option, Stream } from "effect"
import { following, type Origin } from "./Attribution.js"
import { hasLeaked, answerAfterCleanup, lostTo, passesOn, verdictOnCleanup, verdictOnEnd, type AfterRun, type Unwanted } from "./Ending.js"
import { DrainTimeout, heldBy, HostClosed, Superseded, UnknownPlugin, type CleanupError, type OperationError } from "./Errors.js"
import { takenBack } from "./Configuration.js"
import type { HandoffLoss } from "./Events.js"
import type { Exported, Handoffs } from "./Handoff.js"
import { only } from "./internal/only.js"
import { present } from "./internal/present.js"
import { onItsOwn, rescued } from "./internal/rescued.js"
import { noLeases, revoke, untilReleased } from "./Lease.js"
import { reasonOf } from "./Observation.js"
import { verdictOnReturn, type AtRest } from "./Legality.js"
import type * as Plugin from "./Plugin.js"
import { close, closeAgain, closeFailed, HOST_DIED, leakedWith, remainsOf, type BuildFailure, type CleanupLimits, type Remains } from "./Lifecycle.js"
import { awaitBuild, become, buildOf, canReturn, cleanupError, configOf, define, driveOf, endsByItself, holdersOf, isAtRest, isCleaning, isFlight, isParked, isQueued, nameOf, OFF, pendingOf, runOf, stopOf, untilAtRest, verdictOnClose, verdictOnRemoval, type Activation, type Active, type Built, type Course, type Drive, type Flight, type Lease, type Leak, type Leaked, type Outcome, type Owner, type Registration, type Request, type Returnable, type Stopping } from "./Registration.js"
import { childrenOf, dependentsOf, fateOf, goingWith, heldUpBy, isClosing, isGoing, isInstalled, isRequiredBy, untilClosing, untilLimit, type HeldUp, type Loss, type Registry } from "./Resolver.js"
import type { Revisions, UnderLock, Why, Writer } from "./Revisions.js"
import type { Scheduler, StepOwner } from "./Scheduler.js"
import type { PluginId, StopLeft } from "./Snapshot.js"
import { identified, traced, type Telemetry } from "./Telemetry.js"
import { about, up, type Transitions } from "./Transitions.js"

const ASKED: Course = { kind: "asked" }
/** Waits until a stop is over: it has ended, or the drive it ran under gave up. */
export const stepOf = (r: Registration, running: Activation): Effect.Effect<void> => {
  const { status } = r, end = Deferred.await(running.ended)
  return status.state === "stopping" && !endsByItself(status) ? Effect.raceFirst(end, Deferred.await(status.drive.over)) : end
}
/** Waits until a build is over, however it ends. That is a change, unless the news of it is lost: then `ended` tells. */
export const untilBuilt = ({ changes }: Pick<Revisions, "changes">, owner: Owner): Effect.Effect<void> =>
  Effect.raceFirst(Deferred.await(owner.running.ended), Stream.runDrain(Stream.takeUntil(changes, () => buildOf(owner) === undefined)))

/** How a run came to its end before it was ever active. The change that says so is made already: it is cleared or closes. */
export type Unborn =
  /** It built what it should, and nobody wants that. */
  | { readonly kind: "built"; readonly drive: Drive }
  /** One that is unwanted besides has not failed its plugin; what it leaked has. */
  | { readonly kind: "failed"; readonly drive: Drive; readonly broken: BuildFailure; readonly unwanted: Unwanted | undefined }
  /** The step that built or ended it has died where it cannot be begun again. */
  | { readonly kind: "died" }
/** Who takes a parked stop up again. */
export type Resumer = { readonly asked: "operator"; readonly flight: Flight } | { readonly asked: "cascade" | "shutdown"; readonly drive: Drive }
export interface Stops {
  /** A drive for a stop that nobody waits for and could decide: at the limit it takes the leases back. */
  readonly alone: (origin: Origin) => Drive
  /** Hides the plugin and all that depends on it in one revision (BEH-BR-042). What is being built is left to end: that then goes too. */
  readonly beginStop: (w: Writer, r: Registration, status: Active, drive: Drive, system: boolean, why: Why, course?: Course) => void
  /** Has a plugin that has just come up stop with what it has captured, or with its parent: that stops, or is parked. */
  readonly joinStop: (w: Writer, r: Registration, status: Active, loss: Extract<Loss, { readonly kind: "may return" }>) => void
  /** Takes a parked stop up again. Only a call for this very plugin, its `flight`, keeps an operation alive (BEH-BR-080). */
  readonly resume: (w: Writer, r: Registration, status: Returnable, by: Resumer) => void
  /** All that waits or stops for `from` goes on for the operation that overtook it, under that one's limits. */
  readonly takeOver: (w: Writer, from: Flight, to: Flight) => void
  /** Takes back parked stops, of which nothing has closed yet. */
  readonly undo: (w: Writer, back: ReadonlyMap<Registration, Stopping>, origin: Origin) => void
  /** Has a plugin go with the host, under the drive of the close. */
  readonly closeDown: (w: Writer, r: Registration, drive: Drive) => void
  /** Has a child go whose bond is `leaving` under `drive`: at once, or when what still runs of it is over. Past the limit of `drive` it takes the leases back. */
  readonly seeOff: (w: Writer, child: Registration, drive: Drive) => void
  /**
   * Ends a run that was never active: its children go first (BEH-BR-125), then its scope closes, and the plugin becomes what that
   * leaves. One whose step died fails with what it may still hold. Only by the step that built the run, as nobody else ends it.
   */
  readonly endUnborn: (r: Registration, running: Activation, how: Unborn) => Effect.Effect<void>
  /** Runs what failed in a cleanup again, in a fiber of the host. */
  readonly cleanAgain: (r: Registration, running: Activation, leaks: ReadonlyArray<Leak>, over: Deferred.Deferred<void>, outcome: Flight["outcome"]) => Effect.Effect<void>
  /** What the report of the close needs and the last snapshot does not show. `overran`: with the leases that were still in use. */
  readonly told: { readonly stopped: ReadonlyArray<PluginId>; readonly overran: ReadonlyMap<Registration, string>; readonly forced: ReadonlySet<Registration> }
}
export const makeStops = ({ cleanup, drainTimeout, fulfil, handoffs, nextRecordId, registry, revisions, scheduler, telemetry, transitions: { drop, failed, move, note, unregister } }: {
  readonly registry: Registry
  readonly revisions: Revisions
  readonly scheduler: Scheduler
  readonly transitions: Transitions
  readonly telemetry: Pick<Telemetry, "time">
  readonly handoffs: Pick<Handoffs, "begin" | "exported" | "keep" | "skip" | "tell">
  readonly drainTimeout: Duration.Duration
  readonly cleanup: CleanupLimits
  /** Nothing when nobody records. */
  readonly nextRecordId: Effect.Effect<string | undefined>
  /** Does what the operation in flight comes to, now that nothing of the plugin runs. `unchecked`: that operation, if it meets a state which it was not checked against. */
  readonly fulfil: (w: Writer, r: Registration, verdict: AtRest, unchecked?: Request) => Exit.Exit<void, OperationError>
}): Stops => {
  const { plugins } = registry
  const stopped: Array<PluginId> = [], overran = new Map<Registration, string>(), forced = new Set<Registration>()
  const alone = (origin: Origin): Drive => ({ expiry: Effect.sleep(drainTimeout), over: Deferred.makeUnsafe(), origin, settled: false })

  // ---- how a run ends
  /** Tells whoever asked something of a child that is gone: only a `remove` has got what it wanted (BEH-BR-073). */
  const answerGone = (w: Writer, r: Registration, pending: Flight | undefined, exit: Exit.Exit<void, CleanupError>) => {
    if (pending) settle(w, pending, pending.request.operation === "remove" ? exit : Exit.fail(new UnknownPlugin(nameOf(r))))
  }
  /** `why` it leaves its state, for whatever is not a leak. */
  const endedAs = (w: Writer, r: Registration, next: AfterRun, why: Why) => {
    const leaks = (left: Leaked) => move(w, r, left, { trigger: "system" })
    switch (next.kind) {
      case "goes with the host":
        if (next.stopped) stopped.push(nameOf(r))
        return unregister(w, r)
      // `ended` lets the second one go in the next revision.
      case "leaks": case "leaks, then goes": return leaks(next.left)
      case "goes":
        if (next.onRecord) unregister(w, r)
        else drop(w, r, next.drive.origin)
        return answerGone(w, r, next.flight, Exit.void)
      case "rests": {
        const run = about(r)
        move(w, r, next.as, why)
        if (next.as.state !== "dormant") return
        // The next start loads the code again.
        define(w, r, r.def)
        return w.event({ type: "plugin-idled", ...run })
      }
      case "fails the operation":
        leaks(next.left)
        return settle(w, next.flight, Exit.fail(cleanupError(r, next.left.failure)))
      case "carries out": return settle(w, next.flight, fulfil(w, r, next.verdict))
      case "meets":
        if (next.left.state === "failed") leaks(next.left)
        else move(w, r, next.left, why)
        return settle(w, next.flight, fulfil(w, r, next.verdict, next.flight.request))
    }
  }
  /** The activation holds nothing any more, or has leaked. */
  const ended = Effect.fnUntraced(function* (r: Registration, running: Activation, remains: Remains, why: Why = { trigger: "system" }) {
    if (hasLeaked(remains)) yield* Effect.logError(`Bridger: plugin ${r.def.id} did not clean up: ${remains.leaks.map(({ message }) => message).join("; ")}`).pipe(identified(nameOf(r)))
    const recordId = yield* nextRecordId
    yield* revisions.locked(({ commit }) => {
      const { origin: from, record, next } = verdictOnEnd(registry, r, remains)
      const change = commit((w) => Effect.sync(() => {
        if (record) note(w, record.operation, r, from, failed(record.failure), recordId)
        endedAs(w, r, next, why)
      }))
      if (next.kind !== "leaks, then goes") return following(from)(change)
      return following(from)(Effect.andThen(change, commit((w) => Effect.sync(() => {
        drop(w, r, { ...from, recordId })
        answerGone(w, r, next.flight, Exit.fail(cleanupError(r, next.left.failure)))
      }))))
    })
    yield* Deferred.succeed(running.ended, undefined)
  })
  /**
   * For a run whose step has died where it cannot be begun again: it fails with what it may still hold, and nobody waits for it
   * any longer. Only by the step that was to end the run.
   */
  const giveUpOn = (r: Registration, running: Activation): Effect.Effect<void> => {
    const remains = () => leakedWith(running, undefined, [{ message: HOST_DIED }, ...running.failed.splice(0)])
    // Else the change itself was made, and only the news of it lost.
    const unfinished = () => isInstalled(registry, r) && runOf(r) === running
    const orderly = Effect.suspend(() => unfinished() && driveOf(r) ? ended(r, running, remains()) : revisions.commit((w) => Effect.sync(() => {
      const fate = fateOf(registry, r)
      if (isInstalled(registry, r) && isAtRest(r.status) && isGoing(fate)) drop(w, r, fate.drive.origin)
    })))
    // Whatever is broken still is: nothing more can be published, but whoever waits is told.
    return Effect.ensuring(onItsOwn(orderly), revisions.locked((lock) => Effect.sync(() => {
      const pending = pendingOf(r)
      if (unfinished()) {
        const leaked = remains()
        become(lock, r, leaked)
        if (pending) Deferred.doneUnsafe(pending.outcome, Exit.succeed({ exit: Exit.fail(cleanupError(r, leaked.failure)) }))
      }
      Deferred.doneUnsafe(running.ended, Exit.void)
    })))
  }
  const cleaned = (w: Writer, r: Registration, remains: Remains) => {
    const verdict = verdictOnCleanup(registry, r, remains), rests = () => move(w, r, OFF, { trigger: "operator" })
    switch (verdict.kind) {
      case "leaks": return become(w, r, verdict.left)
      case "leaks, then goes":
        become(w, r, verdict.left)
        return drop(w, r, verdict.drive.origin)
      case "goes with the host":
        stopped.push(nameOf(r))
        return unregister(w, r)
      case "rests": return rests()
      case "rests, then goes":
        rests()
        return drop(w, r, verdict.drive.origin)
    }
  }
  const cleanAgain = (r: Registration, running: Activation, leaks: ReadonlyArray<Leak>, over: Deferred.Deferred<void>, outcome: Flight["outcome"]) => rescued(cleanOnce(r, running, leaks, over, outcome), Effect.ensuring(onItsOwn(revisions.commit((w) => Effect.sync(() => {
    // Which of them have run again is not known, so none is kept to be tried once more.
    if (r.status.state === "failed" && r.status.phase === "cleaning" && r.status.over === over) cleaned(w, r, leakedWith(running, undefined, [{ message: HOST_DIED }, ...leaks.map(({ label, message }) => ({ message, ...only("label", label) }))]))
  }))), Effect.suspend(() =>
    Effect.andThen(Deferred.succeed(over, undefined), Deferred.succeed(outcome, { exit: answerAfterCleanup(registry, r) })))))
  const cleanOnce = Effect.fnUntraced(function* (r: Registration, running: Activation, leaks: ReadonlyArray<Leak>, over: Deferred.Deferred<void>, outcome: Flight["outcome"]) {
    yield* scheduler.begins("stop", nameOf(r), "retryCleanup")
    const left = yield* closeAgain(r, running, leaks, cleanup)
    const exit = yield* revisions.commit((w) => Effect.sync(() => {
      cleaned(w, r, remainsOf(running, ASKED, left))
      return answerAfterCleanup(registry, r)
    }))
    yield* Deferred.succeed(over, undefined)
    yield* Deferred.succeed(outcome, { exit })
  })

  // ---- how it stops
  /** One that waits without a stop of its own clears what its build has left. */
  const ownerOf = (r: Registration): StepOwner => r.status.state === "stopping" ? reasonOf(registry, r, r.status) : "system-start"
  /** Decides what a drive's callers get. They get it after the change that decided it is published. */
  const settle = (w: Writer, drive: Drive | Flight, exit: Exit.Exit<void, OperationError>, how?: Outcome<void, OperationError>["how"]) => {
    if (drive.settled) return
    drive.settled = true
    if (isFlight(drive)) w.after(Deferred.succeed(drive.outcome, { exit, ...only("how", how) }))
    w.after(Deferred.succeed(drive.over, undefined))
  }
  /** A child that holds nothing is gone at once when its parent ends; one that is being cleaned up again goes after that. */
  const dropAtRest = (w: Writer, r: Registration, drive: Drive) => {
    for (const child of childrenOf(registry, r)) if (isAtRest(child.status)) drop(w, child, drive.origin)
  }
  /** Begins the stop of all that goes before `r` does. */
  const cascade = (w: Writer, r: Registration, drive: Drive) => {
    // A call may still have the stop undone.
    if (!isFlight(drive)) dropAtRest(w, r, drive)
    for (const { d } of dependentsOf(registry, r))
      if (d.status.state === "active") beginStop(w, d, d.status, drive, true, lostTo(r))
  }

  const beginStop = (w: Writer, r: Registration, { built, running }: Active, drive: Drive, system: boolean, why: Why, course: Course = ASKED) => {
    const begun = { running, built, system, course }
    if (isFlight(drive)) {
      move(w, r, { state: "stopping", phase: "draining", drive, ...begun }, why)
      // Once for all that stops for it.
      if (drive.target === r) w.after(drain(drive))
    } else {
      move(w, r, { state: "stopping", phase: "ending", drive, ...begun }, why)
      w.after(stop(r, running, drive))
    }
    cascade(w, r, drive)
    for (const d of plugins.values())
      if (isQueued(d.status) && (isRequiredBy(r, d) || d.parent?.registration === r)) move(w, d, { state: "waiting" }, lostTo(r))
  }
  const joinStop: Stops["joinStop"] = (w, r, status, { of, status: { drive, phase } }) => {
    beginStop(w, r, status, drive, true, lostTo(of))
    if (phase === "parked") for (const [x, running] of park(w, drive)) tellParked(w, x, running, drive)
  }

  /** What a record says of a parked operation that will not be carried out, and of the configuration it does not bring. */
  const endOf = ({ origin, request, target }: Flight) => ({ ...only("endsIntentOf", origin.recordId), ...only("configChange", takenBack(configOf(request)?.change, target.override?.change)) })
  const resume = (w: Writer, r: Registration, status: Returnable, by: Resumer) => {
    const flight = by.asked === "operator" ? by.flight : undefined, drive = by.asked === "operator" ? by.flight : by.drive
    const pending = flight ? undefined : pendingOf(r), fate = fateOf(registry, r), who = fate.kind === "removed" && fate.drive === drive ? fate.by : by.asked
    if (pending) note(w, "intent-ended", r, drive.origin, endOf(pending))
    w.event({ type: "stop-resumed", ...about(r), by: who, ...(pending && { endsIntent: pending.request.operation }) })
    if (flight) {
      become(w, r, { ...status, phase: "draining", drive: flight })
      w.after(drain(flight))
    } else {
      become(w, r, { ...status, phase: "ending", system: true, drive })
      dropAtRest(w, r, drive)
      w.after(stop(r, status.running, drive))
    }
  }
  const takeOver = (w: Writer, from: Flight, to: Flight) => {
    const { status } = to.target
    if ("awaitedBy" in status && status.awaitedBy === from) awaitBuild(w, status, to)
    for (const r of plugins.values()) if (r.status.state === "stopping" && r.status.drive === from) {
      const { phase, running } = r.status
      become(w, r, { ...r.status, drive: to })
      switch (phase) {
        case "draining": if (r === to.target) w.after(drain(to)); break
        case "ending": w.after(stop(r, running, to)); break
        // A parked stop has no operation to overtake, and one that ends by itself is left to that.
        case "parked": case "exporting": case "closing": break
      }
    }
    settle(w, from, Exit.fail(new Superseded(nameOf(from.target))), { as: "overtaken", by: to.origin })
  }

  // First all that stops for a call drains, and nothing closes.
  /** Until all that goes with the target of `flight` has drained and begun to end, or the flight has lost that stop. `takes`: whatever is still in use is taken back. */
  const drained = (flight: Flight, takes: boolean): Effect.Effect<void> => Effect.flatMap(endDrained(flight), (held) => {
    if (!held) return Effect.void
    return Effect.andThen(Effect.andThen(takes && held.by === "leases" ? takeBack(held.r, held.running, flight, held.leases) : Effect.void, untilLetGo(held)), drained(flight, takes))
  })
  const untilLetGo = (held: HeldUp): Effect.Effect<void> => {
    const { r, running } = held, ended = Deferred.await(running.ended)
    switch (held.by) {
      case "leases": return untilReleased(held.leases[0])
      case "build": return untilBuilt(revisions, { registration: r, running })
      case "end": return ended
    }
  }
  /** Whether it is still for the limit of `flight` to say what becomes of its stop. */
  const isDraining = (flight: Flight) => {
    const status = stopOf(flight.target)
    return !flight.settled && status?.phase === "draining" && status.drive === flight
  }
  /** Lets it end, if all has drained; else yields what holds it up. */
  const endDrained = (flight: Flight): Effect.Effect<HeldUp | undefined> => revisions.locked((under) => {
    const held = isDraining(flight) ? heldUpBy(registry, flight.target) : undefined
    return held ? Effect.succeed(held) : Effect.as(endAll(under, flight), undefined)
  })
  /** From here on nothing of it can be undone. Another operation whose plugin goes along keeps that, and is through once it has closed. */
  const endAll = ({ commit, report }: UnderLock, flight: Flight): Effect.Effect<void> => {
    if (!isDraining(flight)) return Effect.void
    const all = goingWith(registry, flight.target), going = [...all].reverse()
    const goesOnUnder = ({ drive, phase }: Returnable): Drive => {
      switch (phase) {
        // Nobody waits for it any more.
        case "parked": return flight
        case "draining": return all.has(drive.target) ? drive : flight
      }
    }
    const end = (w: Writer) => {
      for (const [r] of going) {
        const { status } = r
        if (canReturn(status)) takeAlong(w, r, status, goesOnUnder(status))
      }
    }
    // Only these two show.
    return going.some(([r]) => isParked(r.status) || childrenOf(registry, r).some((child) => isAtRest(child.status))) ? commit((w) => Effect.sync(() => { end(w) })) : report(end)
  }
  /** What its stop waited for, or whoever could undo it, no longer counts: it goes under `drive`. */
  const takeAlong = (w: Writer, r: Registration, status: Returnable, drive: Drive) => {
    switch (status.phase) {
      case "parked": return resume(w, r, status, { asked: "cascade", drive })
      case "draining":
        dropAtRest(w, r, drive)
        become(w, r, { ...status, phase: "ending", drive })
        return w.after(stop(r, status.running, drive))
    }
  }
  const drain = (flight: Flight): Effect.Effect<void> => {
    const once = Effect.gen(function* () {
      if (yield* Effect.raceFirst(Effect.as(drained(flight, false), true), Effect.as(flight.expiry, false))) return
      // Whoever is interrupted has as long to end as a cleanup: one that cannot be would keep the call for ever.
      if (flight.onDrainTimeout === "revoke" && (yield* Effect.raceFirst(Effect.as(drained(flight, true), true), Effect.as(Effect.sleep(cleanup.each), false)))) return
      yield* giveUp(flight)
    }).pipe(Effect.raceFirst(Deferred.await(flight.over)), Effect.ensuring(Effect.sync(telemetry.time("wait"))))
    // Nothing has closed when it dies, so it can begin again. At last every stop waits for its own leases, and comes to its end by itself.
    return rescued(once, rescued(once, onItsOwn(revisions.locked((under) => endAll(under, flight)))))
  }

  // Then each closes after what depends on it.
  /** Waits for `step`, which `who` holds up, and takes the leases of `who` back at the limit. That of a call is over by now: what it could wait for has drained. */
  const within = Effect.fnUntraced(function* (step: Effect.Effect<void>, who: Registration, running: Activation, drive: Drive): Effect.fn.Return<void> {
    if (yield* Effect.raceFirst(Effect.as(step, true), Effect.as(isFlight(drive) ? Effect.sleep(drainTimeout) : drive.expiry, false))) return
    yield* takeBack(who, running, drive)
    yield* step
  })
  /** As one step: nobody else ends a lease that is marked already, so whoever takes the stop over meanwhile must not cut it short. */
  const takeBack = (who: Registration, running: Activation, drive: Drive, leases?: Iterable<Lease>) => Effect.uninterruptible(Effect.suspend(() => {
    const { count, interrupt } = revoke(running, leases)
    if (count === 0) return Effect.void
    if (isClosing(registry)) forced.add(who)
    // Whatever becomes of the report: they are marked, so nobody else would end them.
    return Effect.ensuring(revisions.report((w) => {
      note(w, "lease-revoked", who, drive.origin)
      w.event({ type: "lease-revoked", ...about(who), leases: count })
      // On its own: one that cannot be interrupted would keep whoever waits for it.
    }), Effect.forkDetach(interrupt, { startImmediately: true }))
  }))
  /** Parks every stop of a call that has not begun to end, and yields those. */
  const park = (w: Writer, drive: Drive): ReadonlyMap<Registration, Activation> => {
    const parked = new Map<Registration, Activation>()
    for (const r of plugins.values()) if (r.status.state === "stopping" && r.status.phase === "draining" && r.status.drive === drive) {
      parked.set(r, r.status.running)
      become(w, r, { ...r.status, phase: "parked" })
    }
    return parked
  }
  const otherThan = (r: Registration, { target }: Drive) => target === undefined || r === target ? {} : { target: nameOf(target) }
  const tellParked = (w: Writer, r: Registration, { leases }: Activation, drive: Drive) => { w.event({ type: "stop-parked", ...about(r), leases: leases.size, ...otherThan(r, drive) }) }
  /** What becomes of the stop of a call that has run out of time. */
  const afterDrain = ({ onDrainTimeout, target }: Flight): ReturnType<typeof verdictOnReturn> | { readonly kind: "stays"; readonly because: "asked" | "still-in-use" } => {
    switch (onDrainTimeout) {
      case "abort": return verdictOnReturn(registry, target, present(stopOf(target), "the stop of a call that gives up"))
      case "park": return { kind: "stays", because: "asked" }
      case "revoke": return { kind: "stays", because: "still-in-use" }
    }
  }
  /** The call fails, unless all has drained by now. In the same change every stop of its own is undone, or stays where it is (BEH-BR-074). */
  const giveUp = (flight: Flight) => revisions.locked((under) => {
    const held = isDraining(flight) ? heldUpBy(registry, flight.target) : undefined
    if (!held) return endAll(under, flight)
    return under.commit((w) => {
      const { origin } = flight, { r: who, running } = held, waited = held.by === "leases" ? held.leases : [...running.leases], leases = waited.length, parked = park(w, flight)
      const verdict = afterDrain(flight)
      const stop: StopLeft = verdict.kind === "returns" ? { state: "undone" } : { state: "parked", because: verdict.because }, back: ReadonlyMap<Registration, Stopping> = verdict.kind === "returns" ? verdict.back : new Map()
      w.event({ type: "drain-timeout", ...about(who), leases, ...otherThan(who, flight), stop })
      for (const [r, running] of parked) if (!back.has(r)) tellParked(w, r, running, flight)
      undo(w, back, origin)
      settle(w, flight, Exit.fail(new DrainTimeout({ ...nameOf(who), leases, holders: holdersOf(running, waited), ...otherThan(who, flight), stop })))
      return Effect.void
    })
  })
  /** The stop of a dependent that nobody is about to end, though it cannot come back: its provider ends. One that stops for a call of its own is left to that, within the limit of it. */
  const leftToTake = (d: Registration): Returnable | undefined => {
    const { status } = d
    if (!canReturn(status)) return undefined
    switch (status.phase) {
      case "parked": return status
      case "draining": return status.drive.target === d ? undefined : status
    }
  }
  /** Until the dependent has closed, or `drive` is settled, which whoever waits has to look at: `waiter`, which stops or lets it go. Its stop may run under this drive, under another, or under none, parked (BEH-BR-079, 080). */
  const awaitDependent = (d: Registration, running: Activation, drive: Drive, waiter: Registration): Effect.Effect<void> => Effect.suspend(() => {
    if (Deferred.isDoneUnsafe(running.ended) || drive.settled) return Effect.void
    const { status } = d, waits = (wait: Effect.Effect<void>) => scheduler.waits(nameOf(d), nameOf(waiter), ownerOf(waiter), wait)
    if (status.state === "stopping" && status.drive === drive) return waits(Effect.raceFirst(Deferred.await(running.ended), Deferred.await(drive.over)))
    const left = leftToTake(d), step = left
      // It has nothing to wait for, but whoever steps the host decides when the cascade takes the stop up.
      ? Effect.andThen(waits(Effect.void), revisions.commit((w) => { if (d.status === left && !drive.settled) takeAlong(w, d, left, drive); return Effect.void }))
      : waits(within(stepOf(d, running), d, running, drive))
    return Effect.andThen(step, awaitDependent(d, running, drive, waiter))
  })

  const awaitChild = (child: Registration, waiter: Registration) => scheduler.waits(nameOf(child), nameOf(waiter), ownerOf(waiter), untilAtRest(child))
  /** Until all that goes before `r` has gone, or `drive` is settled. */
  const alongside = (r: Registration, drive: Drive) => Effect.suspend(() => Effect.all([
    ...dependentsOf(registry, r).map((x) => awaitDependent(x.d, x.running, drive, r)),
    ...childrenOf(registry, r).filter(({ status }) => isCleaning(status)).map((child) => awaitChild(child, r))
  ], { concurrency: "unbounded", discard: true }))
  /** Until the run has ended, as `awaitDependent`, for whoever waited like that and died: without a limit, as the clock may be what is broken. So its leases are taken back at once. */
  const hurry = (d: Registration, running: Activation, under: () => Drive): Effect.Effect<void> => Effect.suspend(() => {
    if (Deferred.isDoneUnsafe(running.ended)) return Effect.void
    const left = leftToTake(d), step = left
      // The change is made also when the news of it is lost.
      ? Effect.ignoreCause(onItsOwn(revisions.commit((w) => Effect.sync(() => { if (d.status === left) takeAlong(w, d, left, under()) }))))
      : Effect.andThen(Effect.forkDetach(revoke(running).interrupt, { startImmediately: true }), stepOf(d, running))
    return Effect.andThen(step, hurry(d, running, under))
  })
  /** `alongside`, for one whose step has died. */
  const hurryAlong = (r: Registration, drive: Drive) => Effect.suspend(() => Effect.all([
    // Another drive may take `r` over meanwhile.
    ...dependentsOf(registry, r).map(({ d, running }) => hurry(d, running, () => driveOf(r) ?? drive)),
    ...childrenOf(registry, r).filter(({ status }) => isCleaning(status)).map(untilAtRest)
  ], { concurrency: "unbounded", discard: true }))
  /** Has the children of `r` go, unless the shutdown does. */
  const cascadeToChildren = (r: Registration, drive: Drive) =>
    revisions.locked(({ commit }) => isClosing(registry) ? Effect.void : commit((w) => Effect.sync(() => { cascade(w, r, drive) })))
  /** Removes the children of a run that goes without having been active, before it closes, however often a step of that dies. */
  const clear = (r: Registration, drive: Drive) => {
    const once = clearOnce(r, drive)
    return rescued(once, rescued(once, Effect.andThen(Effect.ignoreCause(onItsOwn(cascadeToChildren(r, drive))), hurryAlong(r, drive))))
  }
  const clearOnce = Effect.fnUntraced(function* (r: Registration, drive: Drive) {
    if (childrenOf(registry, r).length === 0) return
    yield* cascadeToChildren(r, drive)
    yield* orClosing(alongside(r, drive))
    // The shutdown has begun to stop them, under a limit of its own.
    for (const child of childrenOf(registry, r)) yield* awaitChild(child, r)
  })
  const orClosing = (wait: Effect.Effect<void>) => Effect.raceFirst(wait, untilClosing(registry))

  /** Ends when a closing host has waited long enough for those that it has interrupted: a call that cannot be would keep it open for ever. An open host waits. */
  const stuck = (r: Registration, running: Activation) => untilLimit(registry, "half").pipe(Effect.andThen(untilLimit(registry, "share")), Effect.andThen(Effect.sync(() => { overran.set(r, `${running.leases.size} still in use, though interrupted${heldBy(holdersOf(running, running.leases))}`) })))
  /** One stop under one drive: dependents first, then the leases, then the scope, so a finalizer can still use its providers. */
  const stopOnce = (r: Registration, running: Activation, drive: Drive, closes: () => void): Effect.Effect<void> => Effect.gen(function* () {
    // A close gives every plugin until its one limit, but reports who needed more than a plugin normally gets.
    const unused = !isClosing(registry) ? noLeases(running) : Effect.flatMap(Effect.timeoutOption(noLeases(running), drainTimeout), (inTime) => {
      if (Option.isSome(inTime)) return Effect.void
      overran.set(r, `${running.leases.size} still in use after ${Duration.toMillis(drainTimeout)} ms${heldBy(holdersOf(running, running.leases))}`)
      return noLeases(running)
    })
    const ready = scheduler.begins("stop", nameOf(r), ownerOf(r)).pipe(
      Effect.andThen(alongside(r, drive)),
      Effect.andThen(Effect.suspend(() => drive.settled ? Effect.void : Effect.ensuring(Effect.raceFirst(within(unused, r, running, drive), stuck(r, running)), isFlight(drive) ? Effect.void : Effect.sync(telemetry.time("wait"))))))
    yield* Effect.raceFirst(ready, Deferred.await(drive.over))
    const own = yield* revisions.locked((lock) => Effect.sync(() => {
      const { status } = r
      if (drive.settled || status.state !== "stopping" || status.drive !== drive) return undefined
      closes()
      const passing = passesOn(registry, r), exports = passing.kind === "is handed on"
      become(lock, r, { ...status, phase: exports ? "exporting" : "closing" })
      if (exports) handoffs.begin(r)
      return { built: status.built, passing }
    }))
    if (!own) return undefined
    switch (own.passing.kind) {
      case "ends with the run": break
      case "is left behind": yield* leftBehind(r, drive.origin); break
      case "is handed on": yield* handOn({ registration: r, running }, own.built, own.passing.handoff, drive.origin)
    }
    return yield* closeStopped(r, running)
  }).pipe(traced("stop", nameOf(r), running.number), Effect.flatMap((leaks) => leaks ? stopEnded(r, running)(leaks) : Effect.void))
  const leftBehind = (r: Registration, origin: Origin) => Effect.ignoreCause(onItsOwn(revisions.report((w) => { handoffs.skip(w, r, origin) })))
  /** The last that the run does before its scope closes, which has to follow however this goes: without the state the next run starts all the same. */
  const handOn = (owner: Owner, built: Built, handoff: Plugin.Handoff<unknown>, origin: Origin): Effect.Effect<void> => {
    const { registration: r } = owner
    const exported = (state: Exported | HandoffLoss) => revisions.report((w) => {
      const { status } = r
      if (status.state !== "stopping" || status.phase !== "exporting") return
      become(w, r, { ...status, phase: "closing" })
      handoffs.keep(w, owner, origin, state)
    })
    return rescued(Effect.flatMap(handoffs.exported(owner, built, handoff), exported), Effect.ignoreCause(onItsOwn(exported("HandoffExportFailed"))))
  }
  const stop = (r: Registration, running: Activation, drive: Drive): Effect.Effect<void> => {
    /** Set by the stop that closes the scope: from there on the run is its own to end. */
    let closing = false
    const closes = () => { closing = true }, once = stopOnce(r, running, drive, closes)
    /** Its provider closes next, so it has to be closed itself, whatever cannot be told any more. It still waits for what uses it, and for its leases, also for those that somebody else has revoked. */
    const atOnce = revisions.locked((lock) => Effect.sync(() => {
      closes()
      const passing = passesOn(registry, r)
      if (r.status.state === "stopping") become(lock, r, { ...r.status, phase: "closing" })
      return passing
    })).pipe(
      Effect.flatMap((passing) => {
        switch (passing.kind) {
          case "ends with the run": return Effect.void
          case "is left behind": return leftBehind(r, drive.origin)
          case "is handed on": return Effect.ignoreCause(onItsOwn(revisions.report((w) => { handoffs.tell(w, r, drive.origin, "HandoffExportFailed") })))
        }
      }),
      Effect.andThen(hurryAlong(r, drive)),
      Effect.andThen(Effect.suspend(() => Effect.forkDetach(revoke(running).interrupt, { startImmediately: true }))),
      // A clock that fails must not end the wait early.
      Effect.andThen(Effect.raceFirst(noLeases(running), Effect.catchCause(stuck(r, running), () => Effect.never))),
      Effect.andThen(closeStopped(r, running)),
      Effect.flatMap(stopEnded(r, running)))
    const orElse = (goOn: Effect.Effect<void>) => Effect.suspend(() => {
      if (closing) return giveUpOn(r, running)
      const { status } = r
      // Else another stop has taken over, or the drive gave up: the run is not this one's to end.
      return status.state === "stopping" && status.running === running && status.drive === drive && !drive.settled ? goOn : Effect.void
    })
    // Nothing has closed when it dies the first time, so beginning again repeats nothing.
    return rescued(once, orElse(rescued(once, orElse(rescued(atOnce, giveUpOn(r, running))))))
  }
  const closeStopped = (r: Registration, running: Activation) => Effect.tap(close(r, running, cleanup), (leaks) =>
    leaks.length > 0 ? Effect.annotateCurrentSpan("leaks", leaks.length) : Effect.void)
  /** Outside the stop's span: what the host starts next is not part of the stop. */
  const stopEnded = (r: Registration, running: Activation) => (leaks: ReadonlyArray<Leak>) => {
    return ended(r, running, remainsOf(running, stopOf(r)?.course ?? ASKED, leaks))
  }
  const endUnborn: Stops["endUnborn"] = (r, running, how) => {
    switch (how.kind) {
      case "built": return following(how.drive.origin)(
        Effect.flatMap(traced("stop", nameOf(r), running.number)(Effect.andThen(clear(r, how.drive), closeStopped(r, running))), stopEnded(r, running)))
      case "failed": {
        const { broken, drive, unwanted } = how
        return following(drive.origin)(Effect.flatMap(closeFailed(r, running, broken, clear(r, drive), cleanup), (leaks) =>
          ended(r, running, remainsOf(running, unwanted && leaks.length === 0 ? ASKED : { kind: "broken", failure: broken.failure }, leaks), unwanted?.why)))
      }
      case "died": return Effect.suspend(() => {
        const drive = driveOf(r)
        // Without one nothing has said yet that the build is over, and its children stay.
        return drive ? Effect.andThen(clear(r, drive), giveUpOn(r, running)) : giveUpOn(r, running)
      })
    }
  }
  const seeOff: Stops["seeOff"] = (w, child, drive) => {
    const verdict = verdictOnRemoval(child.status)
    switch (verdict.kind) {
      case "forgets": return drop(w, child, drive.origin)
      case "stops": return beginStop(w, child, verdict.status, drive, true, { trigger: "system" })
      case "waits": {
        const { running } = verdict, once = awaitDependent(child, running, drive, present(child.parent, "the parent of a child").registration)
        return w.after(orClosing(rescued(once, hurry(child, running, () => drive))))
      }
      case "lets end": return
    }
  }
  const undo: Stops["undo"] = (w, back, origin) => {
    for (const [x, { built, running }] of back) {
      const pending = pendingOf(x)
      if (pending) note(w, "intent-ended", x, origin, endOf(pending))
      w.event({ type: "stop-aborted", ...about(x), ...(pending && { endsIntent: pending.request.operation }) })
      move(w, x, up(running, built), { trigger: "operator" })
    }
  }
  const closeDown: Stops["closeDown"] = (w, r, drive) => {
    const pending = pendingOf(r), verdict = verdictOnClose(r.status)
    // Ends what still waits under a stop that has begun, and with that its limit.
    const release = ({ drive }: Stopping) => settle(w, drive, Exit.fail(new HostClosed()))
    switch (verdict.kind) {
      case "stops": {
        const { built, running } = verdict.status
        move(w, r, { state: "stopping", running, built, phase: "ending", system: false, drive, course: ASKED }, { trigger: "shutdown" })
        w.after(stop(r, running, drive))
        break
      }
      case "takes over":
        release(verdict.status)
        become(w, r, { ...verdict.status, phase: "ending", drive })
        w.after(stop(r, verdict.status.running, drive))
        break
      case "resumes":
        release(verdict.status)
        resume(w, r, verdict.status, { asked: "shutdown", drive })
        break
      case "lets close":
        release(verdict.status)
        become(w, r, { ...verdict.status, drive })
        break
      case "forgets": unregister(w, r); break
      case "lets end": case "keeps": break
    }
    if (pending) settle(w, pending, Exit.fail(new HostClosed()))
  }
  return { alone, beginStop, joinStop, resume, takeOver, undo, closeDown, endUnborn, seeOff, cleanAgain, told: { stopped, overran, forced } }
}
