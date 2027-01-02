// Which installation a reference to a plugin means, and who may reach it (references/core behaviours 03, 17 and 33; BEH-BR-024, 147 and 335). A call takes a reference once, and asks what it means again after each wait.
import { Effect } from "effect"
import type { UnknownRealm } from "./Errors.js"
import type { HostLink } from "./HostLink.js"
import { CalledIn } from "./internal/calledIn.js"
import { isDefined, standing, type Realm } from "./Realm.js"
import { nameOf, type Registration } from "./Registration.js"
import { find, isInstalled, type Registry } from "./Resolver.js"
import type { PluginId, PluginRef } from "./Snapshot.js"

/** What a call means by a reference. */
export interface Named {
  /** For whoever is told of it. */
  readonly id: PluginId
  /** What it stands for now. Nothing once that has gone, whatever has its name by then. */
  readonly find: () => Registration | undefined
}

/** On a handle, and on a copy of one: what it stands for, and in which host. A symbol, as it is for the host alone. */
const INSTALLATION = Symbol("@bridger/core/installation")
export interface Bound { readonly [INSTALLATION]: { readonly host: HostLink; readonly find: Named["find"] } }
const isBound = (ref: object): ref is Bound => INSTALLATION in ref

/** The name alone: a plugin given by its id is one of `realm`. */
export const nameIn = (realm: string, ref: PluginRef): PluginId => typeof ref === "string" ? { id: ref, realm } : { id: ref.id, realm: ref.realm ?? realm }
/** Only as long as it is in this very realm: another one may have the name by now, with plugins of the same names. */
const within = (realm: Realm, { find, id }: Named): Named => ({ id, find: () => { const r = find(); return r?.realm === realm ? r : undefined } })
/** Whatever has the id in this very realm, each time that somebody looks. */
export const namedIn = (registry: Pick<Registry, "plugins">, realm: Realm, id: string): Named => {
  const name = { id, realm: realm.id }
  return within(realm, { id: name, find: () => find(registry, name) })
}
/** The same of what `r` is or was: also what has followed it under its name in that realm. */
export const namedLike = (registry: Pick<Registry, "plugins">, { def: { id }, realm }: Registration): Named => namedIn(registry, realm, id)

/** A realm as whoever has its handle, or the host in it, means it. `E` is how a call fails once that is retired. */
export interface Standpoint<E> {
  readonly id: string
  /** Runs what uses a service taken from here. On the handle of a realm that is about this realm, whoever acts; the host names none. */
  readonly about: <A, E, R>(work: Effect.Effect<A, E, R>) => Effect.Effect<A, E, R>
  /** To be asked at each step of a call. */
  readonly realm: Effect.Effect<Realm, E>
  /** It was retired in the middle of a call. */
  readonly gone: (error: UnknownRealm) => Effect.Effect<never, E>
  /** The plugin of that id in this realm. It takes any id, also of a definition that nobody has checked. */
  readonly named: (id: string) => Named
  /** What the reference means here. Throws for a plugin that must not be reached from here: one of another host, and for the handle of a realm one of another realm. */
  readonly meant: (ref: PluginRef) => Named
  /** Whether what a snapshot says of that plugin concerns this realm. */
  readonly covers: (plugin: PluginId) => boolean
}
export interface References {
  /** This installation, and never a later one of its name. */
  readonly of: (r: Registration) => Named
  /** What a handle has to carry, so that it means the same wherever it is given. */
  readonly mark: (named: Named) => Bound
  /** For the handle of a realm, which reaches no other. */
  readonly fromRealm: (realm: Realm) => Standpoint<UnknownRealm>
  /** For the host as code of that realm has it, which reaches every realm. The realm is there for as long as such code runs. */
  readonly fromHost: (realm: Realm) => Standpoint<never>
}

export const makeReferences = ({ link, ...registry }: Pick<Registry, "plugins" | "realms"> & { readonly link: HostLink }): References => {
  const from = <E>(realm: Realm, reaches: "itself" | "any realm", gone: Standpoint<E>["gone"]): Standpoint<E> => ({
    id: realm.id, gone,
    realm: Effect.catch(standing(registry, realm), gone),
    named: (id) => namedIn(registry, realm, id),
    meant: (ref) => {
      const id = nameIn(realm.id, ref), bound = typeof ref === "object" && isBound(ref) ? ref[INSTALLATION] : undefined
      // What this host did to it would leave the other one with a plugin that it no longer controls.
      if (bound && bound.host !== link) throw new Error(`host ${link.hostId} was given the handle of plugin ${id.id} of host ${bound.host.hostId}`)
      if (reaches === "itself" && id.realm !== realm.id) throw new Error(`the handle of realm ${realm.id} was given plugin ${id.id} of realm ${id.realm}`)
      const named: Named = { id, find: bound?.find ?? (() => find(registry, id)) }
      return id.realm === realm.id ? within(realm, named) : named
    },
    about: (work) => reaches === "itself" ? Effect.provideService(work, CalledIn, realm.id) : work,
    covers: (plugin) => plugin.realm === realm.id && isDefined(registry, realm)
  })
  return {
    of: (r) => ({ id: nameOf(r), find: () => isInstalled(registry, r) ? r : undefined }),
    mark: ({ find }) => ({ [INSTALLATION]: { host: link, find } }),
    fromRealm: (realm) => from(realm, "itself", Effect.fail),
    fromHost: (realm) => from(realm, "any realm", Effect.die)
  }
}
