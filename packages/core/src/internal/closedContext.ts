import { Context } from "effect"

/**
 * Of the fiber context a plugin's code would inherit from whoever caused its build, only Effect's References survive
 * (BEH-BR-036), and the current span, under which its own spans belong. Without this, a service of the caller's own
 * environment would be reachable without being declared.
 * What `effect/http`, `effect/crypto` and others keep in References of their own, such as `Fetch`, is an ability and not a
 * setting of the runtime: a plugin that needs one requires it.
 * shortcut: a context does not say which entries are References, so they are listed by id; `references.test.ts` fails when Effect has another.
 */
const KEPT = /^effect\/(Clock|ConfigProvider|Console|ErrorReporter\/.*|Logger\/.*|Metric\/.*|Random|References\/.*|Scheduler(\/.*)?|Supervisor|Tracer|Tracer\/(ParentSpan|CurrentTraceLevel|DisablePropagation|MinimumTraceLevel))$/

/** How deep the fiber is in calls, dispatches and rounds of proposals. A port that calls back into one of them would else go round without an end. */
const DEPTHS = /^@bridger\/core\/(Inside|CurrentDispatchChain|Collecting)$/

const only = (context: Context.Context<never>, isKept: (id: string) => boolean): Context.Context<never> => Context.makeUnsafe(new Map([...context.mapUnsafe].filter(([id]) => isKept(id))))
export const closedContext = (caller: Context.Context<never>): Context.Context<never> => only(caller, (id) => KEPT.test(id))
/** The same for code of the application's own, which has its services from where that `given` it to the host, and not from whoever caused it to run. */
export const applicationContext = (caller: Context.Context<never>, given: Context.Context<never>): Context.Context<never> => {
  const isCallers = (id: string) => KEPT.test(id) || DEPTHS.test(id)
  return Context.merge(only(given, (id) => !isCallers(id)), only(caller, isCallers))
}
