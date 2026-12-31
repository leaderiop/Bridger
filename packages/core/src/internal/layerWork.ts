// Work that a method began while its own plugin was still building (references/core BEH-BR-090). It has no scope to end with, and Effect
// releases what a failed layer holds before the host closes the activation: so the layer ends such work itself, before it lets go of anything.
import { Context, Effect, Fiber, Scope } from "effect"

export type LayerWork = Set<Fiber.Fiber<unknown, unknown>>
/** That of the innermost layer whose build runs the fiber. */
const Current = Context.Reference<LayerWork | undefined>("@bridger/core/LayerWork", { defaultValue: () => undefined })
export const layerWork: Effect.Effect<LayerWork | undefined> = Current

/** `build` of the layer that `scope` belongs to alone. */
export const endingItsWork = <A, E, R>(scope: Scope.Scope, build: Effect.Effect<A, E, R>): Effect.Effect<A, E, R> => Effect.suspend(() => {
  const work: LayerWork = new Set()
  // Again, as one that ends may begin another.
  const ended: Effect.Effect<void> = Effect.suspend(() => work.size === 0 ? Effect.void : Effect.andThen(Fiber.interruptAll([...work]), ended))
  // The last finalizer that a scope gets is the first that it runs, and the layer has by now acquired all it ever will.
  return Effect.onExit(Effect.provideService(build, Current, work), () => Scope.addFinalizer(scope, ended))
})
/** Whoever outlives the step that began it, but runs for that layer all the same. */
export const forLayer = (work: LayerWork | undefined) => <A, E, R>(effect: Effect.Effect<A, E, R>): Effect.Effect<A, E, R> => Effect.provideService(effect, Current, work)
export const joinsLayer = (work: LayerWork | undefined, fiber: Fiber.Fiber<unknown, unknown>): void => {
  if (!work) return
  work.add(fiber)
  fiber.addObserver(() => { work.delete(fiber) })
}
