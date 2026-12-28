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

export const closedContext = (caller: Context.Context<never>): Context.Context<never> =>
  Context.makeUnsafe(new Map([...caller.mapUnsafe].filter(([id]) => KEPT.test(id))))
