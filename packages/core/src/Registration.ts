// What one plugin is doing, and the questions that its own registration answers (references/core behaviours 04 to 08). The host alone changes it.
import { Context, Deferred, Effect, Equal, Option, type Exit, type Scope, type SubscriptionRef } from "effect"
import type { Origin } from "./Attribution.js"
import type { ConfigChange, ConfigMove } from "./Audit.js"
import { CleanupError, Conflict, type Leased, type OperationError } from "./Errors.js"
import type { OnDrainTimeout } from "./Handle.js"
import type { Interception, Interceptions } from "./Interception.js"
import type { KeptFinalizers } from "./internal/keepFinalizers.js"
import type { Placed } from "./Places.js"
import { isSameKey } from "./Contract.js"
import type * as Plugin from "./Plugin.js"
import type { Realm } from "./Realm.js"
import type { Locked } from "./Revisions.js"
import type { CleanupFailure, Health, PluginFailure, PluginId } from "./Snapshot.js"

/** What leases can be held on: an activation, a listener of the event bus, a contribution to a registry, or a value of a generation. */
export interface Held {
  readonly leases: Set<Lease>
}
/** What a lease uses of a thing, and the plugin whose that is. */
export interface LeasedOn { readonly of: Leased; readonly plugin?: PluginId }
/** Granted for one call or one scope, on all that it needs: such as every plugin that provides one of its services. */
export interface Lease {
  /** With what it uses of each: of a plugin, the first service by id. */
  readonly on: Map<Held, LeasedOn>
  /** The run whose own code holds it, if one does: it ends with that run at the latest. */
  readonly by: Option.Option<Owner>
  /** Ends the holder's work, finalizers included. */
  readonly interrupt: Effect.Effect<void>
  /** Set once the host has taken the lease back: what had to go. */
  revoked?: Leased
  /** Ends its measurement. */
  over?: () => void
  /** Done when it ends, if somebody waits for that. */
  ended?: Deferred.Deferred<void>
}

/** One operation, or the shutdown: under its limits its own stop and those of all dependents run (BEH-BR-079). */
export interface Drive {
  /** The plugin the call named; absent for the shutdown. */
  readonly target?: Registration
  /** Ends when a wait of this drive has lasted too long. Then the leases are taken back, unless a `Flight` says otherwise. */
  readonly expiry: Effect.Effect<void>
  /** For whoever waits for the end alone. How it ended is for the callers of a `Flight` to see. */
  readonly over: Deferred.Deferred<void>
  readonly origin: Origin
  /** Its outcome is decided; `over` follows once a snapshot shows it. */
  settled: boolean
}
/** The plugin's own raw configuration, which takes the place of the source. */
export interface Override { readonly raw: unknown; /** What a record said of it when it was stored. */ readonly change?: ConfigChange; /** Every field that a record named since the source last counted: to drop this gives them all back. */ readonly fields?: ReadonlyArray<string> }
/** None, for the source, is not the same as one that is `undefined`. */
export const isSameConfig = (a: Override | undefined, b: Override | undefined) => a && b ? Equal.equals(a.raw, b.raw) : a === b
/** The configuration that an operation gives the plugin for its own. Without `override` the source counts again. */
export interface Own { readonly override: Override | undefined; /** What it changes; absent when nobody records or approves it, and when it clears nothing. */ readonly change?: ConfigChange | undefined }
/** An operation that stops the plugin, with what it brings. That takes effect only when the operation does, so one that is ended leaves nothing to undo. */
export type Request =
  | { readonly operation: "remove" | "disable" }
  /** `config`: that of a `reconfigure` which has joined it. */
  | { readonly operation: "restart"; readonly config?: Own }
  | { readonly operation: "reconfigure"; readonly config: Own }
  | Replacing
export interface Replacing {
  readonly operation: "replace"
  /** What it puts in place. */
  readonly def: Plugin.Any
  /** What takes its place again should it fail. Made once for each call, so that it tells one `replace` from another by the same definition. */
  readonly fallback?: { readonly def: Plugin.Any }
  readonly config: Own
}
/** The configuration that the plugin gets with it; nothing when it keeps the one it has. */
export const configOf = (request: Request): Own | undefined => {
  switch (request.operation) {
    case "remove": case "disable": return undefined
    case "restart": case "reconfigure": case "replace": return request.config
  }
}
/** What `first`, in flight, has to do once `later` has joined it: the same, but for a value that `later` brings. */
export const joinedBy = (first: Request, later: Request): Request => {
  switch (first.operation) {
    case "restart": case "reconfigure": return later.operation === "reconfigure" ? { ...first, config: later.config } : first
    case "remove": case "disable": case "replace": return first
  }
}
/** How a change ended: what the caller gets, and what only the record of it tells. */
export interface Outcome<A, E> {
  readonly exit: Exit.Exit<A, E>
  /** Beyond success or failure. "joined": it shares the outcome of the call `by`. "overtaken": the request `by` took over. */
  readonly how?: { readonly as: "noop" } | { readonly as: "joined" | "overtaken"; readonly by: Origin }
  /** That of the parked request it carries on, when it brings none itself. */
  readonly configChange?: ConfigChange | undefined
  readonly configFrom?: ConfigMove | undefined
  /** The record of the parked request that it carries on. */
  readonly resumes?: string | undefined
}
/** An operation in flight on a plugin. */
export interface Flight extends Drive {
  /** The plugin the call named. */
  readonly target: Registration
  /** Another one once a `reconfigure` has joined it. */
  request: Request
  readonly onDrainTimeout: OnDrainTimeout
  /** For its callers; the one who began it adds what it carried on. */
  readonly outcome: Deferred.Deferred<Outcome<void, OperationError>>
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
  /** Once over it does not run again. */
  state: "running" | "between restarts" | "over"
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
  /** What it has added to registries, until that is removed. A registry shows it while the run lasts, and is told by `refresh` when that begins or ends. */
  readonly contributions: Set<{ readonly registry: string; readonly id: string; readonly refresh: Effect.Effect<void> }>
  background: ReadonlyArray<Background>
  health: Health
  /** In a row. */
  failedChecks: number
  /** What it does while other services are there. `running`: from the start of a run until what that acquired is released. */
  reactive: ReadonlyArray<{ readonly name: string; readonly keys: ReadonlyArray<string>; running: boolean }>
  /** The first time the plugin reported itself broken, with the event that told it. Kept while another stop runs, which may be aborted. */
  signal?: { readonly message: string; readonly seq?: number }
}

/** The latest decoded configuration of a run. */
export type RunConfig = SubscriptionRef.SubscriptionRef<unknown>
/** What a build has made. */
export interface Built {
  /** What it provides. */
  readonly services: Context.Context<never>
  /** The services it requires, as it was given them: wrapped for it. */
  readonly captured: Context.Context<unknown>
  readonly config: RunConfig
}

export interface Stopping {
  readonly state: "stopping"
  readonly running: Activation
  /** It provides this again if the stop is aborted. */
  readonly built: Built
  /**
   * "draining": admits nobody, until all that stops for the same call has drained. "parked": the same, but nobody waits for that: a
   * call, a provider's stop or the shutdown takes it up again (BEH-BR-074). In both nothing has closed, so the stop can be undone,
   * and its drive is a `Flight`. "ending": it can not any more. It closes once its dependents have and its leases have ended. A stop
   * that nobody could undo begins here. "closing": the scope has begun to close, so nobody can take the stop over either.
   */
  readonly phase: "draining" | "parked" | "ending" | "closing"
  /** The `seq` of the event that told of it. */
  readonly seq: number
  /** Begun because a provider left. An operation that took it up is decided only when it is over (BEH-BR-073). */
  readonly system: boolean
  /** The plugin broke while it ran: where it goes. Such a stop takes the leases back at its limit, so it never parks (BEH-BR-095). */
  readonly failure?: PluginFailure
  /** Of a build that was discarded, one that nobody waits for: nobody ever held the plugin, so it closes at once. */
  readonly drive: Drive
  /** Of a build that was discarded: the operation that has waited for it. Any other has its stop run under itself, as its `drive`. */
  readonly awaitedBy?: Flight | undefined
}

/** `madeReadyIn` is the context of the change that made it start, not of the one that frees its place. */
export interface Queued { readonly state: "starting"; readonly phase: "queued"; readonly activation: number; madeReadyIn?: Context.Context<never> }
export interface Building extends Placed {
  readonly state: "starting"
  readonly phase: "building"
  readonly activation: number
  readonly running: Activation
  /** Nothing until the build has read it. */
  config: RunConfig | undefined
  /** The operation that stops the plugin once the build has ended. */
  readonly awaitedBy?: Flight | undefined
}
/** The build has failed. Its children stop under `drive`, then its scope closes. */
export interface Clearing {
  readonly state: "starting"
  readonly phase: "clearing"
  readonly activation: number
  readonly running: Activation
  /** Nothing when the build failed before it had read it. */
  readonly config: RunConfig | undefined
  readonly drive: Drive
  /** As in `Building`. */
  readonly awaitedBy?: Flight | undefined
}

export interface Active {
  readonly state: "active"
  readonly running: Activation
  readonly built: Built
  /** Done when the plugin stops being active; another one when that is aborted. */
  readonly leaving: Deferred.Deferred<void>
}

/** It did not start, or broke while it ran. It holds nothing. */
export interface Broken { readonly state: "failed"; readonly phase: "broken"; readonly failure: PluginFailure }
/** Its cleanup failed: `leaks` is what it may still hold, never empty. */
export interface Leaked { readonly state: "failed"; readonly phase: "leaked"; readonly failure: CleanupFailure; readonly leaks: ReadonlyArray<Leak> }

/** `state` is what a snapshot shows, `phase` what the host has to tell apart within it. */
export type Status =
  | { readonly state: "waiting" }
  | Queued
  | Building
  | Clearing
  | Active
  | Stopping
  | Broken
  | Leaked
  /** What failed in its cleanup runs again. `over` tells only that this has ended; every other operation waits for it. */
  | { readonly state: "failed"; readonly phase: "cleaning"; readonly failure: CleanupFailure; readonly over: Deferred.Deferred<void> }
  | { readonly state: "disabled" }

/** Whether a child lives as long as the run that mounted it, or the host removes it before. */
export type Bond =
  | { readonly state: "kept" }
  | { readonly state: "leaving"; readonly by: "sub-scope" | "unmount"; readonly drive: Drive }

export interface Registration {
  def: Plugin.Any
  readonly realm: Realm
  /** Of a child: the run of the plugin that mounted it, and the record of that. */
  readonly parent?: Owner & { readonly mounted: Origin; bond: Bond }
  /** Given with its own installation, or with that of the plugin that mounted it. */
  readonly intercept: { readonly source: "install" | "inherited"; readonly list: Interceptions }
  /** Of one that a `reconcile` installed: the scope of that. */
  readonly scope?: string
  override?: Override
  /** Held for a `replace` that still waits to see whether `def` starts. */
  fallback?: { readonly asked: NonNullable<Replacing["fallback"]>; readonly override: Override | undefined }
  /** Written by `become` alone. */
  readonly status: Status
  lastBuildMs?: number
  /** Of the build or close that runs now. */
  correlation?: string | undefined
  /** Set while a `reconfigure` or a `replace` reads its configuration; done when it has decided. Later calls wait for it, so that they stay later. */
  configuring?: Deferred.Deferred<void>
  /** Failed builds in a row that were discarded because a provider left or an operation came (BEH-BR-039). */
  discardedFailures: number
}

/**
 * The one way into another state or phase, only by the fiber that has the lock of `Revisions`: `lock` proves it. What a snapshot shows changes as
 * part of a commit, except for what is true when nothing can be published any more; "closing" and "cleaning" are not shown.
 */
export const become = (lock: Locked, r: { status: Status }, status: Status) => {
  lock.assertLocked()
  r.status = status
}

/** Lets an operation wait for a build that goes on. In place, as the build itself holds on to its status. */
export const awaitBuild = (lock: Locked, build: { awaitedBy?: Flight | undefined }, flight: Flight) => {
  lock.assertLocked()
  build.awaitedBy = flight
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
/** Active in this very run: what fails now is no part of a build or of a stop. */
export const isUp = ({ registration: { status }, running }: Owner) => status.state === "active" && status.running === running
/** The build of this very run, while it lasts. */
export const buildOf = ({ registration: { status }, running }: Owner): Building | undefined => {
  switch (status.state) {
    case "starting": return status.phase === "building" && status.running === running ? status : undefined
    case "waiting": case "active": case "stopping": case "failed": case "disabled": return undefined
  }
}
export const isQueued = (status: Status): status is Queued => status.state === "starting" && status.phase === "queued"
/** A build of it has begun and not ended, one that has failed and is being cleared included. */
export const isUnderway = (status: Status): status is Building | Clearing => status.state === "starting" && status.phase !== "queued"
export const isBuilding = (status: Status): status is Building => status.state === "starting" && status.phase === "building"
/** Its stop waits for somebody to take it up again. */
export const isParked = (status: Status): status is Stopping & { readonly phase: "parked" } => status.state === "stopping" && status.phase === "parked"
/** Nothing of it has closed, nor of what goes with it: its stop can be undone. */
export type Returnable = Stopping & { readonly phase: "draining" | "parked" }
export const canReturn = (status: Status): status is Returnable => {
  switch (status.state) {
    case "stopping": switch (status.phase) {
      case "draining": case "parked": return true
      case "ending": case "closing": return false
    }
    case "waiting": case "starting": case "active": case "failed": case "disabled": return false
  }
}
export const isCleaning = (status: Status) => status.state === "failed" && status.phase === "cleaning"
/** Something of it still runs that ends by itself. */
export const isBusy = (status: Status): boolean => {
  switch (status.state) {
    case "starting": return true
    case "stopping": return !isParked(status)
    case "failed": return isCleaning(status)
    case "waiting": case "active": case "disabled": return false
  }
}
/** What `r` goes under, and with it all that goes with it. Nothing for one that is up, builds or is at rest. */
export const driveOf = ({ status }: Registration): Drive | undefined => {
  switch (status.state) {
    case "stopping": return status.drive
    case "starting": return status.phase === "clearing" ? status.drive : undefined
    case "waiting": case "active": case "failed": case "disabled": return undefined
  }
}
export const isFlight = (drive: Drive): drive is Flight => "outcome" in drive
/** The operation in flight on `r`, also while it is parked, if this is what `r` does. */
export const pendingIn = (r: Registration, status: Status | Omit<Stopping, "seq">): Flight | undefined => {
  switch (status.state) {
    case "starting": return status.phase === "queued" ? undefined : status.awaitedBy
    // Else it stops for another plugin, or for the host.
    case "stopping": return status.awaitedBy ?? (isFlight(status.drive) && status.drive.target === r ? status.drive : undefined)
    case "waiting": case "active": case "failed": case "disabled": return undefined
  }
}
export const pendingOf = (r: Registration) => pendingIn(r, r.status)
/** It has no scope, and no code of it runs: it can be forgotten in one step. */
export const isAtRest = (status: Status): boolean => {
  switch (status.state) {
    case "waiting": case "disabled": return true
    case "starting": return isQueued(status)
    case "failed": return !isCleaning(status)
    case "active": case "stopping": return false
  }
}
/** What a close of the host does with a plugin. Whatever it leaves alone it waits for, but for a leak (BEH-BR-105). */
export type AtClose =
  | { readonly kind: "stops"; readonly status: Active }
  /** Its stop goes on under the limit of the close. */
  | { readonly kind: "takes over"; readonly status: Stopping }
  | { readonly kind: "resumes"; readonly status: Stopping }
  /** Its scope closes already, which nobody can begin again. */
  | { readonly kind: "lets close"; readonly status: Stopping }
  | { readonly kind: "forgets" }
  /** A build, or a cleanup that runs again, ends by itself. */
  | { readonly kind: "lets end" }
  /** Its leak is still unresolved, so it stays visible. */
  | { readonly kind: "keeps" }
export const verdictOnClose = (status: Status): AtClose => {
  switch (status.state) {
    case "waiting": case "disabled": return { kind: "forgets" }
    case "starting": switch (status.phase) {
      case "queued": return { kind: "forgets" }
      case "building": case "clearing": return { kind: "lets end" }
    }
    case "active": return { kind: "stops", status }
    case "stopping": switch (status.phase) {
      case "draining": case "ending": return { kind: "takes over", status }
      case "parked": return { kind: "resumes", status }
      case "closing": return { kind: "lets close", status }
    }
    case "failed": switch (status.phase) {
      case "broken": return { kind: "forgets" }
      case "leaked": return { kind: "keeps" }
      case "cleaning": return { kind: "lets end" }
    }
  }
}
/** What the removal of a child does with it. */
export type AtRemoval =
  /** It is at rest (`isAtRest`), leaked as it may be. */
  | { readonly kind: "forgets" }
  | { readonly kind: "stops"; readonly status: Active }
  /** A build is left to end, and a stop that somebody else began too. */
  | { readonly kind: "waits"; readonly running: Activation }
  /** `cleanAgain` drops it when it is through. */
  | { readonly kind: "lets end" }
export const verdictOnRemoval = (status: Status): AtRemoval => {
  switch (status.state) {
    case "waiting": case "disabled": return { kind: "forgets" }
    case "starting": return status.phase === "queued" ? { kind: "forgets" } : { kind: "waits", running: status.running }
    case "active": return { kind: "stops", status }
    case "stopping": return { kind: "waits", running: status.running }
    case "failed": return isCleaning(status) ? { kind: "lets end" } : { kind: "forgets" }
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
/** The stop that has begun and not ended, parked or not. */
export const stopOf = ({ status }: Registration): Stopping | undefined => {
  switch (status.state) {
    case "stopping": return status
    case "waiting": case "starting": case "active": case "failed": case "disabled": return undefined
  }
}
/** Its stop is the host's: an operation that took it up is decided only when it is over (BEH-BR-074). */
export const isHostStop = (r: Registration): boolean => stopOf(r)?.system === true
/** The run that has not ended yet, one that is stopping included. */
export const runOf = ({ status }: Registration): Activation | undefined => "running" in status ? status.running : undefined
/** The configuration that its run has; nothing when there is no run, or its build has not read it. */
export const runConfigOf = ({ status }: Registration): RunConfig | undefined => {
  switch (status.state) {
    case "starting": return status.phase === "queued" ? undefined : status.config
    case "active": case "stopping": return status.built.config
    case "waiting": case "failed": case "disabled": return undefined
  }
}
export const nameOf = ({ def, realm }: Pick<Registration, "def" | "realm">): PluginId => ({ id: def.id, realm: realm.id })

/** Why it could not be cleaned up, if that is so. */
export const leakOf = (r: Registration): CleanupError | undefined => {
  if (r.status.state !== "failed") return undefined
  switch (r.status.phase) {
    case "broken": return undefined
    case "leaked": case "cleaning": return cleanupError(r, r.status.failure)
  }
}
export const cleanupError = (r: Registration, { causes, message }: CleanupFailure) => new CleanupError({ ...nameOf(r), message, causes })
export const conflict = (r: Registration, pending: Conflict["pending"]) => new Conflict({ ...nameOf(r), pending })
/** The `replace` that will put its definition in place, unless it waits for a stop that is not its own (BEH-BR-074). */
export const incoming = (r: Registration): Replacing | undefined => {
  const request = pendingOf(r)?.request
  return request?.operation !== "replace" || isHostStop(r) ? undefined : request
}

/** All that may wrap a service for `r`, the innermost first (BEH-BR-151). */
export const interceptionsOf = ({ intercept, realm }: Registration): ReadonlyArray<{ readonly source: "realm" | "install" | "inherited"; readonly interception: Interception<unknown> }> => [
  ...realm.interceptors.map((interception) => ({ source: "realm" as const, interception })),
  ...intercept.list.map((interception) => ({ source: intercept.source, interception }))
]
const isFor = <S>(interception: Interception<unknown>, { key }: Context.Key<unknown, S>): interception is Interception<S> => interception.key.key === key
/** All that the provider has to do for when `r` uses the service: the key of `r`, and that of each interception, whose `wrap` is given the service too. */
export const keysFor = (r: Registration, key: Context.Key<unknown, unknown>): Plugin.Keys => [key, ...interceptionsOf(r).flatMap(({ interception }) => isFor(interception, key) ? [interception.key] : [])]
/** The service as `r` gets it. Throws what a `wrap` throws. */
export const wrappedFor = <S>(r: Registration, key: Context.Key<unknown, S>, service: S): S => interceptionsOf(r).reduce((inner, { interception }) =>
  isFor(interception, key) ? interception.wrap(inner, { pluginId: r.def.id, realm: r.realm.id }) : inner, service)

export interface Provider {
  /** `running` and `leaving` are those of the time it was found. */
  readonly owner: "base" | Owner & { readonly leaving: Deferred.Deferred<void> }
  /** As its definition, or that of the base, lists it. */
  readonly key: Context.Key<unknown, unknown>
  /** What it provides, this service among it. */
  readonly services: Context.Context<never>
}
/** Whether the service was declared under another key object than this one of the same id, so that its type may be another (ADR-BR-011). */
export const isUnderOtherKey = ({ key: declared }: Provider, key: Context.Key<unknown, unknown>): boolean => !isSameKey(key, declared)
