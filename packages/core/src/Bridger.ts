// How a host comes into existence (references/core behaviour 02).
import { Context, Effect, Layer, Option, type Duration, type Scope } from "effect"
import { defaultIdGenerator, IdGenerator } from "./IdGenerator.js"
import { isPositiveFinite } from "./internal/duration.js"

/** Identifiers, states and counts only; safe to log or send to a browser (BEH-BR-028). */
export interface HostSnapshot {
  readonly hostId: string
  /** Increases on every change to any field (BEH-BR-029). */
  readonly revision: number
  /** The services a plugin of the default realm can use now, sorted. */
  readonly availableServiceIds: ReadonlyArray<string>
}

/** The members of BEH-BR-013 arrive with the behaviours that specify them. */
export interface HostShape {
  readonly snapshot: () => Effect.Effect<HostSnapshot>
}

export class Host extends Context.Service<Host, HostShape>()("@bridger/core/Host") {}

/** The other options of BEH-BR-011 arrive with the behaviours they bound. */
export interface BridgerOptions<EBase = never> {
  /**
   * The application's own services, available to every plugin. A `Context` stays the caller's to release; a `Layer` is
   * built before any plugin starts and released after the last one stops.
   */
  readonly base?: Context.Context<never> | Layer.Layer<never, EBase>
  /** Concurrent builds; stops are not limited. Default 4. */
  readonly concurrency?: number | "unbounded"
  /** Per build. Default 60 seconds. */
  readonly buildTimeout?: Duration.Input
  /** Consecutive discarded stale build failures before a plugin is reported as flapping. Default 3. */
  readonly staleFailureLimit?: number
  /** How long a stop waits for leases. Default 30 seconds. */
  readonly drainTimeout?: Duration.Input | "forever"
  /** How long closing one activation may take. Default 30 seconds. */
  readonly closeTimeout?: Duration.Input | "forever"
}

const isCount = (value: unknown) => Number.isInteger(value) && (value as number) > 0
const DOMAINS: { readonly [K in Exclude<keyof BridgerOptions, "base">]-?: readonly [accepts: (value: unknown) => boolean, domain: string] } = {
  concurrency: [(v) => v === "unbounded" || isCount(v), `a positive integer or "unbounded"`],
  buildTimeout: [isPositiveFinite, "a positive finite duration"],
  staleFailureLimit: [isCount, "a positive integer"],
  drainTimeout: [(v) => v === "forever" || isPositiveFinite(v), `a positive finite duration or "forever"`],
  closeTimeout: [(v) => v === "forever" || isPositiveFinite(v), `a positive finite duration or "forever"`]
}

/** A misconfigured host is a programming error: it dies, and is never clamped to something nobody asked for. */
const checkOptions = (options: BridgerOptions<unknown>) => Effect.suspend(() => {
  for (const [name, [accepts, domain]] of Object.entries(DOMAINS)) {
    const value = options[name as keyof typeof DOMAINS]
    if (value !== undefined && !accepts(value)) return Effect.die(new Error(`BridgerOptions.${name} must be ${domain}`))
  }
  return Effect.void
})

/** The host lives as long as the scope. Fails only when a `Layer` base does. */
export const make = <EBase = never>(options: BridgerOptions<EBase> = {}): Effect.Effect<HostShape, EBase, Scope.Scope> => Effect.gen(function* () {
  yield* checkOptions(options)
  const base = options.base === undefined ? Context.empty() : Context.isContext(options.base) ? options.base : yield* Layer.build(options.base)
  const hostId = yield* Option.getOrElse(yield* Effect.serviceOption(IdGenerator), () => defaultIdGenerator).next
  const snapshot: HostSnapshot = { hostId, revision: 0, availableServiceIds: [...new Set([...base.mapUnsafe.keys(), Host.key])].sort() }
  return { snapshot: () => Effect.succeed(snapshot) }
})

/** The primary constructor: `make`, owned by the layer's scope. */
export const layer = <EBase = never>(options?: BridgerOptions<EBase>): Layer.Layer<Host, EBase> => Layer.effect(Host, make(options))
