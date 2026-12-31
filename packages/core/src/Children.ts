// The plugins that a plugin mounts: how a child comes, and how it goes before its parent does (references/core behaviour 14). `fateOf` says whether it has to go, and `Stops` stops it.
import { Effect, Option, Scope, Stream } from "effect"
import { decidedChild, type AccessPolicyShape } from "./AccessPolicy.js"
import { correlated, correlation, CurrentActor, following, type OperationContext, type Origin } from "./Attribution.js"
import type { Builds } from "./Builds.js"
import { ownOf, type Configurations } from "./Configuration.js"
import { ChildNotAllowed, HostClosed, UnknownPlugin, WouldDeadlock, ConfigInvalid, type ChildInstallError } from "./Errors.js"
import { INSTALL, type ChildHandle } from "./Handle.js"
import type { PluginHandle } from "./PluginHandle.js"
import { checkNames, type Names } from "./internal/options.js"
import type { HostLink } from "./HostLink.js"
import { checkDefinition } from "./internal/definition.js"
import { only } from "./internal/only.js"
import { present } from "./internal/present.js"
import { onItsOwn, rescued } from "./internal/rescued.js"
import { reasonOf } from "./Observation.js"
import type * as Plugin from "./Plugin.js"
import { policyWithin } from "./Policy.js"
import { realmNamed, whenOpen } from "./Realm.js"
import { callerIn, nobodyIn, type Caller } from "./Reentrancy.js"
import { conflict, isBusy, isOver, leakOf, nameOf, untilAtRest, type Owner, type Registration } from "./Registration.js"
import { refusalOf, refusedDigest, type RefusalListShape } from "./RefusalList.js"
import { checkInstall, fateOf, isClosing, isInstalled, type Registry } from "./Resolver.js"
import type { Revisions, UnderLock, Writer } from "./Revisions.js"
import type { Scheduler } from "./Scheduler.js"
import type { PluginId } from "./Snapshot.js"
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

export const makeChildren = ({ access, builds, configurations, handleOf, link, nextId, nextRecordId, refusalList, registry, revisions, scheduler, stops: { alone, seeOff }, transitions: { note, register, turnAway } }: {
  readonly access: AccessPolicyShape | undefined
  readonly refusalList: RefusalListShape | undefined
  readonly registry: Registry
  readonly revisions: Revisions
  readonly transitions: Transitions
  readonly stops: Stops
  readonly scheduler: Scheduler
  readonly builds: Pick<Builds, "firstStatus" | "lend" | "leave">
  readonly nextId: Effect.Effect<string>
  /** Nothing when nobody records. */
  readonly nextRecordId: Effect.Effect<string | undefined>
  readonly link: HostLink
  readonly handleOf: (r: Registration) => PluginHandle
  readonly configurations: Pick<Configurations, "fits">
}): Children => {
  /** Why a plugin may not mount one that its code calls `id`, and the host `child`, if it may not. */
  const forbids = (owner: Owner, id: string, child: Plugin.Any, childRealm: string): Effect.Effect<string | undefined> => {
    const { def: { manifest }, policy } = owner.registration
    if (!policy.allowChildren) return Effect.succeed("allowChildren: false")
    // One that says nothing of its children is held to nothing.
    if (manifest?.mounts && !manifest.mounts.includes(id)) return Effect.succeed("undeclared child")
    if (!access) return Effect.undefined
    const definition = { ...only("version", child.meta?.version), ...only("digest", child.meta?.digest) }
    return Effect.map(decidedChild(access, owner, { childId: child.id, childRealm, definition }), (decision) => decision === "allow" ? undefined : decision.deny)
  }
  const refused = Effect.fnUntraced(function* ({ report }: UnderLock, parentId: PluginId, childId: PluginId, reason: string, told: (w: Writer) => void = () => {}) {
    yield* Effect.logWarning(`Bridger: plugin ${parentId.id} may not mount ${childId.id}`).pipe(identified(parentId))
    yield* report((w) => {
      told(w)
      w.event({ type: "child-refused", plugin: parentId, childId })
    })
    return yield* new ChildNotAllowed({ parentId, childId, reason })
  })
  const mount: Children["mount"] = (owner, cause) => (def, { config, disabled = false, interceptions, realm: into = owner.registration.realm.id, ...own } = {}) => Effect.uninterruptible(Effect.gen(function* () {
    checkNames(`plugin ${owner.registration.def.id} mounts ${def.id}`, MOUNT, own)
    const { registration: parent, running } = owner, given = ownOf(config), { override } = given, childId = `${parent.def.id}/${def.id}`
    const wraps: Registration["interceptions"] = interceptions ? { source: "install", list: [...interceptions] } : { source: "inherited", list: parent.interceptions.list }
    const policy = policyWithin(parent.policy, own)
    const mounted: Origin = { correlationId: cause.correlationId, recordId: yield* nextRecordId }
    // Outside the lock, which it would hold up. What else is wrong with the child is told below, and first.
    const home = registry.realms.get(into)
    const misfit = home && !checkDefinition(def) ? yield* Effect.option(Effect.flip(configurations.fits({ def: { ...def, id: childId }, realm: home, link }, given))) : Option.none()
    // Before it is there: it has to go also when the news of its mount is lost.
    let child: Registration | undefined
    yield* Scope.addFinalizer(yield* Effect.scope, Effect.suspend(() => child ? unmounted(child) : Effect.void))
    const { handle, r } = yield* following(mounted)(revisions.locked((under): Effect.Effect<{ readonly handle: PluginHandle; readonly r: Registration }, ChildInstallError> => {
      if (isClosing(registry)) return Effect.fail(new HostClosed())
      if (isOver(owner)) {
        // One that is gone keeps the status of its last stop.
        const why = isInstalled(registry, parent) && parent.status.state === "stopping" && parent.status.running === running ? reasonOf(registry, parent, parent.status) : "activation-over"
        return Effect.fail(why === "shutdown" ? new HostClosed() : conflict(parent, why === "idle" || why === "refused-digest" ? "activation-over" : why))
      }
      // One of its own plugins may still mount what it needs to finish: that goes with it.
      const takesIt = Effect.flatMap(realmNamed(registry, into), (realm) => realm === owner.registration.realm ? Effect.succeed(realm) : whenOpen(realm))
      return Effect.flatMap(takesIt, (realm): Effect.Effect<{ readonly handle: PluginHandle; readonly r: Registration }, ChildInstallError> => {
        const invalid = checkDefinition(def)
        if (invalid) return Effect.fail(invalid)
        const named = { ...def, id: childId }, error = checkInstall(registry, { realm, parent: owner }, named, disabled)
        if (error) return Effect.fail(error)
        return Effect.flatMap(forbids(owner, def.id, named, realm.id), (forbidden): Effect.Effect<{ readonly handle: PluginHandle; readonly r: Registration }, ConfigInvalid | ChildNotAllowed> => {
          if (forbidden !== undefined) return refused(under, nameOf(parent), { id: named.id, realm: realm.id }, forbidden)
          const digestRefused = refusalOf(refusalList, { def: named, realm: realm.id })
          if (digestRefused !== undefined) return refused(under, nameOf(parent), { id: named.id, realm: realm.id }, refusedDigest(digestRefused), (w) => { turnAway(w, { def: named, realm }, digestRefused, cause) })
          if (Option.isSome(misfit)) return Effect.fail(new ConfigInvalid({ ...nameOf({ def: named, realm }), reason: misfit.value.reason }))
          const r: Registration = { def: named, realm, parent: { ...owner, mounted, bond: { state: "kept" } }, interceptions: wraps, policy, link, discardedFailures: 0, ...(override && { override }), status: builds.firstStatus(realm, named, disabled) }
          return under.commit((w) => Effect.sync(() => {
            note(w, "system-start", r, cause, {}, mounted.recordId)
            child = r
            register(w, r)
            return { handle: handleOf(r), r }
          }))
        })
      })
    }))
    const { replace: _, ...asked } = handle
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
