// What one plugin is doing, and the questions that its own registration answers (references/core behaviours 04 to 08). The host alone changes it.
import type { EventMode } from "./internal/eventMode.js"
import { Context, Deferred, type Duration, Effect, Equal, Option, type Exit, type Scope, type SubscriptionRef } from "effect"
import type { Annotations } from "./Annotations.js"
import type { Origin } from "./Attribution.js"
import type { ConfigChange, ConfigMove } from "./Audit.js"
import { CleanupError, Conflict, type Leased, type OperationError } from "./Errors.js"
import type { OnDrainTimeout } from "./Handle.js"
import type { EventIdentity } from "./Contract.js"
import type { HostLink } from "./HostLink.js"
import type { Interceptions } from "./Interception.js"
import type { KeptFinalizers } from "./internal/keepFinalizers.js"
import { only } from "./internal/only.js"
import type { LazyTrigger } from "./internal/manifest.js"
import type { PluginPrincipal } from "./internal/principal.js"
import type { Placed } from "./Places.js"
import * as Plugin from "./Plugin.js"
import type { Policy } from "./Policy.js"
import type { Realm } from "./Realm.js"
import type { Locked } from "./Revisions.js"
import type { CleanupFailure, Health, Holder, PluginFailure, PluginId, PrincipalRef, Resource } from "./Snapshot.js"

/** What leases can be held on: an activation, a listener of the event bus, a contribution to a registry, or a value of a generation. */
export interface Held {
  readonly leases: Set<Lease>
  /** Hears each time that the last lease ends. */
  freed?: () => void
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

/** Who has these leases on `held`, by what they use of it. */
export const holdersOf = (held: Held, leases: Iterable<Lease>): ReadonlyArray<Holder> => {
  const all = new Map<string, Holder>()
  for (const { by, on } of leases) {
    const of = on.get(held)?.of, holder = Option.getOrUndefined(Option.map(by, ({ registration }) => nameOf(registration)))
    if (!of) continue
    const key = JSON.stringify([of, holder])
    all.set(key, { of, ...only("by", holder), leases: (all.get(key)?.leases ?? 0) + 1 })
  }
  return [...all.values()]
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
/** Part of an operation that starts the plugin anew: the next run starts without the state of the last, also where that would be handed on (BEH-BR-353). */
interface Cold { readonly cold?: true }
/** An operation that stops the plugin, with what it brings. That takes effect only when the operation does, so one that is ended leaves nothing to undo. */
export type Request =
  | Removing
  | { readonly operation: "disable" }
  /** `config`: that of a `reconfigure` which has joined it. */
  | { readonly operation: "restart"; readonly config?: Own } & Cold
  | { readonly operation: "reconfigure"; readonly config: Own } & Cold
  | Replacing
export interface Removing {
  readonly operation: "remove"
  /** What becomes of the plugin when its own cleanup fails: kept as failed, until somebody acknowledges the leak by another `remove`, or forgotten at once with the leak on record (BEH-BR-047). */
  readonly onLeak: "keep" | "acknowledge"
}
/** What takes the place of a new definition again should that not stand. Made once for each call, so that it tells one `replace` from another by the same definition. */
export interface WayBack {
  /** "rollback": the same call brings it back. "undo": a list does, by a `replace` of its own. */
  readonly by: "rollback" | "undo"
  readonly def: Plugin.Installable
}
/** The one that the call itself brings back. It is checked with the new definition, and its services are kept for it. That of a list ran before, and is checked once it is due. */
export const rollbackOf = (wayBack: WayBack | undefined): WayBack | undefined => {
  switch (wayBack?.by) {
    case "rollback": return wayBack
    case "undo": case undefined: return undefined
  }
}
export interface Replacing extends Cold {
  readonly operation: "replace"
  /** What it puts in place. */
  readonly def: Plugin.Installable
  readonly wayBack?: WayBack
  readonly config: Own
}
/** The configuration that the plugin gets with it; nothing when it keeps the one it has. */
export const configOf = (request: Request): Own | undefined => {
  switch (request.operation) {
    case "remove": case "disable": return undefined
    case "restart": case "reconfigure": case "replace": return request.config
  }
}
export const isCold = (request: Request): boolean => {
  switch (request.operation) {
    case "remove": case "disable": return false
    case "restart": case "reconfigure": case "replace": return request.cold === true
  }
}
/** What `first`, in flight, has to do once `later` has joined it: the same, but for a value that `later` brings, and for a leak that `later` acknowledges. */
export const joinedBy = (first: Request, later: Request): Request => {
  switch (first.operation) {
    case "restart": case "reconfigure": return later.operation === "reconfigure" ? { ...first, config: later.config } : first
    case "remove": return later.operation === "remove" && later.onLeak === "acknowledge" ? later : first
    case "disable": case "replace": return first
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
  /** The resource that it was to release, when `Plugin.Runtime.acquire` has one. */
  readonly label?: string
  /** Runs the finalizer again; absent when it was not kept, or still runs. */
  readonly again?: Effect.Effect<void>
}

/** What a plugin has acquired with a name for it. */
export interface Acquired {
  readonly label: string
  readonly irreversible: boolean
  state: Resource["state"]
}

/** Work that a plugin runs beside answering calls. */
export interface Background {
  readonly name: string
  readonly policy: "fail-plugin" | "restart" | "ignore"
  restarts: number
  /** Once over it does not run again. */
  state: "running" | "between restarts" | "over"
  /** Begun with `start`, for somebody who called: until it is over the plugin is in use. */
  readonly isAsked: boolean
}

export interface HealthCheck {
  readonly check: Effect.Effect<unknown, unknown, Scope.Scope>
  readonly every: Duration.Input
  readonly timeout: Duration.Input
  readonly failureThreshold: number
}
/** One run of a plugin, from the start of its build to the close of its scope. */
export interface Activation extends Held {
  readonly number: number
  readonly principal: PluginPrincipal
  /** By service id, as captured when the build began; they do not change during the activation (BEH-BR-035). */
  readonly providers: ReadonlyMap<string, Provider>
  readonly scope: Scope.Closeable
  readonly finalizers: KeptFinalizers
  /** The finalizers that have failed and are not reported yet. */
  readonly failed: Array<Leak>
  /** Done once the scope has closed. */
  readonly ended: Deferred.Deferred<void>
  /** What it listens to, as `inspect` shows it. */
  readonly listeners: Set<{ readonly key: { readonly id: string; readonly mode: EventMode }; readonly id: string; readonly priority: number; readonly dropped: number }>
  /** What it has added to registries, until that is removed. A registry shows it while the run lasts, and is told by `refresh` when that begins or ends. */
  readonly contributions: Set<{ readonly registry: string; readonly id: string; readonly policed: boolean; readonly refresh: Effect.Effect<void> }>
  /** The registries that it has made, by name, while they last. */
  readonly registries: Set<string>
  /** What it has acquired with `Plugin.Runtime.acquire`, each until it is released. */
  readonly resources: Set<Acquired>
  background: ReadonlyArray<Background>
  health: Health
  /** What the build has given to `Plugin.Runtime.checkHealth`. */
  healthCheck?: HealthCheck
  /** In a row. */
  failedChecks: number
  /** What it does while other services are there. `running`: from the start of a run until what that acquired is released. */
  reactive: ReadonlyArray<{ readonly name: string; readonly keys: ReadonlyArray<string>; running: boolean }>
  publication: Publication
  /** The first time the plugin reported itself broken, with the event that told it. Kept while another stop runs, which may be aborted. */
  signal?: { readonly message: string; readonly seq?: number }
  /** What the refusal list has said when work of the plugin was to run again: it stops for that as soon as it is active. */
  refused?: string
}

/** Whether what the build has made was ever there for others. "to come": it is not, and may never be. `begin` is what the build wants done once it is. */
export type Publication = { readonly state: "to come"; begin?: Effect.Effect<void> } | { readonly state: "done" }

/** The latest decoded configuration of a run. */
export type RunConfig = SubscriptionRef.SubscriptionRef<unknown>
/** What a build has made. */
export interface Built {
  /** What it provides, for its own use. */
  readonly services: Context.Context<never>
  /** The same for all others. */
  readonly offered: Context.Context<never>
  /** The services it requires, as it was given them: wrapped for it. */
  readonly captured: Context.Context<unknown>
  readonly config: RunConfig
}

/** Where a stop leads. */
export type Course =
  /** Where the operation wants the plugin, or whatever else stops it: `reasonOf` and `verdictOnEnd` say. */
  | { readonly kind: "asked" }
  /** It broke while it ran. */
  | { readonly kind: "broken"; readonly failure: PluginFailure }
  /** Nobody has used or required it for so long that it becomes `dormant` again (BEH-BR-252). `woken`: what starts it anew once it is. */
  | { readonly kind: "idle"; readonly woken?: Woken }
  /** The refusal list did not let its own work run again. */
  | { readonly kind: "refused"; readonly reason: string }
/** Why a dormant plugin starts, and the change that this follows from: one without a record for a root. */
export interface Woken { readonly trigger: LazyTrigger; readonly cause: Origin; /** Of a root: for which plugin somebody asked. */ readonly onBehalfOf?: PrincipalRef }

interface StopBegun {
  readonly state: "stopping"
  readonly running: Activation
  /** It provides this again if the stop is aborted. */
  readonly built: Built
  /** The `seq` of the event that told of it. */
  readonly seq: number
  /** Begun because a provider left. An operation that took it up is decided only when it is over (BEH-BR-073). */
  readonly system: boolean
  /** All but "asked" are the host's own: such a stop takes the leases back at its limit, so it never parks (BEH-BR-095). */
  readonly course: Course
  /** Of a build that was discarded: the operation that has waited for it. Any other has its stop run under itself, as its `drive`. */
  readonly awaitedBy?: Flight | undefined
}
/** Nothing of it has closed, nor of what goes with it: its stop can be undone. Only a call stops a plugin like that. */
export interface Returnable extends StopBegun {
  /**
   * "draining": admits nobody, until all that stops for the same call has drained. "parked": the same, but nobody waits for that: a
   * call, a provider's stop or the shutdown takes it up again (BEH-BR-074).
   */
  readonly phase: "draining" | "parked"
  readonly drive: Flight
}
/** Its stop can not be undone any more. One that nobody could undo begins here. */
export interface Final extends StopBegun {
  /**
   * "ending": it closes once its dependents have and its leases have ended. "exporting": both are over, and its state is taken out for the
   * run that follows. "closing": the scope has begun to close. From "exporting" on nobody can take the stop over either (`endsByItself`).
   */
  readonly phase: "ending" | "exporting" | "closing"
  /** Of a build that was discarded, one that nobody waits for: nobody ever held the plugin, so it closes at once. */
  readonly drive: Drive
}
export type Stopping = Returnable | Final
/** A stop that no event has told of yet. */
export type Unnumbered = Omit<Returnable, "seq"> | Omit<Final, "seq">

/** `revision` is that of the first snapshot that shows it. `madeReadyIn` is the context of the change that made it start, not of the one that frees its place. */
export interface Queued { readonly state: "starting"; readonly phase: "queued"; readonly activation: number; readonly revision: number; madeReadyIn?: Context.Context<never> }
export interface Building extends Placed {
  readonly state: "starting"
  readonly phase: "building"
  readonly activation: number
  readonly running: Activation
  /** Nothing until the build has read it. */
  config: RunConfig | undefined
  /** The operation that stops the plugin once the build has ended. */
  readonly awaitedBy?: Flight | undefined
  /** Done when a call with "revoke" does not wait for the build any longer. */
  readonly unwanted: Deferred.Deferred<void>
}
/** It is built, and gets the state of the run before it. Only the close of the host keeps it from going up now: a call waits for the end of this (BEH-BR-349). */
export interface Importing extends Placed {
  readonly state: "starting"
  readonly phase: "importing"
  readonly activation: number
  readonly running: Activation
  readonly config: RunConfig | undefined
  /** What the record of the handoff follows from. */
  readonly origin: Origin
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
/** Its cleanup failed: `leaks` is what the run `of` it may still hold, never empty. */
export interface Leaked { readonly state: "failed"; readonly phase: "leaked"; readonly of: Activation; readonly failure: CleanupFailure; readonly leaks: ReadonlyArray<Leak> }

/** It does not start until a call says so. `reason` is what the refusal list has said. */
export type TurnedOff = { readonly state: "disabled"; readonly by: "operator" } | { readonly state: "disabled"; readonly by: "refusal-list"; readonly reason: string }
export const OFF: TurnedOff = { state: "disabled", by: "operator" }

/** `state` is what a snapshot shows, `phase` what the host has to tell apart within it. */
export type Status =
  /** Known by its manifest alone. `woken` is there only within a change, whose end starts it (`Lazy`). */
  | { readonly state: "dormant"; readonly woken?: Woken }
  /** `since`: the record of what woke it, if it has waited from then on. Its start follows from that. */
  | { readonly state: "waiting"; readonly since?: Origin }
  | Queued
  | Building
  | Importing
  | Clearing
  | Active
  | Stopping
  | Broken
  | Leaked
  /** What failed in its cleanup runs again. `over` tells only that this has ended; every other operation waits for it. */
  | { readonly state: "failed"; readonly phase: "cleaning"; readonly of: Activation; readonly failure: CleanupFailure; readonly over: Deferred.Deferred<void> }
  | TurnedOff

/** Whether a child lives as long as the run that mounted it, or the host removes it before. */
export type Bond =
  | { readonly state: "kept" }
  | { readonly state: "leaving"; readonly by: "sub-scope" | "unmount"; readonly drive: Drive }

/** The event that woke a plugin, until its listeners are there. Its content is for them alone: nothing that the host tells may show it. */
export interface HeldEvent {
  /** The key it was dispatched with: a listener under another one of the same id may expect another payload. */
  readonly key: EventIdentity
  readonly args: ReadonlyArray<unknown>
  /** The one that it concerns, if it says so. */
  readonly realm: string | undefined
  /** The events that have led to it, itself the last. */
  readonly chain: ReadonlyArray<string>
  readonly annotations: Annotations
  readonly correlationId: Option.Option<string>
}

export interface Registration {
  /** What it was installed with. Written by `define` alone. */
  readonly def: Plugin.Installable
  /** The code of a lazy `def`, from its load until it is idle for too long. Written by `define` and `load` alone. */
  readonly loaded?: Plugin.Any
  readonly realm: Realm
  /** That of the host. */
  readonly link: HostLink
  /** At most one, and only on the way from `dormant` to `active`. */
  held?: HeldEvent
  /** Of a child: the run of the plugin that mounted it, and the record of that. */
  readonly parent?: Owner & { readonly mounted: Origin; bond: Bond }
  /** Given with its own installation, or with that of the plugin that mounted it. */
  readonly interceptions: { readonly source: "install" | "inherited"; readonly list: Interceptions }
  /** Given with its installation, and with those of the plugins that it is a part of. */
  readonly policy: Policy
  /** Of one that a `reconcile` installed: the scope of that. */
  readonly scope?: string
  override?: Override
  /** The revision in which its definition, its override, or whether an operator has turned it off last changed. Written by `Transitions` alone. */
  registeredAt: number
  /** The events for whose answer somebody waits, and that a run of it has listened to: they wait for the next one. */
  asked?: Set<string>
  /** Of the call that has put `def` in place, until that has ended. */
  wayBack?: { readonly asked: WayBack; readonly override: Override | undefined }
  /** Written by `become` alone. */
  readonly status: Status
  lastBuildMs?: number
  /** By service id, the plugins that its last run got them from. Kept after that, as a provider may come back without the service. */
  ranWith?: ReadonlyMap<string, PluginId>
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

/** Puts a definition in place; of a lazy one the code is not there yet. The same definition gives its code back. */
export const define = (lock: Locked, r: { def: Plugin.Installable; loaded?: Plugin.Any }, def: Plugin.Installable) => {
  lock.assertLocked()
  r.def = def
  delete r.loaded
}
/** As part of a commit, as a snapshot shows it. */
export const load = (lock: Locked, r: { loaded?: Plugin.Any }, code: Plugin.Any) => {
  lock.assertLocked()
  r.loaded = code
}
/** What can be built. Nothing for a lazy plugin whose code is not loaded, of which only the manifest is known. */
export const codeOf = ({ def, loaded }: Pick<Registration, "def" | "loaded">): Plugin.Any | undefined => Plugin.isLazy(def) ? loaded : def

/** Lets an operation wait for a build that goes on. In place, as the build itself holds on to its status. */
export const awaitBuild = (lock: Locked, build: { awaitedBy?: Flight | undefined }, flight: Flight) => {
  lock.assertLocked()
  build.awaitedBy = flight
}

/** Who has turned the plugin off, if it is. A call that turns off, replaces or lists a plugin treats one that only the refusal list keeps off like one that is on. */
export const turnedOffBy = (status: Status): TurnedOff["by"] | undefined => {
  switch (status.state) {
    case "disabled": return status.by
    case "dormant": case "waiting": case "starting": case "active": case "stopping": case "failed": return undefined
  }
}

/** One run of one plugin. */
export interface Owner { readonly registration: Registration; readonly running: Activation }
/** Whose code the fiber runs: for whatever registers something in the name of a plugin. It proves nothing about who asks. */
export const ActivePlugin = Context.Reference<Option.Option<Owner>>("@bridger/core/ActivePlugin", { defaultValue: Option.none })

/** The run has ended or begun to: it mounts nothing any more, and what it mounted goes (BEH-BR-121). */
export const isOver = ({ registration: { status }, running }: Owner): boolean => {
  switch (status.state) {
    case "starting": return !isBuilding(status) || status.running !== running
    case "active": return status.running !== running
    case "dormant": case "waiting": case "stopping": case "failed": case "disabled": return true
  }
}
/** Whether the scope of this very run stays open for its leases: a stop waits for them before it closes that, where the end of a build does not. */
export const isHeldOpen = ({ registration: { status }, running }: Owner): boolean => {
  switch (status.state) {
    case "starting": return isBuilding(status) && status.running === running
    case "active": return status.running === running
    case "stopping": switch (status.phase) {
      case "draining": case "parked": case "ending": case "exporting": return status.running === running
      case "closing": return false
    }
    case "dormant": case "waiting": case "failed": case "disabled": return false
  }
}
/** Active in this very run: what fails now is no part of a build or of a stop. */
export const isUp = ({ registration: { status }, running }: Owner) => status.state === "active" && status.running === running
/** Code may still run for it: it is not over before its scope has closed, and what failed of that may run again. */
export const mayAct = ({ registration: { status }, running }: Owner) => !Deferred.isDoneUnsafe(running.ended) || (status.state === "failed" && status.phase === "cleaning" && status.of === running)
/** The build of this very run, while it lasts. */
export const buildOf = ({ registration: { status }, running }: Owner): Building | Importing | undefined => {
  switch (status.state) {
    case "starting": return isBuilding(status) && status.running === running ? status : undefined
    case "dormant": case "waiting": case "active": case "stopping": case "failed": case "disabled": return undefined
  }
}
export const isQueued = (status: Status): status is Queued => status.state === "starting" && status.phase === "queued"
/** A build of it has begun and not ended, one that has failed and is being cleared included. */
export const isUnderway = (status: Status): status is Building | Importing | Clearing => status.state === "starting" && status.phase !== "queued"
/** It has its place among the builds, and is not over: what it is built with the state of the run before it goes in is a part of that. */
export const isBuilding = (status: Status): status is Building | Importing => {
  switch (status.state) {
    case "starting": switch (status.phase) {
      case "building": case "importing": return true
      case "queued": case "clearing": return false
    }
    case "dormant": case "waiting": case "active": case "stopping": case "failed": case "disabled": return false
  }
}
/** The step that ends this run has it for itself: nobody can take the stop over, whoever asks. */
export const endsByItself = ({ phase }: Stopping): boolean => {
  switch (phase) {
    case "draining": case "parked": case "ending": return false
    case "exporting": case "closing": return true
  }
}
/** Its stop waits for somebody to take it up again. */
export const isParked = (status: Status): status is Stopping & { readonly phase: "parked" } => status.state === "stopping" && status.phase === "parked"
export const canReturn = (status: Status): status is Returnable => {
  switch (status.state) {
    case "stopping": switch (status.phase) {
      case "draining": case "parked": return true
      case "ending": case "exporting": case "closing": return false
    }
    case "dormant": case "waiting": case "starting": case "active": case "failed": case "disabled": return false
  }
}
export const isCleaning = (status: Status) => status.state === "failed" && status.phase === "cleaning"
/** Something of it still runs that ends by itself. */
export const isBusy = (status: Status): boolean => {
  switch (status.state) {
    case "starting": return true
    case "stopping": return !isParked(status)
    case "failed": return isCleaning(status)
    case "dormant": case "waiting": case "active": case "disabled": return false
  }
}
/** What `r` goes under, and with it all that goes with it. Nothing for one that is up, builds or is at rest. */
export const driveOf = ({ status }: Registration): Drive | undefined => {
  switch (status.state) {
    case "stopping": return status.drive
    case "starting": return status.phase === "clearing" ? status.drive : undefined
    case "dormant": case "waiting": case "active": case "failed": case "disabled": return undefined
  }
}
export const isFlight = (drive: Drive): drive is Flight => "outcome" in drive
/** The operation in flight on `r`, also while it is parked, if this is what `r` does. */
export const pendingIn = (r: Registration, status: Status | Unnumbered): Flight | undefined => {
  switch (status.state) {
    case "starting": switch (status.phase) {
      case "building": case "clearing": return status.awaitedBy
      // A call that comes while it imports is not in flight before that is over, and one that came before has kept it from that.
      case "queued": case "importing": return undefined
    }
    // Else it stops for another plugin, or for the host.
    case "stopping": return status.awaitedBy ?? (isFlight(status.drive) && status.drive.target === r ? status.drive : undefined)
    case "dormant": case "waiting": case "active": case "failed": case "disabled": return undefined
  }
}
export const pendingOf = (r: Registration) => pendingIn(r, r.status)
/** It has no scope, and no code of it runs: it can be forgotten in one step. */
export const isAtRest = (status: Status): boolean => {
  switch (status.state) {
    case "dormant": case "waiting": case "disabled": return true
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
  | { readonly kind: "resumes"; readonly status: Returnable }
  /** Its scope closes already, or is about to, which nobody can begin again. */
  | { readonly kind: "lets close"; readonly status: Final }
  | { readonly kind: "forgets" }
  /** A build, or a cleanup that runs again, ends by itself. */
  | { readonly kind: "lets end" }
  /** Its leak is still unresolved, so it stays visible. */
  | { readonly kind: "keeps" }
export const verdictOnClose = (status: Status): AtClose => {
  switch (status.state) {
    case "dormant": case "waiting": case "disabled": return { kind: "forgets" }
    case "starting": switch (status.phase) {
      case "queued": return { kind: "forgets" }
      case "building": case "importing": case "clearing": return { kind: "lets end" }
    }
    case "active": return { kind: "stops", status }
    case "stopping": switch (status.phase) {
      case "draining": case "ending": return { kind: "takes over", status }
      case "parked": return { kind: "resumes", status }
      case "exporting": case "closing": return { kind: "lets close", status }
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
    case "dormant": case "waiting": case "disabled": return { kind: "forgets" }
    case "starting": return status.phase === "queued" ? { kind: "forgets" } : { kind: "waits", running: status.running }
    case "active": return { kind: "stops", status }
    case "stopping": return { kind: "waits", running: status.running }
    case "failed": return isCleaning(status) ? { kind: "lets end" } : { kind: "forgets" }
  }
}
/** Until its scope has closed (`ended` tells), or what had failed in its cleanup has run again (`cleanAgain` tells). */
export const untilAtRest = ({ status }: Registration): Effect.Effect<void> => {
  switch (status.state) {
    case "dormant": case "waiting": case "disabled": return Effect.void
    case "starting": return status.phase === "queued" ? Effect.void : Deferred.await(status.running.ended)
    case "active": case "stopping": return Deferred.await(status.running.ended)
    case "failed": return status.phase === "cleaning" ? Deferred.await(status.over) : Effect.void
  }
}
/** The stop that has begun and not ended, parked or not. */
export const stopOf = ({ status }: Registration): Stopping | undefined => {
  switch (status.state) {
    case "stopping": return status
    case "dormant": case "waiting": case "starting": case "active": case "failed": case "disabled": return undefined
  }
}
/** Its stop is the host's: an operation that took it up is decided only when it is over (BEH-BR-074). */
export const isHostStop = (r: Registration): boolean => stopOf(r)?.system === true
/** It stops only as nothing has needed it, and is `dormant` next. */
export const isIdling = (r: Registration): boolean => stopOf(r)?.course.kind === "idle"
/** The run that has not ended yet, one that is stopping included. */
export const runOf = ({ status }: Registration): Activation | undefined => "running" in status ? status.running : undefined
/** The configuration that its run has; nothing when there is no run, or its build has not read it. */
export const runConfigOf = ({ status }: Registration): RunConfig | undefined => {
  switch (status.state) {
    case "starting": return status.phase === "queued" ? undefined : status.config
    case "active": case "stopping": return status.built.config
    case "dormant": case "waiting": case "failed": case "disabled": return undefined
  }
}
export const nameOf = ({ def, realm }: Pick<Registration, "realm"> & { readonly def: Pick<Plugin.Declared, "id"> }): PluginId => ({ id: def.id, realm: realm.id })

/** What its run has acquired with a name and not released, or the run that could not be cleaned up. */
export const resourcesOf = (r: Registration): ReadonlyArray<Resource> => {
  const heldBy = (running: Activation | undefined) => Array.from(running?.resources ?? [], ({ irreversible, label, state }): Resource => ({ label, ...(irreversible && { irreversible }), state }))
  switch (r.status.state) {
    case "starting": case "active": case "stopping": return heldBy(runOf(r))
    case "failed": switch (r.status.phase) {
      case "broken": return []
      case "leaked": case "cleaning": return heldBy(r.status.of)
    }
    case "dormant": case "waiting": case "disabled": return []
  }
}
/** To stop it releases something that no later start brings back, as its author says. */
export const holdsIrreversible = (r: Registration): boolean => resourcesOf(r).some(({ irreversible }) => irreversible === true)
/** Why it could not be cleaned up, if that is so. */
export const leakOf = (r: Registration): CleanupError | undefined => {
  if (r.status.state !== "failed") return undefined
  switch (r.status.phase) {
    case "broken": return undefined
    case "leaked": case "cleaning": return cleanupError(r, r.status.failure)
  }
}
export const cleanupError = (r: Registration, { causes, message }: CleanupFailure) => new CleanupError({ ...nameOf(r), message, causes })
export const conflict = (r: Registration, { pending, reason }: Pick<Conflict, "pending" | "reason">) => new Conflict({ ...nameOf(r), pending, ...only("reason", reason) })
/** What the plugin stops for, or has its build discarded for. Nothing when that waits for a stop that is not its own (BEH-BR-074). */
export const ownRequest = (r: Registration): Request | undefined => isHostStop(r) ? undefined : pendingOf(r)?.request
/** The `replace` that will put its definition in place. */
export const incoming = (r: Registration): Replacing | undefined => {
  const request = ownRequest(r)
  return request?.operation === "replace" ? request : undefined
}

export interface Provider {
  /** `running` and `leaving` are those of the time it was found. */
  readonly owner: "base" | Owner & { readonly leaving: Deferred.Deferred<void> }
  /** As its definition, or that of the base, lists it. */
  readonly key: Context.Key<unknown, unknown>
  /** What it provides, this service among it. */
  readonly services: Context.Context<never>
}
