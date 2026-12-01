// `@bridger/effect-ui` (docs/EFFECT-UI-API.md): the Bridger side of an Effect UI app, in Effect only. A Layer that owns (or borrows) a host,
// the host's snapshots as a `Query.StreamService` that components list in `queries`, `use` for the bodies of an app's Commands, and pure
// selectors. Built on the framework-neutral client of adapter.ts, so the ten scenarios of kit appendix C hold for it.
import { Query } from "@effect/ui"
import { Context, Effect, Layer, Option, Schema, Stream } from "effect"
import * as AsyncResult from "effect/reactivity/AsyncResult"
import { makeClient, type Client, type PluginStateName } from "./adapter.js"
import { ActivationFailed } from "./errors.js"
import * as Host from "./host.js"
import type { HostSnapshot } from "./host.js"
import type { AnyPlugin } from "./plugin.js"

/** What a component reads of a snapshot: data only, never live services (EFFECT-UI-API §2). */
export const Snapshot = Schema.Struct({
  revision: Schema.Number,
  plugins: Schema.Array(Schema.Struct({ id: Schema.String, realm: Schema.String, state: Schema.String, missingServiceIds: Schema.optionalKey(Schema.Array(Schema.String)) })),
  availableServiceIds: Schema.Array(Schema.String)
})
export type Snapshot = typeof Snapshot.Type
const toSnapshot = (s: HostSnapshot): Snapshot => ({
  revision: s.revision, availableServiceIds: s.availableServiceIds,
  plugins: s.plugins.map((p) => ({ id: p.id, realm: p.realm, state: p.state, ...("missingServiceIds" in p ? { missingServiceIds: p.missingServiceIds } : {}) }))
})

export class BridgerHost extends Context.Service<BridgerHost, { readonly host: Pick<Host.Host, "changes" | "use">; readonly client: Client }>()("@bridger/effect-ui/Host") {}
const ACTOR = { id: "bridger-effect-ui", kind: "service" as const }

/** Owns a host for the Layer's scope: registers the plugins, awaits runnable transitions, fails the Layer on an initial activation failure. */
export const layer = (options: { readonly plugins?: ReadonlyArray<AnyPlugin>; readonly host?: Host.Options } = {}) => Layer.effect(BridgerHost, Effect.gen(function* () {
  const host = yield* Host.make({ ...options.host })
  const client = yield* makeClient(host)
  for (const p of options.plugins ?? []) yield* host.install(p, { context: { actor: ACTOR, reason: "resource start" } })
  yield* host.awaitIdle
  const failed = (yield* host.snapshot).plugins.flatMap((p) => p.state === "failed" ? [{ id: p.id, phase: p.failure.phase, message: p.failure.message }] : [])
  if (failed.length) return yield* Effect.fail(new ActivationFailed(failed[0]!))
  return { host, client }
}))

/** Observes and calls a host the application owns; never installs into it or shuts it down (EFFECT-UI-API §1). */
export const layerOver = (host: Pick<Host.Host, "changes" | "use">): Layer.Layer<BridgerHost> =>
  Layer.effect(BridgerHost, Effect.map(makeClient(host), (client) => ({ host, client })))

/**
 * The host's snapshots as a stream query: `Initial` until the first snapshot, then data-only snapshots, latest wins. Every component that
 * lists it in `queries` shares one open stream (one subscription per client, kit appendix C A10).
 */
export class HostSnapshots extends Query.StreamService<HostSnapshots>()("bridger/HostSnapshots", { success: Snapshot }) {
  static readonly layer = this.toLayer(Effect.map(Effect.service(BridgerHost), ({ client }) => () =>
    client.changes.pipe(Stream.filter(Option.isSome), Stream.map((o) => toSnapshot(o.value)))))
}

/** A call for a Command's body: a leased `host.use` (EFFECT-UI-API §3). The app's own `Command.Service` wraps it and maps the result to its message. */
export const use = <S, A, E>(key: Context.Key<any, S>, run: (service: S) => Effect.Effect<A, E>) =>
  Effect.flatMap(Effect.service(BridgerHost), ({ client }) => client.use(key, run))

type Observed = Option.Option<Snapshot> | AsyncResult.AsyncResult<Snapshot, never>
const latest = (s: Observed): Option.Option<Snapshot> => Option.isOption(s) ? s : AsyncResult.value(s)
/** `uninstalled` before the first snapshot and for an id the snapshot does not list. */
export const pluginState = (snapshot: Observed, id: string): PluginStateName =>
  Option.match(latest(snapshot), { onNone: () => "uninstalled" as const, onSome: (s) => (s.plugins.find((p) => p.id === id)?.state ?? "uninstalled") as PluginStateName })
/** A rendering hint, not a reservation. */
export const isAvailable = (snapshot: Observed, serviceId: string): boolean => Option.exists(latest(snapshot), (s) => s.availableServiceIds.includes(serviceId))

/** Everything a component needs: the host, the snapshot query and the query cache. */
export const provide = <E>(bridger: Layer.Layer<BridgerHost, E>) => HostSnapshots.layer.pipe(Layer.provideMerge(bridger), Layer.merge(Query.layer()))

export const BridgerEffectUi = { layer, layerOver, provide, HostSnapshots, use, Snapshot, Host: BridgerHost, pluginState, isAvailable } as const
export type { PluginStateName }
