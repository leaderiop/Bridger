// How a plugin changes state, and what the records and the events tell of that (references/core behaviours 04, 13 and 23). Which change to make is for its callers to decide.
import { Deferred, Effect, Exit } from "effect"
import { Actor, type Origin } from "./Attribution.js"
import type { AuditRecord, SystemTransition } from "./Audit.js"
import { versionOf, type RecordDraft } from "./AuditWriter.js"
import { keep } from "./Configuration.js"
import type { CleanupError } from "./Errors.js"
import type { HostEvent } from "./Events.js"
import type { Plugins } from "./Installed.js"
import { only } from "./internal/only.js"
import { reasonOf } from "./Observation.js"
import type { Subject } from "./Oversight.js"
import type * as Plugin from "./Plugin.js"
import { keyOf } from "./Realm.js"
import { become, holdsIrreversible, isSameConfig, leakOf, nameOf, pendingIn, resourcesOf, turnedOffBy, type Activation, type Active, type Built, type Own, type Registration, type Status, type Stopping, type Unnumbered } from "./Registration.js"
import { logRefusal } from "./RefusalList.js"
import { isInstalled, type Registry, type Placed } from "./Resolver.js"
import type { Why, Writer } from "./Revisions.js"
import type { Failure, PluginState } from "./Snapshot.js"
import { identified } from "./Telemetry.js"

/** What `move` is given: it numbers a stop itself. */
export type Next = Exclude<Status, Stopping> | Unnumbered
const activationOf = (status: Next) => "running" in status ? status.running.number : status.state === "starting" ? status.activation : undefined
export const about = (r: Registration, activation = activationOf(r.status)) => ({ plugin: nameOf(r), ...(activation !== undefined && { activation }) })
export const up = (running: Activation, built: Built): Active => ({ state: "active", running, built, leaving: Deferred.makeUnsafe() })

export interface Transitions {
  /** What a call names, for the gate and the records. */
  readonly installedAs: (find: () => Registration | undefined) => NonNullable<Subject<never>["installed"]>
  /** Puts a consequence on record, before the change that it tells of. The origin is what the change follows from; a `recordId` is given when others follow from this one. */
  readonly note: (w: Writer, operation: SystemTransition, r: Placed, origin: Origin, more?: Pick<RecordDraft, "cold" | "error" | "endsIntentOf" | "configChange" | "requestedBy" | "trigger" | "onBehalfOf">, recordId?: string) => void
  /** The event that woke the plugin will not reach it. That there was one is told, and nothing of what it said. */
  readonly letGo: (w: Writer, r: Registration, reason: Extract<HostEvent, { readonly type: "held-event-dropped" }>["reason"]) => void
  /** What a record says of a failure. */
  readonly failed: (failure: Failure | undefined) => Pick<RecordDraft, "error">
  /**
   * The only place where a registered plugin changes state, as a snapshot shows it, and where what goes with a state begins and
   * ends. A new `phase` within a state is written where it begins.
   */
  readonly move: (w: Writer, r: Registration, next: Next, why: Why) => void
  /** Puts it among the plugins of the host, in the state that it has. */
  readonly register: (w: Writer, r: Registration) => void
  /** The one way to give an installed plugin another definition. */
  readonly redefine: (w: Writer, r: Registration, def: Plugin.Installable) => void
  /** The one way to give an installed plugin another configuration for its own. */
  readonly configure: (w: Writer, r: Registration, own: Own) => void
  /** Puts on record, and in the log, that the refusal list has kept it from starting or from going on; before that shows. `origin` is what the start would have followed from. */
  readonly turnAway: (w: Writer, r: Placed, reason: string, origin: Pick<Origin, "correlationId" | "recordId">, recordId?: string) => void
  /** Takes a plugin that holds nothing out of the host. */
  readonly unregister: (w: Writer, r: Registration) => void
  /** The same for one whose cleanup may have failed: it leaves a leak behind, which the log keeps (BEH-BR-047). */
  readonly forget: (w: Writer, r: Registration) => void
  /** Forgets a child that holds nothing. Nobody else could acknowledge what it leaked: its name must be free for the next start of its parent. */
  readonly drop: (w: Writer, r: Registration, origin: Origin) => void
}
/** Told as one fact, whatever the state is just then: an idle return once it is over, when a trigger may start the plugin again in the same change; a refusal when the stop that it leads to begins. */
const TOLD_AS = { "lazy-idle": { before: "active", after: "dormant" }, "start-refused": { after: "disabled" } } as const

export const makeTransitions = ({ follows, plugins, redacted, registry, revision }: {
  readonly registry: Registry
  /** Those of the registry, to put one in and to take one out. */
  readonly plugins: Plugins
  readonly revision: () => number
  /** Makes a text of the plugin's own fit for a record. */
  readonly redacted: (tag: string, message: string) => NonNullable<AuditRecord["error"]>
  /** Sets going what a plugin needs in the state it has just come to. */
  readonly follows: (w: Writer, r: Registration, status: Status) => void
}): Transitions => {
  /** What a record shows of a plugin that is installed. */
  const shown = (r: Placed): RecordDraft["before"] => isInstalled(registry, r) ? { state: r.status.state, ...versionOf(r.def), revision: revision() } : undefined
  const installedAs: Transitions["installedAs"] = (find) => () => {
    const r = find()
    return r && { def: r.def, policy: r.policy, shown: shown(r), holdsIrreversible: holdsIrreversible(r) }
  }
  const note: Transitions["note"] = (w, operation, r, origin, more = {}, recordId) => {
    const { [operation]: told }: { readonly [O in SystemTransition]?: { readonly before?: PluginState; readonly after: PluginState } } = TOLD_AS
    const before = only("before", shown(r) && { ...shown(r), ...only("state", told?.before) })
    w.record(() => ({
      actor: Actor.system, correlationId: origin.correlationId, ...only("causationId", origin.recordId), operation, target: nameOf(r), phase: "system", ...before, ...only("after", shown(r) && { ...shown(r), ...only("state", told?.after) }), ...more
    }), recordId)
  }
  const failed = (failure: Failure | undefined) => only("error", failure && redacted(failure.phase === "cleanup" ? "CleanupError" : "ActivationFailed", failure.message))
  const letGo: Transitions["letGo"] = (w, r, reason) => {
    const { held } = r
    if (!held) return
    delete r.held
    w.event({ type: "held-event-dropped", ...about(r), event: held.key.id, reason })
    w.after(identified(nameOf(r))(Effect.logWarning(`Bridger: plugin ${r.def.id} does not get the event ${held.key.id} that woke it: ${reason}`)))
  }
  /** Why the event that woke it can no longer reach it, now that it goes from one state to the next. */
  const endsHold = (r: Registration, from: Status, next: Next): "ended" | "activation-failed" | undefined => {
    switch (next.state) {
      // It may still become active; and one that is, `Lazy` serves.
      case "dormant": case "waiting": case "starting": case "active": return undefined
      case "failed": return from.state === "starting" ? "activation-failed" : "ended"
      case "disabled": return "ended"
      // Of a build that is discarded: when a provider left, it is built again.
      case "stopping": return pendingIn(r, next) ? "ended" : undefined
    }
  }
  /** The state it goes to, with what an event tells of that one. */
  const entering = (r: Registration, next: Next) => {
    switch (next.state) {
      case "dormant": case "waiting": case "starting": case "active": return { to: next.state }
      case "disabled": return { to: next.state, ...(next.by === "refusal-list" && { reason: "refused-digest" as const }) }
      case "stopping": return { to: next.state, reason: reasonOf(registry, r, next) }
      case "failed": return { to: next.state, failure: next.failure }
    }
  }
  const move = (w: Writer, r: Registration, next: Next, why: Why) => {
    const from = r.status
    const seq = w.event({
      type: "state-changed", ...about(r, activationOf(next) ?? activationOf(from)), from: from.state, ...why, ...entering(r, next)
    })
    const status: Status = next.state === "stopping" ? { ...next, seq } : next
    become(w, r, status)
    if ((turnedOffBy(from) === "operator") !== (turnedOffBy(status) === "operator")) r.registeredAt = w.revision
    const ends = endsHold(r, from, next)
    if (ends) letGo(w, r, ends)
    if (from.state === "active") Deferred.doneUnsafe(from.leaving, Exit.void)
    // What it contributes is out of sight from here on, or, after a stop that was undone, there again.
    const run = from.state === "active" ? from.running : status.state === "active" ? status.running : undefined
    for (const refresh of new Set(Array.from(run?.contributions ?? [], (x) => x.refresh))) w.after(refresh)
    follows(w, r, status)
  }
  const turnAway: Transitions["turnAway"] = (w, r, reason, origin, recordId) => {
    note(w, "start-refused", r, origin, { error: { _tag: "DigestRefused", message: `digest refused: ${reason}` } }, recordId)
    w.after(logRefusal({ def: r.def, realm: r.realm.id }, reason))
  }
  const register = (w: Writer, r: Registration) => {
    // Before it is there, as the record says.
    if (r.status.state === "disabled" && r.status.by === "refusal-list") turnAway(w, r, r.status.reason, w.origin())
    plugins.set(keyOf(nameOf(r)), r)
    w.event({ type: "plugin-installed", ...about(r), state: r.status.state })
    follows(w, r, r.status)
  }
  const unregister = (w: Writer, r: Registration) => {
    letGo(w, r, "ended")
    plugins.delete(keyOf(nameOf(r)))
    w.event({ type: "plugin-removed", ...about(r) })
  }
  const forget = (w: Writer, r: Registration) => {
    const leak = leakOf(r)
    if (leak) w.after(Effect.logWarning(`Bridger: plugin ${r.def.id} was removed although its cleanup had failed; what it leaked is acknowledged, not released: ${leak.causes.map(({ message }) => message).join("; ")}`).pipe(identified(nameOf(r))))
    unregister(w, r)
  }
  const acknowledged = (r: Registration, { causes, message }: CleanupError): NonNullable<AuditRecord["error"]> => {
    const resources = resourcesOf(r)
    return { ...redacted("CleanupError", message), causes: causes.map((cause) => ({ ...cause, message: redacted("CleanupError", cause.message).message })), ...only("resources", resources.length > 0 ? resources : undefined) }
  }
  const drop = (w: Writer, r: Registration, origin: Origin) => {
    const leak = leakOf(r)
    note(w, leak ? "leak-acknowledged" : "system-stop", r, origin, only("error", leak && acknowledged(r, leak)))
    forget(w, r)
  }
  const redefine = (w: Writer, r: Registration, def: Plugin.Installable) => {
    plugins.redefine(w, r, def)
    r.registeredAt = w.revision
  }
  const configure = (w: Writer, r: Registration, own: Own) => {
    if (!isSameConfig(r.override, own.override)) r.registeredAt = w.revision
    keep(r, own)
  }
  return { installedAs, note, letGo, failed, move, turnAway, register, redefine, configure, unregister, forget, drop }
}
