// Who provides what, who goes with whom, and who may be installed (references/core behaviours 03, 05, 06, 14 and 17). Reads the registry; changes nothing.
import { Context, Deferred, Effect, Option } from "effect"
import type { Origin } from "./Attribution.js"
import { isSameEvent, providedBy, requiredBy, type Required } from "./Contract.js"
import { DependencyCycle, DuplicatePlugin, DuplicateProvider, IncompatibleContract, IncompatibleEvent, InvalidDefinition, type IncompatibleEngine, type DefinitionError, type OtherVersion } from "./Errors.js"
import { shortfallOf, type Shortfall } from "./Fit.js"
import type { Installed } from "./Installed.js"
import { byCodeUnit } from "./internal/byCodeUnit.js"
import { checkDefinition } from "./internal/definition.js"
import type { Interceptions, MandatoryInterceptions, NamedInterception } from "./Interception.js"
import { isLazy, type Declared, type Installable } from "./Plugin.js"
import { keyOf, scopeOf, sharesSlot, type Realm } from "./Realm.js"
import { only } from "./internal/only.js"
import { present } from "./internal/present.js"
import { canReturn, codeOf, driveOf, incoming, isAtRest, isBuilding, isOver, isParked, nameOf, pendingOf, rollbackOf, runOf, type Activation, type Drive, type Lease, type Owner, type Provider, type Registration, type Returnable, type Status, type Stopping } from "./Registration.js"
import { type Blocker, DEFAULT, type InactivePlugin, type PluginId } from "./Snapshot.js"

/**
 * Closing from the change that stops everything, and closed with the one after which nothing runs any more. `over` is done when it is no longer open, `origin` the shutdown's.
 * `wanted`: what `wantedIn` said as the close began. Most of them are not installed any more.
 */
export type Life =
  | { readonly state: "open"; readonly over: Deferred.Deferred<void> }
  | { readonly state: "closing"; readonly origin: Origin; readonly limits: CloseLimits; readonly wanted: ReadonlySet<Registration> }
  | { readonly state: "closed"; readonly origin: Origin; readonly wanted: ReadonlySet<Registration> }

/** How a shutdown shares out its time: no step takes more than half of what is left, so there is time for whatever comes after it. */
export interface CloseLimits {
  /** Ends when half of the whole time is over: whatever still uses a plugin, or builds one, is interrupted. */
  readonly half: Effect.Effect<void>
  /** Takes half of what is left when it begins: nobody waits longer than that for one step of a stop. */
  readonly share: Effect.Effect<void>
}

/** What the application and the host itself give to every plugin. */
export interface BaseServices {
  /** By service, the key it is declared with. A service without one is not of the base, whatever `services` holds. */
  readonly keys: ReadonlyMap<string, Context.Key<unknown, unknown>>
  readonly services: Context.Context<never>
}
export const withService = <I, S>({ keys, services }: BaseServices, key: Context.Key<I, S>, service: NoInfer<S>): BaseServices => ({ keys: new Map(keys).set(key.key, key), services: Context.add(services, key, service) })

export interface Registry {
  /** They belong to the "default" realm. */
  readonly base: BaseServices
  /** The services of `base` as that realm gets them: its `Bridger.Host` acts there. */
  readonly baseFor: (realm: Realm) => BaseServices["services"]
  readonly realms: ReadonlyMap<string, Realm>
  /** Around every service that a plugin gets (`BridgerOptions.interceptions`). */
  readonly interceptions: Interceptions
  /** Around every service that the host gives to anybody (`BridgerOptions.mandatoryInterceptions`). */
  readonly mandatoryInterceptions: MandatoryInterceptions
  /** Those that a list can name (`BridgerOptions.interceptionCatalog`), by id. */
  readonly catalog: ReadonlyMap<string, NamedInterception<unknown>>
  /** What plugins may provide in the "default" realm (`BridgerOptions.shared`). */
  readonly shared: ReadonlySet<string> | "anything"
  /** Whether a definition without a digest is refused (`BridgerOptions.requireDigest`). */
  readonly requireDigest: boolean
  /** In registration order, by `keyOf`. */
  readonly plugins: Installed
  /** That of the host. Only `Close` changes it. */
  readonly life: Life
}
export const isClosing = ({ life }: Pick<Registry, "life">) => life.state !== "open"
/** Until the close of the host has begun. */
export const untilClosing = (registry: Pick<Registry, "life">): Effect.Effect<void> => Effect.suspend(() => registry.life.state === "open" ? Deferred.await(registry.life.over) : Effect.void)

/** That limit of the shutdown, once one has begun. */
export const untilLimit = (registry: Pick<Registry, "life">, limit: keyof CloseLimits): Effect.Effect<void> =>
  Effect.andThen(untilClosing(registry), Effect.suspend(() => registry.life.state === "closing" ? registry.life.limits[limit] : Effect.void))

/** The key under which the application itself provides the service to that realm. */
const baseKeyFor = ({ base }: Registry, realm: Realm, serviceId: string) => scopeOf(realm, serviceId) === DEFAULT ? base.keys.get(serviceId) : undefined

/** Whether anything that is there now, running or not, provides the service to `realm`. */
export const isProvided = (registry: Registry, realm: Realm, serviceId: string): boolean =>
  baseKeyFor(registry, realm, serviceId) !== undefined || Array.from(registry.plugins.providing(realm, serviceId)).length > 0
/** Those of the services that nothing provides in that realm, or in none at all. */
export const unprovidedIn = (registry: Registry, serviceIds: ReadonlyArray<string>, realm?: Realm): ReadonlyArray<string> => {
  const where = realm ? [realm] : [...registry.realms.values()]
  return serviceIds.filter((serviceId) => !where.some((x) => isProvided(registry, x, serviceId)))
}
/** The active provider of a service for a plugin of `realm`. One that is still building does not count: its services are not published. */
export const resolve = (registry: Registry, realm: Realm, serviceId: string): Provider | undefined => {
  const base = baseKeyFor(registry, realm, serviceId)
  if (base) return { owner: "base", key: base, services: registry.baseFor(realm) }
  for (const registration of registry.plugins.providing(realm, serviceId)) {
    const { status } = registration
    if (status.state !== "active") continue
    // By the key object of the code, for whoever asks with that very one (`isSameKey`).
    const key = present(codeOf(registration), "the code of an active plugin").provides.find((k) => k.key === serviceId)
    if (key) return { owner: { registration, running: status.running, leaving: status.leaving }, key, services: status.built.offered }
  }
  return undefined
}

/** When `resolve` finds none: the plugin that would provide the service if it were active. A disabled one holds no service, so any other goes before it. */
export const absentProvider = ({ plugins }: Registry, realm: Realm, serviceId: string): Registration | undefined => {
  const absent = Array.from(plugins.providing(realm, serviceId)).filter(({ status }) => status.state !== "active")
  return absent.find(({ status }) => status.state !== "disabled") ?? absent[0]
}
/** Whether the host has the service for this realm, be it of a plugin that is not active now. */
export const isOffered = (registry: Registry, realm: Realm, serviceId: string): boolean =>
  resolve(registry, realm, serviceId) !== undefined || absentProvider(registry, realm, serviceId) !== undefined
/** What an error calls a provider. */
export const idOfProvider = ({ owner }: Pick<Provider, "owner">): PluginId | "base" => owner === "base" ? owner : nameOf(owner.registration)
/** What is asked for, and what there is. */
export const versionsOf = ({ range }: Required, provider: Provider): OtherVersion => ({ state: "other-version", of: idOfProvider(provider), required: range, ...only("provided", providedBy(provider.key)?.version) })

export const missing = (registry: Registry, realm: Realm, def: Declared): ReadonlyArray<string> =>
  def.requires.map((key) => key.key).filter((id) => resolve(registry, realm, id) === undefined)
/** What keeps a plugin waiting in the end: through each provider that waits for others itself, to the services that nobody is about to bring. */
export const blockersOf = (registry: Registry, waiting: Registration): ReadonlyArray<Blocker> => {
  // One service can be in the way of many.
  const found = new Map<string, Blocker>(), asked = new Set<Registration>()
  const visit = (r: Registration) => {
    asked.add(r)
    for (const serviceId of missing(registry, r.realm, r.def)) {
      const provider = absentProvider(registry, r.realm, serviceId)
      if (provider?.status.state !== "waiting" || missing(registry, provider.realm, provider.def).length === 0) found.set(keyOf({ id: serviceId, realm: scopeOf(r.realm, serviceId) }), { serviceId, ...only("provider", provider && haltedOf(provider)) })
      else if (!asked.has(provider)) visit(provider)
    }
  }
  visit(waiting)
  return [...found.values()]
}
const haltedOf = (r: Registration): Blocker["provider"] => {
  const { status } = r
  switch (status.state) {
    case "active": return undefined
    case "failed": return { ...nameOf(r), state: "failed", failure: status.failure }
    case "dormant": case "waiting": case "starting": case "stopping": case "disabled": return { ...nameOf(r), state: status.state }
  }
}
/** Nothing for one that is active. */
export const inactiveOf = (registry: Registry, r: Registration): InactivePlugin | undefined => {
  const halted = haltedOf(r)
  return halted?.state === "waiting" ? { ...halted, waitsFor: blockersOf(registry, r) } : halted
}
/** When `resolve` finds none: the plugin that would provide the service if it were active, and why it is not. */
export const absenteeOf = (registry: Registry, realm: Realm, serviceId: string): InactivePlugin | undefined => {
  const provider = absentProvider(registry, realm, serviceId)
  return provider && inactiveOf(registry, provider)
}
/** All that it requires is there. A child starts only while the run that mounted it is on. */
export const isReady = (registry: Registry, { def, parent, realm }: Registration): boolean => missing(registry, realm, def).length === 0 && !(parent && isOver(parent))
/** Answers which services a plugin of a realm can use now, sorted, after one pass over all plugins. Only until the next change. */
export const available = ({ base, plugins }: Registry): (realm: Realm) => ReadonlyArray<string> => {
  /** By the realm that they are provided to. */
  const services = new Map([[DEFAULT, [...base.keys.keys()]]])
  for (const { def, realm, status } of plugins.values()) if (status.state === "active") for (const { key } of def.provides) {
    const scope = scopeOf(realm, key), known = services.get(scope)
    if (known) known.push(key)
    else services.set(scope, [key])
  }
  for (const known of services.values()) known.sort()
  const shared = services.get(DEFAULT) ?? []
  return ({ id, isolated }) => id === DEFAULT ? shared : [...shared.filter((key) => !isolated.has(key)), ...services.get(id) ?? []].sort()
}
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
const held = (r: Registration): ReadonlyArray<Declared> => r.status.state === "disabled" ? [] : [r.def, incoming(r)?.def, rollbackOf(incoming(r)?.wayBack)?.def, rollbackOf(r.wayBack?.asked)?.def].filter((def) => def !== undefined)

/** Where a definition is or will be: its realm, and for a child the plugin that mounts it. */
export type Site = Pick<Registration, "realm"> & { readonly parent?: Pick<Owner, "registration"> }
/** The plugin other than the one named `except` that holds the service, as it means it in `realm`. */
export const holderOf = ({ plugins }: Registry, realm: Realm, serviceId: string, except: string): Registration | undefined => {
  const holds = (r: Registration) => keyOf(nameOf(r)) !== except && held(r).some(({ provides }) => provides.some((k) => k.key === serviceId))
  for (const r of plugins.providing(realm, serviceId)) if (holds(r)) return r
  // What a `replace` may still put in place is not its definition yet.
  for (const r of plugins.values()) if ((incoming(r) || rollbackOf(r.wayBack?.asked)) && sharesSlot(r.realm, realm, serviceId) && holds(r)) return r
  return undefined
}

/** The plugins along a cycle that `def` would close, as a child also depends on its parent. The registered plugins have none, so every new cycle passes through `def`. */
const cycleThrough = (registry: Registry, site: Site, def: Declared): ReadonlyArray<PluginId> | undefined => {
  const own = nameOf({ def, realm: site.realm }), name = keyOf(own), seen = new Set<string>()
  /** Those that follow on the one that is asked about. Put together on the way back, as most ways lead to no cycle. */
  const visit = (at: ReadonlyArray<Declared>, { parent, realm }: Site): ReadonlyArray<PluginId> | undefined => {
    const required = at.flatMap(({ requires }) => requires)
    if ((parent && keyOf(nameOf(parent.registration)) === name) || required.some(({ key }) => sharesSlot(realm, site.realm, key) && def.provides.some((k) => k.key === key))) return []
    for (const next of [...required.map(({ key }) => holderOf(registry, realm, key, name)), parent?.registration]) {
      if (next === undefined) continue
      const known = nameOf(next), key = keyOf(known)
      if (seen.has(key)) continue
      seen.add(key)
      const rest = visit(held(next), next)
      if (rest) return [known, ...rest]
    }
    return undefined
  }
  const others = visit([def], site)
  return others && [own, ...others]
}

/** Why `dependent` cannot use what `provider` offers. */
export const incompatible = (dependent: PluginId, provider: PluginId | "base", { mismatch, required }: Shortfall): IncompatibleContract =>
  new IncompatibleContract({ serviceId: required.contract.serviceId, dependent, provider, required: required.range, ...mismatch })
/** The same, if the versions of both do not fit. */
const misfit = (dependent: PluginId, key: Context.Key<unknown, unknown>, provider: PluginId | "base", offered: Context.Key<unknown, unknown>): IncompatibleContract | undefined => {
  const shortfall = shortfallOf(key, offered)
  return shortfall && incompatible(dependent, provider, shortfall)
}
/**
 * The first pair of `def` with another plugin, or with the base, whose versions do not fit: as the one that requires, in its order,
 * then as the one that provides, by who requires it. All that a plugin may still put in place counts, so no `replace` in flight can end in a bad pair.
 */
const badPair = (registry: Registry, { realm }: Site, def: Declared): IncompatibleContract | undefined => {
  const own = nameOf({ def, realm })
  for (const key of def.requires) {
    if (!requiredBy(key)) continue
    const base = baseKeyFor(registry, realm, key.key), holder = base ? undefined : holderOf(registry, realm, key.key, keyOf(own))
    const bad = holder ? held(holder).flatMap(({ provides }) => provides.filter((k) => k.key === key.key)).map((k) => misfit(own, key, nameOf(holder), k)).find((x) => x !== undefined)
      : base && misfit(own, key, "base", base)
    if (bad) return bad
  }
  // Few services have a version, and few plugins ask for one.
  const others = Array.from(registry.plugins.values()).filter((r) => held(r).some(({ requires }) => requires.some((key) => requiredBy(key) !== undefined)) && keyOf(nameOf(r)) !== keyOf(own)).sort((a, b) => byCodeUnit(a.def.id, b.def.id) || byCodeUnit(a.realm.id, b.realm.id))
  for (const r of others) for (const { requires } of held(r)) for (const key of requires) {
    const offered = def.provides.find((k) => k.key === key.key && sharesSlot(realm, r.realm, k.key))
    const bad = offered && misfit(nameOf(r), key, own, offered)
    if (bad) return bad
  }
  return undefined
}

/** Whether the service, as a plugin of `realm` means it, may ever have a provider. */
const mayExist = ({ base, shared }: Registry, realm: Realm, serviceId: string) =>
  scopeOf(realm, serviceId) !== DEFAULT || shared === "anything" || shared.has(serviceId) || base.keys.has(serviceId)
/** What is wrong with the definition itself, or with having it in this realm. */
const checkIn = (registry: Registry, { parent, realm }: Site, def: Installable): InvalidDefinition | IncompatibleEngine | undefined => {
  const invalid = checkDefinition(def, parent && nameOf(parent.registration).id)
  if (invalid) return invalid
  if (registry.requireDigest && def.meta?.digest === undefined) return new InvalidDefinition({ id: def.id, reason: "digest required" })
  // Its parent runs already, and mounts what it needs.
  if (parent && isLazy(def)) return new InvalidDefinition({ id: def.id, reason: "a child cannot be lazy" })
  const forAll = realm.provideNonIsolated === "refuse" ? def.provides.find(({ key }) => !realm.isolated.has(key)) : undefined
  if (forAll) return new InvalidDefinition({ id: def.id, reason: `non-isolated-provide-in-realm: ${forAll.key}: list it in \`isolate\` of the realm, or install the plugin in the default realm` })
  // Not the optional ones: that they are missing is no mistake.
  const stray = [...def.provides, ...def.requires].find(({ key }) => !mayExist(registry, realm, key))
  return stray && new InvalidDefinition({ id: def.id, reason: `not-shared: ${stray.key}: list it in \`shared\` of the host if every realm may have the same one, or in \`isolate\` of the realm that has its own` })
}
/** The first failing check, in the order of BEH-BR-018, once its realm is known. A disabled plugin holds no service, so the last three wait for `enable`. */
export const checkInstall = (registry: Registry, site: Site, def: Installable, disabled: boolean): DefinitionError | undefined => {
  const invalid = checkIn(registry, site, def)
  if (invalid) return invalid
  const name = nameOf({ def, realm: site.realm })
  const there = find(registry, name)
  if (there) return new DuplicatePlugin({ ...name, ...(there.status.state === "failed" && { failure: there.status.failure }) })
  return checkAgain(registry, site, def, disabled)
}
/** For a plugin that is installed: the checks that do not concern its name, against all other plugins (BEH-BR-050, 062). */
export const checkAgain = (registry: Registry, site: Site, def: Installable, disabled: boolean): DefinitionError | undefined => {
  const invalid = checkIn(registry, site, def)
  if (invalid || disabled) return invalid
  for (const { key: serviceId } of def.provides) {
    if (baseKeyFor(registry, site.realm, serviceId)) return new DuplicateProvider({ serviceId, provider: "base" })
    const holder = holderOf(registry, site.realm, serviceId, keyOf(nameOf({ def, realm: site.realm })))
    if (holder) return new DuplicateProvider({ serviceId, provider: nameOf(holder) })
  }
  const path = cycleThrough(registry, site, def)
  return path ? new DependencyCycle({ path }) : badPair(registry, site, def) ?? unlikeEvent(registry, site, def)
}
/** The first event of `def` that another plugin knows in a version which does not fit. Of keys without schemas nobody can tell: the bus refuses two of those where they meet. */
const unlikeEvent = (registry: Registry, { realm }: Site, def: Declared): IncompatibleEvent | undefined => {
  const own = nameOf({ def, realm }), eventsOf = ({ emits = [], listens = [] }: Declared) => [...listens, ...emits]
  if (eventsOf(def).length === 0) return undefined
  const others = Array.from(registry.plugins.values()).filter((r) => keyOf(nameOf(r)) !== keyOf(own)).flatMap((r) => held(r).flatMap(eventsOf).map((event) => ({ event, by: nameOf(r) })))
  for (const mine of eventsOf(def)) for (const { by, event } of others) {
    if (event.id !== mine.id || !mine.described || !event.described || isSameEvent(mine.described, event.described)) continue
    return new IncompatibleEvent({ ...own, event: mine.id, version: mine.described.version, other: by, otherVersion: event.described.version })
  }
  return undefined
}

// ---- who goes with whom
export const find = ({ plugins }: Pick<Registry, "plugins">, name: PluginId) => plugins.get(keyOf(name))
/** What `r` is, in its place among the others. */
export type Placed = Pick<Registration, "def" | "realm">
/** Neither gone, nor followed by another installation of its name. */
export const isInstalled = <P extends Placed>(registry: Pick<Registry, "plugins">, r: P | Registration): r is Registration => find(registry, nameOf(r)) === r
export const childrenOf = ({ plugins }: Registry, r: Registration) => Array.from(plugins.values()).filter(({ parent }) => parent?.registration === r)
/** `r` and all that is there as a part of it, at any depth: it goes when `r` does. */
export const familyOf = (registry: Registry, r: Registration): ReadonlyArray<Registration> => [r, ...childrenOf(registry, r).flatMap((child) => familyOf(registry, child))]
interface Dependent { readonly d: Registration; readonly running: Activation }
/** Answers `dependentsOf` for any plugin after one pass over all of them. Only until the next change. */
export const dependentsIn = ({ plugins }: Registry): (r: Registration) => ReadonlyArray<Dependent> => {
  const dependents = new Map<Registration, Array<Dependent>>()
  for (const d of plugins.values()) {
    const running = runOf(d)
    if (!running) continue
    const uses = new Set(Array.from(running.providers.values()).flatMap(({ owner }) => owner === "base" ? [] : [owner.registration]))
    if (d.parent) uses.add(d.parent.registration)
    for (const used of uses) {
      const known = dependents.get(used)
      if (known) known.push({ d, running })
      else dependents.set(used, [{ d, running }])
    }
  }
  return (r) => dependents.get(r) ?? []
}
/** Every activation that captured a service of `r`, or that `r` has mounted: built, building or stopping. */
export const dependentsOf = ({ plugins }: Registry, r: Registration): ReadonlyArray<Dependent> => Array.from(plugins.values()).flatMap((d) => {
  const running = runOf(d), uses = (owner: Provider["owner"]) => owner !== "base" && owner.registration === r
  return running && (d.parent?.registration === r || Array.from(running.providers.values()).some(({ owner }) => uses(owner))) ? [{ d, running }] : []
})
/** Answers for any plugin what it cannot do without: all that provide a service that it requires, running or not, and the parent that has mounted it. Only until the next change. */
export const needsIn = ({ plugins }: Registry): (r: Registration) => ReadonlyArray<Registration> => {
  const known = new Map<Registration, ReadonlyArray<Registration>>()
  return (r) => {
    const needs = known.get(r) ?? [...r.def.requires.flatMap(({ key }) => [...plugins.providing(r.realm, key)]), ...(r.parent ? [r.parent.registration] : [])]
    known.set(r, needs)
    return needs
  }
}
/**
 * Answers `relyingOn` for several plugins in turn, after one pass over all of them: of each what none of those before it has led to. Only until the next change.
 * What one leads to, all of that leads to is given with it, so nothing is missed behind what is left out.
 */
export const relyingInTurn = (registry: Registry): (r: Registration) => ReadonlyArray<Registration> => {
  const all = [...registry.plugins.values()], consumers = new Map<string, Array<Registration>>(), members = new Map<Registration, Array<Registration>>()
  /** By the name of a plugin, those that ran with a service of it, and lack it since: it was replaced by a version without it, and nobody else provides it. Nothing else shows that they were its dependents. */
  const left = new Map<string, Array<Registration>>()
  const note = <K>(of: Map<K, Array<Registration>>, key: K, x: Registration) => { const known = of.get(key); if (known) known.push(x); else of.set(key, [x]) }
  for (const x of all) {
    if (x.parent) note(members, x.parent.registration, x)
    for (const { key } of x.def.requires) note(consumers, key, x)
    if (!x.ranWith?.size) continue
    for (const id of missing(registry, x.realm, x.def)) { const from = x.ranWith.get(id); if (from) note(left, keyOf(from), x) }
  }
  const next = new Map<Registration, ReadonlyArray<Registration>>()
  /** Its members, and what requires a service of it. */
  const nextOf = (first: Registration) => {
    const known = next.get(first)
    if (known) return known
    const found = new Set([...members.get(first) ?? [], ...first.def.provides.flatMap(({ key }) => consumers.get(key) ?? []).filter((x) => isRequiredBy(first, x))])
    // In the order in which they were installed.
    const made = found.size > 1 ? all.filter((x) => found.has(x)) : [...found]
    next.set(first, made)
    return made
  }
  const given = new Set<Registration>()
  /** `r` and all that comes up after it, whether that runs or not. */
  const upAfter = (r: Registration) => {
    const found = new Set([r].filter((x) => !given.has(x)))
    // The loop also reaches what it adds.
    for (const first of found) for (const x of nextOf(first)) if (!given.has(x)) found.add(x)
    return found
  }
  return (r) => {
    const found = upAfter(r)
    for (const x of found) for (const y of left.get(keyOf(nameOf(x))) ?? []) for (const z of upAfter(y)) found.add(z)
    for (const x of found) given.add(x)
    return [...found]
  }
}
/** `r` and all that needs it to run, also what it has left without a service. */
export const relyingOn = (registry: Registry, r: Registration): ReadonlyArray<Registration> => relyingInTurn(registry)(r)
/** What stands where `r` did: itself, or for a child the one that its parent has mounted again under that name. */
export const successorOf = (registry: Registry, r: Registration): Registration | undefined => {
  const now = find(registry, nameOf(r))
  if (now === r) return r
  const parent = r.parent && successorOf(registry, r.parent.registration)
  return parent && now?.parent?.registration === parent ? now : undefined
}
/** `r` and all that has to close before it does, in the order in which they can. */
export const goingWith = (registry: Registry, r: Registration, dependents = dependentsIn(registry)): ReadonlyMap<Registration, Activation> => {
  const all = new Map<Registration, Activation>(), seen = new Set<Registration>()
  const visit = (d: Registration, running: Activation) => {
    if (seen.has(d)) return
    seen.add(d)
    for (const x of dependents(d)) visit(x.d, x.running)
    all.set(d, running)
  }
  const running = runOf(r)
  if (running) visit(r, running)
  return all
}
/** Why not all that goes with a plugin has drained: the first of them that is still in use, or that has not come to its end by itself. */
export type HeldUp =
  | { readonly by: "leases"; readonly r: Registration; readonly running: Activation; readonly leases: readonly [Lease, ...Array<Lease>] }
  /** It is then discarded, or stops with the others. */
  | { readonly by: "build"; readonly r: Registration; readonly running: Activation }
  /** It closes already, or is about to. */
  | { readonly by: "end"; readonly r: Registration; readonly running: Activation }
/** What keeps `target`, whose stop can still be undone, and all that goes with it from closing. Which call stops each of them does not count: two that overlap would wait for each other. */
export const heldUpBy = (registry: Registry, target: Registration): HeldUp | undefined => {
  const all = goingWith(registry, target)
  /** A run that closes before `r` does takes its own leases on that along: to wait for them would be to wait for ever. */
  const goesWithItsHolder = ({ by }: Lease, r: Registration) => Option.exists(by, (x) => all.get(x.registration) === x.running && !goingWith(registry, x.registration).has(r))
  for (const [r, running] of all) switch (r.status.state) {
    case "starting": return { by: isBuilding(r.status) ? "build" : "end", r, running }
    case "stopping": {
      if (!canReturn(r.status)) return { by: "end", r, running }
      const [first, ...others] = [...running.leases].filter((lease) => !goesWithItsHolder(lease, r))
      if (first) return { by: "leases", r, running, leases: [first, ...others] }
      break
    }
    // Without a run, or, as what it uses is not active, never here.
    case "dormant": case "waiting": case "active": case "failed": case "disabled": break
  }
  return undefined
}
/** What has become of what a run has captured, and of the run of its parent. No provider can be back in another run: its stop waits for all that captured it. */
export type Loss =
  | { readonly kind: "none" }
  /** `of` them stops, and no other has gone: it comes back if that is undone. */
  | { readonly kind: "may return"; readonly of: Registration; readonly status: Returnable }
  | { readonly kind: "gone"; readonly of: Registration }
export const lossOf = ({ parent }: Registration, { providers }: Activation): Loss => {
  const lost = Array.from(providers.values()).flatMap(({ owner }) => owner !== "base" && owner.registration.status.state !== "active" ? [owner.registration] : [])
  if (parent && isOver(parent)) lost.push(parent.registration)
  const gone = lost.find(({ status }) => !canReturn(status)), [of] = lost
  if (gone) return { kind: "gone", of: gone }
  return of && canReturn(of.status) ? { kind: "may return", of, status: of.status } : { kind: "none" }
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
  /** Its parent stops, and it with that; if that is undone it stays. */
  | { readonly kind: "parent-stops" }
  | { readonly kind: "parent-ends"; readonly drive: Drive }
/** The host removes it, while it runs on itself. */
export const isGoing = (fate: Fate): fate is Extract<Fate, { readonly drive: Drive }> => fate.kind === "removed" || fate.kind === "parent-ends"
/** The one place that decides whether a plugin has to go though nobody asked for it by name. */
export const fateOf = ({ life }: Registry, { parent }: Registration): Fate => {
  if (life.state !== "open") return { kind: "host-closes", origin: life.origin }
  if (!parent) return { kind: "stays" }
  if (parent.bond.state === "leaving") return { kind: "removed", by: parent.bond.by, drive: parent.bond.drive }
  if (!isOver(parent)) return { kind: "stays" }
  if (canReturn(parent.registration.status)) return { kind: "parent-stops" }
  // Always there: a run waits for its children before it ends (`alongside`), so a parent at rest has none.
  return { kind: "parent-ends", drive: present(driveOf(parent.registration), "what a parent goes under") }
}
/** Whether its parent stops or removes it, so that it only stays if that is undone. */
const isDeparting = (registry: Registry, r: Registration): boolean => {
  const fate = fateOf(registry, r)
  switch (fate.kind) {
    case "removed": case "parent-stops": case "parent-ends": return true
    case "stays": case "host-closes": return false
  }
}
/** Its parked stop can only go on, or come back with that of its parent. */
export const isParkedForGood = (registry: Registry, r: Registration) => isParked(r.status) && isDeparting(registry, r)
/** Nothing but its removal can be asked of it: it neither runs nor starts before its parent is back, and goes if that does not come back. */
export const isBoundToGo = (registry: Registry, r: Registration) => isParkedForGood(registry, r) || (isAtRest(r.status) && isDeparting(registry, r))

/** `r`, and all that stopped only because it did, or whose own call would have been undone but for that: they come back with it, each after its providers. */
export const returnsWith = (registry: Registry, r: Registration, status: Stopping): ReadonlyMap<Registration, Stopping> => {
  const back = new Map([[r, status]])
  const isBack = (x: Registration) => x.status.state === "active" || back.has(x)
  // Grows as it goes: one that also uses another provider which stops is asked again when that one is back.
  for (const x of back.keys()) for (const { d, running } of dependentsOf(registry, x)) {
    const { parent, status } = d
    if (!isParked(status) || parent?.bond.state === "leaving") continue
    const own = pendingOf(d)
    if (own && own.onDrainTimeout !== "abort") continue
    const providers = Array.from(running.providers.values()).flatMap(({ owner }) => owner === "base" ? [] : [owner.registration])
    // A child may be up while its parent is still being built.
    const hasParent = !parent || !isOver(parent) || back.has(parent.registration)
    if (hasParent && providers.every(isBack)) back.set(d, status)
  }
  return back
}
