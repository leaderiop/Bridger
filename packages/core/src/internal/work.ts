import { Context, Effect, Exit, Stream } from "effect"

/** Whether `A` is, may be, or lists work of its own, other than a value that can be run as well; `any` and `never` tell nothing. A Promise does run, but its failure ends the process. */
export type IsWork<A> = true extends HasWork<A> ? true : false
type IsOneWork<A> = 0 extends 1 & A ? false : A extends Error | Exit.Exit<unknown, unknown> ? false : A extends Work | PromiseLike<unknown> ? true : false
/** One level deep, as a type may be a list of itself. */
type HasWork<A> = 0 extends 1 & A ? false : A extends ReadonlyArray<infer X> ? IsOneWork<X> : IsOneWork<A>
/** Nothing, unless the work gives another one, such as with `Effect.sync(() => save)`: TypeScript lets that pass for one that gives nothing. */
export type Whole<A> = IsWork<A> extends true ? "it succeeds with an Effect, a Stream or a Promise that nobody waits for" : unknown
type SuccessesOf<X> = X extends Effect.Effect<infer A, unknown, unknown> ? A : X extends Stream.Stream<infer A, unknown, unknown> ? A : never
/** What a member gives: what it returns if it is a function, and else itself. */
export type Returned<M> = M extends (...args: never) => infer X ? X : M
/** Whether a member gives an `Effect` that whoever uses it has to run once more. One that returns nothing gives none, but TypeScript lets it return anything. */
export type Gives<M> = IsWork<SuccessesOf<Returned<Exclude<M, undefined>>>> extends true ? true : GivesInside<Exclude<M, undefined>>
type Work = Effect.Effect<unknown, unknown, unknown> | Stream.Stream<unknown, unknown, unknown>
/** The same of members that stand together under one name, one level deep. */
type GivesInside<M> = 0 extends 1 & M ? false : [M] extends [((...args: never) => unknown) | Work | ReadonlyArray<unknown>] ? false
  : [M] extends [object] ? true extends { [N in keyof M]: IsWork<SuccessesOf<Returned<M[N]>>> }[keyof M] ? true : false : false
/** Whether it does so where `S` does not. */
export type GivesWork<A, S> = Gives<A> extends true ? Gives<S> extends true ? false : true : false
/** The members of `A` that give work which nobody runs. */
export type Unrun<A, S> = { [N in keyof A & keyof S]: GivesWork<A[N], S[N]> extends true ? N : never }[keyof A & keyof S]
/** Which members do. A mapped type, so that it is the same for the same service, also while that is generic. It has to go over `keyof A` with `-?`: else the compiler takes what holds between the services for what holds between these. */
type WorkIn<A> = { readonly [N in keyof A]-?: Gives<A[N]> extends true ? "work" : never }
/** Nothing, unless a member of `A` gives an `Effect` where that of `S` gives none: TypeScript lets that pass for one that gives nothing. */
export type Runs<A, S> = [WorkIn<Pick<A, keyof A & keyof S>>] extends [WorkIn<Pick<S, keyof A & keyof S>>] ? unknown : `${Unrun<A, S> & string} succeeds with an Effect, a Stream or a Promise that nobody waits for`
/** Nothing, unless `A` has a member that `S` does not: a copy of a service with one more changes nothing about it, so its name is most likely misspelt. */
export type NoOther<A, S> = [Exclude<keyof A, keyof S>] extends [never] ? unknown : `${Exclude<keyof A, keyof S> & string} is no member of the service: it would change nothing`
/** The same of a value. A key, an error and an `Exit` can be run as well, but whoever answers with one means the value. */
export const isWork = (value: unknown): boolean => Effect.isEffect(value) && !Exit.isExit(value) && !(value instanceof Error) && !Context.isKey(value)
/** For whoever hands something out for one callback: that answers with the thing itself, which is then used without a lease. */
export const toldIfKept = (what: string, lent: ReadonlyArray<unknown>) => (answer: unknown): Effect.Effect<void> => (typeof answer === "object" || typeof answer === "function") && lent.includes(answer)
  ? Effect.logWarning(`Bridger: ${what} succeeds with what it was lent: whoever gets that uses it without holding its plugin, which may stop meanwhile`) : Effect.void
