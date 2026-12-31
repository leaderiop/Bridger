// Effect forgets the finalizers of a scope that has closed. This keeps the failed ones of an activation, so that
// `retryCleanup` can run them again (references/core BEH-BR-074), through the public `Layer.MemoMap` and `Scope.state` alone.
import { Effect, Exit, Layer, Predicate, type Cause, type Scope } from "effect"
import { endingItsWork } from "./layerWork.js"

export interface KeptFinalizers {
  /** For the build: sees the scope of every layer built through it, which hangs on no parent. */
  readonly memoMap: Layer.MemoMap
  /** From here on, reports each finalizer registered so far that fails, with what runs it again. */
  readonly watch: () => void
}

type Finalizer = NonNullable<Scope.State.Open["finalizer"]>
const isScope = (key: unknown): key is Scope.Scope => Predicate.hasProperty(key, "~effect/Scope")

export const keepFinalizers = (root: Scope.Scope, onFailure: (cause: Cause.Cause<unknown>, again: Effect.Effect<void>) => void): KeptFinalizers => {
  const inner = Layer.makeMemoMapUnsafe()
  const roots = [root]
  // What a memo map registers there only closes a layer's scope: run a second time it would do nothing and look like a success.
  const closers = new WeakSet<Scope.Scope>()
  /** What is still open after a layer has failed is met again at the close. */
  const known = new WeakSet<Finalizer>()
  const watched = (finalizer: Finalizer): Finalizer => {
    const watching: Finalizer = (exit) => Effect.suspend(() => finalizer(exit)).pipe(
      Effect.onError((cause) => Effect.sync(() => onFailure(cause, Effect.suspend(() => finalizer(Exit.void))))))
    known.add(watching)
    return watching
  }
  const watch = (scope: Scope.Scope): void => {
    const { state } = scope
    if (state._tag !== "Open") return
    const visit = (key: unknown, finalizer: Finalizer) => {
      if (!isScope(key)) return closers.has(scope) || known.has(finalizer) ? finalizer : watched(finalizer)
      watch(key)
      return finalizer
    }
    if (state.finalizer) state.finalizer = visit(state.finalizerKey, state.finalizer)
    state.finalizers?.forEach((finalizer, key, all) => all.set(key, visit(key, finalizer)))
  }
  const watchAll = () => { for (const scope of roots) watch(scope) }
  const memoMap: Layer.MemoMap = {
    "~effect/Layer/MemoMap": "~effect/Layer/MemoMap",
    // Asked by a map made from this one (`Layer.build` in plugin code), which builds in scopes that nobody else can see.
    get: (layer, scope) => {
      closers.add(scope)
      return inner.get(layer, scope)
    },
    getOrElseMemoize: (layer, scope, build) => Effect.suspend(() => {
      closers.add(scope)
      return inner.getOrElseMemoize(layer, scope, (_, own) => {
        roots.push(own)
        // Effect closes a layer that fails, and those only it uses, as part of the build, before the host closes the activation.
        return Effect.onError(endingItsWork(own, build(memoMap, own)), () => Effect.sync(watchAll))
      })
    })
  }
  return { memoMap, watch: watchAll }
}
