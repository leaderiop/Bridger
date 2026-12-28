// What a running plugin does beside answering calls: its background work and its health check (references/core behaviour 10).
import { Cause, Context, Deferred, Duration, Effect, Exit, Fiber, HashSet, Option, Schedule } from "effect"
import { Annotations, CurrentAnnotations } from "./Annotations.js"
import { Actor, CurrentActor, CurrentCorrelation } from "./Attribution.js"
import { closedContext } from "./internal/closedContext.js"
import { HeldPlugins, holding } from "./Lease.js"
import { CurrentTransition, messagesOf } from "./Lifecycle.js"
import type * as Plugin from "./Plugin.js"
import { ActivePlugin, nameOf, type Activation, type Background, type Registration } from "./Resolver.js"
import type { Health } from "./Snapshot.js"
import { identified } from "./Telemetry.js"

/** Tells the host that the activation can no longer do its work. The cause goes to the log, the message to whoever watches. */
export type Fail = (message: string, cause: Cause.Cause<unknown>) => Effect.Effect<void>

const messageOf = (cause: Cause.Cause<unknown>) => messagesOf(Exit.failCause(cause))[0] ?? "it was interrupted"
/** 1, 2, 4, 8 and 16 seconds after a failure; the sixth is the plugin's. */
const RESTARTS = Schedule.upTo(Schedule.exponential("1 second"), { times: 5 })

export const makeRuntime = (registration: Registration, running: Activation, fail: Fail, { def } = registration): Plugin.RuntimeShape => ({
  reportFailure: (cause) => fail(messageOf(cause), cause),
  background: (name, effect, { onFailure: policy = "fail-plugin", restart = RESTARTS } = {}) => {
    const work: Background = { name, policy, restarts: 0, running: true, over: false }
    // Watches from outside: a revoked lease interrupts the fiber that runs `effect`, and nothing inside it could react to that.
    const supervise = Effect.gen(function* () {
      const next = yield* Schedule.toStepWithSleep(restart)
      while (true) {
        const fiber = yield* Effect.forkChild(Effect.scoped(effect))
        work.running = true
        // Interrupted itself only when the activation closes: what then fails is part of that cleanup.
        const exit = yield* Fiber.await(fiber).pipe(Effect.onInterrupt(() => Effect.flatMap(Effect.andThen(Fiber.interrupt(fiber), Fiber.await(fiber)), (end) =>
          Effect.sync(() => { running.failed.push(...messagesOf(end).map((message) => ({ message: `background ${name}: ${message}` }))) }))))
        work.running = false
        if (Exit.isSuccess(exit)) return
        const { cause } = exit
        if (policy === "fail-plugin") return yield* fail(`background ${name}: ${messageOf(cause)}`, cause)
        if (policy === "ignore") return yield* Effect.logError(`Bridger: plugin ${def.id}: background ${name} failed: ${messageOf(cause)}`, cause)
        yield* Effect.logWarning(`Bridger: plugin ${def.id}: background ${name} failed: ${messageOf(cause)}`, cause)
        if (Exit.isFailure(yield* Effect.exit(next(Cause.squash(cause))))) return yield* fail(`background ${name}, after ${work.restarts} restarts: ${messageOf(cause)}`, cause)
        work.restarts++
      }
    }).pipe(Effect.ensuring(Effect.sync(() => { work.over = true })), Effect.provideService(CurrentTransition, Option.none()),
      // A service may start it as it answers a call, which it then outlives.
      Effect.provideService(ActivePlugin, Option.some({ registration, running })), Effect.provideService(CurrentActor, Actor.unattributed), Effect.provideService(CurrentAnnotations, Annotations.empty), CurrentCorrelation.with(""))
    return Effect.gen(function* () {
      // One that is over gives way to the next of its name, so that a plugin may start one for each piece of work.
      running.background = [...running.background.filter((x) => !x.over || x.name !== name), work]
      const fiber = yield* Effect.forkIn(supervise, running.scope)
      // Effect closes what a failing layer holds before the host closes the activation: the work must have ended by then too.
      yield* Effect.forkScoped(Effect.onInterrupt(Fiber.await(fiber), () => Fiber.interrupt(fiber)), { startImmediately: true })
    })
  }
})

/** Checks the plugin until `leaving` is done, which is when it stops being active: a check that runs then ends and does not count. */
export const watchHealth = (r: Registration, running: Activation, services: Context.Context<never>, leaving: Deferred.Deferred<void>, host: { readonly show: (health: Health) => Effect.Effect<void>; readonly fail: Fail }): Effect.Effect<void> => {
  const { check, every, failureThreshold, timeout } = r.def.health!
  const captured = Context.makeUnsafe<never>(new Map([...services.mapUnsafe, ...Array.from(running.providers, ([id, { service }]) => [id, service] as const)]))
  const probe = (check as Effect.Effect<void, unknown>).pipe(
    Effect.provideService(HeldPlugins, HashSet.make(nameOf(r))),
    Effect.provideService(ActivePlugin, Option.some({ registration: r, running })),
    Effect.updateContext((caller: Context.Context<never>) => Context.merge(closedContext(caller), captured)))
  const count = (exit: Exit.Exit<void, unknown>) => Effect.suspend(() => {
    if (Deferred.isDoneUnsafe(leaving)) return Effect.void
    if (Exit.isSuccess(exit)) { running.failedChecks = 0; return host.show("healthy") }
    const message = messageOf(exit.cause), failures = ++running.failedChecks
    if (failures >= failureThreshold) return host.fail(`health check failed (${failures} in a row): ${message}`, exit.cause)
    return Effect.andThen(Effect.logWarning(`Bridger: plugin ${r.def.id}: health check failed: ${message}`, exit.cause), host.show("degraded"))
  })
  const once = holding(running, nameOf(r), () => !Deferred.isDoneUnsafe(leaving), probe, (fiber) => Effect.gen(function* () {
    const end = yield* Effect.timeoutOption(Fiber.await(fiber), timeout)
    // Counted before it has ended: a check that cannot be interrupted would otherwise never fail.
    yield* count(Option.getOrElse(end, () => Exit.fail(`no answer in ${Duration.toMillis(timeout)} ms`)))
  }))
  return Effect.raceFirst(Effect.forever(Effect.andThen(Effect.sleep(every), once)), Deferred.await(leaving)).pipe(identified(r.def.id), CurrentCorrelation.with(""))
}
