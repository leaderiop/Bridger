// Who provides what (references/core behaviours 03 and 05). Reads the registrations; changes nothing.
import { Context, Deferred, Effect, Option, type Exit, type Scope, type SubscriptionRef } from "effect"
import type { OperationContext, Origin } from "./Attribution.js"
import type { ConfigChange } from "./Audit.js"
import { DependencyCycle, DuplicatePlugin, DuplicateProvider, type InstallError, type OperationError } from "./Errors.js"
import { checkDefinition } from "./internal/definition.js"
import type { KeptFinalizers } from "./internal/keepFinalizers.js"
import type * as Plugin from "./Plugin.js"
import type { Failure, Health, Operation, PluginId } from "./Snapshot.js"

export const REALM = "default"

/** What leases can be held on: an activation, or a listener of the event bus. */
export interface Held {
  readonly leases: Set<Lease>
  /** Done when the last lease ends, if somebody waits for that. */
  drained?: Deferred.Deferred<void>
}
/** Granted for one call or one scope, on every plugin that provides one of its services. */
export interface Lease {
  /** With the first service, by id, that the plugin provides to it. */
  readonly on: Map<Held, { readonly plugin?: PluginId; readonly serviceId: string }>
  /** Ends the holder's work, finalizers included. */
  readonly interrupt: Effect.Effect<void>
  /** Set once the host has taken the lease back: the service whose provider had to go. */
  revoked?: string
  /** Ends its measurement. */
  over?: () => void
}

/** One operation, or the shutdown: under its limits its own stop and those of all dependents run (BEH-BR-079). */
export interface Drive {
  /** The plugin the call named; absent for the shutdown. */
  readonly target?: Registration
  /** Ends when a wait of this drive has lasted too long. */
  readonly expiry: Effect.Effect<void>
  /** Then: take the leases back, or give up and park what has not stopped. */
  readonly force: boolean
  readonly over: Deferred.Deferred<void, OperationError>
  readonly origin: Origin
  /** Its outcome is decided; `over` follows once a snapshot shows it. */
  settled: boolean
}
/** The plugin's own raw configuration, which takes the place of the source. */
export interface Override { readonly raw: unknown; /** What a record said of it when it was stored. */ readonly change?: ConfigChange }
/** What an operation brings along. It takes effect only when the operation does, so one that is ended leaves nothing to undo. */
export interface Change {
  /** What a `replace` puts in place. */
  readonly def?: Plugin.Any
  /** What takes its place again should it fail. */
  readonly fallback?: Plugin.Any
  /** Without `override` the source counts again. A `reconfigure` that joins an operation in flight sets it there. */
  config?: { readonly override: Override | undefined; /** What it changes; absent when nobody records or approves it, and when it clears nothing. */ readonly change?: ConfigChange | undefined }
}
/** The attribution of a call; an undefined `correlationId` was not given. */
export type Who = { readonly [K in keyof OperationContext]: OperationContext[K] | undefined } & Pick<OperationContext, "actor">
/** One call that changes something: what its records say beyond its outcome. */
export interface Call {
  readonly origin: Origin
  /** With an audit sink or a gate. */
  readonly who?: Who
  /** The definition of the plugin that the gate was told of: an approval holds for no other. */
  readonly approved?: Plugin.Any | undefined
  /** Around every wait of which the call may still be interrupted: nothing is decided yet. */
  readonly waits: <A, E>(wait: Effect.Effect<A, E>) => Effect.Effect<A, E>
  /** Its configuration as it was decoded before the request was recorded. */
  readonly read?: { readonly def: Plugin.Any; readonly result: Exit.Exit<unknown, string> } | undefined
  configChange?: ConfigChange | undefined
  noop?: true
  /** Of the call whose outcome it shares. */
  joined?: Origin
  /** The records of the request that took over, and of the parked one that it carries on. */
  overtakenBy?: string | undefined
  resumes?: string | undefined
}
/** An operation in flight on a plugin. */
export interface Flight extends Drive, Change {
  readonly operation: Operation
  readonly call: Call
}

/** One reason why a cleanup failed. */
export interface Leak {
  readonly message: string
  /** Runs the finalizer again; absent when it was not kept, or still runs. */
  readonly again?: Effect.Effect<void>
}

/** Work that a plugin runs beside answering calls. */
export interface Background {
  readonly name: string
  readonly policy: "fail-plugin" | "restart" | "ignore"
  restarts: number
  running: boolean
  /** It will not run again. */
  over: boolean
}

/** One run of a plugin, from the start of its build to the close of its scope. */
export interface Activation extends Held {
  readonly number: number
  /** By service id, as captured when the build began; they do not change during the activation (BEH-BR-035). */
  readonly providers: ReadonlyMap<string, Provider>
  readonly scope: Scope.Closeable
  readonly finalizers: KeptFinalizers
  /** The finalizers that have failed and are not reported yet. */
  readonly failed: Array<Leak>
  /** Done once the scope has closed. */
  readonly ended: Deferred.Deferred<void>
  /** What it listens to, as `inspect` shows it. */
  readonly listeners: Set<{ readonly event: string; readonly id: string; readonly priority: number; readonly dropped: number }>
  /** The latest decoded configuration; set once the build begins. */
  config?: SubscriptionRef.SubscriptionRef<unknown>
  background: ReadonlyArray<Background>
  health: Health
  /** In a row. */
  failedChecks: number
  /** What it does while other services are there. `running`: from the start of a run until what that acquired is released. */
  reactive: ReadonlyArray<{ readonly name: string; readonly keys: ReadonlyArray<string>; running: boolean }>
  /** Done when the plugin stops being active; another one when that is aborted. Absent until it is active. */
  leaving?: Deferred.Deferred<void>
  /** The first time the plugin reported itself broken, with the event that told it. Kept while another stop runs, which may be aborted. */
  signal?: { readonly message: string; readonly seq?: number }
}

export interface Stopping {
  readonly state: "stopping"
  readonly running: Activation
  /** What it provides again if the stop is aborted. */
  readonly services: Context.Context<never>
  /** Waits for a call, a provider's stop or the shutdown to take it up again (BEH-BR-074). */
  readonly parked: boolean
  /** The scope has begun to close: the stop can no longer park. */
  readonly closing: boolean
  /** Begun because a provider left. An operation that took it up is decided only when it is over (BEH-BR-073). */
  readonly system: boolean
  /** The plugin broke while it ran: where it goes. Such a stop takes the leases back at its limit, so it never parks (BEH-BR-095). */
  readonly failure?: Failure
  /** Of a build that was discarded, one that nobody waits for: nobody ever held the plugin, so it closes at once. */
  readonly drive: Drive
  /** It has removed a child, so it can no longer be taken back. */
  childGone: boolean
}

/** The place of a build among those that may run at once (BEH-BR-124). */
export type Place =
  | { readonly state: "held" }
  /** Left to the builds of its children while it waits for them, so many times at once. */
  | { readonly state: "lent"; readonly waits: number }
  /** The last wait is over: it is in line for a place again. */
  | { readonly state: "returning" }
export interface Building {
  readonly state: "starting"
  readonly phase: "building"
  readonly activation: number
  readonly running: Activation
  place: Place
}

/** `state` is what a snapshot shows, `phase` what the host has to tell apart within it. */
export type Status =
  | { readonly state: "waiting" }
  /** `origin` is the context of the change that made it start, not of the one that frees its place. */
  | { readonly state: "starting"; readonly phase: "queued"; readonly activation: number; origin?: Context.Context<never> }
  | Building
  /** The build has failed. Its children stop under `drive`, then its scope closes. */
  | { readonly state: "starting"; readonly phase: "clearing"; readonly activation: number; readonly running: Activation; readonly drive: Drive }
  | { readonly state: "active"; readonly running: Activation; readonly services: Context.Context<never> }
  | Stopping
  | { readonly state: "failed"; readonly phase: "settled"; readonly failure: Failure; readonly leaks: ReadonlyArray<Leak> }
  /** What failed in its cleanup runs again. `over` tells only that this has ended; every other operation waits for it. */
  | { readonly state: "failed"; readonly phase: "cleaning"; readonly failure: Failure; readonly over: Deferred.Deferred<void> }
  | { readonly state: "disabled" }

/** Whether a child lives as long as the run that mounted it, or the host removes it before. */
export type Bond =
  | { readonly state: "kept" }
  | { readonly state: "leaving"; readonly by: "sub-scope" | "unmount"; readonly drive: Drive }

export interface Registration {
  def: Plugin.Any
  /** Of a child: the run of the plugin that mounted it, and the record of that. */
  readonly parent?: Owner & { readonly mounted: Origin; bond: Bond }
  override?: Override
  /** Held for a `replace` that still waits to see whether `def` starts. */
  fallback?: { readonly def: Plugin.Any; readonly override: Override | undefined }
  status: Status
  lastBuildMs?: number
  /** Of the build or close that runs now. */
  correlation?: string | undefined
  /** The operation in flight on this plugin, also while it is parked. */
  pending?: Flight
  /** Set while a `reconfigure` reads its configuration; done when it has decided. Later calls wait for it, so that they stay later. */
  configuring?: Deferred.Deferred<void>
  /** The `seq` of the event that told its latest stop. */
  stopSeq?: number
  /** Failed builds in a row that were discarded because a provider left or an operation came (BEH-BR-039). */
  discardedFailures: number
}

/** One run of one plugin. */
export interface Owner { readonly registration: Registration; readonly running: Activation }
/** Whose code the fiber runs: for whatever registers something in the name of a plugin. It proves nothing about who asks. */
export const ActivePlugin = Context.Reference<Option.Option<Owner>>("@bridger/core/ActivePlugin", { defaultValue: Option.none })

/** The run has ended or begun to: it mounts nothing any more, and what it mounted goes (BEH-BR-121). */
export const isOver = ({ registration: { status }, running }: Owner): boolean => {
  switch (status.state) {
    case "starting": return status.phase !== "building" || status.running !== running
    case "active": return status.running !== running
    case "waiting": case "stopping": case "failed": case "disabled": return true
  }
}
/** The build of this very run, while it lasts. */
export const buildOf = ({ registration: { status }, running }: Owner): Building | undefined => {
  switch (status.state) {
    case "starting": return status.phase === "building" && status.running === running ? status : undefined
    case "waiting": case "active": case "stopping": case "failed": case "disabled": return undefined
  }
}
export const isQueued = (status: Status) => status.state === "starting" && status.phase === "queued"
/** A build of it has begun and not ended, one that has failed and is being cleared included. */
export const isUnderway = (status: Status) => status.state === "starting" && status.phase !== "queued"
export const holdsPlace = (status: Status) => status.state === "starting" && status.phase === "building" && status.place.state === "held"
export const isCleaning = (status: Status) => status.state === "failed" && status.phase === "cleaning"
/** What `r` goes under, and with it all that goes with it. Nothing for one that is up, builds or is at rest. */
export const driveOf = ({ status }: Registration): Drive | undefined => {
  switch (status.state) {
    case "stopping": return status.drive
    case "starting": return status.phase === "clearing" ? status.drive : undefined
    case "waiting": case "active": case "failed": case "disabled": return undefined
  }
}
/** It has no scope, and no code of it runs: it can be forgotten in one step. */
export const isAtRest = (status: Status): boolean => {
  switch (status.state) {
    case "waiting": case "disabled": return true
    case "starting": return isQueued(status)
    case "failed": return !isCleaning(status)
    case "active": case "stopping": return false
  }
}
/** Until its scope has closed (`ended` tells), or what had failed in its cleanup has run again (`cleanAgain` tells). */
export const untilAtRest = ({ status }: Registration): Effect.Effect<void> => {
  switch (status.state) {
    case "waiting": case "disabled": return Effect.void
    case "starting": return status.phase === "queued" ? Effect.void : Deferred.await(status.running.ended)
    case "active": case "stopping": return Deferred.await(status.running.ended)
    case "failed": return status.phase === "cleaning" ? Deferred.await(status.over) : Effect.void
  }
}
/** The run that has not ended yet, one that is stopping included. */
export const runOf = ({ status }: Registration): Activation | undefined => "running" in status ? status.running : undefined

export const nameOf = ({ def }: Registration): PluginId => ({ id: def.id, realm: REALM })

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

/** The definition that a `replace` will put in place, unless it waits for a stop that is not its own (BEH-BR-074). */
export const incoming = ({ pending, status }: Registration): Plugin.Any | undefined => status.state === "stopping" && status.system ? undefined : pending?.def

/**
 * What a plugin holds the services and dependencies of. Any state but `disabled` counts, so that timing never decides who
 * provides a service (BEH-BR-019), and a `replace` holds those of every definition it may still put in place (BEH-BR-050).
 */
const held = (r: Registration): ReadonlyArray<Plugin.Any> => r.status.state === "disabled" ? [] : [r.def, incoming(r), incoming(r) && r.pending?.fallback, r.fallback?.def].filter((def) => def !== undefined)
const holderOf = ({ plugins }: Registry, serviceId: string, except: string): Registration | undefined => {
  for (const r of plugins.values()) if (r.def.id !== except && held(r).some(({ provides }) => provides.some((k) => k.key === serviceId))) return r
  return undefined
}

/** The ids along a cycle that `def` would close, as a child also depends on its parent. The registered plugins have none, so every new cycle passes through `def`. */
const cycleThrough = (registry: Registry, def: Plugin.Any, parent: Registration | undefined): ReadonlyArray<string> | undefined => {
  const seen = new Set<string>()
  const visit = (at: ReadonlyArray<Plugin.Any>, parent: Registration | undefined, path: ReadonlyArray<string>): ReadonlyArray<string> | undefined => {
    const required = at.flatMap(({ requires }) => requires)
    if (parent?.def.id === def.id || required.some(({ key }) => def.provides.some((k) => k.key === key))) return path
    for (const next of [...required.map(({ key }) => holderOf(registry, key, def.id)), parent]) {
      if (next === undefined || seen.has(next.def.id)) continue
      seen.add(next.def.id)
      const cycle = visit(held(next), next.parent?.registration, [...path, next.def.id])
      if (cycle) return cycle
    }
    return undefined
  }
  return visit([def], parent, [def.id])
}

/** The first failing check, in the order of BEH-BR-018. A disabled plugin holds no service, so the last two wait for `enable`. */
export const checkInstall = (registry: Registry, def: Plugin.Any, disabled: boolean, parent?: Registration): InstallError | undefined => {
  const invalid = checkDefinition(def)
  if (invalid) return invalid
  if (registry.plugins.has(def.id)) return new DuplicatePlugin({ id: def.id, realm: REALM })
  return checkAgain(registry, def, disabled, parent)
}
/** For a plugin that is installed: the checks that do not concern its name, against all other plugins (BEH-BR-050, 062). */
export const checkAgain = (registry: Registry, def: Plugin.Any, disabled: boolean, parent = registry.plugins.get(def.id)?.parent?.registration): InstallError | undefined => {
  const invalid = checkDefinition(def)
  if (invalid || disabled) return invalid
  for (const { key: serviceId } of def.provides) {
    if (registry.base.mapUnsafe.has(serviceId)) return new DuplicateProvider({ serviceId, provider: "base" })
    const holder = holderOf(registry, serviceId, def.id)
    if (holder) return new DuplicateProvider({ serviceId, provider: nameOf(holder) })
  }
  const cycle = cycleThrough(registry, def, parent)
  return cycle && new DependencyCycle({ path: cycle.map((id) => ({ id, realm: REALM })) })
}
