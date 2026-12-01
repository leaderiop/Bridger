// The PluginBoundary of docs/EFFECT-UI-PLUGINS.md §5, prototyped. A contributed component is wrapped with `BoundaryHold.provide`,
// a per-instance Layer that holds its owner and its registry entry while the component is mounted. The parent (a slot) keeps
// rendering a leaving entry with `closing: true` until the component emits `Closed`, then stops rendering it: unmount closes
// the Layer, whose finalizer waits for the calls the component started through `BoundaryCalls`, then releases both holds.
import { Component, Subscription, UiSchema } from "@effect/ui"
import { Context, Deferred, Effect, Exit, Fiber, FiberSet, Layer, Stream } from "effect"
import type { HostClosed, LeaseRevoked, LeaseTimeout, ServiceUnavailable } from "./errors.js"
import type { Host } from "./host.js"
import type { Registry } from "./registry.js"

/** Calls a closing component makes to its owner's services, served from the owner lease (EFFECT-UI-PLUGINS §3.4). */
export class BoundaryCalls extends Context.Service<BoundaryCalls, {
  readonly use: <S, A, E>(key: Context.Key<any, S>, run: (service: S) => Effect.Effect<A, E>) => Effect.Effect<A, CallError<E>>
}>()("@bridger/effect-ui/BoundaryCalls") {}

/** What a call through the boundary fails with: the service's own error, or the host's lease errors when it is not served from the hold. */
export type CallError<E> = E | ServiceUnavailable | LeaseRevoked | LeaseTimeout | HostClosed

export interface HoldTarget {
  readonly host: Pick<Host, "lease" | "use">
  readonly registry: Registry<unknown>
  readonly id: string
  /** Keys the owner provides and the component may call while it closes; [] for a plugin that provides none. */
  readonly keys: ReadonlyArray<Context.Key<any, any>>
  readonly realm?: string
  /** Bounds the wait for calls in flight at release (EFFECT-UI-PLUGINS §5.3); default 30 s. */
  readonly drainLimit?: number
}

/** One hold fiber takes the owner lease and the registry hold; the Layer's finalizer awaits the call set, then interrupts it. */
export const layer = (t: HoldTarget) => Layer.effect(BoundaryCalls, Effect.gen(function* () {
  const calls = yield* FiberSet.make()
  const ready = yield* Deferred.make<ReadonlyArray<unknown>, unknown>()
  const hold = yield* Effect.forkDetach(Effect.scoped(Effect.gen(function* () {
    const services = t.keys.length ? yield* t.host.lease(t.keys as any, t.realm ? { realm: t.realm } : {}) : []
    yield* t.registry.use(t.id, () => Deferred.succeed(ready, services as ReadonlyArray<unknown>).pipe(Effect.andThen(Effect.never)))
  })).pipe(Effect.onExit((exit) => Exit.isFailure(exit) ? Deferred.failCause(ready, exit.cause) : Effect.void)))
  const services = yield* Deferred.await(ready).pipe(Effect.onError(() => Fiber.interrupt(hold)))
  let accepting = true
  // Added after FiberSet.make, so it runs before the set's own finalizer would interrupt the calls.
  yield* Effect.addFinalizer(() => Effect.gen(function* () {
    accepting = false
    yield* FiberSet.awaitEmpty(calls).pipe(Effect.timeoutOrElse({ duration: t.drainLimit ?? 30_000, orElse: () => Effect.void }))
    yield* Fiber.interrupt(hold)
  }))
  return {
    use: <S, A, E>(key: Context.Key<any, S>, run: (service: S) => Effect.Effect<A, E>) => {
      const i = t.keys.findIndex((k) => k.key === key.key)
      if (!accepting || i < 0) return t.host.use(key as any, run as any) as Effect.Effect<A, CallError<E>>
      // The call is a fiber of the set, not of the Command run, so unmounting the component does not interrupt it.
      return Effect.flatMap(FiberSet.run(calls, run(services[i] as S)), Fiber.join)
    }
  }
}))

/** Wraps a contributed component: each instance builds its own hold from its props. */
// shortcut: a failed hold (owner not active) is a defect, not an onFailure message; the slot only mounts entries of active owners.
export const provide = <P>(target: (props: P) => HoldTarget) =>
  Component.provide((props: P) => layer(target(props)).pipe(Layer.orDie))

/** The event every contributed component declares, and the Subscription that turns the `closing` prop into a message. */
export const ClosingEvents = UiSchema.TaggedEnum({ Closed: {} })
// A prop change dispatches nothing in Effect UI, so `closing` reaches `update` through a Subscription keyed on it.
export const closing = <Msg>(isClosing: boolean, message: Msg) => isClosing && Subscription.make("bridger/closing", Stream.make(message))

export const BoundaryHold = { layer, provide, BoundaryCalls, ClosingEvents, closing } as const
