// Who provides what (references/core behaviours 03 and 05). Reads the registrations; changes nothing.
import type { Context, Deferred, Scope } from "effect"
import { DependencyCycle, DuplicatePlugin, DuplicateProvider, type InstallError } from "./Errors.js"
import { checkDefinition } from "./internal/definition.js"
import type * as Plugin from "./Plugin.js"
import type { Failure } from "./Snapshot.js"

export const REALM = "default"

/** One run of a plugin, from the start of its build to the close of its scope. */
export interface Activation {
  readonly number: number
  /** By service id, as captured when the build began; they do not change during the activation (BEH-BR-035). */
  readonly providers: ReadonlyMap<string, Provider>
  readonly scope: Scope.Closeable
  /** Done once the scope has closed. */
  readonly ended: Deferred.Deferred<void>
}

export type Status =
  | { readonly state: "waiting" }
  /** `running` is absent while the build is queued. */
  | { readonly state: "starting"; readonly activation: number; readonly running?: Activation }
  | { readonly state: "active"; readonly running: Activation; readonly services: Context.Context<never> }
  | { readonly state: "stopping"; readonly running: Activation }
  | { readonly state: "failed"; readonly failure: Failure }
  | { readonly state: "disabled" }

export interface Registration {
  readonly def: Plugin.Any
  readonly override?: { readonly raw: unknown }
  status: Status
  lastBuildMs?: number
}

export interface Provider {
  readonly owner: "base" | { readonly registration: Registration; readonly activation: number }
  /** Absent for a base service: a `Context` keeps the identifiers of its services, not their key objects. */
  readonly key?: Context.Key<unknown, unknown>
  readonly service: unknown
}

export interface Registry {
  readonly base: Context.Context<never>
  /** In registration order. */
  readonly plugins: Map<string, Registration>
}

/** The active provider of a service. One that is still building does not count: its services are not published. */
export const resolve = ({ base, plugins }: Registry, serviceId: string): Provider | undefined => {
  if (base.mapUnsafe.has(serviceId)) return { owner: "base", service: base.mapUnsafe.get(serviceId) }
  for (const registration of plugins.values()) {
    const { status } = registration
    if (status.state !== "active") continue
    const key = registration.def.provides.find((k) => k.key === serviceId)
    if (key) return { owner: { registration, activation: status.running.number }, key, service: status.services.mapUnsafe.get(serviceId) }
  }
  return undefined
}

export const missing = (registry: Registry, def: Plugin.Any): ReadonlyArray<string> =>
  def.requires.map((key) => key.key).filter((id) => resolve(registry, id) === undefined)

/** A provider in any state but `disabled` holds its services, so that timing never decides who provides one (BEH-BR-019). */
const holderOf = ({ plugins }: Registry, serviceId: string): Plugin.Any | undefined => {
  for (const { def, status } of plugins.values()) if (status.state !== "disabled" && def.provides.some((k) => k.key === serviceId)) return def
  return undefined
}

/** The ids along a cycle that `def` would close. The registered plugins have none, so every new cycle passes through `def`. */
const cycleThrough = (registry: Registry, def: Plugin.Any): ReadonlyArray<string> | undefined => {
  const seen = new Set<string>()
  const visit = (at: Plugin.Any, path: ReadonlyArray<string>): ReadonlyArray<string> | undefined => {
    for (const { key } of at.requires) {
      if (def.provides.some((k) => k.key === key)) return path
      const next = holderOf(registry, key)
      if (next === undefined || seen.has(next.id)) continue
      seen.add(next.id)
      const cycle = visit(next, [...path, next.id])
      if (cycle) return cycle
    }
    return undefined
  }
  return visit(def, [def.id])
}

/** The first failing check, in the order of BEH-BR-018. A disabled plugin holds no service, so the last two wait for `enable`. */
export const checkInstall = (registry: Registry, def: Plugin.Any, disabled: boolean): InstallError | undefined => {
  const invalid = checkDefinition(def)
  if (invalid) return invalid
  if (registry.plugins.has(def.id)) return new DuplicatePlugin({ id: def.id, realm: REALM })
  if (disabled) return undefined
  for (const { key: serviceId } of def.provides) {
    if (registry.base.mapUnsafe.has(serviceId)) return new DuplicateProvider({ serviceId, provider: "base" })
    const holder = holderOf(registry, serviceId)
    if (holder) return new DuplicateProvider({ serviceId, provider: { id: holder.id, realm: REALM } })
  }
  const cycle = cycleThrough(registry, def)
  return cycle && new DependencyCycle({ path: cycle.map((id) => ({ id, realm: REALM })) })
}
