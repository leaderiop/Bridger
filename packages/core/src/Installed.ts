// The installed plugins, by name and by the services that they provide (references/core behaviours 05 and 17).
import type { Installable } from "./Plugin.js"
import { keyOf, scopeOf, type Realm } from "./Realm.js"
import { define, nameOf, type Registration } from "./Registration.js"
import type { Locked } from "./Revisions.js"

export interface Installed extends ReadonlyMap<string, Registration> {
  /** Those whose definition provides the service to `realm`, running or not. The others need not be looked through: a host may have thousands. */
  readonly providing: (realm: Realm, serviceId: string) => Iterable<Registration>
}

/** In registration order, by `keyOf`. */
export class Plugins extends Map<string, Registration> implements Installed {
  /** By service, and then by the realm that it is provided to. */
  readonly #providers = new Map<string, Map<string, Set<Registration>>>()

  static of(those: Iterable<Registration>): Plugins {
    const plugins = new Plugins()
    for (const r of those) plugins.set(keyOf(nameOf(r)), r)
    return plugins
  }
  providing(realm: Realm, serviceId: string): Iterable<Registration> { return this.#providers.get(serviceId)?.get(scopeOf(realm, serviceId)) ?? [] }
  override set(name: string, r: Registration): this {
    this.#unlist(this.get(name))
    this.#list(r)
    return super.set(name, r)
  }
  override delete(name: string): boolean {
    this.#unlist(this.get(name))
    return super.delete(name)
  }
  /** The one way to give an installed plugin another definition. */
  redefine(lock: Locked, r: Registration, def: Installable): void {
    this.#unlist(r)
    define(lock, r, def)
    this.#list(r)
  }
  #list(r: Registration) {
    for (const { key } of r.def.provides) {
      const scopes = this.#providers.get(key) ?? new Map<string, Set<Registration>>(), scope = scopeOf(r.realm, key)
      this.#providers.set(key, scopes.set(scope, (scopes.get(scope) ?? new Set()).add(r)))
    }
  }
  #unlist(r: Registration | undefined) {
    if (!r) return
    for (const { key } of r.def.provides) {
      const scopes = this.#providers.get(key), scope = scopeOf(r.realm, key), those = scopes?.get(scope)
      those?.delete(r)
      if (those?.size === 0) scopes?.delete(scope)
      if (scopes?.size === 0) this.#providers.delete(key)
    }
  }
}
