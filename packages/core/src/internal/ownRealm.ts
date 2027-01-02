// A realm that code makes for itself and gives back: what families and ephemeral realms have in common (references/core behaviour 33). By the operations that everybody has, so each change is approved and recorded as ever.
import { type Duration, Effect } from "effect"
import type { OperationContext } from "../Attribution.js"
import type { DesiredPlugin } from "../Desired.js"
import { type FamilyEvictionError, type FamilyMemberUnavailable, ListNotApplied, type HostClosed, type RealmRetiring, type Refusal, type UnknownRealm, type WouldDeadlock } from "../Errors.js"
import type { StopOptions } from "../Handle.js"
import type { RealmHandle } from "../Host.js"
import type { PluginSnapshot, RealmSnapshot } from "../Snapshot.js"
import { only } from "./only.js"

export type Why = FamilyMemberUnavailable["why"]
/** Why the realm, or something in it, is still there. */
export type EmptyError = FamilyEvictionError["error"]

/** Puts the plugins in, or what is missing of them. It does not wait until they run: for that there is `whenReady`. */
export const filled = Effect.fnUntraced(function* (realm: RealmHandle, list: string, plugins: ReadonlyArray<DesiredPlugin>, context: OperationContext): Effect.fn.Return<void, ListNotApplied | UnknownRealm | RealmRetiring | WouldDeadlock | HostClosed | Refusal> {
  const report = yield* realm.reconcile(list, plugins, { context, onFailure: "report" })
  if (report.rejected.length > 0) return yield* new ListNotApplied({ list, realm: realm.id, report, inactive: [], waited: "settled" })
})

/** How far the plugins of a list are. "failed" and "refused": not without somebody's help. */
export type Readiness = "ready" | "on its way" | "failed" | "refused"
const readinessOf = (plugin: PluginSnapshot): Readiness => {
  switch (plugin.state) {
    // One that sleeps starts when it is needed.
    case "active": case "dormant": return "ready"
    // Somebody has turned it off, or the refusal list has.
    case "disabled": return plugin.reason === undefined ? "ready" : "refused"
    case "waiting": case "starting": case "stopping": return "on its way"
    case "failed": return "failed"
  }
}
const ofList = ({ plugins }: RealmSnapshot, list: string) => plugins.filter((x) => x.scope === list)
/** Of all of them: the worst. */
export const readinessIn = (snapshot: RealmSnapshot, list: string): Readiness => {
  const all = new Set(ofList(snapshot, list).map(readinessOf))
  return (["failed", "refused", "on its way"] as const).find((x) => all.has(x)) ?? "ready"
}
/** Waits until each plugin of the list is ready, and fails once one will not be by itself, or when the time is up. */
export const whenReady = Effect.fnUntraced(function* (realm: RealmHandle, list: string, timeout: Duration.Input): Effect.fn.Return<void, Why | HostClosed | UnknownRealm> {
  const short = ofList(yield* realm.snapshot, list).filter((x) => readinessOf(x) !== "ready")
  if (short.length === 0) return
  yield* Effect.catchTags(realm.requireActive(short, { timeout }), {
    WouldDeadlock: (error): Effect.Effect<never, Why> => Effect.fail({ reason: "not-ready", error }),
    NotActive: (error) => Effect.flatMap(realm.snapshot, (now): Effect.Effect<void, Why> => {
      switch (readinessIn(now, list)) {
        // Somebody has turned it off while the call waited, or it has come just now.
        case "ready": return Effect.void
        case "on its way": return Effect.fail({ reason: "not-ready", error })
        case "failed": return Effect.fail({ reason: "failed", error })
        case "refused": return Effect.fail({ reason: "rejected", error })
      }
    })
  })
})

/** Removes what the list has put in, and then the realm. What others have installed stays, and the realm with it. Done as well when somebody else has retired it. */
export const emptied = (realm: RealmHandle, list: string, context: OperationContext, stop: Pick<StopOptions, "drain" | "onDrainTimeout">): Effect.Effect<void, EmptyError> => Effect.gen(function* () {
  const report = yield* realm.reconcile(list, [], { ...only("drain", stop.drain), ...only("onDrainTimeout", stop.onDrainTimeout), context, onFailure: "report", pruneAcknowledgeLeaks: true })
  // One that leaked is gone all the same.
  const rejected = report.rejected.filter(({ reason }) => reason._tag !== "CleanupError")
  if (rejected.length > 0) return yield* new ListNotApplied({ list, realm: realm.id, report: { ...report, rejected }, inactive: [], waited: "settled" })
  yield* realm.retire({ plugins: "refuse", context })
}).pipe(Effect.catchTag("UnknownRealm", () => Effect.void))
/** For where nobody can be told, such as in a finalizer: what is left stays in the snapshot until somebody removes it. */
export const logLeft = (realm: RealmHandle) => (error: EmptyError): Effect.Effect<void> =>
  // The host takes everything with it.
  error._tag === "HostClosed" ? Effect.void : Effect.logError(`Bridger: realm ${realm.id} is not taken out: ${error.message}`)
