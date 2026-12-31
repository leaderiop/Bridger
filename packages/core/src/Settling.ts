// How a wait for plugins to come to rest ends (references/core behaviours 03, 04, 07 and 18; ADR-BR-016). `Observation` says what still changes by itself, and what the caller holds up; each caller says for which plugins it waits.
import { Effect, Option, Stream, type Duration, type HashSet } from "effect"
import { heldHere } from "./CodeContext.js"
import { HostClosed, WouldDeadlock } from "./Errors.js"
import { isHeldUp, isUnsettled, standingOf } from "./Observation.js"
import { nameOf, type Registration } from "./Registration.js"
import { isClosing, untilClosing, type Registry } from "./Resolver.js"
import type { Revisions } from "./Revisions.js"
import type { PluginId } from "./Snapshot.js"

/** How a wait has ended, and what was `told` in the revision in which it did. */
export type Rest<A> = { readonly told: A } & (
  /** None of them changes by itself any more. */
  | { readonly waited: "settled" }
  /** The time was up, and these still move. */
  | { readonly waited: "timeout"; readonly moving: ReadonlyArray<PluginId> }
  /** `stuck` comes to rest only after the caller, so neither would ever go on. It can become so during the wait. */
  | { readonly waited: "deadlock"; readonly stuck: PluginId }
)
/** Every wait ends when the host closes, also of a host that is too broken to tell anything more. A build that waits lends its place meanwhile. */
export interface Settling {
  /**
   * Until none of `these` changes by itself any more, or cannot before the caller has ended. Both are asked again after each change; `tell` only at the end.
   * `onStuck` is for one that waits for the caller. "end", the default: the wait ends at once. "pass over": it ends when all that still move wait for the caller, so that it can be told what became of the others.
   */
  readonly rest: <A>(these: () => ReadonlyArray<Registration>, tell: Effect.Effect<A>, options?: { readonly timeout?: Duration.Input | undefined; readonly onStuck?: "end" | "pass over" }) => Effect.Effect<Rest<A>, HostClosed>
  /** The same for those of them that can come to rest during the call: it passes over one that waits for the caller, and still waits for the others. */
  readonly restOfFree: (these: () => ReadonlyArray<Registration>) => Effect.Effect<void, HostClosed>
  /** Fails once one of those that `ids` gives waits for the caller. Else it does not end: whoever asks also waits for something else, which ends when the host closes. */
  readonly stuckOn: (ids: Stream.Stream<ReadonlyArray<PluginId>>) => Effect.Effect<never, WouldDeadlock>
}
export const makeSettling = ({ lending, registry, revisions: { between, changes } }: {
  readonly registry: Registry
  readonly revisions: Pick<Revisions, "between" | "changes">
  /** Runs a wait without the place of the build that the calling fiber is part of, if it is. */
  readonly lending: <A, E>(wait: Effect.Effect<A, E>) => Effect.Effect<A, E>
}): Settling => {
  const movingOf = (these: ReadonlyArray<Registration>) => these.filter(isUnsettled(registry))
  const stuckOf = (moving: ReadonlyArray<Registration>, held: HashSet.HashSet<PluginId>, onStuck: "end" | "pass over") => {
    switch (onStuck) {
      case "end": return moving.find(isHeldUp(registry, held))
      case "pass over": return moving.every((r) => isHeldUp(registry, held)(r)) ? moving[0] : undefined
    }
  }
  const rest: Settling["rest"] = <A>(these: () => ReadonlyArray<Registration>, tell: Effect.Effect<A>, { onStuck = "end", timeout }: NonNullable<Parameters<Settling["rest"]>[2]> = {}) => lending(Effect.flatMap(heldHere, (held) => {
    const look = <B>(whileMoving: (moving: ReadonlyArray<PluginId>) => Effect.Effect<B>) => between((): Effect.Effect<Rest<A> | B, HostClosed> => {
      if (isClosing(registry)) return Effect.fail(new HostClosed())
      const moving = movingOf(these()), stuck = stuckOf(moving, held, onStuck)
      if (stuck) return Effect.map(tell, (told) => ({ waited: "deadlock", stuck: nameOf(stuck), told }))
      return moving.length > 0 ? whileMoving(moving.map(nameOf)) : Effect.map(tell, (told) => ({ waited: "settled", told }))
    })
    const ended = Effect.raceFirst(Effect.andThen(untilClosing(registry), Effect.fail(new HostClosed())),
      changes.pipe(Stream.mapEffect(() => look(() => Effect.undefined)), Stream.filter((x) => x !== undefined), Stream.runHead, Effect.map(Option.getOrThrow)))
    return timeout === undefined ? ended : Effect.timeoutOrElse(ended, { duration: timeout, orElse: () => look((moving) => Effect.map(tell, (told): Rest<A> => ({ waited: "timeout", moving, told }))) })
  }))
  return {
    rest,
    restOfFree: (these) => Effect.asVoid(rest(these, Effect.void, { onStuck: "pass over" })),
    stuckOn: (ids) => Effect.flatMap(heldHere, (held) => Stream.zipLatestWith(changes, ids, (_, now) => now).pipe(
      Stream.mapEffect((now) => between(() => Effect.sync(() => stuckOf(movingOf(standingOf(registry, now)), held, "end")))),
      Stream.filter((r) => r !== undefined), Stream.runHead, Effect.flatMap(Option.match({ onNone: () => Effect.never, onSome: (r) => Effect.fail(new WouldDeadlock(nameOf(r))) }))))
  }
}
