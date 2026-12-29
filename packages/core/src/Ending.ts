// How a build, a run or a repeated cleanup ends for its plugin (references/core behaviours 06, 08 and 14). Reads the registry; the host carries out what this says.
import { Exit } from "effect"
import { HostClosed, type CleanupError } from "./Errors.js"
import type { Remains } from "./Lifecycle.js"
import { leakOf, type Drive, type Leaked, type Registration } from "./Registration.js"
import { fateOf, isClosing, type Registry } from "./Resolver.js"

export const hasLeaked = (remains: Remains): remains is Leaked => remains.state === "failed" && remains.phase === "leaked"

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
    case "stays": return left ? { kind: "leaks", left } : { kind: "rests" }
    case "removed": case "parent-ends": return left ? { kind: "leaks, then goes", left, drive: fate.drive } : { kind: "rests, then goes", drive: fate.drive }
  }
}
/** What whoever asked for it is told, once that is carried out: of a host that closes, not how its cleanup went (BEH-BR-074). */
export const answerAfterCleanup = (registry: Registry, r: Registration): Exit.Exit<void, HostClosed | CleanupError> => {
  if (isClosing(registry)) return Exit.fail(new HostClosed())
  const leak = leakOf(r)
  return leak ? Exit.fail(leak) : Exit.void
}
