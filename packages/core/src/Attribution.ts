// Who asks for a change, why, and as part of what (references/core behaviour 22).
import { Context, Effect, Equal, Option, Schema } from "effect"
import { Annotation, annotationsOf, combining, type Annotations } from "./Annotations.js"
import { ReasonRequired, Unattributed } from "./Errors.js"
import { only } from "./internal/only.js"
import { wellFormed } from "./internal/wellFormed.js"
import type { Mutation, PluginId } from "./Snapshot.js"

/** What a record has of one. */
export const ActorRef = Schema.Struct({
  /** Ids that begin with "bridger:" are the host's own. */
  id: Schema.String,
  /** Tells a person from a program in a record; it grants nothing. */
  kind: Schema.Literals(["user", "service", "system"]),
  display: Schema.optionalKey(Schema.String)
})
/**
 * Whoever answers for a change. The host takes it as given: it does not authenticate, and never guesses. Binding it to a
 * proven identity, and limiting who may call the host at all, is the application's part.
 */
export type Actor = typeof ActorRef.Type
const members: {
  readonly system: Actor
  readonly unattributed: Actor
  /**
   * For work that is done on somebody's behalf, such as that of an agent: a "service" whose id is that of `parent`, "/" and `segment`, so that a record tells for whom. It is a label: it gives and takes no right, which is
   * for a gate or a capability policy to do. Throws for a segment that is empty or has a "/", and for an actor of the host's own.
   */
  readonly narrow: (parent: Actor, segment: string, display?: string) => Actor
  /**
   * Whether it is `ancestor` or was narrowed from it, at any depth: for a gate that lets nobody approve what they or their agents have asked for. It looks at the ids alone, so "/" is kept for `narrow`:
   * an application whose own ids have one, as in "acme/alice", maps them to others first, or "acme" counts as the ancestor of that.
   */
  readonly isWithin: (actor: Actor, ancestor: Actor) => boolean
} = {
  /** The host itself: no caller may pass for it. */
  system: { id: "bridger:system", kind: "system", display: "Bridger host" },
  /** Nobody was named. */
  unattributed: { id: "bridger:unattributed", kind: "system", display: "Unattributed" },
  narrow: (parent, segment, display) => {
    if (segment === "" || segment.includes("/")) throw new Error(`Actor.narrow: the segment ${JSON.stringify(segment)} is empty or contains "/"`)
    if (isOfHost(parent)) throw new Error(`Actor.narrow: ${parent.id} is no actor of the application`)
    return { id: `${parent.id}/${segment}`, kind: "service", ...only("display", display) }
  },
  isWithin: (actor, ancestor) => actor.id === ancestor.id || actor.id.startsWith(`${ancestor.id}/`)
}
/** Also its schema, for an application that stores who has asked or approved. */
export const Actor = Object.assign(ActorRef, members)
/** Its id is one that no caller may give, but for `unattributed`. */
export const isOfHost = ({ id }: Actor) => id.startsWith("bridger:")

export interface OperationContext {
  /** Default: `CurrentActor`. */
  readonly actor?: Actor
  readonly reason?: string
  /** Joins this change to everything else that one request caused. Default: `CurrentCorrelation`, else a new id. */
  readonly correlationId?: string
  /** Labels, on top of those the fiber carries: a value replaces the fiber's, or is combined with it when its key is `monotonic`. */
  readonly annotations?: Annotations
}
export interface OperationOptions {
  /** What it leaves out is that of the calling fiber. */
  readonly context?: OperationContext
}

/** The actor of every change that the fiber asks for without a `context`. Code of a plugin never sees that of the call which started it. */
export const CurrentActor = Context.Reference<Actor>("@bridger/core/CurrentActor", { defaultValue: () => Actor.unattributed })

// An effect, since Effect hands a finalizer the context of the build that registered it: there it must tell the stop's.
export const Correlation = Context.Reference<Effect.Effect<Option.Option<string>>>("@bridger/core/CurrentCorrelation", { defaultValue: () => Effect.succeedNone })

/** The id that joins what one request causes: a caller's claim, like the actor. A build or finalizer sees that of the change it is part of. */
export const CurrentCorrelation = {
  get: Effect.flatten(Correlation),
  /** The empty string unsets it. */
  with: (correlationId: string) => Effect.provideService(Correlation, Effect.succeed(correlationId === "" ? Option.none() : Option.some(wellFormed(correlationId))))
}
/** Runs what a request causes. The id is there for all of it, whoever finishes the work. */
export const correlated = (given: string | undefined, next: Effect.Effect<string>) => <A, E, R>(effect: Effect.Effect<A, E, R>): Effect.Effect<A, E, R> =>
  Effect.flatMap(CurrentCorrelation.get, (current) =>
    Effect.flatMap(given ? Effect.succeed(given) : Option.match(current, { onNone: () => next, onSome: Effect.succeed }), (id) => CurrentCorrelation.with(id)(effect)))

/** Who calls, for work that is done on their behalf somewhere else. */
export interface CallerContext {
  readonly actor: Actor
  readonly annotations: Annotations
  readonly correlationId?: string
}
export const CallerContext: {
  /** Of the calling fiber. */
  readonly current: Effect.Effect<CallerContext>
  /** Runs code that one party registered and another calls, such as a handler, as part of the call it serves. The labels are combined into those the fiber carries. */
  readonly serve: (caller: CallerContext) => <A, E, R>(effect: Effect.Effect<A, E, R>) => Effect.Effect<A, E, R>
} = {
  current: Effect.gen(function* () {
    const correlationId = Option.getOrUndefined(yield* CurrentCorrelation.get)
    return { actor: yield* CurrentActor, annotations: yield* Annotation.current, ...(correlationId !== undefined && { correlationId }) }
  }),
  serve: ({ actor, annotations, correlationId }) => (effect) =>
    combining(annotations)(Effect.provideService(correlationId === undefined ? effect : CurrentCorrelation.with(correlationId)(effect), CurrentActor, actor))
}

/** What a change follows from: the request or the root it belongs to, and the record of that, when a sink is wired. */
export interface Origin {
  readonly correlationId: string
  readonly recordId?: string | undefined
  /** Absent when it follows from no call, as from a plugin that broke. Without a target it is about the whole host. */
  readonly request?: { readonly operation: Mutation; readonly target?: PluginId } | undefined
}
/** What the correlation does not say of the origin. Code of a plugin never sees it. */
export const CurrentOrigin = Context.Reference<Omit<Origin, "correlationId">>("@bridger/core/CurrentOrigin", { defaultValue: () => ({}) })
/** Of a change: the host runs each under an id. */
export const correlation = Effect.map(CurrentCorrelation.get, Option.getOrThrow)
export const origin: Effect.Effect<Origin> = Effect.zipWith(correlation, CurrentOrigin, (correlationId, rest) => ({ ...rest, correlationId }))
/** That of the fiber which had this context, for code that is no effect. */
export const originIn = (context: Context.Context<never>): Origin => Effect.runSync(Effect.provideContext(origin, context))
export const following = ({ correlationId, ...rest }: Origin) => <A, E, R>(effect: Effect.Effect<A, E, R>): Effect.Effect<A, E, R> =>
  CurrentCorrelation.with(correlationId)(Effect.provideService(effect, CurrentOrigin, rest))
/** The call that the fiber works for, if it asked for this of `plugin` itself, or of the whole host: what it brings about for another plugin is a consequence. */
export const callFor = (plugin: PluginId): Effect.Effect<{ readonly operation: Mutation; readonly correlationId: string } | undefined> => Effect.flatMap(CurrentOrigin, ({ request }) =>
  request && (request.target === undefined || Equal.equals(request.target, plugin)) ? Effect.map(correlation, (correlationId) => ({ operation: request.operation, correlationId })) : Effect.undefined)

export interface AttributionPolicy {
  /** Refuses a change that nobody is named for. Default false. */
  readonly require?: boolean
  /** The operations that need a `reason`. Only that there is one is checked. Default none. */
  readonly requireReason?: ReadonlyArray<Mutation>
}

/** The first of the operations that needs a `reason`, when none is given. */
export const lacksReason = ({ requireReason = [] }: AttributionPolicy, reason: string | undefined, operations: () => ReadonlyArray<Mutation>): ReasonRequired | undefined => {
  const operation = requireReason.length > 0 && isBlank(reason) ? operations().find((x) => requireReason.includes(x)) : undefined
  return operation && new ReasonRequired({ operation })
}
const isBlank = (text: string | undefined) => text === undefined || text.trim() === ""
/** Who asks, why, and with which labels; `alsoFor` are the changes that the operation would bring about. Fails before anything is looked at or changed (BEH-BR-189). */
export const checkAttribution = (operation: Mutation, given: OperationContext | undefined, policy: AttributionPolicy, alsoFor: () => ReadonlyArray<Mutation> = () => []) => Effect.gen(function* () {
  const actor = given?.actor ?? (yield* CurrentActor), reason = given?.reason
  const { require = false } = policy
  // The default stands for "nobody" and is honest about it; any other reserved id would pass for the host.
  if (isBlank(actor.id) || (isOfHost(actor) && (require || actor.id !== Actor.unattributed.id))) return yield* new Unattributed({ operation })
  const lacking = lacksReason(policy, reason, () => [operation, ...alsoFor()])
  if (lacking) return yield* lacking
  return { actor, reason, annotations: yield* annotationsOf(given?.annotations) }
})
