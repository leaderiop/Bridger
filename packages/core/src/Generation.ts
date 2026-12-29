// One value that changes for everybody at once, while whoever has the old one can finish with it (references/core behaviour 20).
import { Duration, Effect, Equal, Fiber, Option, type Scope, type Stream } from "effect"
import { AdmissionClosed, GenerationDrainTimeout, LeaseRevoked } from "./Errors.js"
import { checkLimits, limitOf } from "./internal/duration.js"
import { makeLatest, makeNotices, type Numbered } from "./internal/feeds.js"
import { endWithin, leased, leasing, noLeases, takeBack, type Leasing } from "./Lease.js"
import { ActivePlugin, nameOf, type Held } from "./Registration.js"
import type { PluginId } from "./Snapshot.js"

export interface Lease<A> { readonly value: A; readonly revision: number }
export interface GenerationChange<A> {
  /** 0 for the first value, and one more for each `publish`. */
  readonly revision: number
  readonly value: A
  /** Whether callers are admitted. */
  readonly open: boolean
}
export interface DrainOptions {
  /** How long to wait. Default: `GenerationOptions.drainTimeout`. */
  readonly timeout?: Duration.Input
  /** Then take back what is still held: who has it by `acquire` is interrupted, and so are callbacks of `use`, which undoes nothing that they did elsewhere. */
  readonly force?: boolean
}
/** A value that another has replaced. */
export interface Retired<A> {
  readonly value: A
  /** Done when nobody holds the value. It has no limit of its own. */
  readonly drained: Effect.Effect<void>
  /** `drained` within a limit. It can be called again, also with `force`. */
  readonly drain: (options?: DrainOptions) => Effect.Effect<void, GenerationDrainTimeout>
  /** How many hold it now. */
  readonly holders: Effect.Effect<number>
}
/** A forced drain, or the end of the generation, took a value back from who still held it. */
export interface GenerationRevoked extends Numbered {
  /** `GenerationOptions.name`. */
  readonly generation: string
  /** The plugin that made it, if one did. */
  readonly owner?: PluginId
  /** Of the value. */
  readonly revision: number
  readonly leases: number
  /** Those of them that had not ended when `revokeTimeout` had passed. */
  readonly stuck: number
}
/** What everybody may do with a generation. */
export interface GenerationView<A> {
  /** The current value until the scope closes. When that is taken back, the fiber that called this is interrupted. */
  readonly acquire: Effect.Effect<Lease<A>, AdmissionClosed, Scope.Scope>
  /** Runs `run` in a child, with the current value. When that is taken back, the child is interrupted and the call fails with `LeaseRevoked`. */
  readonly use: <B, E, R>(run: (value: A) => Effect.Effect<B, E, R>) => Effect.Effect<B, E | AdmissionClosed | LeaseRevoked, R>
  readonly current: Effect.Effect<Omit<GenerationChange<A>, "value">>
  /** What there is now, then each newer state; one who is slow skips some. Whoever acquires after seeing a revision gets that one or a later one. Ends with the generation. */
  readonly changes: Stream.Stream<GenerationChange<A>>
}
/**
 * For its one owner; hand `view` to others. A plugin that made it is the only one whose code may publish, close or reopen, and a call
 * from the code of another dies. That counts by whose code runs: a service of the owner that others call has to publish from a fiber
 * of the owner, such as one of `Plugin.Runtime.background`.
 *
 * If the value uses what plugins own: publish the next one, drain the old one within a limit, and only then remove the plugin.
 */
export interface Generation<A> extends GenerationView<A> {
  /** From here on callers get `next`. Whoever has the old value keeps it. Admission stays as it is. */
  readonly publish: (next: A) => Effect.Effect<Retired<A>>
  readonly closeAdmission: Effect.Effect<void>
  readonly reopenAdmission: Effect.Effect<void>
  /** Waits until nobody holds the value that is current at the call. It does not close the admission: without that, others may come while it waits. */
  readonly awaitDrained: (options?: DrainOptions) => Effect.Effect<void, GenerationDrainTimeout>
  readonly view: GenerationView<A>
  /** From now on, for whoever keeps up: a gap in `seq` shows what was lost. No audit trail. Ends with the generation. */
  readonly revocations: Stream.Stream<GenerationRevoked>
}
export interface GenerationOptions {
  /** For errors, notices and log lines. Default "generation". */
  readonly name?: string
  /** How long a drain waits. Default 30 seconds. */
  readonly drainTimeout?: Duration.Input | "forever"
  /** How long a forced drain then waits for finalizers. Default 30 seconds. */
  readonly revokeTimeout?: Duration.Input | "forever"
}

interface Slot<A> extends Held, Lease<A> {}

/** When the scope closes nobody is admitted any more, and all that is held is drained, by force at `drainTimeout`. */
export const make = <A>(initial: A, { drainTimeout = "30 seconds", name = "generation", revokeTimeout = "30 seconds" }: GenerationOptions = {}): Effect.Effect<Generation<A>, never, Scope.Scope> => Effect.gen(function* () {
  checkLimits(`generation ${name}`, { drainTimeout, revokeTimeout })
  const activePlugin = Effect.map(ActivePlugin, Option.map(({ registration }) => nameOf(registration)))
  const owner = Option.getOrUndefined(yield* activePlugin)
  let current: Slot<A> = { value: initial, revision: 0, leases: new Set() }
  let admission: "open" | "closed" | "ended" = "open"
  /** Those that somebody still holds. No other is kept. */
  const retired = new Set<Slot<A>>()
  const state = (): GenerationChange<A> => ({ revision: current.revision, value: current.value, open: admission === "open" })
  const states = yield* makeLatest(state()), notices = yield* makeNotices<Omit<GenerationRevoked, keyof Numbered>>()
  const show = Effect.suspend(() => states.set(state()))

  const drain = (slot: Slot<A>, { force = false, timeout = drainTimeout }: { readonly force?: boolean; readonly timeout?: Duration.Input | "forever" } = {}) => Effect.uninterruptibleMask((restore) => Effect.gen(function* () {
    const { leases, revision } = slot
    if (yield* restore(endWithin(slot, limitOf(timeout)))) return
    if (!force) return yield* new GenerationDrainTimeout({ name, leases: leases.size })
    const { left, revoked, stuck } = yield* takeBack(slot, limitOf(revokeTimeout))
    if (revoked > 0) {
      yield* Effect.logWarning(`Bridger: generation ${name}: revision ${revision} was taken back from ${revoked} that held it${stuck > 0 ? `, of which ${stuck} still run` : ""}`)
      yield* notices.tell({ generation: name, ...(owner && { owner }), revision, leases: revoked, stuck })
    }
    if (left > 0) return yield* new GenerationDrainTimeout({ name, leases: left })
  }))
  const drainAsAsked = (slot: Slot<A>, options: DrainOptions = {}) => Effect.suspend(() => {
    if (options.timeout !== undefined && !Duration.isFinite(limitOf(options.timeout))) throw new Error(`generation ${name}: a drain needs a finite timeout; \`drained\` has none`)
    return drain(slot, options)
  })
  yield* Effect.addFinalizer(() => Effect.gen(function* () {
    admission = "ended"
    yield* show
    yield* states.end
    // What is stuck has been told of, and a finalizer has to end.
    yield* Effect.forEach([current, ...retired], (slot) => Effect.ignore(drain(slot, { force: true })), { concurrency: "unbounded", discard: true })
    yield* notices.end
  }))

  /** Admits one caller to the current value. */
  const admit = () => {
    const slot = current
    return { slot, on: new Map([[slot, { of: { kind: "generation" as const, id: name } }]]), over: () => { if (slot.leases.size === 0) retired.delete(slot) } }
  }
  const closed = Effect.suspend(() => Effect.fail(new AdmissionClosed({ name })))
  const view: GenerationView<A> = {
    acquire: leased(() => {
      if (admission !== "open") return closed
      const { on, over, slot: { revision, value } } = admit()
      return { on, over, value: { value, revision } }
    }),
    use: <B, E, R>(run: (value: A) => Effect.Effect<B, E, R>) => leasing((): Leasing<B, E | AdmissionClosed | LeaseRevoked, R> | typeof closed => {
      if (admission !== "open") return closed
      const { on, over, slot } = admit()
      return { on, over, use: (runLeased) => Effect.flatMap(runLeased(Effect.suspend(() => run(slot.value)), Fiber.await), ({ end }): Effect.Effect<B, E | LeaseRevoked> => end.state === "ended" ? end.exit : Effect.fail(new LeaseRevoked({ of: { kind: "generation", id: name } }))) }
    }),
    current: Effect.sync(() => ({ revision: current.revision, open: admission === "open" })),
    changes: states.changes
  }
  /** Only for the owner. Code of no plugin is that of the application, which coordinates. */
  const owned = <X>(change: Effect.Effect<X>) => Effect.uninterruptible(Effect.flatMap(activePlugin, (caller) => Option.isNone(caller) || Equal.equals(caller.value, owner)
    ? change
    : Effect.die(new Error(`generation ${name}: plugin ${caller.value.id} is not its owner`))))
  /** Nothing opens again what has ended. */
  const admitting = (next: "open" | "closed") => owned(Effect.suspend(() => {
    if (admission === "ended" || admission === next) return Effect.void
    admission = next
    return show
  }))
  return {
    ...view, view,
    publish: (value) => owned(Effect.suspend(() => {
      const old = current
      current = { value, revision: old.revision + 1, leases: new Set() }
      if (old.leases.size > 0) retired.add(old)
      return Effect.as(show, {
        value: old.value, drained: noLeases(old), drain: (options) => drainAsAsked(old, options),
        holders: Effect.sync(() => old.leases.size)
      })
    })),
    closeAdmission: admitting("closed"),
    reopenAdmission: admitting("open"),
    awaitDrained: (options) => Effect.suspend(() => drainAsAsked(current, options)),
    revocations: notices.stream
  }
})
