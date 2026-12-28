// What becomes of an operation on an installed plugin (references/core behaviour 08): by the operation in flight on it (BEH-BR-072), else by what it does (BEH-BR-071, 073, 074). Reads the registry; the host carries out what this says.
import { Equal } from "effect"
import type { Conflict } from "./Errors.js"
import { isParked, isQueued, type Active, type Change, type Flight, type Leaked, type Registration, type Status, type Stopping } from "./Registration.js"
import { isBereft, isParkedForGood, leavingProvider, returnsWith, type Registry } from "./Resolver.js"
import type { Operation } from "./Snapshot.js"

/** They start a plugin that holds nothing, and stop none. */
export type Start = "enable" | "retry"
/** Every operation that names an installed plugin, but `abort`, which waits for nothing: `verdictOnAbort`. */
export type Asked = Operation | Start | "retryCleanup"
export const isStop = (asked: Asked): asked is Operation => {
  switch (asked) {
    case "remove": case "replace": case "restart": case "reconfigure": case "disable": return true
    case "enable": case "retry": case "retryCleanup": return false
  }
}

export interface Refused { readonly kind: "refused"; readonly pending: Conflict["pending"] }
/** Nothing of the plugin runs, so the operation is done with a change of the registration. */
export type AtRest =
  | Refused
  /** "enables": as "starts", once `install` would accept it. "stores": keeps the configuration for the next start. */
  | { readonly kind: "forgets" | "disables" | "replaces" | "starts" | "enables" | "stores" | "nothing" }
/** What a stop does with the operation in flight. */
export interface Met { readonly kind: "joins" | "overtakes"; readonly flight: Flight }
/** Each brings what the host needs to carry it out; `operation` is what the plugin then stops for. */
export type Verdict =
  | AtRest
  /** Its parked stop can only go on (BEH-BR-125). A conflict with "remove" that comes before what is wrong with the call itself. */
  | { readonly kind: "going" }
  /** That is not redirected: the call is decided when it has ended (BEH-BR-073). */
  | { readonly kind: "waits"; readonly status: Stopping | Extract<Status, { readonly phase: "cleaning" }> }
  | { readonly kind: "stops"; readonly operation: Operation; readonly status: Active }
  /** The build is left to end, and is then discarded. */
  | { readonly kind: "awaits build"; readonly operation: Operation }
  | { readonly kind: "joins"; readonly flight: Flight }
  | { readonly kind: "overtakes"; readonly operation: Operation; readonly flight: Flight }
  /** Takes the parked stop up. `met` is absent for a stop of the host's own. */
  | { readonly kind: "resumes"; readonly operation: Operation; readonly status: Stopping; readonly met: Met | undefined }
  | { readonly kind: "cleans"; readonly status: Leaked }

const refused = (pending: Conflict["pending"]): Refused => ({ kind: "refused", pending })
const nothing = { kind: "nothing" } as const, starts = { kind: "starts" } as const, forgets = { kind: "forgets" } as const, replaces = { kind: "replaces" } as const, disables = { kind: "disables" } as const, stores = { kind: "stores" } as const

type Row = Readonly<Record<Operation | Start, AtRest>>
/** Nothing was built yet: the start to come is already a fresh one. */
const UNBUILT: Row = { remove: forgets, replace: replaces, restart: nothing, reconfigure: stores, disable: disables, enable: nothing, retry: nothing }
/** Its last run is over. */
const ENDED: Row = { ...UNBUILT, restart: starts, reconfigure: starts, retry: starts }
const DISABLED: Row = { ...UNBUILT, restart: refused("disabled"), disable: nothing, enable: { kind: "enables" }, retry: refused("disabled") }
const kept = refused("cleanup-failure")
const LEAKED: Row = { remove: forgets, replace: kept, restart: kept, reconfigure: kept, disable: kept, enable: kept, retry: kept }
const by = (row: Row, asked: Asked): AtRest => asked === "retryCleanup" ? refused("not-cleanup-failed") : row[asked]

/** By the operation in flight, what each stop does with it; "if equal": joins one with the same configuration and overtakes any other. */
const IN_FLIGHT: Readonly<Record<Operation, Readonly<Record<Operation, "joins" | "overtakes" | "if equal" | "refused">>>> = {
  remove: { remove: "joins", replace: "refused", restart: "refused", reconfigure: "refused", disable: "refused" },
  replace: { remove: "overtakes", replace: "overtakes", restart: "refused", reconfigure: "refused", disable: "refused" },
  // Either of these two joins the other: both end in one fresh start.
  restart: { remove: "overtakes", replace: "overtakes", restart: "joins", reconfigure: "joins", disable: "overtakes" },
  reconfigure: { remove: "overtakes", replace: "overtakes", restart: "joins", reconfigure: "if equal", disable: "overtakes" },
  disable: { remove: "overtakes", replace: "refused", restart: "refused", reconfigure: "refused", disable: "joins" }
}
const meets = (flight: Flight, operation: Operation, config: Change["config"]): Met | undefined => {
  const cell = IN_FLIGHT[flight.operation][operation]
  switch (cell) {
    case "joins": case "overtakes": return { kind: cell, flight }
    case "if equal": return { kind: Equal.equals(config?.override?.raw, flight.config?.override?.raw) ? "joins" : "overtakes", flight }
    case "refused": return undefined
  }
}
const verdictInFlight = (status: Status, flight: Flight, asked: Asked, config: Change["config"]): Verdict => {
  if (!isStop(asked)) return refused(flight.operation)
  const met = meets(flight, asked, config)
  if (!met) return refused(flight.operation)
  if (isParked(status)) return { kind: "resumes", operation: met.kind === "joins" ? flight.operation : asked, status, met }
  return met.kind === "joins" ? { kind: "joins", flight } : { kind: "overtakes", operation: asked, flight }
}

/** `config` is what a `reconfigure` brings. */
export const verdictOn = (registry: Registry, r: Registration, asked: Asked, config?: Change["config"]): Verdict => {
  const { pending, status } = r
  if (asked !== "remove" && isParkedForGood(registry, r)) return { kind: "going" }
  if (pending) return verdictInFlight(status, pending, asked, config)
  switch (status.state) {
    case "waiting": return by(UNBUILT, asked)
    case "disabled": return by(DISABLED, asked)
    // To what stops nothing, a build or a run is as good as a start to come.
    case "starting": return isStop(asked) && !isQueued(status) ? { kind: "awaits build", operation: asked } : by(UNBUILT, asked)
    case "active": return isStop(asked) ? { kind: "stops", operation: asked, status } : by(UNBUILT, asked)
    case "stopping":
      if (!isParked(status)) return { kind: "waits", status }
      return isStop(asked) ? { kind: "resumes", operation: asked, status, met: undefined } : refused("dependency-loss")
    case "failed": switch (status.phase) {
      case "broken": return by(ENDED, asked)
      case "leaked": return asked === "retryCleanup" ? { kind: "cleans", status } : LEAKED[asked]
      case "cleaning": return { kind: "waits", status }
    }
  }
}

/** What an operation comes to when all it waited for is over. `status` is still that of the run it has ended itself, or what a stop of the host has left (BEH-BR-074). */
export const verdictAfter = ({ config, operation }: Pick<Flight, "operation" | "config">, status: Status): AtRest => {
  // A `restart` that a `reconfigure` has joined brings a value too.
  const asked = operation === "restart" && config ? "reconfigure" : operation
  switch (status.state) {
    case "waiting": return UNBUILT[asked]
    case "starting": case "active": case "stopping": return ENDED[asked]
    case "failed": return status.phase === "broken" ? ENDED[asked] : LEAKED[asked]
    case "disabled": return DISABLED[asked]
  }
}

/** Whether `abort` can take a parked stop back, and which others come back with it (BEH-BR-074). */
export const verdictOnAbort = (registry: Registry, r: Registration): Refused | { readonly kind: "returns"; readonly back: ReadonlyMap<Registration, Stopping> } => {
  const { pending, status } = r
  if (isParkedForGood(registry, r)) return refused("remove")
  if (pending && !isParked(status)) return refused(pending.operation)
  if (status.state !== "stopping") return refused("not-parked")
  if (!pending) return refused("dependency-loss")
  if (leavingProvider(r, status.running)) return refused("provider-stopping")
  const back = returnsWith(registry, r, status)
  return Array.from(back).some(([x, stopped]) => isBereft(registry, x, stopped)) ? refused("child-removed") : { kind: "returns", back }
}

/** It is on its way out: nothing but another removal is accepted any more. */
export const isLeaving = (registry: Registry, r: Registration): boolean => {
  const verdict = verdictOn(registry, r, "restart")
  return verdict.kind === "going" || (verdict.kind === "refused" && verdict.pending === "remove")
}
