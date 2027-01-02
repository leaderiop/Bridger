// What becomes of an operation on an installed plugin (references/core behaviour 08): by the operation in flight on it (BEH-BR-072), else by what it does (BEH-BR-071, 073, 074). Reads the registry; the host carries out what this says.
import type { Conflict } from "./Errors.js"
import { configOf, isCold, isParked, isSameConfig, joinedBy, pendingOf, turnedOffBy, type Active, type Building, type Clearing, type Flight, type Importing, type Leaked, type Own, type Registration, type Replacing, type Request, type Returnable, type Status, type Stopping, type TurnedOff } from "./Registration.js"
import { isBoundToGo, isParkedForGood, lossOf, returnsWith, type Registry } from "./Resolver.js"
import type { Operation, StopLeft } from "./Snapshot.js"

/** They start a plugin that holds nothing, and stop none. */
export type Start = "enable" | "retry"
/** Every operation that names an installed plugin, but `abort`, which waits for nothing: `verdictOnAbort`. */
export type Asked = Request | { readonly operation: Start | "retryCleanup" }
/** The same as a call gives it: a `replace` may leave the configuration to what the plugin has once it is decided. */
export type Given = Asked | (Omit<Replacing, "config"> & { readonly config: "current" })
export const isStop = (asked: Pick<Asked, "operation">): asked is Request => {
  switch (asked.operation) {
    case "remove": case "replace": case "restart": case "reconfigure": case "disable": return true
    case "enable": case "retry": case "retryCleanup": return false
  }
}

export interface Refused extends Pick<Conflict, "pending" | "reason"> { readonly kind: "refused" }
/** Nothing of the plugin runs, so the operation is done with a change of the registration. */
export type AtRest =
  | Refused
  /** "enables": as "starts", once `install` would accept it. */
  | { readonly kind: "forgets" | "disables" | "enables" | "nothing" }
  | { readonly kind: "starts"; readonly config?: Own }
  /** Keeps the configuration for the next start. */
  | { readonly kind: "stores"; readonly config: Own }
  | { readonly kind: "replaces"; readonly request: Replacing }
/** What a stop does with the operation in flight. */
export interface Met { readonly kind: "joins" | "overtakes"; readonly flight: Flight }
/** Each brings what the host needs to carry it out; `request` is what the plugin then stops for. */
export type Verdict =
  | AtRest
  /** It goes with its parent, unless the stop of that is undone (BEH-BR-125). A conflict with "remove" that comes before what is wrong with the call itself. */
  | { readonly kind: "going" }
  /** That is not redirected: the call is decided when it has ended (BEH-BR-073). */
  | { readonly kind: "waits"; readonly status: Stopping | Importing | Extract<Status, { readonly phase: "cleaning" }> }
  | { readonly kind: "stops"; readonly request: Request; readonly status: Active }
  /** The build is left to end, and is then discarded. */
  | { readonly kind: "awaits build"; readonly request: Request; readonly status: Building | Clearing }
  /** `request` is what the operation in flight then has to do. */
  | { readonly kind: "joins"; readonly request: Request; readonly flight: Flight }
  | { readonly kind: "overtakes"; readonly request: Request; readonly flight: Flight }
  /** Takes the parked stop up. `met` is absent for a stop of the host's own. */
  | { readonly kind: "resumes"; readonly request: Request; readonly status: Returnable; readonly met: Met | undefined }
  | { readonly kind: "cleans"; readonly status: Leaked }

const refused = (pending: Conflict["pending"]): Refused => ({ kind: "refused", pending })
const nothing = { kind: "nothing" } as const, starts = { kind: "starts" } as const, forgets = { kind: "forgets" } as const, replaces = { kind: "replaces" } as const, disables = { kind: "disables" } as const, stores = { kind: "stores" } as const

/** What an operation comes to, without what it brings. */
type Row = { readonly [O in "remove" | "disable" | "restart" | Start]: Refused | { readonly kind: "forgets" | "disables" | "starts" | "enables" | "nothing" } } & {
  readonly reconfigure: Refused | { readonly kind: "stores" | "starts" }
  readonly replace: Refused | { readonly kind: "replaces" }
}
/** Nothing was built yet: the start to come is already a fresh one. */
const UNBUILT: Row = { remove: forgets, replace: replaces, restart: nothing, reconfigure: stores, disable: disables, enable: nothing, retry: nothing }
/** Its last run is over. */
const ENDED: Row = { ...UNBUILT, restart: starts, reconfigure: starts, retry: starts }
const DISABLED: Row = { ...UNBUILT, restart: refused("disabled"), disable: nothing, enable: { kind: "enables" }, retry: refused("disabled") }
/** The refusal list has turned it off: another definition may start, and a call may turn it off for good. */
const REFUSED: Row = { ...DISABLED, disable: disables }
const rowOf = ({ by }: TurnedOff): Row => {
  switch (by) {
    case "operator": return DISABLED
    case "refusal-list": return REFUSED
  }
}
const kept = refused("cleanup-failure")
const LEAKED: Row = { remove: forgets, replace: kept, restart: kept, reconfigure: kept, disable: kept, enable: kept, retry: kept }
const by = (row: Row, asked: Asked): AtRest => {
  switch (asked.operation) {
    case "remove": case "disable": case "enable": case "retry": return row[asked.operation]
    // One that a `reconfigure` has joined brings a value too.
    case "restart": return asked.config ? by(row, { operation: "reconfigure", config: asked.config }) : row.restart
    case "reconfigure": return row.reconfigure.kind === "refused" ? row.reconfigure : { kind: row.reconfigure.kind, config: asked.config }
    case "replace": return row.replace.kind === "refused" ? row.replace : { kind: row.replace.kind, request: asked }
    case "retryCleanup": return refused("not-cleanup-failed")
  }
}

/** By the operation in flight, what each stop does with it; "if equal": joins one with the same configuration and overtakes any other. */
const IN_FLIGHT: Readonly<Record<Operation, Readonly<Record<Operation, "joins" | "overtakes" | "if equal" | "refused">>>> = {
  remove: { remove: "joins", replace: "refused", restart: "refused", reconfigure: "refused", disable: "refused" },
  replace: { remove: "overtakes", replace: "overtakes", restart: "refused", reconfigure: "refused", disable: "refused" },
  // Either of these two joins the other: both end in one fresh start.
  restart: { remove: "overtakes", replace: "overtakes", restart: "joins", reconfigure: "joins", disable: "overtakes" },
  reconfigure: { remove: "overtakes", replace: "overtakes", restart: "joins", reconfigure: "if equal", disable: "overtakes" },
  disable: { remove: "overtakes", replace: "refused", restart: "refused", reconfigure: "refused", disable: "joins" }
}
const meets = (flight: Flight, asked: Request): Met | undefined => {
  const cell = IN_FLIGHT[flight.request.operation][asked.operation]
  switch (cell) {
    case "joins": case "overtakes": return { kind: cell, flight }
    case "if equal": return { kind: isSameConfig(configOf(asked)?.override, configOf(flight.request)?.override) ? "joins" : "overtakes", flight }
    case "refused": return undefined
  }
}
const verdictInFlight = (status: Status, flight: Flight, asked: Asked): Verdict => {
  if (!isStop(asked)) return refused(flight.request.operation)
  const met = meets(flight, asked)
  if (!met) return refused(flight.request.operation)
  // Its caller would get the other kind of start.
  if (met.kind === "joins" && isCold(asked) !== isCold(flight.request)) return { ...refused(flight.request.operation), reason: "cold-mismatch" }
  const request = met.kind === "joins" ? joinedBy(flight.request, asked) : asked
  return isParked(status) ? { kind: "resumes", request, status, met } : { kind: met.kind, request, flight }
}

export const verdictOn = (registry: Registry, r: Registration, asked: Asked): Verdict => {
  const { status } = r, pending = pendingOf(r)
  if (asked.operation !== "remove" && isBoundToGo(registry, r)) return { kind: "going" }
  if (pending) return verdictInFlight(status, pending, asked)
  switch (status.state) {
    // What starts a dormant one is a need for it, and no operation.
    case "dormant": case "waiting": return by(UNBUILT, asked)
    case "disabled": return by(rowOf(status), asked)
    // To what stops nothing, a build or a run is as good as a start to come.
    case "starting": switch (status.phase) {
      case "queued": return by(UNBUILT, asked)
      case "building": case "clearing": return isStop(asked) ? { kind: "awaits build", request: asked, status } : by(UNBUILT, asked)
      // Whatever it is: it may come up, or fail (BEH-BR-349).
      case "importing": return { kind: "waits", status }
    }
    case "active": return isStop(asked) ? { kind: "stops", request: asked, status } : by(UNBUILT, asked)
    case "stopping":
      if (!isParked(status)) return { kind: "waits", status }
      return isStop(asked) ? { kind: "resumes", request: asked, status, met: undefined } : refused("dependency-loss")
    case "failed": switch (status.phase) {
      case "broken": return by(ENDED, asked)
      case "leaked": return asked.operation === "retryCleanup" ? { kind: "cleans", status } : by(LEAKED, asked)
      case "cleaning": return { kind: "waits", status }
    }
  }
}

/** It ends with a start of its own, unless something else comes. */
const startsAfresh = ({ operation }: Asked): boolean => {
  switch (operation) {
    case "replace": case "restart": case "reconfigure": case "enable": case "retry": return true
    case "remove": case "disable": case "retryCleanup": return false
  }
}
/** Whether the call would have a definition start, now or later, that would not without it: only then the refusal list is asked about it (BEH-BR-267). */
export const letsStart = ({ status }: Registration, asked: Asked, verdict: Verdict): boolean => {
  switch (verdict.kind) {
    case "going": case "refused": case "nothing": case "forgets": case "disables": case "stores": case "joins": case "cleans": return false
    case "starts": case "enables": return true
    case "replaces": return turnedOffBy(status) !== "operator"
    // After a cleanup it stays off.
    case "waits": return verdict.status.state !== "failed" && startsAfresh(asked)
    case "resumes": return verdict.met?.kind !== "joins" && startsAfresh(asked)
    case "stops": case "awaits build": case "overtakes": return startsAfresh(asked)
  }
}

/** What an operation comes to when all it waited for is over. `status` is still that of the run it has ended itself, or what a stop of the host has left (BEH-BR-074). */
export const verdictAfter = (request: Request, status: Status): AtRest => {
  switch (status.state) {
    case "dormant": case "waiting": return by(UNBUILT, request)
    case "starting": case "active": case "stopping": return by(ENDED, request)
    case "failed": return by(status.phase === "broken" ? ENDED : LEAKED, request)
    case "disabled": return by(rowOf(status), request)
  }
}

export interface Returns { readonly kind: "returns"; readonly back: ReadonlyMap<Registration, Stopping> }
/** What becomes of a parked stop that is to be taken back: which others come back with it, or why it stays. */
export const verdictOnReturn = (registry: Registry, r: Registration, status: Stopping): Returns | { readonly kind: "stays"; readonly because: Exclude<Extract<StopLeft, { readonly state: "parked" }>["because"], "asked" | "still-in-use"> } => {
  if (isParkedForGood(registry, r)) return { kind: "stays", because: "remove" }
  if (lossOf(r, status.running).kind !== "none") return { kind: "stays", because: "provider-stopping" }
  return { kind: "returns", back: returnsWith(registry, r, status) }
}
/** Whether `abort` can take a parked stop back (BEH-BR-074). */
export const verdictOnAbort = (registry: Registry, r: Registration): Refused | Returns => {
  const { status } = r, pending = pendingOf(r)
  if (isParkedForGood(registry, r)) return refused("remove")
  if (pending && !isParked(status)) return refused(pending.request.operation)
  if (status.state !== "stopping") return refused("not-parked")
  if (!pending) return refused("dependency-loss")
  const verdict = verdictOnReturn(registry, r, status)
  return verdict.kind === "stays" ? refused(verdict.because) : verdict
}

/** It is on its way out: nothing but another removal is accepted any more. */
export const isLeaving = (registry: Registry, r: Registration): boolean => {
  const verdict = verdictOn(registry, r, { operation: "restart" })
  return verdict.kind === "going" || (verdict.kind === "refused" && verdict.pending === "remove")
}
