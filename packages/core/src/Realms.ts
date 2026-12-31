// The life of a realm: how it is defined, and how it is taken apart with its plugins (references/core BEH-BR-145 and 335). `Realm` says how one stands, and nobody else changes that.
import { Effect } from "effect"
import type { OperationOptions } from "./Attribution.js"
import { heldHere } from "./CodeContext.js"
import { HostClosed, InvalidRealm, RealmInUse, RealmMismatch, WouldDeadlock, type RealmRetiring, type Refusal, type UnknownRealm } from "./Errors.js"
import { Events } from "./EventBus.js"
import type { PluginHandle } from "./PluginHandle.js"
import type { StopOptions } from "./Handle.js"
import { idProblem } from "./internal/idProblem.js"
import { only } from "./internal/only.js"
import { done, type Oversight } from "./Oversight.js"
import { differingIn, HOST_SERVICE, realmOf, standing, whenOpen, type Realm, type RealmOptions } from "./Realm.js"
import { dependentsFirst, isOfList, wrongWith } from "./Reconcile.js"
import { nameOf, type Outcome, type Registration } from "./Registration.js"
import { closesAfter, isClosing, type Registry } from "./Resolver.js"
import type { Revisions } from "./Revisions.js"
import { DEFAULT } from "./Snapshot.js"

export interface Realms {
  /** Defines it, or gives the one that is there and just like it. */
  readonly open: (id: string, options: RealmOptions, operation?: OperationOptions) => Effect.Effect<Realm, InvalidRealm | RealmMismatch | RealmRetiring | HostClosed | Refusal>
  /** Removes the plugins of this very realm, and then the realm. Approved as a whole before anything stops; each removal has its own approval besides. */
  readonly retire: (realm: Realm, options?: StopOptions) => Effect.Effect<void, UnknownRealm | RealmInUse | HostClosed | Refusal>
}

export const makeRealms = ({ byCaller, onDefined, registry, remove, revisions }: {
  /** Nobody else changes its `realms`. */
  readonly registry: Registry & { readonly realms: Map<string, Realm> }
  readonly revisions: Pick<Revisions, "commit">
  readonly byCaller: Oversight["byCaller"]
  /** As somebody who asks for it. */
  readonly remove: (r: Registration, options: StopOptions) => ReturnType<PluginHandle["remove"]>
  /** Once for each realm, after the change that defines it. */
  readonly onDefined: (realm: Realm) => Effect.Effect<void>
}): Realms => {
  const { plugins, realms } = registry
  return {
    open: (id, options, operation) => {
      const realm = realmOf(id, options)
      const found = Effect.suspend((): Effect.Effect<Realm | undefined, InvalidRealm | RealmMismatch | RealmRetiring | HostClosed> => {
        if (isClosing(registry)) return Effect.fail(new HostClosed())
        const wrong = idProblem(id), owned = [HOST_SERVICE, Events.key].find((serviceId) => realm.isolated.has(serviceId))
        if (wrong !== undefined) return Effect.fail(new InvalidRealm({ id, reason: wrong }))
        if (owned !== undefined) return Effect.fail(new InvalidRealm({ id, reason: `${owned} belongs to the host: every realm shares it` }))
        const there = realms.get(id)
        if (!there) return Effect.undefined
        return Effect.flatMap(whenOpen(there), () => {
          const differs = differingIn(there, realm)
          return differs.length > 0 ? Effect.fail(new RealmMismatch({ id, differs })) : Effect.succeed(there)
        })
      })
      const defines = byCaller(operation)("defineRealm", { target: { id, realm: id }, check: Effect.asVoid(found) }, () => revisions.commit((w) => Effect.map(found, (there): Outcome<Realm, never> => {
        // Somebody else was faster.
        if (there) return { ...done(there), how: { as: "noop" } }
        realms.set(id, realm)
        w.after(onDefined(realm))
        return done(realm)
      })))
      return Effect.flatMap(found, (there) => there ? Effect.succeed(there) : defines)
    },
    retire: (realm, options = {}) => {
      const { drain: _, onDrainTimeout: __, ...asked } = options, target = { id: realm.id, realm: realm.id }
      const check = Effect.andThen(standing(registry, realm), realm.id === DEFAULT ? Effect.fail(new RealmInUse({ id: DEFAULT, plugins: [] })) : Effect.void)
      const inIt = () => Array.from(plugins.values()).filter((r) => r.realm === realm)
      /** A change of the realm. The host may have closed while the call waited, for its approval or for the plugins. */
      const change = (make: () => Effect.Effect<void, RealmInUse>) => revisions.commit((): Effect.Effect<void, UnknownRealm | RealmInUse | HostClosed> => isClosing(registry) ? Effect.fail(new HostClosed()) : Effect.flatMap(check, make))
      // Also of one that somebody else has removed by now. That is not left in the end, so nobody hears of it.
      const removes = (r: Registration) => Effect.map(wrongWith(remove(r, options)), (reason) => reason ? [{ r, reason }] : [])
      return byCaller(asked)("retireRealm", { target, check }, () => Effect.gen(function* () {
        const waitsForCaller = closesAfter(registry, yield* heldHere)
        // In one step with the last look at whether it can be: whatever was not in by now stays out, so what is found below is all there will ever be.
        yield* change(() => {
          const stuck = inIt().filter(waitsForCaller)
          if (stuck.length > 0) return Effect.fail(new RealmInUse({ id: realm.id, plugins: stuck.map((r) => ({ id: r.def.id, reason: new WouldDeadlock(nameOf(r)) })) }))
          realm.state = "retiring"
          return Effect.void
        })
        const failed = (yield* dependentsFirst(registry, inIt().filter(({ parent }) => !parent).reverse(), removes)).flat(), ofAll = failed.map(({ reason }) => reason).find((x) => isOfList(x) && x._tag !== "RealmRetiring") // no removal brings anything in
        if (ofAll) return yield* ofAll
        return done(yield* change(() => {
          const left = inIt().map((r) => ({ id: r.def.id, ...only("reason", failed.find((x) => x.r === r)?.reason) }))
          return left.length > 0 ? Effect.fail(new RealmInUse({ id: realm.id, plugins: left })) : Effect.sync(() => { realms.delete(realm.id) })
        }))
      }))
    }
  }
}
