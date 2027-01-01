import { Context, References, Tracer } from "effect"

/**
 * Of the fiber context a plugin's code would inherit from whoever caused its build, only Effect's References survive
 * (BEH-BR-036), and the current span, under which its own spans belong. Without this, a service of the caller's own
 * environment would be reachable without being declared.
 * What `effect/http`, `effect/crypto` and others keep in References of their own, such as `Fetch`, is an ability and not a
 * setting of the runtime: a plugin that needs one requires it.
 * shortcut: a context does not say which entries are References, so they are listed by id; `references.test.ts` fails when Effect has another.
 */
const KEPT = /^effect\/(Clock|ConfigProvider|Console|ErrorReporter\/.*|Logger\/.*|Metric\/.*|Random|References\/.*|Scheduler(\/.*)?|Supervisor|Tracer|Tracer\/(ParentSpan|CurrentTraceLevel|DisablePropagation|MinimumTraceLevel))$/

const only = (context: Context.Context<never>, isKept: (id: string) => boolean): Context.Context<never> => Context.makeUnsafe(new Map([...context.mapUnsafe].filter(([id]) => isKept(id))))
export const closedContext = (caller: Context.Context<never>): Context.Context<never> => only(caller, (id) => KEPT.test(id))
/** The same for work that may outlive its cause. It knows that by its ids alone: each span, and each stack frame, holds the one above it, so work that leads to its own next round would keep all the rounds before. */
export const detachedContext = (caller: Context.Context<never>): Context.Context<never> => {
  const closed = Context.add(closedContext(caller), References.CurrentStackFrame, undefined), cause = Context.getOrUndefined(closed, Tracer.ParentSpan)
  return cause?._tag === "Span" ? Context.add(closed, Tracer.ParentSpan, Tracer.externalSpan(cause)) : closed
}
/** The same for code of the application's own, which has its services from where that `given` it to the host, and not from whoever caused it to run. */
export const applicationContext = (caller: Context.Context<never>, given: Context.Context<never>): Context.Context<never> =>
  Context.merge(only(given, (id) => !KEPT.test(id)), closedContext(caller))
