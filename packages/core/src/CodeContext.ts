// What a plugin's code sees of whoever caused it to run (references/core BEH-BR-036, 083, 088, 131, 144, 187 and 292). Nothing else sets this.
import { Context, Effect, HashSet, Option } from "effect"
import { Annotations, CurrentAnnotations } from "./Annotations.js"
import { Actor, Correlation, CurrentActor } from "./Attribution.js"
import { closedContext } from "./internal/closedContext.js"
import { HeldPlugins, ScopedPlugins } from "./Lease.js"
import { ActivePlugin, nameOf, type Owner, type Registration } from "./Registration.js"
import type { PluginId } from "./Snapshot.js"

/** The plugin whose build or finalizer the fiber runs, if any: a wait for the host from there would never end. */
export const CurrentTransition = Context.Reference<Option.Option<PluginId>>("@bridger/core/CurrentTransition", { defaultValue: Option.none })

/** One kind of run of a plugin's code. */
export type Run =
  | { readonly kind: "build"; readonly owner: Owner }
  /** The read of a configuration for `reconfigure`. That for a build is part of the build. */
  | { readonly kind: "config"; readonly plugin: PluginId }
  /** A finalizer made with Effect's `addFinalizer` sees of this only the correlation: it brings along the context that it was made in. */
  | { readonly kind: "finalizers"; readonly of: Registration }
  /** `background` and `whenAvailable`. */
  | { readonly kind: "beside"; readonly owner: Owner }
  | { readonly kind: "health"; readonly owner: Owner }
  /** `awaited`: by the dispatcher, whose own step then waits for it. */
  | { readonly kind: "listener"; readonly owner: Owner | undefined; readonly awaited: boolean; readonly annotations: Annotations; readonly correlationId: Option.Option<string> }

/** Every field is stated for every kind. The actor is not among them: a plugin's code never has that of its caller. */
interface Sees {
  /** "closed": of the caller's context only what Effect itself keeps there. */
  readonly services: "closed" | "the caller's"
  readonly owner: Option.Option<Owner>
  readonly step: Option.Option<PluginId>
  readonly held: HashSet.HashSet<PluginId>
  /** Those of `held` that a scoped lease holds. */
  readonly scoped: HashSet.HashSet<PluginId>
  readonly annotations: Annotations
  readonly correlation: Effect.Effect<Option.Option<string>>
}
const nobody = HashSet.empty<PluginId>()
const holdsNothing = { held: nobody, scoped: nobody }
const partOfNothing = { annotations: Annotations.empty, correlation: Effect.succeedNone }
/** Asked each time, as a finalizer keeps the context of its build but belongs to the stop. */
const partOfItsChange = (r: Registration) => ({ annotations: Annotations.empty, correlation: Effect.sync(() => Option.fromUndefinedOr(r.correlation)) })

const seenBy = (run: Run, caller: Context.Context<never>): Sees => {
  switch (run.kind) {
    case "build": return { services: "closed", owner: Option.some(run.owner), step: Option.some(nameOf(run.owner.registration)), ...holdsNothing, ...partOfItsChange(run.owner.registration) }
    case "config": return { services: "closed", owner: Option.none(), step: Option.some(run.plugin), ...holdsNothing, ...partOfNothing }
    case "finalizers": return { services: "closed", owner: Option.none(), step: Option.some(nameOf(run.of)), ...holdsNothing, ...partOfItsChange(run.of) }
    case "beside": {
      // A service may start it as it answers a call, which it then outlives: what the caller holds for that call is not its concern.
      const scoped = Context.get(caller, ScopedPlugins)
      // Services that the plugin provides around the start are only in this context, where nothing tells them from the caller's.
      return { services: "the caller's", owner: Option.some(run.owner), step: Option.none(), held: scoped, scoped, ...partOfNothing }
    }
    case "health": return { services: "closed", owner: Option.some(run.owner), step: Option.none(), held: HashSet.make(nameOf(run.owner.registration)), scoped: nobody, ...partOfNothing }
    case "listener": {
      const { annotations, awaited, correlationId, owner } = run, held = Context.get(caller, HeldPlugins)
      return {
        services: "closed", owner: Option.fromUndefinedOr(owner), step: awaited ? Context.get(caller, CurrentTransition) : Option.none(),
        held: owner ? HashSet.add(held, nameOf(owner.registration)) : held, scoped: Context.get(caller, ScopedPlugins), annotations, correlation: Effect.succeed(correlationId)
      }
    }
  }
}

/** Runs a plugin's code as the kind of run it is. What the code may use besides is provided inside. */
export const runAs = (run: Run) => <A, E, R>(code: Effect.Effect<A, E, R>): Effect.Effect<A, E, R> => Effect.updateContext(code, (caller: Context.Context<R>) => {
  const { annotations, correlation, held, owner, scoped, services, step } = seenBy(run, caller)
  return (services === "closed" ? closedContext(caller) : caller).pipe(
    Context.add(ActivePlugin, owner), Context.add(CurrentTransition, step), Context.add(HeldPlugins, held), Context.add(ScopedPlugins, scoped),
    Context.add(CurrentActor, Actor.unattributed), Context.add(CurrentAnnotations, annotations), Context.add(Correlation, correlation)) as Context.Context<R>
})
