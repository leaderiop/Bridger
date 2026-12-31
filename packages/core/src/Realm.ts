// Which provider a service means, by where it is asked for (references/core behaviour 17).
import { Effect } from "effect"
import type { Arrangement } from "./Arrangement.js"
import type { ConfigSource } from "./ConfigSource.js"
import { RealmRetiring, UnknownRealm } from "./Errors.js"
import type { Interceptions, MandatoryInterceptions } from "./Interception.js"
import type { Keys } from "./Plugin.js"
import { only } from "./internal/only.js"
import type { Names } from "./internal/options.js"
import { DEFAULT, type PluginId } from "./Snapshot.js"

export const HOST_SERVICE = "@bridger/core/Host"

/**
 * A realm changes which provider a service means, and nothing else: its plugins share the process, the host and the event bus
 * with all others and can reach what those can. An event is for one realm only if its key says so (`EventOptions`). To keep the data of tenants
 * apart is the services' own work.
 */
export interface RealmOptions {
  /** The services that only plugins of this realm provide to it, and to nobody else. Any other is that of the "default" realm. */
  readonly isolate: Keys
  /**
   * Of a plugin in this realm that provides a service which `isolate` does not list. "refuse", the default: it cannot be
   * installed, so that a service forgotten in `isolate` does not reach every realm. "allow": it provides it to the "default" realm.
   */
  readonly provideNonIsolated?: "allow" | "refuse"
  /** For every plugin of this realm, in this order, after those of the host and before those that came with its installation. */
  readonly interceptions?: Interceptions
  /** For whoever gets a service on this realm, around all that came with an installation. */
  readonly mandatoryInterceptions?: MandatoryInterceptions
  /**
   * Where the plugins of this realm get their configuration, in place of the host's source, which is not asked then. With a provider
   * for all tenants it is `ConfigProvider.nested(provider, "acme")`, made once and kept: `realms.open` takes another object for another source, and fails the second time.
   * A function that is the host's source is told the realm, so that no realm needs one. Default: the host's source.
   */
  readonly config?: ConfigSource
  /**
   * What whoever asks a registry for this realm sees of its entries, after the `arrange` of the host: such as a shared page that this tenant does not get. Asked when somebody
   * looks, and not when an entry is added. One that throws is a defect of whoever looks.
   */
  readonly arrange?: ReadonlyArray<Arrangement>
}
export const REALM: Names<RealmOptions> = { isolate: true, provideNonIsolated: true, interceptions: true, mandatoryInterceptions: true, config: true, arrange: true }
/** Fixed when it is defined, but for its state. */
export interface Realm {
  readonly id: string
  /** "retiring" from the moment that `retire` begins to take it apart: nothing new comes in, and it never opens again. `Realms` alone changes it. One that is gone is in no registry, so ask the functions below and not this field. */
  state: "open" | "retiring"
  readonly isolated: ReadonlySet<string>
  readonly provideNonIsolated: "allow" | "refuse"
  readonly interceptions: Interceptions
  readonly mandatoryInterceptions: MandatoryInterceptions
  /** Absent: that of the host. */
  readonly config?: ConfigSource
  readonly arrange: ReadonlyArray<Arrangement>
}
/** Read at once, so that it stays what it was whatever becomes of the caller's object. */
export const realmOf = (id: string, { arrange = [], config, interceptions = [], isolate, mandatoryInterceptions = [], provideNonIsolated = "refuse" }: RealmOptions): Realm => ({ id, state: "open", isolated: new Set(isolate.map(({ key }) => key)), provideNonIsolated, interceptions: [...interceptions], mandatoryInterceptions: [...mandatoryInterceptions], arrange: [...arrange], ...only("config", config) })
const isAlike = (a: ReadonlyArray<unknown>, b: ReadonlyArray<unknown>) => a.length === b.length && a.every((x, i) => x === b[i])
/** The options of which `b` says something else than `a`. A function is the same only if it is the same object. */
export const differingIn = (a: Realm, b: Realm): ReadonlyArray<string> => {
  const alike: { readonly [K in keyof RealmOptions]-?: boolean } = {
    isolate: a.isolated.size === b.isolated.size && [...a.isolated].every((serviceId) => b.isolated.has(serviceId)), provideNonIsolated: a.provideNonIsolated === b.provideNonIsolated,
    interceptions: isAlike(a.interceptions, b.interceptions), mandatoryInterceptions: isAlike(a.mandatoryInterceptions, b.mandatoryInterceptions), config: a.config === b.config, arrange: isAlike(a.arrange, b.arrange)
  }
  return Object.entries(alike).flatMap(([name, isSame]) => isSame ? [] : [name])
}
/** The one that every host has. All that its plugins provide is for every realm. */
export const defaultRealm = realmOf(DEFAULT, { isolate: [], provideNonIsolated: "allow" })

// ---- how one stands
/** Those that are there, by name. */
interface Defined { readonly realms: ReadonlyMap<string, Realm> }
/** The one that has the name now. */
export const realmNamed = ({ realms }: Defined, id: string): Effect.Effect<Realm, UnknownRealm> => Effect.suspend(() => {
  const realm = realms.get(id)
  return realm ? Effect.succeed(realm) : Effect.fail(new UnknownRealm({ id }))
})
/** Whether it is there, open or not: once it is retired, its name may be that of another. */
export const isDefined = ({ realms }: Defined, realm: Realm): boolean => realms.get(realm.id) === realm
/** Whether it still takes something new, and will be there for it. */
export const isOpen = (realm: Realm): boolean => {
  switch (realm.state) {
    case "open": return true
    // One that is gone was retired, and stays like that.
    case "retiring": return false
  }
}
/** The realm, as long as it is defined. */
export const standing = (registry: Defined, realm: Realm): Effect.Effect<Realm, UnknownRealm> =>
  Effect.suspend(() => isDefined(registry, realm) ? Effect.succeed(realm) : Effect.fail(new UnknownRealm({ id: realm.id })))
/** A realm that is there, for whoever brings something into it. */
export const whenOpen = (realm: Realm): Effect.Effect<Realm, RealmRetiring> => isOpen(realm) ? Effect.succeed(realm) : Effect.fail(new RealmRetiring({ id: realm.id }))
/** Both: it is there, and takes something new. */
export const admitting = (registry: Defined, realm: Realm): Effect.Effect<Realm, UnknownRealm | RealmRetiring> => Effect.flatMap(standing(registry, realm), whenOpen)

/** The realm whose provider the service means for a plugin of `realm`, and for which such a plugin provides it. */
export const scopeOf = ({ id, isolated }: Realm, serviceId: string): string => isolated.has(serviceId) ? id : DEFAULT
/** Whether the service means one and the same provider in both. */
export const sharesSlot = (a: Realm, b: Realm, serviceId: string): boolean => scopeOf(a, serviceId) === scopeOf(b, serviceId)

/** A plugin's name as one string. No separator would do: neither part has a grammar that keeps it out (BEH-BR-147). */
export const keyOf = ({ id, realm }: PluginId): string => JSON.stringify([realm, id])
/** Whether what concerns the realm `concerned`, or every realm when that is undefined, is for a plugin of the realm `own`. */
export const hears = (own: string, concerned: string | undefined): boolean => concerned === undefined || own === concerned || own === DEFAULT
