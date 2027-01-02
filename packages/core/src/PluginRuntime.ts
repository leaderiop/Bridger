// What a running plugin does beside answering calls: its background work, what it does while other services are there, and its health check (references/core behaviours 10 and 15).
import { Cause, Clock, Context, Deferred, Duration, Effect, Exit, Fiber, Option, Schedule, type Scope, Stream } from "effect"
import { CurrentCorrelation } from "./Attribution.js"
import { runAs } from "./CodeContext.js"
import { HostClosed, ResolutionRefused, ServiceUnavailable } from "./Errors.js"
import { checkLimits, isPositiveFinite, limitOf } from "./internal/duration.js"
import { isCount } from "./internal/isCount.js"
import { forLayer, joinsLayer, layerWork } from "./internal/layerWork.js"
import { nested } from "./internal/nested.js"
import { checkNames, type Names } from "./internal/options.js"
import { isRun } from "./internal/work.js"
import { servicesOf } from "./internal/servicesOf.js"
import { holdingNothing, leasing, type Leases } from "./Lease.js"
import { failuresOf, messagesOf, ReleaseOf } from "./Lifecycle.js"
import * as Plugin from "./Plugin.js"
import { actingAs, callingOwner } from "./Principal.js"
import { buildOf, isUp, nameOf, type Acquired, type Activation, type Background, type HealthCheck, type Leak, type Registration } from "./Registration.js"
import type { Health } from "./Snapshot.js"
import { identified } from "./Telemetry.js"

/** What the host does about the plugin's own work. */
export interface Watch {
  readonly fail: Fail
  /** Asked before each run that follows a failed one. When it says no, the plugin stops. */
  readonly mayRunAgain: Effect.Effect<boolean>
  /** Whether what the build makes will never be published, and until it is so. */
  readonly superseded: () => boolean
  readonly whenSuperseded: Effect.Effect<void>
  /** For each thing that is done once the build is published. */
  readonly buildTimeout: Duration.Duration
}
/** Tells the host that the activation can no longer do its work. The cause goes to the log, the message to whoever watches. */
export type Fail = (message: string, cause: Cause.Cause<unknown>) => Effect.Effect<void>

const messageOf = (cause: Cause.Cause<unknown>) => messagesOf(Exit.failCause(cause))[0] ?? "it was interrupted"
/** 1, 2, 4, 8 and 16 seconds after a failure; the sixth is the plugin's. */
const RESTARTS = Schedule.upTo(Schedule.exponential("1 second"), { times: 5 })

/** How a run of `whenAvailable` has ended: a service has left, or was not given by the capability policy and nothing ran, or it failed. */
type RunEnd = { readonly state: "left" } | { readonly state: "refused" } | { readonly state: "failed"; readonly cause: Cause.Cause<unknown> }
const LEFT: RunEnd = { state: "left" }, REFUSED: RunEnd = { state: "refused" }

/** What a build gets for one key of `optional`. */
const optionalOf = <S>(id: string, leases: Leases, key: Context.Key<unknown, S>, unfit: (error: ServiceUnavailable) => Effect.Effect<void>): Plugin.OptionalService<S> => {
  // Two plugins may use each other, when one of them does so through `optional`: no install can refuse that.
  const once = nested(`optional ${id} ${key.key}`, () => `plugin ${id} uses ${key.key}, which uses it again, without an end`)
  const use: Plugin.OptionalService<S>["use"] = (run, options) => Effect.suspend(() => {
    // `run` may itself fail because it does not get some other service.
    let granted = false
    return Effect.catchIf(Effect.asSome(leases.useAll("optional", [key], (taking) => Effect.flatMap(taking, (get) => { granted = true; return once(run(get(key))) }), options)),
      (error): error is HostClosed | ServiceUnavailable | ResolutionRefused => !granted && (error instanceof HostClosed || error instanceof ServiceUnavailable || error instanceof ResolutionRefused), (error) => Effect.as(error instanceof ServiceUnavailable ? unfit(error) : Effect.void, Option.none()))
  })
  return {
    key, isThere: leases.isThere(key), use,
    // What `run` answers comes as a value, a failure too: any error beside that is about the service.
    attempt: (run, options) => Effect.matchEffect(use((service) => Effect.result(Effect.flatMap(run(service), isRun(`plugin ${id}: an \`attempt\` of ${key.key}`))), options), {
      onFailure: (error) => error._tag === "KeyMismatch" ? Effect.die(error) : Effect.succeedNone,
      onSuccess: Option.match({ onNone: () => Effect.succeedNone, onSome: (answered) => Effect.asSome(Effect.fromResult(answered)) })
    })
  }
}

/** The host's services for one activation: `Plugin.Runtime`, and `Plugin.Optional` for each key of `optional`. */
/** `Plugin.RuntimeShape` refuses any other. */
const needsOnlyScope = <A, E>(work: Effect.Effect<A, E, unknown>): work is Effect.Effect<A, E, Scope.Scope> => Effect.isEffect(work)
const alone = <A, E>(work: Effect.Effect<A, E, unknown>): Effect.Effect<A, E, Scope.Scope> => needsOnlyScope(work) ? work : Effect.die(new Error("Bridger: this is no Effect"))
const WHEN_AVAILABLE: Names<Plugin.WhenAvailableOptions> = { name: true, onFailure: true, schedule: true, resetAfter: true }
const BACKGROUND: Names<Plugin.BackgroundOptions> = { onFailure: true, schedule: true, resetAfter: true }
const ACQUIRE: Names<Plugin.AcquireOptions> = { irreversible: true }
const HEALTH: Names<Plugin.HealthOptions> = { every: true, timeout: true, failureThreshold: true }

export const makeRuntime = (registration: Registration, running: Activation, { buildTimeout, fail, mayRunAgain, superseded, whenSuperseded }: Watch, leases: Leases, changes: Stream.Stream<unknown>, mount: Plugin.RuntimeShape["mount"], { def } = registration): Context.Context<Plugin.Runtime> => {
  /** Runs `work` until it ends, or the activation does. */
  const besideUntilStop = <E>(work: Effect.Effect<void, E>) => Effect.flatMap(layerWork, (layer) => Effect.forkIn(runAs({ kind: "beside", owner: { registration, running } })(forLayer(layer)(work)), running.scope))
  /** The same, but what a build began ends before that lets go of what it has acquired, as when it fails. */
  const besideCalls = <E>(work: Effect.Effect<void, E>) => Effect.flatMap(layerWork, (layer) => Effect.tap(besideUntilStop(work), (fiber) => Effect.sync(() => { joinsLayer(layer, fiber) })))
  /** The same, until this scope ends. */
  const beside = Effect.fnUntraced(function*<E>(work: Effect.Effect<void, E>, onCutShort: Effect.Effect<void> = Effect.void) {
    const fiber = yield* besideUntilStop(work)
    // Effect closes what a failing layer holds before the host closes the activation: the work must have ended by then too.
    yield* Effect.forkScoped(Effect.onInterrupt(Fiber.await(fiber), () => Effect.andThen(fiber.pollUnsafe() ? Effect.void : onCutShort, Fiber.interrupt(fiber))), { startImmediately: true })
    return fiber
  })
  /** Tells what each failed run leads to: true when it is to run again, once its time has come. `ranFor` is in milliseconds. */
  const failures = (what: string, { onFailure: policy = "fail-plugin", resetAfter = "1 minute", schedule = RESTARTS }: Plugin.BackgroundOptions) => {
    checkLimits(`plugin ${def.id}, ${what}`, { resetAfter })
    /** Those since the last good run, and what comes after them. */
    let restarts = 0, next: ((input: unknown) => Effect.Effect<unknown, unknown>) | undefined
    return (cause: Cause.Cause<unknown>, ranFor: number) => Effect.gen(function* () {
      if (policy === "fail-plugin") return yield* Effect.as(fail(`${what}: ${messageOf(cause)}`, cause), false)
      if (policy === "ignore") return yield* Effect.as(Effect.logError(`Bridger: plugin ${def.id}: ${what} failed: ${messageOf(cause)}`, cause), false)
      yield* Effect.logWarning(`Bridger: plugin ${def.id}: ${what} failed: ${messageOf(cause)}`, cause)
      if (!next || ranFor >= Duration.toMillis(limitOf(resetAfter))) {
        next = yield* Schedule.toStepWithSleep(schedule)
        restarts = 0
      }
      if (Exit.isSuccess(yield* Effect.exit(next(Cause.squash(cause))))) {
        restarts++
        return true
      }
      return yield* Effect.as(fail(`${what}, after ${restarts} restarts: ${messageOf(cause)}`, cause), false)
    })
  }
  /** For work of a method, which runs for its caller: whoever closes a scope at the end of a call, as `Effect.scoped` does, ends it there. */
  const lost = (name: string) => Effect.suspend(() => isUp({ registration, running })
    ? identified(nameOf(registration))(Effect.logWarning(`Bridger: plugin ${def.id}: background ${name} was cut short by the end of the call that started it: use Plugin.Runtime.start for work that outlives a call`)) : Effect.void)
  const logUnclean = (what: string, failures: ReadonlyArray<Leak>) => Effect.forEach(failures, ({ message }) => identified(nameOf(registration))(Effect.logError(`Bridger: plugin ${def.id}: ${what}: a finalizer failed: ${message}`)), { discard: true })
  /** What failed as work was made to end: a part of the cleanup when the plugin itself ends, and not when a scope inside it does. */
  const unclean = (what: string, failures: ReadonlyArray<Leak>) => Effect.suspend(() => {
    if (isUp({ registration, running })) return logUnclean(what, failures)
    running.failed.push(...failures.map((failure) => ({ ...failure, message: `${what}: ${failure.message}` })))
    return Effect.void
  })

  const unfitting = new Set<string>()
  /** To the plugin it looks as if nobody were there, while the service is, in another version. */
  const unfit = (error: ServiceUnavailable) => Effect.suspend(() => {
    if (error.provider?.state !== "other-version" || unfitting.has(error.serviceId)) return Effect.void
    unfitting.add(error.serviceId)
    return identified(nameOf(registration))(Effect.logWarning(`Bridger: plugin ${def.id} goes without an optional service: ${error.message}`))
  })
  const optionals = (def.optional ?? []).map((key) => optionalOf(def.id, leases, key, unfit))
  let registered = 0

  /** How one run of `effect` has ended. It has a fiber of its own: a revoked lease interrupts that, and nothing inside it could react. */
  const attempted = (what: string, effect: Effect.Effect<unknown, unknown, unknown>) => Effect.flatMap(Effect.forkChild(Effect.scoped(alone(effect))), (fiber) =>
    Fiber.await(fiber).pipe(Effect.onInterrupt(() => Effect.flatMap(Effect.andThen(Fiber.interrupt(fiber), Fiber.await(fiber)), (end) => unclean(what, failuresOf(end))))))
  /** `run` says how long the work goes on at most. */
  const backgroundWith = <R>(isAsked: boolean, run: (work: Effect.Effect<void>, name: string) => Effect.Effect<Fiber.Fiber<void>, never, R>) => <A, E>(name: string, effect: Effect.Effect<A, E, unknown>, options: Plugin.BackgroundOptions = {}): Effect.Effect<void, never, R> => {
    const { onFailure: policy = "fail-plugin" } = options
    checkNames(`plugin ${def.id}, background ${name}`, BACKGROUND, options)
    const work: Background = { name, policy, restarts: 0, state: "running", isAsked }, what = `background ${name}`
    const failed = failures(what, options)
    const supervise = Effect.gen(function* () {
      while (true) {
        const begun = yield* Clock.currentTimeMillis
        work.state = "running"
        const exit = yield* attempted(what, effect)
        work.state = "between restarts"
        if (Exit.isSuccess(exit) || !(yield* failed(exit.cause, (yield* Clock.currentTimeMillis) - begun)) || !(yield* mayRunAgain)) return
        work.restarts++
      }
    })
    return Effect.suspend(() => {
      if (isAsked && Deferred.isDoneUnsafe(running.ended)) return identified(nameOf(registration))(Effect.logWarning(`Bridger: plugin ${def.id}: ${what} was started after the plugin had stopped, and does not run`))
      // One that is over gives way to the next of its name.
      running.background = [...running.background.filter((x) => x.state !== "over" || x.name !== name), work]
      // Not a finalizer of the work: a scope that has ended already has it end before it begins. Uninterruptible, so that work which was started is always observed.
      return Effect.uninterruptible(Effect.map(run(supervise, name), (fiber) => { fiber.addObserver(() => {
        work.state = "over"
        // A plugin may start one for each piece of work, each with a name of its own.
        if (isAsked) running.background = running.background.filter((x) => x !== work)
        running.freed?.()
      }) }))
    })
  }

  const start = backgroundWith(true, besideCalls)
  /** In order, what the build wants done once it is published. */
  const queue: Array<Effect.Effect<unknown, unknown, unknown>> = []
  const AFTER = "afterPublish"
  /** One that fails changes nothing for the plugin, nor for those after it. */
  const following = (effects: ReadonlyArray<Effect.Effect<unknown, unknown, unknown>>) => start(AFTER, Effect.forEach(effects, (effect) => Effect.flatMap(Effect.timeoutOption(attempted(AFTER, effect), buildTimeout), (end) => {
    const exit = Option.getOrElse(end, () => Exit.fail(`it took longer than ${Duration.toMillis(buildTimeout)} ms`))
    return Exit.isSuccess(exit) ? Effect.void : Effect.logWarning(`Bridger: plugin ${def.id}: ${AFTER} failed: ${messageOf(exit.cause)}`, exit.cause)
  }), { discard: true }), { onFailure: "ignore" })

  const runtime: Plugin.RuntimeShape = {
    superseded: Effect.sync(superseded), whenSuperseded,
    afterPublish: (effect) => Effect.suspend(() => {
      const { publication } = running
      switch (publication.state) {
        case "done": return following([effect])
        // What it is for may never come: then nobody runs it.
        case "to come":
          queue.push(effect)
          publication.begin ??= Effect.suspend(() => following(queue))
          return Effect.void
      }
    }),
    plugin: nameOf(registration), mount, principal: running.principal, asSelf: actingAs({ registration, running }),
    reportFailure: (cause) => fail(messageOf(cause), cause),
    acquire: (label, acquire, release, options: Plugin.AcquireOptions = {}) => Effect.suspend(() => {
      checkNames(`plugin ${def.id}, acquire ${label}`, ACQUIRE, options)
      const resource: Acquired = { label, irreversible: options.irreversible === true, state: "held" }
      return Effect.acquireRelease(Effect.tap(acquire, () => Effect.sync(() => { running.resources.add(resource) })), (value, exit) => Effect.suspend(() => release(value, exit)).pipe(
        // `retryCleanup` runs all of this again.
        Effect.tap(() => Effect.sync(() => { running.resources.delete(resource) })),
        Effect.catchCause((cause) => {
          resource.state = "release-failed"
          return Effect.failCause(Cause.annotate(cause, Context.make(ReleaseOf, label), { overwrite: true }))
        })))
    }),
    checkHealth: (check, options = {}) => Effect.sync(() => {
      const { every = "30 seconds", failureThreshold = 3, timeout = "5 seconds" } = options, what = `plugin ${def.id}, checkHealth`
      checkNames(what, HEALTH, options)
      if (!isCount(failureThreshold)) throw new Error(`${what}: failureThreshold is not a positive integer`)
      for (const [name, value] of Object.entries({ every, timeout })) if (!isPositiveFinite(value)) throw new Error(`${what}: ${name} is not a positive finite duration`)
      // The checks begin with the end of the build.
      if (!buildOf({ registration, running })) throw new Error(`${what}: only the build can ask for it`)
      if (running.healthCheck) throw new Error(`${what}: the plugin has a check already, which can look at several things`)
      running.healthCheck = { check: alone(check), every, failureThreshold, timeout }
    }),
    background: backgroundWith(false, (work, name) => Effect.flatMap(callingOwner, (owner) => beside(work, owner?.running === running ? Effect.void : lost(name)))), start,
    whenAvailable: (given, run, options: Plugin.WhenAvailableOptions = {}) => Effect.gen(function* () {
      const { name, onFailure: policy = "fail-plugin" } = options, clock = yield* Clock.Clock
      checkNames(`plugin ${def.id}, whenAvailable`, WHEN_AVAILABLE, options)
      const named = { ...given }, keys = Object.values(named), listed = new Set(def.optional?.map(({ key }) => key))
      // The compiler asks for it too, but for code that is not typed, or that has the runtime of another plugin.
      const foreign = keys.find(({ key }) => !listed.has(key))
      if (foreign) return yield* Effect.die(new Error(`plugin ${def.id}: whenAvailable was given ${foreign.key}, which optional does not list`))
      const work = { name: name ?? `whenAvailable#${++registered}`, keys: keys.map(({ key }) => key), running: false }, what = `whenAvailable ${work.name}`
      running.reactive = [...running.reactive, work]
      yield* Effect.addFinalizer(() => Effect.sync(() => { running.reactive = running.reactive.filter((x) => x !== work) }))
      /** What failed as a run was made to end. */
      let unreleased: ReadonlyArray<Leak> = [], begun = 0
      const failed = failures(what, options)
      /** One run, until it fails or a service leaves; the lease ends after what the run acquired is released. */
      const once = Effect.gen(function* () {
        // Asked before the lease is: if a provider is exchanged in between, the run ends early instead of holding the old one.
        const left = leases.leaving(keys)
        const end = yield* leases.useAll("whenAvailable", keys, (taking) => Effect.uninterruptibleMask((restore) => Effect.gen(function* () {
          // `run` may itself fail because it does not get some other service.
          let isRefused = false
          const given = Effect.tapError(taking, () => Effect.sync(() => { isRefused = true }))
          const fiber = yield* Effect.forkChild(Effect.scoped(Effect.andThen(
            Effect.flatMap(given, (get) => { work.running = true; begun = clock.currentTimeMillisUnsafe(); return alone(run(servicesOf(named, get))) }), Effect.never)))
          const end = Effect.map(Effect.andThen(Fiber.interrupt(fiber), Fiber.await(fiber)), (exit) => { unreleased = failuresOf(exit) })
          const exit = yield* Effect.onInterrupt(restore(Effect.raceFirst(Fiber.await(fiber), Effect.as(left, undefined))), () => end)
          if (exit === undefined) yield* end
          return isRefused ? REFUSED : exit && Exit.isFailure(exit) ? { state: "failed" as const, cause: exit.cause } : LEFT
        })).pipe(Effect.ensuring(Effect.sync(() => { work.running = false })))).pipe(
          Effect.catchTags({
            // It is there, and what the plugin wants to do with it cannot be done: as when `run` fails.
            KeyMismatch: (error) => Effect.succeed<RunEnd>({ state: "failed", cause: Cause.fail(error) }),
            // Never granted, or taken back at the limit of a stop: the service has left.
            HostClosed: () => Effect.succeed(LEFT), ServiceUnavailable: () => Effect.succeed(LEFT), LeaseRevoked: () => Effect.succeed(LEFT),
            // Never: no timeout is given, and a refusal ends the run above.
            LeaseTimeout: () => Effect.succeed(LEFT), ResolutionRefused: () => Effect.succeed(REFUSED)
          }))
        return { end, left }
      })
      yield* beside(Effect.gen(function* () {
        let isRepeat = false
        while (true) {
          yield* Stream.runHead(Stream.filterEffect(changes, () => leases.available(keys) ? Effect.succeed(true)
            : Effect.as(Effect.forEach(keys, (key) => Option.match(leases.misfit(key), { onNone: () => Effect.void, onSome: unfit }), { discard: true }), false)))
          if (isRepeat && !(yield* mayRunAgain)) return
          isRepeat = false
          const { end, left } = yield* once
          yield* logUnclean(what, unreleased)
          unreleased = []
          switch (end.state) {
            case "left": break
            // Asked again when it comes back.
            case "refused": yield* left; break
            case "failed":
              if (yield* failed(end.cause, clock.currentTimeMillisUnsafe() - begun)) isRepeat = true
              else if (policy === "ignore") yield* left
              else return
          }
        }
      }).pipe(Effect.onInterrupt(() => unclean(what, unreleased))))
    })
  }
  return Context.mergeAll(Context.make(Plugin.Runtime, runtime), ...optionals.map((service) => Context.make(Plugin.Optional(service.key), service)))
}

/** Checks the plugin until `leaving` is done, which is when it stops being active: a check that runs then ends and does not count. */
export const watchHealth = (r: Registration, { check, every, failureThreshold, timeout }: HealthCheck, running: Activation, leaving: Deferred.Deferred<void>, host: { readonly show: (health: Health) => Effect.Effect<void>; readonly fail: Fail }): Effect.Effect<void> => {
  const probe = Effect.scoped(check).pipe(runAs({ kind: "health", owner: { registration: r, running } }))
  const count = (exit: Exit.Exit<unknown, unknown>) => Effect.suspend(() => {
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
  return Effect.raceFirst(Effect.forever(Effect.andThen(Effect.sleep(every), once)), Deferred.await(leaving)).pipe(holdingNothing, identified(nameOf(r)), CurrentCorrelation.with(""))
}
