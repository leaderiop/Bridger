// How a wait for plugins to come to rest ends (references/core behaviours 03, 04, 07 and 18; ADR-BR-016). `Observation` says what still changes by itself, and what the caller holds up; each caller says for which plugins it waits.
import { Effect, Option, Stream, type Duration } from "effect"
import { HostClosed, WouldDeadlock } from "./Errors.js"
import { isUnsettled, standingOf } from "./Observation.js"
import type { Named } from "./Reference.js"
import { callerIn, type Caller, type Wait } from "./Reentrancy.js"
import { isBusy, nameOf, type Registration } from "./Registration.js"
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
/** A plugin that somebody waits for, and for what: a cleanup that runs again keeps an operation waiting, and yet the plugin is at rest. */
export interface Awaited { readonly plugin: Named; readonly wait: Extract<Wait, "stop" | "rest"> }
/** Every wait ends when the host closes, also of a host that is too broken to tell anything more. A build that waits lends its place meanwhile. */
export interface Settling {
  /**
   * Until none of `these` changes by itself any more, or cannot before the caller has ended. Both are asked again after each change; `tell` only at the end.
   * `onStuck` is for one that waits for the caller. "end", the default: the wait ends at once. "pass over": it ends when all that still move wait for the caller, so that it can be told what became of the others.
   */
  readonly rest: <A>(these: () => ReadonlyArray<Registration>, tell: Effect.Effect<A>, options?: { readonly timeout?: Duration.Input | undefined; readonly onStuck?: "end" | "pass over" }) => Effect.Effect<Rest<A>, HostClosed>
  /** The same for those of them that can come to rest during the call: it passes over one that waits for the caller, and still waits for the others. */
  readonly restOfFree: (these: () => ReadonlyArray<Registration>) => Effect.Effect<void, HostClosed>
  /** Fails once one of these waits, of somebody else, is for the caller. Else it does not end: whoever asks also waits for something else, which ends when the host closes. */
  readonly stuckOn: (awaited: Stream.Stream<ReadonlyArray<Awaited>>) => Effect.Effect<never, WouldDeadlock>
}
export const makeSettling = ({ lending, registry, revisions: { between, changes } }: {
  readonly registry: Registry
  readonly revisions: Pick<Revisions, "between" | "changes">
  /** Runs a wait without the place of the build that the calling fiber is part of, if it is. */
  readonly lending: <A, E>(wait: Effect.Effect<A, E>) => Effect.Effect<A, E>
}): Settling => {
  const movingOf = (these: ReadonlyArray<Registration>) => these.filter(isUnsettled(registry))
  const stuckOf = (moving: ReadonlyArray<Registration>, caller: Caller, onStuck: "end" | "pass over") => {
    switch (onStuck) {
      case "end": return moving.find(caller.holdsUp("rest"))
      case "pass over": return moving.every(caller.holdsUp("rest")) ? moving[0] : undefined
    }
  }
  /** Those that keep the wait from ending now. */
  const inTheWayOf = ({ plugin, wait }: Awaited): ReadonlyArray<Registration> => {
    switch (wait) {
      case "stop": { const r = plugin.find(); return r && isBusy(r.status) ? [r] : [] }
      case "rest": return movingOf(standingOf(registry, [plugin]))
    }
  }
  const rest: Settling["rest"] = <A>(these: () => ReadonlyArray<Registration>, tell: Effect.Effect<A>, { onStuck = "end", timeout }: NonNullable<Parameters<Settling["rest"]>[2]> = {}) => lending(Effect.flatMap(callerIn(registry), (caller) => {
    const look = <B>(whileMoving: (moving: ReadonlyArray<PluginId>) => Effect.Effect<B>) => between((): Effect.Effect<Rest<A> | B, HostClosed> => {
      if (isClosing(registry)) return Effect.fail(new HostClosed())
      const moving = movingOf(these()), stuck = stuckOf(moving, caller, onStuck)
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
    stuckOn: (awaited) => Effect.flatMap(callerIn(registry), (caller) => Stream.zipLatestWith(changes, awaited, (_, now) => now).pipe(
      Stream.mapEffect((now) => between(() => Effect.sync(() => now.flatMap((x) => inTheWayOf(x).filter(caller.holdsUp(x.wait)))[0]))),
      Stream.filter((r) => r !== undefined), Stream.runHead, Effect.flatMap(Option.match({ onNone: () => Effect.never, onSome: (r) => Effect.fail(new WouldDeadlock(nameOf(r))) }))))
  }
}
