import { Context, Effect } from "effect"

declare const crypto: { readonly randomUUID: () => string }

/**
 * The source of every identifier core creates (BEH-BR-210). Optional: a host without one uses `crypto.randomUUID`.
 *
 * `next` must return a non-empty string that no host writing to the same store has received: unique by construction, or
 * random with at least 122 bits from a secure source. The default meets this by the random bound. Core never checks for
 * repeats. A generator whose values may contain "/" cannot supply realm segments.
 */
export class IdGenerator extends Context.Service<IdGenerator, { readonly next: Effect.Effect<string> }>()("@bridger/core/IdGenerator") {}

export const defaultIdGenerator: IdGenerator["Service"] = { next: Effect.sync(() => crypto.randomUUID()) }
