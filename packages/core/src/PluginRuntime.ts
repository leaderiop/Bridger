// What a running plugin does beside answering calls: its background work, what it does while other services are there, and its health check (references/core behaviours 10 and 15).
import { Cause, Context, Deferred, Duration, Effect, Exit, Fiber, Option, Schedule, Stream } from "effect"
import { CurrentCorrelation } from "./Attribution.js"
import { runAs } from "./CodeContext.js"
import { ServiceUnavailable } from "./Errors.js"
import { optionalServicesOf } from "./internal/servicesOf.js"
import { leasing, type Leases } from "./Lease.js"
import { messagesOf } from "./Lifecycle.js"
import * as Plugin from "./Plugin.js"
import { isUp, keysFor, nameOf, wrappedFor, type Activation, type Background, type Registration } from "./Registration.js"
import type { Health } from "./Snapshot.js"
import { identified } from "./Telemetry.js"

/** Tells the host that the activation can no longer do its work. The cause goes to the log, the message to whoever watches. */
export type Fail = (message: string, cause: Cause.Cause<unknown>) => Effect.Effect<void>

const messageOf = (cause: Cause.Cause<unknown>) => messagesOf(Exit.failCause(cause))[0] ?? "it was interrupted"
/** 1, 2, 4, 8 and 16 seconds after a failure; the sixth is the plugin's. */
const RESTARTS = Schedule.upTo(Schedule.exponential("1 second"), { times: 5 })

/** What a build gets for one key of `optional`. */
const optionalOf = <S>(registration: Registration, leases: Leases, key: Context.Key<unknown, S>): Plugin.OptionalService<S> => ({
  key,
  isThere: Effect.sync(() => leases.available(keysFor(registration, key))),
  use: (run, options) => Effect.suspend(() => {
    // `run` may itself fail because some other service is not there.
    let granted = false
    return Effect.catchIf(Effect.asSome(leases.useAll(keysFor(registration, key), (get) => { granted = true; return run(wrappedFor(registration, key, get(key))) }, options)), (error): error is ServiceUnavailable => !granted && error instanceof ServiceUnavailable, () => Effect.succeedNone)
  })
})

/** The host's services for one activation: `Plugin.Runtime`, and `Plugin.Optional` for each key of `optional`. */
export const makeRuntime = (registration: Registration, running: Activation, fail: Fail, leases: Leases, changes: Stream.Stream<unknown>, install: Plugin.RuntimeShape["install"], { def } = registration): Context.Context<Plugin.Runtime> => {
  /** Runs `work` until it ends, or this scope or the activation does. */
  const beside = <E>(work: Effect.Effect<void, E>) => Effect.gen(function* () {
    const fiber = yield* Effect.forkIn(runAs({ kind: "beside", owner: { registration, running } })(work), running.scope)
    // Effect closes what a failing layer holds before the host closes the activation: the work must have ended by then too.
    yield* Effect.forkScoped(Effect.onInterrupt(Fiber.await(fiber), () => Fiber.interrupt(fiber)), { startImmediately: true })
  })
  /** What a failed run leads to: true when it is to run again, once its time has come. */
  const failedRun = (what: string, policy: Background["policy"], next: (input: unknown) => Effect.Effect<unknown, unknown>, restarts: () => number) => (cause: Cause.Cause<unknown>) => Effect.gen(function* () {
    if (policy === "fail-plugin") return yield* Effect.as(fail(`${what}: ${messageOf(cause)}`, cause), false)
    if (policy === "ignore") return yield* Effect.as(Effect.logError(`Bridger: plugin ${def.id}: ${what} failed: ${messageOf(cause)}`, cause), false)
    yield* Effect.logWarning(`Bridger: plugin ${def.id}: ${what} failed: ${messageOf(cause)}`, cause)
    if (Exit.isSuccess(yield* Effect.exit(next(Cause.squash(cause))))) return true
    return yield* Effect.as(fail(`${what}, after ${restarts()} restarts: ${messageOf(cause)}`, cause), false)
  })
  const logUnclean = (what: string, messages: ReadonlyArray<string>) => Effect.forEach(messages, (message) => identified(nameOf(registration))(Effect.logError(`Bridger: plugin ${def.id}: ${what}: a finalizer failed: ${message}`)), { discard: true })
  /** What failed as work was made to end: a part of the cleanup when the plugin itself ends, and not when a scope inside it does. */
  const unclean = (what: string, messages: ReadonlyArray<string>) => Effect.suspend(() => {
    if (isUp({ registration, running })) return logUnclean(what, messages)
    running.failed.push(...messages.map((message) => ({ message: `${what}: ${message}` })))
    return Effect.void
  })

  const optionals = (def.optional ?? []).map((key) => optionalOf(registration, leases, key))
  let registered = 0

  const runtime: Plugin.RuntimeShape = {
    install,
    reportFailure: (cause) => fail(messageOf(cause), cause),
    background: (name, effect, { onFailure = "fail-plugin" } = {}) => {
      const policy = typeof onFailure === "string" ? onFailure : "restart", restart = typeof onFailure === "string" ? RESTARTS : onFailure.restart
      const work: Background = { name, policy, restarts: 0, state: "running" }, what = `background ${name}`
      // Watches from outside: a revoked lease interrupts the fiber that runs `effect`, and nothing inside it could react to that.
      const supervise = Effect.gen(function* () {
        const handle = failedRun(what, policy, yield* Schedule.toStepWithSleep(restart), () => work.restarts)
        while (true) {
          const fiber = yield* Effect.forkChild(Effect.scoped(effect))
          work.state = "running"
          const exit = yield* Fiber.await(fiber).pipe(Effect.onInterrupt(() => Effect.flatMap(Effect.andThen(Fiber.interrupt(fiber), Fiber.await(fiber)), (end) => unclean(what, messagesOf(end)))))
          work.state = "between restarts"
          if (Exit.isSuccess(exit) || !(yield* handle(exit.cause))) return
          work.restarts++
        }
      }).pipe(Effect.ensuring(Effect.sync(() => { work.state = "over" })))
      return Effect.suspend(() => {
        // One that is over gives way to the next of its name, so that a plugin may start one for each piece of work.
        running.background = [...running.background.filter((x) => x.state !== "over" || x.name !== name), work]
        return beside(supervise)
      })
    },
    whenAvailable: (given, run, { name, onFailure: policy = "fail-plugin" } = {}) => Effect.gen(function* () {
      const named = { ...given }, services = Object.values(named), keys = services.flatMap(({ key }) => keysFor(registration, key))
      // One of another plugin or of an earlier run: this plugin would use what its definition does not say.
      const foreign = services.find((service) => !optionals.includes(service))
      if (foreign) return yield* Effect.die(new Error(`plugin ${def.id}: whenAvailable was given ${foreign.key.key} of another activation`))
      const work = { name: name ?? `whenAvailable#${++registered}`, keys: services.map(({ key }) => key.key), running: false }, what = `whenAvailable ${work.name}`
      running.reactive = [...running.reactive, work]
      yield* Effect.addFinalizer(() => Effect.sync(() => { running.reactive = running.reactive.filter((x) => x !== work) }))
      /** What failed as a run was made to end. */
      let messages: ReadonlyArray<string> = [], restarts = 0
      /** One run, until it fails or a service leaves; the lease ends after what the run acquired is released. */
      const once = Effect.gen(function* () {
        // Asked before the lease is: if a provider is exchanged in between, the run ends early instead of holding the old one.
        const left = leases.leaving(keys)
        const failure = yield* leases.useAll(keys, (get) => Effect.uninterruptibleMask((restore) => Effect.gen(function* () {
          work.running = true
          const fiber = yield* Effect.forkChild(Effect.scoped(Effect.andThen(
            Effect.suspend(() => run(optionalServicesOf(named, (key) => wrappedFor(registration, key, get(key))))), Effect.never)))
          const end = Effect.map(Effect.andThen(Fiber.interrupt(fiber), Fiber.await(fiber)), (exit) => { messages = messagesOf(exit) })
          const exit = yield* Effect.onInterrupt(restore(Effect.raceFirst(Fiber.await(fiber), Effect.as(left, undefined))), () => end)
          if (exit === undefined) yield* end
          return exit && Exit.isFailure(exit) ? exit.cause : undefined
        })).pipe(Effect.ensuring(Effect.sync(() => { work.running = false })))).pipe(
          Effect.catchTags({
            // It is there, and what the plugin wants to do with it cannot be done: as when `run` fails.
            KeyMismatch: (error) => Effect.succeed(Cause.fail(error)),
            // Never granted, or taken back at the limit of a stop: the service has left.
            ServiceUnavailable: () => Effect.void, LeaseRevoked: () => Effect.void,
            // Never: no timeout is given.
            LeaseTimeout: () => Effect.void
          }))
        return { failure, left }
      })
      yield* beside(Effect.gen(function* () {
        const handle = failedRun(what, policy, yield* Schedule.toStepWithSleep(RESTARTS), () => restarts)
        while (true) {
          yield* Stream.runHead(Stream.filter(changes, () => leases.available(keys)))
          const { failure, left } = yield* once
          yield* logUnclean(what, messages)
          messages = []
          if (failure === undefined) continue
          if (yield* handle(failure)) restarts++
          else if (policy === "ignore") yield* left
          else return
        }
      }).pipe(Effect.onInterrupt(() => unclean(what, messages))))
    })
  }
  return Context.mergeAll(Context.make(Plugin.Runtime, runtime), ...optionals.map((service) => Context.make(Plugin.Optional(service.key), service)))
}

/** Checks the plugin, with its services and those it requires, until `leaving` is done, which is when it stops being active: a check that runs then ends and does not count. */
export const watchHealth = (r: Registration, { check, every, failureThreshold, timeout }: Plugin.HealthCheck<unknown>, running: Activation, services: Context.Context<unknown>, leaving: Deferred.Deferred<void>, host: { readonly show: (health: Health) => Effect.Effect<void>; readonly fail: Fail }): Effect.Effect<void> => {
  const probe = check.pipe(
    Effect.provideContext(services), runAs({ kind: "health", owner: { registration: r, running } }))
  const count = (exit: Exit.Exit<void, unknown>) => Effect.suspend(() => {
    if (Deferred.isDoneUnsafe(leaving)) return Effect.void
    if (Exit.isSuccess(exit)) { running.failedChecks = 0; return host.show("healthy") }
    const message = messageOf(exit.cause), failures = ++running.failedChecks
    if (failures >= failureThreshold) return host.fail(`health check failed (${failures} in a row): ${message}`, exit.cause)
    return Effect.andThen(Effect.logWarning(`Bridger: plugin ${r.def.id}: health check failed: ${message}`, exit.cause), host.show("degraded"))
  })
  const once = leasing(() => Deferred.isDoneUnsafe(leaving) ? Effect.void : {
    on: new Map([[running, { plugin: nameOf(r), of: { kind: "plugin" as const, id: r.def.id } }]]),
    use: (runLeased) => Effect.asVoid(runLeased(probe, (fiber) => Effect.gen(function* () {
      const end = yield* Effect.timeoutOption(Fiber.await(fiber), timeout)
      // Counted before it has ended: a check that cannot be interrupted would otherwise never fail.
      yield* count(Option.getOrElse(end, () => Exit.fail(`no answer in ${Duration.toMillis(timeout)} ms`)))
    })))
  })
  return Effect.raceFirst(Effect.forever(Effect.andThen(Effect.sleep(every), once)), Deferred.await(leaving)).pipe(identified(nameOf(r)), CurrentCorrelation.with(""))
}
