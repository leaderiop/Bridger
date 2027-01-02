// How a build, a run or a repeated cleanup ends for its plugin (references/core behaviours 06, 08 and 14). Reads the registry; the host carries out what this says.
import { Exit } from "effect"
import type { Origin } from "./Attribution.js"
import { HostClosed, type CleanupError } from "./Errors.js"
import { present } from "./internal/present.js"
import { verdictAfter, type AtRest } from "./Legality.js"
import * as Plugin from "./Plugin.js"
import type { Remains } from "./Lifecycle.js"
import { buildOf, codeOf, driveOf, isCold, isHostStop, leakOf, ownRequest, pendingOf, stopOf, type Activation, type Drive, type Flight, type Leaked, type Owner, type Registration, type Request, type TurnedOff } from "./Registration.js"
import { fateOf, isClosing, isGoing, isInstalled, lossOf, type Fate, type Loss, type Registry } from "./Resolver.js"
import type { Why } from "./Revisions.js"
import type { Failure } from "./Snapshot.js"

export const hasLeaked = (remains: Remains): remains is Leaked => remains.state === "failed" && remains.phase === "leaked"

/** Why what goes with `r`, or lost it, changes its state. A parent that was never active has no stop to name. */
export const lostTo = ({ status }: Registration): Why => status.state === "stopping" ? { trigger: "dependency-loss", causeSeq: status.seq } : { trigger: "system" }

/** Why nobody wants what a build has made. */
export interface Unwanted {
  readonly why: Why
  /** No operation asked for that. */
  readonly system: boolean
  /** A removal has a drive already. Else it goes under one of its own, for `origin`. */
  readonly under: { readonly kind: "removal"; readonly drive: Drive } | { readonly kind: "own"; readonly origin: Origin }
}
/** Whoever wants the plugin gone, or something else of it: the host, whoever removes the child, or an operation. */
const unwantedBy = (registry: Registry, r: Registration): Unwanted | undefined => {
  const fate = fateOf(registry, r)
  switch (fate.kind) {
    case "host-closes": return { why: { trigger: "shutdown" }, system: true, under: { kind: "own", origin: fate.origin } }
    case "removed": return { why: { trigger: "system" }, system: true, under: { kind: "removal", drive: fate.drive } }
    // What was asked of the child itself comes before what follows from its parent, which `lossOf` finds.
    case "parent-stops": case "parent-ends": case "stays": break
  }
  const pending = pendingOf(r)
  return pending && { why: { trigger: "operator" }, system: false, under: { kind: "own", origin: pending.origin } }
}
/** A provider that is at rest already left nothing to name. */
const unwantedFor = (lost: Registration, mine: Origin): Unwanted => ({ why: lostTo(lost), system: true, under: { kind: "own", origin: driveOf(lost)?.origin ?? mine } })
/** Why the failure of a build does not count. What follows it is part of the change that wants the build gone, not of `mine`, which began it. */
export const unwantedOf = (registry: Registry, r: Registration, running: Activation, mine: Origin): Unwanted | undefined => {
  const loss = lossOf(r, running)
  return unwantedBy(registry, r) ?? (loss.kind === "none" ? undefined : unwantedFor(loss.of, mine))
}
export type AfterBuild =
  | { readonly kind: "goes up" }
  /** It has reported itself broken meanwhile. */
  | { readonly kind: "broke" }
  /** What it uses, or its parent, stops, and may come back: so it goes up, and stops with that. */
  | { readonly kind: "joins the stop"; readonly loss: Extract<Loss, { readonly kind: "may return" }> }
  | { readonly kind: "discarded"; readonly unwanted: Unwanted }
/** What others leave a build that has nothing wrong with itself. Once that is "discarded" it stays so: nobody takes an operation back that waits for a build, and what it uses waits for it before it closes. */
const claimOn = (registry: Registry, r: Registration, running: Activation, mine: Origin): Exclude<AfterBuild, { readonly kind: "broke" }> => {
  const unwanted = unwantedBy(registry, r)
  if (unwanted) return { kind: "discarded", unwanted }
  const loss = lossOf(r, running)
  switch (loss.kind) {
    case "none": return { kind: "goes up" }
    case "may return": return { kind: "joins the stop", loss }
    case "gone": return { kind: "discarded", unwanted: unwantedFor(loss.of, mine) }
  }
}
/** What becomes of a build that made what it should (BEH-BR-039). One that broke is discarded, if it has to be, once it is cleared. */
export const verdictOnBuild = (registry: Registry, r: Registration, running: Activation, mine: Origin): AfterBuild =>
  running.signal ? { kind: "broke" } : claimOn(registry, r, running, mine)

export type AfterImport = AfterBuild
  /** What it uses is about to close, or somebody removes it. It goes up all the same, as else the state would be lost that it has by now, and stops for that in the same change. */
  | { readonly kind: "goes up, then stops"; readonly unwanted: Unwanted }
/** The same of a build whose import had begun: only the close of the host discards it (BEH-BR-349). Its provider is still open, as the stop of that waits for this build. */
export const verdictOnImport = (registry: Registry, r: Registration, running: Activation, mine: Origin): AfterImport => {
  const verdict = verdictOnBuild(registry, r, running, mine)
  return verdict.kind === "discarded" && !isClosing(registry) ? { kind: "goes up, then stops", unwanted: verdict.unwanted } : verdict
}

/** Whether a run will never be published, for what others do or because its build is over (BEH-BR-039). One that has only reported itself broken still fails for that, and is to say so. */
export const isSuperseded = (registry: Registry, owner: Owner, mine: Origin): boolean => {
  const { registration, running } = owner
  switch (running.publication.state) {
    case "done": return false
    case "to come": {
      const building = buildOf(owner)
      if (!building) return true
      switch (building.phase) {
        case "building": return claimOn(registry, registration, running, mine).kind === "discarded"
        // It has the state of the run before, so nothing but the close of the host keeps it from going up (`verdictOnImport`).
        case "importing": return isClosing(registry)
      }
    }
  }
}

/** Whether a build of it takes the state of another run. */
const reads = (def: Plugin.Installable | undefined): boolean => def !== undefined && !Plugin.isLazy(def) && def.handoff !== undefined
/** Whether what follows a stop for `request` can take the state that `mine` exports. */
const takesState = (request: Request, mine: Plugin.Handoff<unknown>): boolean => {
  switch (request.operation) {
    case "remove": case "disable": return false
    // Nothing of a lazy one has run that could take it, and nobody knows when that will be.
    // Or what comes back for it: a new version without a handoff that does not start loses nobody's state.
    case "replace": return reads(request.def) || reads(request.wayBack?.def)
    case "restart": case "reconfigure": return mine.alsoOn?.includes(request.operation) ?? false
  }
}
/** What becomes of the state of a run that stops. */
export type Passing =
  | { readonly kind: "ends with the run" }
  | { readonly kind: "is handed on"; readonly handoff: Plugin.Handoff<unknown> }
  /** It would be handed on, had the call not asked for a cold start. */
  | { readonly kind: "is left behind" }
const ends: Passing = { kind: "ends with the run" }
/** Only an operation of its own hands the state on, if the definitions say how (BEH-BR-346, 353). */
export const passesOn = (registry: Registry, r: Registration): Passing => {
  const request = ownRequest(r), handoff = codeOf(r)?.handoff
  if (!request || !handoff || !takesState(request, handoff)) return ends
  switch (fateOf(registry, r).kind) {
    case "stays": case "parent-stops": return isCold(request) ? { kind: "is left behind" } : { kind: "is handed on", handoff }
    case "host-closes": case "removed": case "parent-ends": return ends
  }
}
/** It ends with another build of the same definition, which can have what was meant for the one that it discards. */
const buildsAgain = ({ operation }: Request): boolean => {
  switch (operation) {
    case "restart": case "reconfigure": return true
    case "remove": case "disable": case "replace": return false
  }
}
/**
 * Whether the state that the run `from` has exported can still reach a build of the plugin. Nothing of it has gone up since: a run that does has the state, or begins
 * without it, and makes one of its own. So whoever gets it has what was there when somebody last used the plugin (formal/Handoff.tla).
 */
export const mayStillTake = (registry: Registry, r: Registration, from: Activation): boolean => {
  if (isClosing(registry) || !isInstalled(registry, r)) return false
  const { status } = r, pending = pendingOf(r), comesBack = reads(r.wayBack?.asked.def), nextReads = comesBack || reads(codeOf(r))
  switch (status.state) {
    case "starting": switch (status.phase) {
      case "queued": return nextReads
      case "building": return nextReads && (pending === undefined || buildsAgain(pending.request))
      case "clearing": return pending === undefined ? comesBack : nextReads && buildsAgain(pending.request)
      // It has it already.
      case "importing": return false
    }
    // The stop that it was exported in, or that of a build which was discarded.
    case "stopping": return status.running === from ? passesOn(registry, r).kind === "is handed on" : pending === undefined ? comesBack : nextReads && buildsAgain(pending.request)
    // The call that brought this definition may still take it back.
    case "waiting": case "failed": return comesBack
    case "dormant": case "active": case "disabled": return false
  }
}

/** Where a cleanup that ran again leaves the plugin. One that was to go meanwhile goes now, under `drive`, however the cleanup ended. */
export type AfterCleanup =
  | { readonly kind: "leaks"; readonly left: Leaked }
  | { readonly kind: "leaks, then goes"; readonly left: Leaked; readonly drive: Drive }
  | { readonly kind: "goes with the host" }
  | { readonly kind: "rests" }
  | { readonly kind: "rests, then goes"; readonly drive: Drive }
export const verdictOnCleanup = (registry: Registry, r: Registration, remains: Remains): AfterCleanup => {
  const fate = fateOf(registry, r), left = hasLeaked(remains) ? remains : undefined
  switch (fate.kind) {
    // A leak stays visible, even as the host closes.
    case "host-closes": return left ? { kind: "leaks", left } : { kind: "goes with the host" }
    case "stays": case "parent-stops": return left ? { kind: "leaks", left } : { kind: "rests" }
    case "removed": case "parent-ends": return left ? { kind: "leaks, then goes", left, drive: fate.drive } : { kind: "rests, then goes", drive: fate.drive }
  }
}
/** What whoever asked for it is told, once that is carried out: of a host that closes, not how its cleanup went (BEH-BR-074). */
export const answerAfterCleanup = (registry: Registry, r: Registration): Exit.Exit<void, HostClosed | CleanupError> => {
  if (isClosing(registry)) return Exit.fail(new HostClosed())
  const leak = leakOf(r)
  return leak ? Exit.fail(leak) : Exit.void
}

/** What becomes of a plugin whose activation holds nothing any more, or has leaked. `flight` is the operation that waited for that. */
export type AfterRun =
  /** `stopped`: it had been built, so the report of the close lists it. */
  | { readonly kind: "goes with the host"; readonly stopped: boolean }
  /** A leak stays visible until an operator acts, even as the host closes. */
  | { readonly kind: "leaks"; readonly left: Leaked }
  /** Shown as failed first, and forgotten in the next revision. */
  | { readonly kind: "leaks, then goes"; readonly left: Leaked; readonly flight: Flight | undefined }
  /** `onRecord`: the record of its stop is that of the removal too. A stop that somebody else began has one of its own. */
  | { readonly kind: "goes"; readonly onRecord: boolean; readonly drive: Drive; readonly flight: Flight | undefined }
  | { readonly kind: "rests"; readonly as: Exclude<Remains, Leaked> }
  | { readonly kind: "fails the operation"; readonly left: Leaked; readonly flight: Flight }
  | { readonly kind: "carries out"; readonly flight: Flight; readonly verdict: AtRest }
  /** The stop was not the operation's own: only now does the operation meet the state it left, and reserved nothing before (BEH-BR-074). */
  | { readonly kind: "meets"; readonly left: Leaked | TurnedOff | { readonly state: "waiting" }; readonly flight: Flight; readonly verdict: AtRest }
export interface EndOfRun {
  /** What it ends under by now: that may have been taken over since the end began. */
  readonly origin: Origin
  /** What is written down of it. Nothing for a build that was discarded, or whose failure somebody else is told. */
  readonly record: { readonly operation: "system-stop" | "system-start" | "lazy-idle"; readonly failure: Failure | undefined } | undefined
  readonly next: AfterRun
}
const recordOf = (r: Registration, remains: Remains, fate: Fate): EndOfRun["record"] => {
  const failure = remains.state === "failed" ? remains.failure : undefined, leak = hasLeaked(remains) ? remains.failure : undefined
  // A close reports leaks, not what a plugin had failed with before.
  if (stopOf(r)) return remains.state === "dormant" && fate.kind === "stays" ? { operation: "lazy-idle", failure } : { operation: "system-stop", failure: fate.kind === "host-closes" ? leak : failure }
  return leak || (failure && !pendingOf(r) && !isGoing(fate) && fate.kind !== "host-closes") ? { operation: "system-start", failure } : undefined
}
const acknowledgesLeak = (request: Request): boolean => {
  switch (request.operation) {
    case "remove": return request.onLeak === "acknowledge"
    case "disable": case "restart": case "reconfigure": case "replace": return false
  }
}
/** Unless it goes with its parent or the host: as what the activation has left, or as the operation wants it that waited for this. */
const staysAs = (r: Registration, remains: Remains): AfterRun => {
  const { status } = r, flight = pendingOf(r), isOwn = !isHostStop(r)
  if (hasLeaked(remains)) {
    if (!flight) return { kind: "leaks", left: remains }
    if (isOwn && acknowledgesLeak(flight.request)) return { kind: "leaks, then goes", left: remains, flight }
    return isOwn ? { kind: "fails the operation", left: remains, flight } : { kind: "meets", left: remains, flight, verdict: verdictAfter(flight.request, remains) }
  }
  if (!flight) return { kind: "rests", as: remains }
  // One that would be dormant is not needed by then only because the operation has not come yet.
  const left = remains.state === "disabled" ? remains : { state: "waiting" } as const
  return isOwn ? { kind: "carries out", flight, verdict: verdictAfter(flight.request, status) } : { kind: "meets", left, flight, verdict: verdictAfter(flight.request, left) }
}
const goesAs = (r: Registration, remains: Remains, drive: Drive): AfterRun => {
  const flight = pendingOf(r), stop = stopOf(r)
  if (hasLeaked(remains)) return { kind: "leaks, then goes", left: remains, flight }
  const onRecord = stop !== undefined && (stop.drive.origin === drive.origin || flight?.request.operation === "remove")
  return { kind: "goes", onRecord, drive, flight }
}
/** Only while the activation still stops or is cleared, as `r` then says how it came to its end. */
export const verdictOnEnd = (registry: Registry, r: Registration, remains: Remains): EndOfRun => {
  const fate = fateOf(registry, r), record = recordOf(r, remains, fate), own = () => present(driveOf(r), "what a run ends under").origin
  switch (fate.kind) {
    case "host-closes": return { origin: fate.origin, record, next: hasLeaked(remains) ? { kind: "leaks", left: remains } : { kind: "goes with the host", stopped: stopOf(r) !== undefined } }
    case "removed": case "parent-ends": return { origin: own(), record, next: goesAs(r, remains, fate.drive) }
    case "stays": case "parent-stops": return { origin: own(), record, next: staysAs(r, remains) }
  }
}
