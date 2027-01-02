// What a plugin's code, and what the application has given the host, sees of whoever caused it to run (references/core BEH-BR-036, 083, 088, 131, 144, 187, 192, 250, 258, 273 and 292). Nothing else sets this.
import { Context, Effect, Option } from "effect"
import { Annotations, CurrentAnnotations } from "./Annotations.js"
import { Actor, Correlation, CurrentActor } from "./Attribution.js"
import { HostLink } from "./HostLink.js"
import { CurrentWork, type Work } from "./internal/blame.js"
import { CurrentDispatchChain, CurrentWaiters, nobodyWaits, type Waiters } from "./internal/inside.js"
import { Carried } from "./internal/principal.js"
import { applicationContext, closedContext, detachedContext } from "./internal/closedContext.js"
import { HeldPlugins, holdingAs, ScopedPlugins, type Hold } from "./Lease.js"
import type { PortRun, Wired } from "./Port.js"
import { ActivePlugin, nameOf, type Owner, type Registration } from "./Registration.js"
import type { PluginId } from "./Snapshot.js"

/** The plugin whose build or finalizer the fiber runs, if any: a wait for the host from there would never end. */
export const CurrentTransition = Context.Reference<Option.Option<PluginId>>("@bridger/core/CurrentTransition", { defaultValue: Option.none })
/** Held by a step, and not by a lease. Nobody says when that is over to a fiber that outlives it: such work belongs in `background` (BEH-BR-088). */
class OfStep implements Hold {
  readonly plugin: PluginId
  constructor(plugin: PluginId) { this.plugin = plugin }
  readonly isOver = () => false
}
const heldBy = (step: Option.Option<PluginId>, held: ReadonlyArray<Hold>): ReadonlyArray<Hold> => [...held, ...Option.toArray(step).map((plugin) => new OfStep(plugin))]
/** What the calling fiber keeps from stopping. A lease among them may end while the fiber goes on. */
export const holdsHere = Effect.zipWith(CurrentTransition, HeldPlugins, heldBy)
/** The plugins whose build, finalizer or configuration waits for the calling fiber: also of one that has called for the read which the fiber is part of. */
export const stepsHere = Effect.map(holdsHere, (holds): ReadonlyArray<PluginId> => holds.filter((hold) => hold instanceof OfStep).map(({ plugin }) => plugin))

/** One kind of run of code that is not the host's. */
export type Run =
  /** `given`: the context in which the application gave it, whose services it has. */
  | (PortRun & { readonly given: Context.Context<never> })
  | { readonly kind: "build"; readonly owner: Owner }
  /** The read of a configuration that a call brings, also for a plugin that is not installed yet. That for a build is part of the build. */
  | { readonly kind: "config"; readonly of: Pick<Registration, "def" | "realm" | "link"> }
  /** A finalizer made with Effect's `addFinalizer` sees of this only the correlation: it brings along the context that it was made in. */
  | { readonly kind: "finalizers"; readonly owner: Owner }
  /** `background` and `whenAvailable`. */
  | { readonly kind: "beside"; readonly owner: Owner }
  | { readonly kind: "health"; readonly owner: Owner }
  /** An implementation that `Proposals.collect` asks; `owner` contributed it. */
  | { readonly kind: "participant"; readonly owner: Owner | undefined }
  /** `awaited`: by the dispatcher, whose own step then waits for it. */
  | { readonly kind: "listener"; readonly link: HostLink; readonly owner: Owner | undefined; readonly awaited: boolean; readonly annotations: Annotations; readonly correlationId: Option.Option<string> }

/** Every field is stated for every kind. */
interface Sees {
  /** The services, and the settings of Effect's own runtime. Nobody has the services of whoever caused the run. */
  readonly environment: Context.Context<never>
  readonly actor: Actor
  /** Whose name whatever it registers gets. */
  readonly owner: Option.Option<Owner>
  /** On whose behalf it acts. */
  readonly actsFor: Owner | undefined
  readonly step: Option.Option<PluginId>
  readonly held: ReadonlyArray<Hold>
  /** Those of `held` that are scoped leases. */
  readonly scoped: ReadonlyArray<Hold>
  readonly annotations: Annotations
  readonly correlation: Effect.Effect<Option.Option<string>>
  readonly link: Option.Option<HostLink>
  /** Whose work it is part of: whoever awaits it, as what it dies with goes there. */
  readonly partOf: Option.Option<Work>
  /** The events that have led to it. */
  readonly chain: ReadonlyArray<string>
  readonly waiters: Waiters
}
const answersNobody = { partOf: Option.none() }
const holdsNothing = { held: [], scoped: [] }
/** It may outlive whoever made it start, and is no part of their dispatch or answer: with their depth it would be refused, for as long as it lives, what it may do. */
const startsAfresh = { chain: [], waiters: nobodyWaits }
const partOfNothing = { annotations: Annotations.empty, correlation: Effect.succeedNone }
/** Asked each time, as a finalizer keeps the context of its build but belongs to the stop. */
const partOfItsChange = (r: Registration) => ({ annotations: Annotations.empty, correlation: Effect.sync(() => Option.fromUndefinedOr(r.correlation)) })

const ofRun = (owner: Owner) => ({ actsFor: owner, link: Option.some(owner.registration.link) })

/** Whoever waits for the answer cannot stop until it is there, so the code holds what they hold. */
const holdsAsCaller = (caller: Context.Context<never>) => ({ step: Context.get(caller, CurrentTransition), held: Context.get(caller, HeldPlugins), scoped: Context.get(caller, ScopedPlugins) })
/** Nor can a dispatch or an answer that it is in: a loop through the code would else have no end (BEH-BR-144). */
const asDeepAsCaller = (caller: Context.Context<never>) => ({ chain: Context.get(caller, CurrentDispatchChain), waiters: Context.get(caller, CurrentWaiters) })
/** Also when a plugin has caused the call, or made the host: what it registers is not that plugin's, and does not go with it. */
const ofApplication = (caller: Context.Context<never>, given: Context.Context<never>) => ({ owner: Option.none(), actsFor: undefined, link: Context.get(caller, HostLink.reference), environment: applicationContext(caller, given), ...holdsAsCaller(caller), ...answersNobody })

const seenBy = (run: Run, caller: Context.Context<never>): Sees => {
  const plugins = { environment: closedContext(caller), actor: Actor.unattributed }, beside = () => ({ ...plugins, environment: detachedContext(caller) })
  switch (run.kind) {
    // Its request names the actor and the correlation already.
    case "gate": return { ...ofApplication(caller, run.given), ...asDeepAsCaller(caller), actor: Context.get(caller, CurrentActor), annotations: run.annotations, correlation: Context.get(caller, Correlation) }
    // It decides for code and never for a person, and the correlation goes to the gate, the sink and the call log alone.
    case "policy": return { ...ofApplication(caller, run.given), ...asDeepAsCaller(caller), actor: Actor.unattributed, annotations: run.annotations, correlation: Effect.succeedNone }
    // It sees values, so it does not learn whose they are.
    case "fingerprinter": return { ...ofApplication(caller, run.given), ...asDeepAsCaller(caller), actor: Actor.unattributed, ...partOfNothing }
    // One loop serves every request, and whoever made the host is none of them.
    case "told": return { ...ofApplication(caller, run.given), ...startsAfresh, actor: Actor.unattributed, ...partOfNothing }
    case "build": return { ...plugins, ...startsAfresh, ...answersNobody, ...ofRun(run.owner), owner: Option.some(run.owner), step: Option.some(nameOf(run.owner.registration)), ...holdsNothing, ...partOfItsChange(run.owner.registration) }
    // Whoever asked waits for the read, so what it holds, or whose code it runs, cannot stop until that is done.
    case "config": return { ...plugins, ...asDeepAsCaller(caller), ...answersNobody, link: Option.some(run.of.link), actsFor: undefined, owner: Option.none(), step: Option.some(nameOf(run.of)), held: heldBy(Context.get(caller, CurrentTransition), Context.get(caller, HeldPlugins)), scoped: Context.get(caller, ScopedPlugins), ...partOfNothing }
    case "finalizers": return { ...plugins, ...startsAfresh, ...answersNobody, ...ofRun(run.owner), owner: Option.none(), step: Option.some(nameOf(run.owner.registration)), ...holdsNothing, ...partOfItsChange(run.owner.registration) }
    case "beside": {
      // A service may start it as it answers a call, which it then outlives: what the caller holds for that call is not its concern.
      const scoped = Context.get(caller, ScopedPlugins)
      return { ...beside(), ...startsAfresh, ...answersNobody, ...ofRun(run.owner), owner: Option.some(run.owner), step: Option.none(), held: scoped, scoped, ...partOfNothing }
    }
    case "health": return { ...beside(), ...startsAfresh, ...answersNobody, ...ofRun(run.owner), owner: Option.some(run.owner), step: Option.none(), held: Context.get(caller, HeldPlugins), scoped: [], ...partOfNothing }
    case "participant": return {
      ...plugins, ...asDeepAsCaller(caller), owner: Option.none(), actsFor: run.owner, ...holdsAsCaller(caller),
      annotations: Annotations.filter(Context.get(caller, CurrentAnnotations), "events"), correlation: Effect.succeedNone,
      link: Context.get(caller, HostLink.reference),
      // What it dies with is a part of the answer that they get, and goes no further.
      ...answersNobody
    }
    case "listener": {
      const { annotations, awaited, correlationId, owner } = run
      return {
        ...(awaited ? plugins : beside()), owner: Option.fromUndefinedOr(owner), actsFor: owner, step: awaited ? Context.get(caller, CurrentTransition) : Option.none(),
        held: Context.get(caller, HeldPlugins), scoped: Context.get(caller, ScopedPlugins), annotations, correlation: Effect.succeed(correlationId), link: Option.some(run.link),
        partOf: awaited ? Context.get(caller, CurrentWork) : Option.none(),
        // An `emit` leads to another one all the same.
        chain: Context.get(caller, CurrentDispatchChain), waiters: awaited ? Context.get(caller, CurrentWaiters) : nobodyWaits
      }
    }
  }
}

/** Runs code as the kind of run it is. It needs nothing from outside, as it would not get it: what it may use is provided inside. */
export const runAs = (run: Run) => <A, E>(code: Effect.Effect<A, E>): Effect.Effect<A, E> => Effect.updateContext(code, (caller: Context.Context<never>) => {
  const { actor, actsFor, annotations, chain, correlation, environment, held, link, owner, partOf, scoped, step, waiters } = seenBy(run, caller)
  return environment.pipe(
    Context.add(ActivePlugin, owner), Context.add(Carried, Option.map(Option.fromUndefinedOr(actsFor), ({ running }) => running.principal)), Context.add(CurrentTransition, step), Context.add(HeldPlugins, held), Context.add(ScopedPlugins, scoped),
    Context.add(CurrentActor, actor), Context.add(CurrentAnnotations, annotations), Context.add(Correlation, correlation), Context.add(HostLink.reference, link), Context.add(CurrentWork, partOf),
    Context.add(CurrentDispatchChain, chain), Context.add(CurrentWaiters, waiters))
})
/**
 * For a helper that goes on with work of its own, whoever's call makes it necessary: runs that as the code that `made` the helper, a plugin's or the application's, and with nothing of the call.
 * With a `waiter`, who cannot go on before it has ended, it holds what they hold, so that it does not wait for them.
 */
export const runAsMaker = (made: Context.Context<never>) => (waiter?: Context.Context<never>) => <A, E>(work: Effect.Effect<A, E>): Effect.Effect<A, E> => {
  const owner = Option.getOrUndefined(Context.get(made, ActivePlugin))
  const inside = Effect.updateContext(work, (own: Context.Context<never>) => holdingAs(waiter ?? Context.empty())(Context.add(own, CurrentTransition, waiter ? Context.get(waiter, CurrentTransition) : Option.none())))
  return Effect.updateContext(runAs(owner ? { kind: "beside", owner } : { kind: "told", given: made })(inside), () => made)
}
/** What the application gives a host in that context. */
export const wiredIn = (given: Context.Context<never>) => <Port>(port: Port): Wired<Port> => ({ port, runs: (run) => runAs({ ...run, given }) })
