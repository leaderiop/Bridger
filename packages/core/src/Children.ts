// The plugins that a plugin mounts: how a child comes, and how it goes before its parent does (references/core behaviour 14). `fateOf` says whether it has to go, and `Stops` stops it.
import { Effect, Scope, Stream } from "effect"
import { correlated, correlation, CurrentActor, following, type OperationContext, type Origin } from "./Attribution.js"
import type { Builds } from "./Builds.js"
import { ownOf } from "./Configuration.js"
import { HostClosed, UnknownPlugin, WouldDeadlock } from "./Errors.js"
import { INSTALL, type ChildHandle } from "./Handle.js"
import type { PluginHandle } from "./PluginHandle.js"
import type { Installing } from "./Installing.js"
import { checkNames, type Names } from "./internal/options.js"
import { only } from "./internal/only.js"
import { present } from "./internal/present.js"
import { onItsOwn, rescued } from "./internal/rescued.js"
import type * as Plugin from "./Plugin.js"
import { callerIn, nobodyIn, type Caller } from "./Reentrancy.js"
import { isBusy, leakOf, nameOf, untilAtRest, type Owner, type Registration } from "./Registration.js"
import { fateOf, isInstalled, type Registry } from "./Resolver.js"
import type { Revisions } from "./Revisions.js"
import type { Scheduler } from "./Scheduler.js"
import type { Stops } from "./Stops.js"
import { identified } from "./Telemetry.js"
import type { Transitions } from "./Transitions.js"

export interface Children {
  /** What `Plugin.Runtime` mounts with, for one run and as part of `cause`. The end of the scope it is called in removes the child again, and so does `unmount` of the handle it gives. */
  readonly mount: (owner: Owner, cause: Origin) => Plugin.RuntimeShape["mount"]
}
const { context: _, onFailure: __, ...MOUNTED } = INSTALL
/** A mount names nobody and does not wait, so it has neither `context` nor `onFailure`. */
const MOUNT: Names<Plugin.MountOptions> = { ...MOUNTED, realm: true }

/** How a removal has ended for whoever waits for it: it is over, or cannot be before the caller has let go. */
type Dismissed = "over" | "waits for the caller"

export const makeChildren = ({ builds, handleOf, installing, nextId, nextRecordId, registry, revisions, scheduler, stops: { alone, seeOff }, transitions: { note } }: {
  readonly installing: Pick<Installing, "mount">
  readonly registry: Registry
  readonly revisions: Revisions
  readonly transitions: Pick<Transitions, "note">
  readonly stops: Stops
  readonly scheduler: Scheduler
  readonly builds: Pick<Builds, "lend" | "leave">
  readonly nextId: Effect.Effect<string>
  /** Nothing when nobody records. */
  readonly nextRecordId: Effect.Effect<string | undefined>
  readonly handleOf: (r: Registration) => PluginHandle
}): Children => {
  const mount: Children["mount"] = (owner, cause) => (def, { config, disabled = false, interceptions, realm = owner.registration.realm.id, ...own } = {}) => Effect.uninterruptible(Effect.gen(function* () {
    checkNames(`plugin ${owner.registration.def.id} mounts ${def.id}`, MOUNT, own)
    const given = { def, config: ownOf(config), disabled, owner, realm, interceptions: interceptions && [...interceptions], policy: own, cause }
    const mounted: Origin = { correlationId: cause.correlationId, recordId: yield* nextRecordId }
    // Before it is there: it has to go also when the news of its mount is lost.
    let child: Registration | undefined
    yield* Scope.addFinalizer(yield* Effect.scope, Effect.suspend(() => child ? unmounted(child) : Effect.void))
    const r = yield* following(mounted)(installing.mount({
      ...given, mounted,
      comes: (w, r) => {
        note(w, "system-start", r, cause, {}, mounted.recordId)
        child = r
      }
    }))
    const { replace: _, ...asked } = handleOf(r)
    return { ...asked, requireActive: (options) => builds.leave(owner)(asked.requireActive(options)), unmount: unmount(r) }
  }))
  /** The scope that a child was mounted in has closed. */
  const unmounted = Effect.fnUntraced(function* (r: Registration) {
    if (!isInstalled(registry, r)) return
    if ((yield* dismiss(r, "sub-scope", yield* callerIn(registry))) === "over") return
    yield* Effect.logWarning(`Bridger: the scope of plugin ${r.def.id} has closed, in code that itself keeps the plugin from stopping: it is removed later`).pipe(identified(nameOf(r)))
    yield* Effect.forkDetach(onItsOwn(dismiss(r, "sub-scope", nobodyIn(registry))), { startImmediately: true })
  })
  const unmount = (r: Registration): ChildHandle["unmount"] => ({ context }) => Effect.gen(function* () {
    const name = nameOf(r)
    // While the host closes it waits like the end of a scope does.
    if (registry.life.state === "closed") return yield* new HostClosed()
    if (!isInstalled(registry, r)) return yield* new UnknownPlugin(name)
    const end = yield* correlated(context.correlationId, nextId)(dismiss(r, "unmount", yield* callerIn(registry), context))
    if (end === "waits for the caller") return yield* new WouldDeadlock(name)
    const leak = leakOf(r)
    if (leak) return yield* leak
  })
  /** Removes a child before its parent stops, and waits until it has gone. Once the parent's stop has begun it only waits, unless that is taken back (BEH-BR-121). Without a change or a wait if that would be one for `caller`. */
  const dismiss = (r: Registration, by: "sub-scope" | "unmount", caller: Caller, asked?: OperationContext): Effect.Effect<Dismissed> => {
    const once = dismissOnce(r, by, caller, asked)
    // What it changed stands when it dies, so the second time it only waits. At last it waits for the run alone, which ends whatever can be told.
    return rescued(once, rescued(once, Effect.as(Effect.suspend(() => untilAtRest(r)), "over" as const)))
  }
  const dismissOnce = Effect.fnUntraced(function* (r: Registration, by: "sub-scope" | "unmount", caller: Caller, asked?: OperationContext): Effect.fn.Return<Dismissed> {
    const stays = () => isInstalled(registry, r) && fateOf(registry, r).kind === "stays"
    /** It is gone; or the closing host is through with it, leaked as it may be; or it stays after all, as its parent's stop was taken back. */
    const isDecided = () => {
      if (!isInstalled(registry, r)) return true
      switch (fateOf(registry, r).kind) {
        case "host-closes": return !isBusy(r.status)
        case "stays": return true
        case "removed": case "parent-stops": case "parent-ends": return false
      }
    }
    const parent = present(r.parent, "the parent of a child"), { mounted } = parent, actor = asked?.actor ?? (yield* CurrentActor), from: Origin = asked ? { correlationId: yield* correlation, recordId: yield* nextRecordId } : mounted
    // In one step with what follows from it. When the parent's stop is taken back another one may have begun by the next look.
    const isHeldUp = () => isInstalled(registry, r) && caller.holdsUp("removal")(r)
    const end = yield* following(from)(revisions.locked(({ commit }) => isHeldUp() ? Effect.succeed<Dismissed>("waits for the caller") : Effect.as(stays() ? commit((w) => Effect.sync(() => {
      const drive = alone(from)
      if (asked) {
        const { display, id, kind } = actor, { reason } = asked
        note(w, "unmount-requested", r, { ...from, recordId: mounted.recordId }, { requestedBy: { actor: { id, kind, ...only("display", display) }, ...only("reason", reason) } }, from.recordId)
      }
      parent.bond = { state: "leaving", by, drive }
      seeOff(w, r, drive)
    })) : Effect.void, "over")))
    if (end === "waits for the caller") return end
    // A removal waits for no place, so neither does what follows it.
    yield* builds.lend(parent)(scheduler.waits(nameOf(r), nameOf(parent.registration), "remove", Stream.runDrain(Stream.takeUntil(revisions.changes, isDecided))))
    return stays() ? yield* dismiss(r, by, caller, asked) : "over"
  })
  return { mount }
}
