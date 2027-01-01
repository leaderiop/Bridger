// The one close of a host: when it begins, the one limit that it has, when it is over, and what it reports (references/core behaviour 12). `verdictOnClose` says what it does with a plugin, and `Stops` does that.
import { Clock, Deferred, Duration, Effect, Exit } from "effect"
import type { Origin } from "./Attribution.js"
import { showing, type AuditWriter } from "./AuditWriter.js"
import { wholeMillis } from "./internal/duration.js"
import { onItsOwn } from "./internal/rescued.js"
import type { Oversight } from "./Oversight.js"
import type { Wired } from "./Port.js"
import { wantedIn } from "./Observation.js"
import { isBusy, nameOf, untilAtRest, type Drive, type Outcome } from "./Registration.js"
import type { CloseLimits, Life, Registry } from "./Resolver.js"
import type { Revisions, Writer } from "./Revisions.js"
import type { CloseReport } from "./Snapshot.js"
import type { Stops } from "./Stops.js"
import { identified } from "./Telemetry.js"

export interface Close {
  /** Begins the close, or joins it. Whoever asks gets the report before `onClose` does, which may itself ask for it. `unheard`: nobody asked, so what failed is logged. */
  readonly shutdown: (origin: Origin, timeout: Duration.Input, unheard: boolean) => Effect.Effect<Outcome<CloseReport, never>>
  /** The report, once there is one: whoever asks from then on asks for nothing new. */
  readonly reported: () => Effect.Effect<CloseReport> | undefined
  /** Part of every change: the host has closed with the first one after which nothing of it runs any more. */
  readonly complete: (w: Writer) => void
  /** Until `onClose` has had the report too. Only once a `shutdown` has begun. */
  readonly over: Effect.Effect<void>
}

/** Yields how long it has run each time it is asked, which setting the wall clock does not change (BEH-BR-209). */
const stopwatch = Effect.map(Clock.monotonicTimeNanos, (began) => Effect.map(Clock.monotonicTimeNanos, (now) => Duration.nanos(now - began)))

export const makeClose = ({ audit, endLists, onClose, registry, revisions, stops: { closeDown, told } }: {
  /** Nobody else changes its `life`. */
  readonly registry: Registry & { life: Life }
  readonly revisions: Pick<Revisions, "commit">
  readonly stops: Pick<Stops, "closeDown" | "told">
  readonly audit: Pick<AuditWriter, "trail"> | undefined
  /** What a plugin normally gets, for the report. */
  readonly endLists: Oversight["endLists"]
  /** The application's. */
  readonly onClose: Wired<(report: CloseReport) => Effect.Effect<void>>
}): Close => {
  const { plugins } = registry
  /** The close that was asked for. It begins only with a change of its own, so the host may still be open. */
  let asked: { readonly origin: Origin; readonly report: Deferred.Deferred<CloseReport>; readonly over: Deferred.Deferred<void> } | undefined

  /** Builds that run are left to end until half of the time is over; everything without a scope is unregistered at once (BEH-BR-105). */
  const stopAll = Effect.fnUntraced(function* (timeout: Duration.Duration, origin: Origin) {
    // The close begins also without a clock: only then who waits for something is told that it will not come.
    const passed: Effect.Effect<Duration.Duration> = yield* Effect.catchCause(stopwatch, (cause) => Effect.succeed(Effect.failCause(cause))), left = Effect.map(passed, (spent) => Duration.subtract(timeout, spent))
    /** A clock that fails must not end a wait early. */
    const sleepHalf = (time: Effect.Effect<Duration.Duration>) => Effect.flatMap(Effect.catchCause(time, () => Effect.succeed(timeout)), (whole) => Effect.sleep(Duration.divideUnsafe(whole, 2)))
    // Whoever asks for `half` late has that much less of it.
    const limits: CloseLimits = { half: sleepHalf(Effect.map(passed, (spent) => Duration.subtract(timeout, Duration.times(spent, 2)))), share: sleepHalf(left) }
    // One limit for the whole close, not one per stop; nobody is left to repeat a call, so it takes the leases back.
    const drive: Drive = { expiry: limits.half, over: Deferred.makeUnsafe(), origin, settled: false }
    const live = yield* revisions.commit((w) => Effect.sync(() => {
      const { life } = registry
      registry.life = { state: "closing", origin, limits, wanted: wantedIn(registry) }
      if (life.state === "open") Deferred.doneUnsafe(life.over, Exit.void)
      return Array.from(plugins.values()).map((r) => {
        const rest = untilAtRest(r)
        closeDown(w, r, drive)
        return rest
      })
    }))
    yield* Effect.all(live, { concurrency: "unbounded", discard: true })
    // One that was given up may have ended without a word: this tells of it, and that the host has closed.
    if (registry.life.state !== "closed") yield* revisions.commit(() => Effect.void)
    yield* endLists(yield* left)
    const report: CloseReport = {
      stopped: told.stopped,
      failed: [
        ...Array.from(told.overran, ([r, overrun]) => ({ ...nameOf(r), cause: "drain" as const, message: overrun })),
        // Only a leak outlives the close.
        ...Array.from(plugins.values()).flatMap((r) => r.status.state === "failed" ? [{ ...nameOf(r), cause: "cleanup" as const, message: r.status.failure.message }] : [])
      ],
      forced: Array.from(told.forced, nameOf), durationMs: wholeMillis(yield* passed), audit: showing(audit, "lastWritten")
    }
    return report
  })
  return {
    shutdown: (origin, timeout, unheard) => Effect.flatMap(Effect.uninterruptible(Effect.suspend(() => {
      if (asked) return Effect.succeed({ report: asked.report, how: { as: "joined", by: asked.origin } as const })
      const { over, report } = asked = { origin, report: Deferred.makeUnsafe<CloseReport>(), over: Deferred.makeUnsafe<void>() }
      return Effect.as(Effect.forkDetach(onItsOwn(Effect.gen(function* () {
        const result = yield* stopAll(Duration.fromInputUnsafe(timeout), origin)
        yield* Deferred.succeed(report, result)
        if (unheard) for (const { cause, id, message, realm } of result.failed) yield* Effect.logError(`Bridger: the host closed, but plugin ${id} did not ${cause === "drain" ? "drain in time" : "clean up"}: ${message}`).pipe(identified({ id, realm }))
        yield* Effect.catchCause(onClose.runs({ kind: "told" })(Effect.suspend(() => onClose.port(result))), (cause) => Effect.logError("Bridger: onClose failed", cause))
      }).pipe(Effect.onExit((exit) => Effect.andThen(Exit.isFailure(exit) ? Deferred.failCause(report, exit.cause) : Effect.void, Deferred.succeed(over, undefined)))))), { report })
    })), ({ report, ...how }) => Effect.map(Effect.exit(Deferred.await(report)), (exit) => ({ exit, ...how }))),
    reported: () => asked && Deferred.isDoneUnsafe(asked.report) ? Deferred.await(asked.report) : undefined,
    complete: (w) => {
      const { life } = registry
      if (life.state !== "closing" || Array.from(plugins.values()).some(({ status }) => isBusy(status))) return
      registry.life = { state: "closed", origin: life.origin, wanted: life.wanted }
      w.event({ type: "closed" })
    },
    over: Effect.suspend(() => asked ? Deferred.await(asked.over) : Effect.die(new Error("Bridger: nobody has asked the host to close")))
  }
}
