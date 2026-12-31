// When a plugin that was installed by its manifest starts, and when it gives its code back (references/core behaviour 27; ADR-BR-042 and 050).
import { Clock, Deferred, Duration, Effect, Option } from "effect"
import { following, origin, type Origin } from "./Attribution.js"
import type { Builds } from "./Builds.js"
import { HostClosed, UnknownRealm } from "./Errors.js"
import type { DeclaredContribution } from "./Arrangement.js"
import type { Wake } from "./HostLink.js"
import { byCodeUnit } from "./internal/byCodeUnit.js"
import { only } from "./internal/only.js"
import { onItsOwn } from "./internal/rescued.js"
import { isSameTrigger, type LazyTrigger } from "./internal/manifest.js"
import { listensTo } from "./Observation.js"
import * as Plugin from "./Plugin.js"
import { actingOwner, callingRealm, refOf } from "./Principal.js"
import { hears, sharesSlot, type Realm } from "./Realm.js"
import { become, isIdling, nameOf, turnedOffBy, type Activation, type Active, type HeldEvent, type Owner, type Registration, type Status, type Woken } from "./Registration.js"
import { childrenOf, isClosing, neededBy, type Registry } from "./Resolver.js"
import type { Revisions, UnderLock, Writer } from "./Revisions.js"
import type { PluginId } from "./Snapshot.js"
import type { Stops } from "./Stops.js"
import { about, type Transitions } from "./Transitions.js"

/** Whether the trigger, as somebody means it in `realm`, is one of the plugin's. */
const isNamedBy = (trigger: LazyTrigger, realm: Realm) => ({ def: { manifest }, realm: own }: Registration): boolean => {
  if (!manifest) return false
  switch (trigger._tag) {
    case "OnService": return manifest.provides.some(({ serviceId }) => serviceId === trigger.serviceId) && sharesSlot(own, realm, trigger.serviceId)
    case "OnContribution": return own === realm && (manifest.contributions ?? []).some(({ id, registry }) => id === trigger.id && registry === trigger.registry)
    case "OnEvent": return own === realm && (isWokenByEvent(trigger.eventId)({ def: { manifest } }) || (manifest.listens ?? []).includes(trigger.eventId))
  }
}
const isWokenByEvent = (eventId: string) => ({ def: { manifest } }: { readonly def: Pick<Plugin.Declared, "manifest"> }) => (manifest?.activation ?? []).some((x) => isSameTrigger(x, { _tag: "OnEvent", eventId }))
/** What a trigger does with it. One that stops because it was idle keeps the first, and starts once it is dormant. */
const verdictOnTrigger = (r: Registration): "starts" | "starts later" | "ignores" => {
  switch (r.status.state) {
    case "dormant": return "starts"
    case "stopping": return r.status.course.kind === "idle" && !r.status.course.woken ? "starts later" : "ignores"
    case "waiting": case "starting": case "active": case "failed": case "disabled": return "ignores"
  }
}
/** Has it start with the end of this change, or once it has stopped. */
const keepFor = (lock: Pick<UnderLock, "assertLocked">, r: Registration, woken: Woken) => {
  const { status } = r
  if (status.state === "dormant") become(lock, r, { state: "dormant", woken })
  else if (status.state === "stopping") become(lock, r, { ...status, course: { kind: "idle", woken } })
}

/** Whether it is asleep, or on its way up from there: what it contributes comes once it runs. */
const isComingUp = (r: Registration): boolean => {
  if (!Plugin.isLazy(r.def)) return false
  switch (r.status.state) {
    case "dormant": case "waiting": case "starting": return true
    case "stopping": return isIdling(r)
    case "active": case "failed": case "disabled": return false
  }
}
/** The lazy plugins that do not run yet and declare something for that registry, or this entry of it, for whoever asks it in that realm. */
export const contributorsToCome = ({ plugins }: Registry, registry: string, realm: string, id?: string): ReadonlyArray<Registration> => Array.from(plugins.values()).filter((r) =>
  isComingUp(r) && hears(r.realm.id, realm) && (r.def.manifest?.contributions ?? []).some((x) => x.registry === registry && (id === undefined || x.id === id)))

/** The lazy plugins that do not run yet and say that they listen to that event, for a dispatch that concerns `realm` and waits for whoever hears it. */
export const listenersToCome = ({ plugins }: Registry, eventId: string, realm: string | undefined): ReadonlyArray<Registration> =>
  Array.from(plugins.values()).filter((r) => isComingUp(r) && hears(r.realm.id, realm) && (isWokenByEvent(eventId)(r) || listensTo(r, eventId)))

const statusOf = (r: Registration): DeclaredContribution["status"] => {
  switch (r.status.state) {
    case "active": return "active"
    case "dormant": return "dormant"
    case "waiting": case "starting": return "waking"
    case "stopping": return isIdling(r) ? "idling" : "inactive"
    case "failed": return r.status.failure.phase === "load" ? "load-failed" : "inactive"
    case "disabled": return r.status.by === "refusal-list" ? "refused" : "inactive"
  }
}
/** What the manifests of the plugins say of a registry, by realm, plugin and id (BEH-BR-250). */
export const declaredIn = ({ plugins }: Registry, registry: string): ReadonlyArray<DeclaredContribution> => Array.from(plugins.values()).flatMap((r) =>
  (r.def.manifest?.contributions ?? []).filter((x) => x.registry === registry).map((x) => ({ ...x, owner: nameOf(r), status: statusOf(r) }))
).sort((a, b) => byCodeUnit(a.owner.realm, b.owner.realm) || byCodeUnit(a.owner.id, b.owner.id) || byCodeUnit(a.id, b.id))

export interface Lazies {
  /** Part of every change: starts what was woken, or is needed now, and all that this needs in turn. */
  readonly startNeeded: (w: Writer) => Effect.Effect<void>
  /** Hands a plugin that is active now the event that woke it, and watches for when nothing needs it any more. */
  readonly follows: (w: Writer, r: Registration, status: Status) => void
  readonly wake: Wake
  /** For an `emit`, which does not wait for what this begins. */
  readonly dispatched: (event: HeldEvent) => Effect.Effect<void>
}
/** Of an active plugin with an `idle`: since when nothing has used it, unless something still does. */
interface Rest { since: bigint; /** By a child or a dependent. The leases tell for themselves. */ isTiedUp: boolean }

export const makeLazies = ({ builds, clock, deliver, nextId, nextRecordId, registry, revisions, stops: { alone, beginStop }, timers, transitions: { letGo, note } }: {
  readonly registry: Registry
  readonly revisions: Revisions
  readonly transitions: Transitions
  readonly stops: Stops
  readonly builds: Pick<Builds, "rouse" | "turnsAway">
  readonly clock: Clock.Clock
  /** Forks what ends with the host. */
  readonly timers: <A>(timer: Effect.Effect<A>) => Effect.Effect<void>
  /** Has the listeners that this run has now hear the event; nothing when it has none. */
  readonly deliver: (running: Activation, event: HeldEvent) => Effect.Effect<void> | undefined
  readonly nextId: Effect.Effect<string>
  /** Nothing when nobody records. */
  readonly nextRecordId: Effect.Effect<string | undefined>
}): Lazies => {
  const { plugins } = registry, rests = new Map<Registration, Rest>(), now = () => clock.monotonicTimeNanosUnsafe()

  // ---- what starts one
  const startNeeded: Lazies["startNeeded"] = Effect.fnUntraced(function* (w) {
    /** The records of those that this has started: what they need follows from them. */
    const started = new Map<Registration, Origin>()
    const needOf = (r: Registration): Effect.Effect<Woken | undefined> => {
      const need = neededBy(registry, r)
      if (!need) return Effect.undefined
      return Effect.map(origin, (mine) => ({ trigger: { _tag: "OnService", serviceId: need.serviceId }, cause: started.get(need.by) ?? mine }))
    }
    for (let isDone = false; !isDone;) {
      isDone = true
      for (const r of plugins.values()) switch (verdictOnTrigger(r)) {
        case "ignores": break
        case "starts later": {
          const woken = yield* needOf(r)
          if (woken) keepFor(w, r, woken)
          break
        }
        case "starts": {
          const woken = (r.status.state === "dormant" ? r.status.woken : undefined) ?? (yield* needOf(r))
          if (!woken || builds.turnsAway(w, r, woken.cause)) break
          const from: Origin = { correlationId: woken.cause.correlationId, recordId: yield* nextRecordId }
          note(w, "lazy-triggered", r, woken.cause, { trigger: woken.trigger, ...only("onBehalfOf", woken.onBehalfOf) }, from.recordId)
          w.event({ type: "plugin-triggered", ...about(r), trigger: woken.trigger })
          yield* builds.rouse(w, r, from)
          started.set(r, from)
          // One that came earlier may provide what this one requires.
          isDone = false
        }
      }
    }
    for (const [r, rest] of rests) {
      const isTiedUp = isTied(r)
      if (rest.isTiedUp && !isTiedUp) rest.since = now()
      rest.isTiedUp = isTiedUp
    }
  })
  /** Applies a trigger that has no cause among the changes of the host. Yields those that leave `dormant` with it. */
  const applied = Effect.fnUntraced(function* (under: UnderLock, named: ReadonlyArray<Registration>, trigger: LazyTrigger, correlationId: string, owner: Owner | undefined, event?: HeldEvent): Effect.fn.Return<ReadonlyArray<PluginId>> {
    const woken: Woken = { trigger, cause: { correlationId }, ...only("onBehalfOf", owner && refOf(owner.running.principal)) }
    const keep = Effect.fnUntraced(function* (lock: Pick<UnderLock, "assertLocked">, r: Registration) {
      keepFor(lock, r, woken)
      if (!event || !Plugin.isLazy(r.def)) return
      r.held = event
      yield* timers(Effect.delay(revisions.report((w) => { if (r.held === event) letGo(w, r, "timeout") }), r.def.holdTimeout))
    })
    const starting = named.filter((r) => verdictOnTrigger(r) === "starts")
    for (const r of named) if (verdictOnTrigger(r) === "starts later") yield* keep(under, r)
    if (starting.length > 0) yield* following(woken.cause)(under.commit((w) => Effect.forEach(starting, (r) => keep(w, r), { discard: true })))
    return starting.filter(({ status }) => turnedOffBy(status) === undefined).map(nameOf)
  })
  const correlationOf = (given: string | undefined) => given ? Effect.succeed(given) : nextId
  const wake: Lazies["wake"] = (trigger, { context, realm: given } = {}) => Effect.flatMap(given === undefined ? callingRealm : Effect.succeed(given), (id) => Effect.flatMap(actingOwner, (owner) => revisions.locked((under) => Effect.gen(function* () {
    if (isClosing(registry)) return yield* new HostClosed()
    const realm = registry.realms.get(id)
    if (!realm) return yield* new UnknownRealm({ id })
    return { triggered: yield* applied(under, Array.from(plugins.values()).filter(isNamedBy(trigger, realm)), trigger, yield* correlationOf(context?.correlationId), owner) }
  }))))
  const dispatched: Lazies["dispatched"] = (event) => Effect.suspend(() => {
    const named = () => Array.from(plugins.values()).filter((r) => hears(r.realm.id, event.realm) && isWokenByEvent(event.key.id)(r))
    if (named().every((r) => verdictOnTrigger(r) === "ignores")) return Effect.void
    const trigger: LazyTrigger = { _tag: "OnEvent", eventId: event.key.id }
    return Effect.flatMap(actingOwner, (owner) => Effect.asVoid(Effect.forkDetach(onItsOwn(revisions.locked((under) => isClosing(registry) ? Effect.void
      : Effect.flatMap(correlationOf(Option.getOrUndefined(event.correlationId)), (id) => applied(under, named(), trigger, id, owner, event)))), { startImmediately: true })))
  })

  // ---- what ends one that nobody needs
  /** Something but a call needs it: it has a child, or another plugin requires it. */
  const isTied = (r: Registration) => childrenOf(registry, r).length > 0 || neededBy(registry, r) !== undefined
  const watchForIdle = (r: Registration, { leaving, running }: Active, idle: Duration.Input): Effect.Effect<void> => {
    const rest: Rest = { since: now(), isTiedUp: false }, limit = Duration.toNanosUnsafe(idle), left = () => rest.since + limit - now()
    rests.set(r, rest)
    running.freed = () => { rest.since = now() }
    const isUsed = () => running.leases.size > 0 || running.background.some((x) => x.isAsked && x.state !== "over") || isTied(r)
    const returns = Effect.flatMap(nextId, (correlationId) => revisions.locked(({ commit }) => {
      const { status } = r
      // Between the look and the lock somebody may have come.
      if (status.state !== "active" || isUsed() || left() > 0n) return Effect.void
      const root: Origin = { correlationId }
      return following(root)(commit((w) => Effect.sync(() => { beginStop(w, r, status, alone(root), true, { trigger: "system" }, { kind: "idle" }) })))
    }))
    const watch = Effect.forever(Effect.suspend(() => {
      // What uses it now ends later, and only then does the time begin.
      if (isUsed()) return Effect.sleep(idle)
      const time = left()
      return time > 0n ? Effect.sleep(Duration.nanos(time)) : returns
    }))
    // Another one begins if the stop is taken back.
    return Effect.ensuring(Effect.raceFirst(watch, Deferred.await(leaving)), Effect.sync(() => { rests.delete(r) }))
  }

  const follows: Lazies["follows"] = (w, r, status) => {
    if (status.state !== "active") return
    const { def, held } = r
    if (held) {
      const delivery = deliver(status.running, held)
      if (delivery) {
        delete r.held
        w.after(delivery)
      } else letGo(w, r, "no-listener")
    }
    if (Plugin.isLazy(def) && def.idle !== undefined) w.after(watchForIdle(r, status, def.idle))
  }
  return { startNeeded, follows, wake, dispatched }
}
