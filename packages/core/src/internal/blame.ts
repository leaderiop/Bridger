// Whose defect it is: that of the innermost whose work it leaves (references/core BEH-BR-142 and 168).
import { Cause, Context, Effect, Option, Predicate, Stream } from "effect"

/** Values, of which an object is kept no longer than anybody else keeps it: a stream may run, and catch what goes wrong, for days. */
class Defects {
  readonly #objects = new WeakSet<object>()
  readonly #others = new Set<unknown>()
  add(defect: unknown): void { if (Predicate.isObjectKeyword(defect)) this.#objects.add(defect); else this.#others.add(defect) }
  has(defect: unknown): boolean { return Predicate.isObjectKeyword(defect) ? this.#objects.has(defect) : this.#others.has(defect) }
}
/** One run of somebody's code. What it dies with is its own, unless it is one of these. */
export interface Work {
  /** Those that somebody inside it was told of. */
  readonly told: Defects
  /** Those of whoever asked for it, such as what comes out of its `next`: nobody was told of them yet. */
  readonly passedOn: Defects
}
/** The innermost work that the fiber is in. It lasts for one call, so that a defect which comes again in the next one is told again. */
export const CurrentWork = Context.Reference<Option.Option<Work>>("@bridger/core/CurrentWork", { defaultValue: Option.none })

type Tell = (own: Cause.Cause<never>) => Effect.Effect<void>
/** For `onError` of an effect or a stream that the work runs and that is not its own. */
export type PassedOn = (cause: Cause.Cause<unknown>) => Effect.Effect<void>

const defectsOf = (cause: Cause.Cause<unknown>) => cause.reasons.filter(Cause.isDieReason)
const begins = (around: Option.Option<Work>, tell: Tell) => {
  const here: Work = { told: new Defects(), passedOn: new Defects() }
  const isOwn = ({ defect }: Cause.Die) => !here.told.has(defect) && !here.passedOn.has(defect)
  const passedOn: PassedOn = (cause) => Effect.sync(() => { for (const { defect } of defectsOf(cause)) here.passedOn.add(defect) })
  const leaves = (cause: Cause.Cause<unknown>) => Effect.suspend(() => {
    const defects = defectsOf(cause), own = defects.filter(isOwn)
    for (const { defect } of own) here.told.add(defect)
    if (Option.isSome(around)) for (const { defect } of defects) if (here.told.has(defect)) around.value.told.add(defect)
    return own.length === 0 ? Effect.void : tell(Cause.fromReasons(own))
  })
  return { inside: Option.some(here), passedOn, leaves }
}
/**
 * Runs `work` as that of whoever `tell` knows: it is told once of the defects that are its own, also of one that the work ends with after an interruption, when nobody may wait for it any more
 * (`tapCause` would not run then). They go on to the caller all the same.
 */
export const asWorkOf = (tell: Tell) => <A, E, R>(work: (passedOn: PassedOn) => Effect.Effect<A, E, R>): Effect.Effect<A, E, R> => Effect.flatMap(CurrentWork, (around) => {
  const { inside, leaves, passedOn } = begins(around, tell)
  return Effect.onError(Effect.provideService(Effect.suspend(() => work(passedOn)), CurrentWork, inside), leaves)
})
/** The same of a stream, each time that it is run. */
export const streamAsWorkOf = (tell: Tell) => <A, E, R>(work: (passedOn: PassedOn) => Stream.Stream<A, E, R>): Stream.Stream<A, E, R> => Stream.unwrap(Effect.map(CurrentWork, (around) => {
  const { inside, leaves, passedOn } = begins(around, tell)
  return Stream.onError(Stream.provideService(Stream.suspend(() => work(passedOn)), CurrentWork, inside), leaves)
}))
/** Dies with what is nobody's mistake, such as that a plugin had to go: whoever it passes is not told of it. */
export const nobodys = (defect: unknown): Effect.Effect<never> => asWorkOf(() => Effect.void)(() => Effect.die(defect))
