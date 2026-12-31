import { Context, Effect, Exit, Option, Result, Stream } from "effect"

/** Whether `A` is, may be, or lists work of its own, other than a value that can be run as well; `any` and `never` tell nothing. A Promise does run, but its failure ends the process. */
export type IsWork<A> = true extends HasWork<A> ? true : false
type IsOneWork<A> = 0 extends 1 & A ? false : A extends Error | Exit.Exit<unknown, unknown> ? false : A extends Work | PromiseLike<unknown> ? true : false
/** One level deep, as a type may be a list of itself. */
type HasWork<A> = 0 extends 1 & A ? false : A extends ReadonlyArray<infer X> ? IsOneWork<X> : IsOneWork<A>
/**
 * `S`, member by member. Beside a generic `S` it tells the compiler the parameters of a method that a call makes, such as `Effect.fn("send")(function* (to) …)`:
 * from `S` alone it would take them for `any`, as it looks into such a call before it knows what `S` is.
 */
export type ByMember<S> = { readonly [N in keyof S]: S[N] }
/** Nothing, unless the work gives another one, such as with `Effect.sync(() => save)`: TypeScript lets that pass for one that gives nothing. */
export type Whole<A> = IsWork<A> extends true ? "it succeeds with an Effect, a Stream or a Promise that nobody waits for" : unknown
type SuccessesOf<X> = X extends Effect.Effect<infer A, unknown, unknown> ? A : X extends Stream.Stream<infer A, unknown, unknown> ? A : never
/** What a member gives: what it returns if it is a function, and else itself. */
export type Returned<M> = M extends (...args: never) => infer X ? X : M
/** Whether a member gives an `Effect` that whoever uses it has to run once more. One that returns nothing gives none, but TypeScript lets it return anything. */
type Gives<M> = IsWork<SuccessesOf<Returned<Exclude<M, undefined>>>> extends true ? true : GivesInside<Exclude<M, undefined>>
type Work = Effect.Effect<unknown, unknown, unknown> | Stream.Stream<unknown, unknown, unknown>
/** The same of members that stand together under one name, one level deep. */
type GivesInside<M> = 0 extends 1 & M ? false : [M] extends [((...args: never) => unknown) | Work | ReadonlyArray<unknown>] ? false
  : [M] extends [object] ? true extends { [N in keyof M]: IsWork<SuccessesOf<Returned<M[N]>>> }[keyof M] ? true : false : false
/** Whether a call returns nothing, so that nobody looks at what it gives. TypeScript lets a function that returns anything pass for such a one. */
type IsMute<M> = 0 extends 1 & Returned<M> ? false : [Returned<M>] extends [never] ? false : [M] extends [(...args: never) => unknown] ? [Returned<M>] extends [void] ? true : false : false
/** Whether `S` returns nothing and `A` gives work, which then nobody runs; also in a group of members. */
type IsUnheard<A, S> = IsMute<S> extends true ? IsWork<Returned<A>> : false
type IsUnheardInside<A, S> = [S] extends [(...args: never) => unknown] ? false : [A] extends [object] ? true extends { [N in keyof A & keyof S]: IsUnheard<Exclude<A[N], undefined>, Exclude<S[N], undefined>> }[keyof A & keyof S] ? true : false : false
/** Whether it gives work where `S` does not. */
export type GivesWork<A, S> = Gives<A> extends true ? Gives<S> extends true ? false : true
  : IsUnheard<Exclude<A, undefined>, Exclude<S, undefined>> extends true ? true : IsUnheardInside<Exclude<A, undefined>, Exclude<S, undefined>>
/** The members of `A` that give work which nobody runs. */
export type Unrun<A, S> = { [N in keyof A & keyof S]: GivesWork<A[N], S[N]> extends true ? N : never }[keyof A & keyof S]
/** Which members of `A` do, against those of `S`. A mapped type, so that it is the same for the same service, also while that is generic. It has to go over `keyof A` with `-?`: else the compiler takes what holds between the services for what holds between these. */
type WorkIn<A, S> = { readonly [N in keyof A]-?: N extends keyof S ? GivesWork<A[N], S[N]> extends true ? "work" : never : never }
/** Nothing, unless a member of `A` gives an `Effect` where that of `S` gives none: TypeScript lets that pass for one that gives nothing. */
export type Runs<A, S> = [WorkIn<Pick<A, keyof A & keyof S>, Pick<S, keyof A & keyof S>>] extends [WorkIn<Pick<S, keyof A & keyof S>, Pick<S, keyof A & keyof S>>] ? unknown : `${Unrun<A, S> & string} succeeds with an Effect, a Stream or a Promise that nobody waits for`
/** Nothing, unless `A` has a member that `S` does not: a copy of a service with one more changes nothing about it, so its name is most likely misspelt. */
export type NoOther<A, S> = [Exclude<keyof A, keyof S>] extends [never] ? unknown : `${Exclude<keyof A, keyof S> & string} is no member of the service: it would change nothing`
/** The same of a value. A key, an error and an `Exit` can be run as well, but whoever answers with one means the value. */
const isWork = (value: unknown): boolean => Effect.isEffect(value) && !Exit.isExit(value) && !(value instanceof Error) && !Context.isKey(value)
/** What kind of work a value is, or lists; nothing for any other value. */
const workIn = (value: unknown): "an Effect" | "a Stream" | "a list with an Effect" | "an Option with an Effect" | "a Result with an Effect" | undefined => {
  if (Option.isOption(value)) return Option.isSome(value) && isWork(value.value) ? "an Option with an Effect" : undefined
  if (Result.isResult(value)) return Result.isSuccess(value) && isWork(value.success) ? "a Result with an Effect" : undefined
  if (isWork(value)) return "an Effect"
  if (Stream.isStream(value)) return "a Stream"
  return Array.isArray(value) && value.some(isWork) ? "a list with an Effect" : undefined
}
/**
 * The answer of a callback, unless that is work which nobody has run: a mistake that would pass for work done if it was only logged.
 * The types cannot refuse it without refusing the wrappers that others write around `use`.
 */
export const isRun = (what: string) => <A>(answer: A): Effect.Effect<A> => {
  const work = workIn(answer)
  return work === undefined ? Effect.succeed(answer) : Effect.die(new Error(`Bridger: ${what} succeeds with ${work} that nobody has run, and what it uses may be gone by the time that somebody does: return it from the callback itself, as with \`Effect.flatMap\` for \`Effect.map\`, or \`Effect.all\` for a list`))
}
/** For whoever hands something out for one callback: that answers with the thing itself, which is then used without a lease. */
export const toldIfKept = (what: string, lent: ReadonlyArray<unknown>) => (answer: unknown): Effect.Effect<void> => (typeof answer === "object" || typeof answer === "function") && lent.includes(answer)
  ? Effect.logWarning(`Bridger: ${what} succeeds with what it was lent: whoever gets that uses it without holding its plugin, which may stop meanwhile`) : Effect.void
