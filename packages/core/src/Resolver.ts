// Who provides what, who goes with whom, and who may be installed (references/core behaviours 03, 05, 06, 14 and 17). Reads the registry; changes nothing.
import { Deferred, Effect, HashSet, type Context } from "effect"
import type { Origin } from "./Attribution.js"
import { mismatchOf, providedBy, requiredBy, type Required } from "./Contract.js"
import { DependencyCycle, DuplicatePlugin, DuplicateProvider, IncompatibleContract, InvalidDefinition, type IncompatibleEngine, type InstallError, type UnknownRealm } from "./Errors.js"
import { byCodeUnit } from "./internal/byCodeUnit.js"
import { checkDefinition } from "./internal/definition.js"
import type { MandatoryInterceptions, NamedInterception } from "./Interception.js"
import { isLazy, type Declared, type Installable } from "./Plugin.js"
import { DEFAULT, keyOf, scopeOf, sharesSlot, type Realm } from "./Realm.js"
import { present } from "./internal/present.js"
import { codeOf, driveOf, incoming, isOver, isParked, nameOf, pendingOf, runOf, type Activation, type Drive, type Owner, type Provider, type Registration, type Status, type Stopping } from "./Registration.js"
import type { PluginId } from "./Snapshot.js"

/** Closing from the change that stops everything, and closed with the one after which nothing runs any more. `over` is done when it is no longer open, `origin` the shutdown's. */
export type Life =
  | { readonly state: "open"; readonly over: Deferred.Deferred<void> }
  | { readonly state: "closing"; readonly origin: Origin }
  | { readonly state: "closed"; readonly origin: Origin }

export interface Registry {
  /** The application's services, which belong to the "default" realm. */
  readonly base: Context.Context<never>
  /** The versions that some of them declare (`BridgerOptions.baseContracts`), by service. */
  readonly baseContracts: ReadonlyMap<string, Context.Key<unknown, unknown>>
  readonly realms: ReadonlyMap<string, Realm>
  /** Around every service that the host gives to anybody (`BridgerOptions.mandatory`). */
  readonly mandatory: MandatoryInterceptions
  /** Those that a list can name (`BridgerOptions.mandatoryCatalog`), by id. */
  readonly catalog: ReadonlyMap<string, NamedInterception<unknown>>
  /** What plugins may provide in the "default" realm (`BridgerOptions.shared`). */
  readonly shared: ReadonlySet<string> | "anything"
  /** Whether a definition without a digest is refused (`BridgerOptions.requireDigest`). */
  readonly requireDigest: boolean
  /** In registration order, by `keyOf`. */
  readonly plugins: ReadonlyMap<string, Registration>
  /** That of the host. Only `Close` changes it. */
  readonly life: Life
}
export const isClosing = ({ life }: Pick<Registry, "life">) => life.state !== "open"
/** Until the close of the host has begun. */
export const untilClosing = (registry: Pick<Registry, "life">): Effect.Effect<void> => Effect.suspend(() => registry.life.state === "open" ? Deferred.await(registry.life.over) : Effect.void)

/** Whether the application itself provides the service to that realm. */
const isBase = ({ base }: Registry, realm: Realm, serviceId: string) => scopeOf(realm, serviceId) === DEFAULT && base.mapUnsafe.has(serviceId)

/** The active provider of a service for a plugin of `realm`. One that is still building does not count: its services are not published. */
export const resolve = (registry: Registry, realm: Realm, serviceId: string): Provider | undefined => {
  if (isBase(registry, realm, serviceId)) {
    const key = registry.baseContracts.get(serviceId)
    return { owner: "base", ...(key && { key }), services: registry.base }
  }
  for (const registration of registry.plugins.values()) {
    const { status } = registration
    if (status.state !== "active" || !sharesSlot(registration.realm, realm, serviceId)) continue
    // By the key object of the code, for whoever asks with that very one (`isSameKey`).
    const key = present(codeOf(registration), "the code of an active plugin").provides.find((k) => k.key === serviceId)
    if (key) return { owner: { registration, running: status.running, leaving: status.leaving }, key, services: status.built.services }
  }
  return undefined
}

/** Whether a provider that declares its service with `offered`, if with anything, will do for whoever asks with `key`. */
const accepts = (key: Context.Key<unknown, unknown>, offered: Context.Key<unknown, unknown> | undefined) => {
  const required = requiredBy(key)
  return required === undefined || mismatchOf(required, offered && providedBy(offered)) === undefined
}
/** As `resolve`, for whoever asks with a key: a provider of a version that the key does not accept is none to them (BEH-BR-229). */
export const resolveKey = (registry: Registry, realm: Realm, key: Context.Key<unknown, unknown>): Provider | undefined => {
  const provider = resolve(registry, realm, key.key)
  return provider && accepts(key, provider.key) ? provider : undefined
}

export const missing = (registry: Registry, realm: Realm, def: Declared): ReadonlyArray<string> =>
  def.requires.map((key) => key.key).filter((id) => resolve(registry, realm, id) === undefined)
/** The services that a plugin of `realm` can use now, sorted. */
export const availableIn = (registry: Registry, realm: Realm): ReadonlyArray<string> => [
  ...[...registry.base.mapUnsafe.keys()].filter((id) => isBase(registry, realm, id)),
  ...Array.from(registry.plugins.values()).flatMap((r) => r.status.state === "active" ? r.def.provides.map(({ key }) => key).filter((id) => sharesSlot(r.realm, realm, id)) : [])
].sort()
/** Whether a plugin in this state needs what it requires. */
const needsProviders = (status: Status): boolean => {
  switch (status.state) {
    case "waiting": case "starting": case "active": case "stopping": case "failed": return true
    case "dormant": case "disabled": return false
  }
}
/** The first plugin that needs `provider` to be active, for the first of the services that it requires of it. */
export const neededBy = ({ plugins }: Registry, provider: Registration): { readonly by: Registration; readonly serviceId: string } | undefined => {
  for (const by of plugins.values()) {
    const serviceId = needsProviders(by.status) ? requiredOf(provider, by) : undefined
    if (serviceId !== undefined) return { by, serviceId }
  }
  return undefined
}
/** A plugin by what its definition declares, installed or not. */
export type Defined = Pick<Registration, "realm"> & { readonly def: Declared }
/** The first service that `consumer` requires and that means `provider` to it, once that is active. */
const requiredOf = (provider: Defined, consumer: Defined): string | undefined =>
  consumer.def.requires.find(({ key }) => sharesSlot(provider.realm, consumer.realm, key) && provider.def.provides.some((k) => k.key === key))?.key
export const isRequiredBy = (provider: Defined, consumer: Defined): boolean => requiredOf(provider, consumer) !== undefined

/**
 * What a plugin holds the services and dependencies of. Any state but `disabled` counts, so that timing never decides who
 * provides a service (BEH-BR-019), and a `replace` holds those of every definition it may still put in place (BEH-BR-050).
 */
const held = (r: Registration): ReadonlyArray<Declared> => r.status.state === "disabled" ? [] : [r.def, incoming(r)?.def, incoming(r)?.fallback?.def, r.fallback?.asked.def].filter((def) => def !== undefined)

/** Where a definition is or will be: its realm, and for a child the plugin that mounts it. */
export type Site = Pick<Registration, "realm"> & { readonly parent?: Pick<Owner, "registration"> }
/** The plugin other than the one named `except` that holds the service, as it means it in `realm`. */
const holderOf = ({ plugins }: Registry, realm: Realm, serviceId: string, except: string): Registration | undefined => {
  for (const [name, r] of plugins) if (name !== except && sharesSlot(r.realm, realm, serviceId) && held(r).some(({ provides }) => provides.some((k) => k.key === serviceId))) return r
  return undefined
}

/** The plugins along a cycle that `def` would close, as a child also depends on its parent. The registered plugins have none, so every new cycle passes through `def`. */
const cycleThrough = (registry: Registry, site: Site, def: Declared): ReadonlyArray<PluginId> | undefined => {
  const own = nameOf({ def, realm: site.realm }), name = keyOf(own), seen = new Set<string>()
  const visit = (at: ReadonlyArray<Declared>, { parent, realm }: Site, path: ReadonlyArray<PluginId>): ReadonlyArray<PluginId> | undefined => {
    const required = at.flatMap(({ requires }) => requires)
    if ((parent && keyOf(nameOf(parent.registration)) === name) || required.some(({ key }) => sharesSlot(realm, site.realm, key) && def.provides.some((k) => k.key === key))) return path
    for (const next of [...required.map(({ key }) => holderOf(registry, realm, key, name)), parent?.registration]) {
      if (next === undefined || seen.has(keyOf(nameOf(next)))) continue
      seen.add(keyOf(nameOf(next)))
      const cycle = visit(held(next), next, [...path, nameOf(next)])
      if (cycle) return cycle
    }
    return undefined
  }
  return visit([def], site, [own])
}

/**
 * The first pair of `def` with another plugin, or with the base, whose versions do not fit: as the one that requires, in its order,
 * then as the one that provides, by who requires it. All that a plugin may still put in place counts, so no `replace` in flight can end in a bad pair.
 */
const badPair = (registry: Registry, { realm }: Site, def: Declared): IncompatibleContract | undefined => {
  const own = nameOf({ def, realm }), pair = (dependent: PluginId, required: Required, provider: PluginId | "base", offered: Context.Key<unknown, unknown> | undefined) => {
    const mismatch = mismatchOf(required, offered && providedBy(offered))
    return mismatch && new IncompatibleContract({ serviceId: required.contract.serviceId, dependent, provider, required: required.range, ...mismatch })
  }
  for (const key of def.requires) {
    const required = requiredBy(key)
    if (!required) continue
    const holder = isBase(registry, realm, key.key) ? undefined : holderOf(registry, realm, key.key, keyOf(own))
    const bad = holder ? held(holder).flatMap(({ provides }) => provides.filter((k) => k.key === key.key)).map((k) => pair(own, required, nameOf(holder), k)).find((x) => x !== undefined)
      : isBase(registry, realm, key.key) ? pair(own, required, "base", registry.baseContracts.get(key.key)) : undefined
    if (bad) return bad
  }
  const others = Array.from(registry.plugins.values()).filter((r) => keyOf(nameOf(r)) !== keyOf(own)).sort((a, b) => byCodeUnit(a.def.id, b.def.id) || byCodeUnit(a.realm.id, b.realm.id))
  for (const r of others) for (const { requires } of held(r)) for (const key of requires) {
    const required = requiredBy(key), offered = def.provides.find((k) => k.key === key.key && sharesSlot(realm, r.realm, k.key))
    const bad = required && offered && pair(nameOf(r), required, own, offered)
    if (bad) return bad
  }
  return undefined
}

/** Whether the service, as a plugin of `realm` means it, may ever have a provider. */
const mayExist = ({ base, shared }: Registry, realm: Realm, serviceId: string) =>
  scopeOf(realm, serviceId) !== DEFAULT || shared === "anything" || shared.has(serviceId) || base.mapUnsafe.has(serviceId)
/** What is wrong with the definition itself, or with having it in this realm. */
const checkIn = (registry: Registry, { parent, realm }: Site, def: Installable): InvalidDefinition | IncompatibleEngine | undefined => {
  const invalid = checkDefinition(def, parent && nameOf(parent.registration).id)
  if (invalid) return invalid
  if (registry.requireDigest && def.meta?.digest === undefined) return new InvalidDefinition({ id: def.id, reason: "digest required" })
  // Its parent runs already, and mounts what it needs.
  if (parent && isLazy(def)) return new InvalidDefinition({ id: def.id, reason: "a child cannot be lazy" })
  const forAll = realm.provideNonIsolated === "refuse" ? def.provides.find(({ key }) => !realm.isolated.has(key)) : undefined
  if (forAll) return new InvalidDefinition({ id: def.id, reason: `non-isolated-provide-in-realm: ${forAll.key}` })
  // Not the optional ones: that they are missing is no mistake.
  const stray = [...def.provides, ...def.requires].find(({ key }) => !mayExist(registry, realm, key))
  return stray && new InvalidDefinition({ id: def.id, reason: `not-shared: ${stray.key}` })
}
/** The first failing check, in the order of BEH-BR-018, once its realm is known. A disabled plugin holds no service, so the last three wait for `enable`. */
export const checkInstall = (registry: Registry, site: Site, def: Installable, disabled: boolean): Exclude<InstallError, UnknownRealm> | undefined => {
  const invalid = checkIn(registry, site, def)
  if (invalid) return invalid
  const name = nameOf({ def, realm: site.realm })
  if (registry.plugins.has(keyOf(name))) return new DuplicatePlugin(name)
  return checkAgain(registry, site, def, disabled)
}
/** For a plugin that is installed: the checks that do not concern its name, against all other plugins (BEH-BR-050, 062). */
export const checkAgain = (registry: Registry, site: Site, def: Installable, disabled: boolean): Exclude<InstallError, UnknownRealm> | undefined => {
  const invalid = checkIn(registry, site, def)
  if (invalid || disabled) return invalid
  for (const { key: serviceId } of def.provides) {
    if (isBase(registry, site.realm, serviceId)) return new DuplicateProvider({ serviceId, provider: "base" })
    const holder = holderOf(registry, site.realm, serviceId, keyOf(nameOf({ def, realm: site.realm })))
    if (holder) return new DuplicateProvider({ serviceId, provider: nameOf(holder) })
  }
  const path = cycleThrough(registry, site, def)
  return path ? new DependencyCycle({ path }) : badPair(registry, site, def)
}

// ---- who goes with whom
export const find = ({ plugins }: Registry, name: PluginId) => plugins.get(keyOf(name))
/** What `r` is, in its place among the others. */
export type Placed = Pick<Registration, "def" | "realm">
/** Neither gone, nor followed by another installation of its name. */
export const isInstalled = <P extends Placed>(registry: Registry, r: P | Registration): r is Registration => find(registry, nameOf(r)) === r
export const childrenOf = ({ plugins }: Registry, r: Registration) => Array.from(plugins.values()).filter(({ parent }) => parent?.registration === r)
/** Every activation that captured a service of `r`, or that `r` has mounted: built, building or stopping. */
export const dependentsOf = ({ plugins }: Registry, r: Registration) => Array.from(plugins.values()).flatMap((d) => {
  const running = runOf(d)
  return running && (d.parent?.registration === r || Array.from(running.providers.values()).some(({ owner }) => owner !== "base" && owner.registration === r)) ? [{ d, running }] : []
})
/** Whether `r` cannot stop before one of `held` does: it is one of them, or one of them goes before it. */
export const waitsFor = (registry: Registry, held: HashSet.HashSet<PluginId>) => (r: Registration): boolean => {
  // Many ways can lead to one dependent; it is asked once.
  const asked = new Set<Registration>()
  const waits = (x: Registration): boolean => {
    if (asked.has(x)) return false
    asked.add(x)
    return HashSet.has(held, nameOf(x)) || dependentsOf(registry, x).some(({ d }) => waits(d))
  }
  return waits(r)
}
/** The provider whose stop makes what this activation captured useless, or the parent with which it goes. No provider can be back in another run: its stop waits for all that captured it. */
export const leavingProvider = ({ parent }: Registration, { providers }: Activation): Registration | undefined => {
  for (const { owner } of providers.values()) if (owner !== "base" && owner.registration.status.state !== "active") return owner.registration
  return parent && isOver(parent) ? parent.registration : undefined
}

/** What it comes to that a run reports itself broken (BEH-BR-091). */
export type AfterSignal =
  /** It is not the first time, or the run is over and speaks for nobody. */
  | { readonly kind: "ignored" }
  /** Also one that is being cleared already, where it changes nothing more. */
  | { readonly kind: "fails the build" }
  | { readonly kind: "breaks down" }
  /** Another stop runs. The plugin breaks down after all if that is aborted. */
  | { readonly kind: "is kept" }
export const verdictOnSignal = (registry: Registry, { registration: r, running }: Owner): AfterSignal => {
  if (running.signal || !isInstalled(registry, r) || runOf(r) !== running) return { kind: "ignored" }
  switch (r.status.state) {
    case "starting": return { kind: "fails the build" }
    case "active": return { kind: "breaks down" }
    case "stopping": return { kind: "is kept" }
    // Without a run.
    case "dormant": case "waiting": case "failed": case "disabled": return { kind: "ignored" }
  }
}

/** What follows from the end of a child's bond, of its parent's run or of the host. */
export type Fate =
  | { readonly kind: "stays" }
  | { readonly kind: "host-closes"; readonly origin: Origin }
  | { readonly kind: "removed"; readonly by: "sub-scope" | "unmount"; readonly drive: Drive }
  | { readonly kind: "parent-ends"; readonly drive: Drive }
/** The host removes it, while it runs on itself. */
export const isGoing = (fate: Fate): fate is Extract<Fate, { readonly drive: Drive }> => fate.kind === "removed" || fate.kind === "parent-ends"
/** The one place that decides whether a plugin has to go though nobody asked for it by name. */
export const fateOf = ({ life }: Registry, { parent }: Registration): Fate => {
  if (life.state !== "open") return { kind: "host-closes", origin: life.origin }
  if (!parent) return { kind: "stays" }
  if (parent.bond.state === "leaving") return { kind: "removed", by: parent.bond.by, drive: parent.bond.drive }
  if (!isOver(parent)) return { kind: "stays" }
  // Always there: a run waits for its children before it ends (`alongside`), so a parent at rest has none.
  return { kind: "parent-ends", drive: present(driveOf(parent.registration), "what a parent goes under") }
}
/** It goes whatever is asked of it, as its parent ends or removes it: its parked stop can only go on. */
export const isParkedForGood = (registry: Registry, r: Registration) => isParked(r.status) && isGoing(fateOf(registry, r))

/** `r`, and all that stopped only because it did: they come back with it, each after its providers. */
export const returnsWith = (registry: Registry, r: Registration, status: Stopping): ReadonlyMap<Registration, Stopping> => {
  const back = new Map([[r, status]])
  const isBack = (x: Registration) => x.status.state === "active" || back.has(x)
  // Grows as it goes: one that also uses another provider which stops is asked again when that one is back.
  for (const x of back.keys()) for (const { d, running } of dependentsOf(registry, x)) {
    const { parent, status } = d
    if (!isParked(status) || pendingOf(d) || parent?.bond.state === "leaving") continue
    const needs = [...Array.from(running.providers.values()).flatMap(({ owner }) => owner === "base" ? [] : [owner.registration]), ...(parent ? [parent.registration] : [])]
    if (needs.every(isBack)) back.set(d, status)
  }
  return back
}
/** Taken back, it would be left without a child that it had mounted. */
export const isBereft = (registry: Registry, x: Registration, { childGone }: Stopping) => childGone || childrenOf(registry, x).some((child) => child.status.state === "stopping" && child.status.phase === "closing")
