// The life of a realm: how it is defined, and how it is taken apart with its plugins (references/core BEH-BR-145 and 335). `Realm` says how one stands, and nobody else changes that.
import { Effect } from "effect"
import type { OperationOptions } from "./Attribution.js"
import { HostClosed, InvalidRealm, RealmInUse, RealmMismatch, WouldDeadlock, type RealmRetiring, type Refusal, type UnknownRealm } from "./Errors.js"
import { Events } from "./EventBus.js"
import type { PluginHandle } from "./PluginHandle.js"
import { OPERATION, STOP, type StopOptions } from "./Handle.js"
import { idProblem } from "./internal/idProblem.js"
import { only } from "./internal/only.js"
import type { Names } from "./internal/options.js"
import { done, type Oversight } from "./Oversight.js"
import { differingIn, HOST_SERVICE, realmOf, standing, whenOpen, type Realm, type RealmOptions } from "./Realm.js"
import { dependentsFirst, isOfList, wrongWith } from "./Reconcile.js"
import { callerIn } from "./Reentrancy.js"
import { nameOf, type Outcome, type Registration } from "./Registration.js"
import { isClosing, type Registry } from "./Resolver.js"
import type { Revisions } from "./Revisions.js"
import { DEFAULT } from "./Snapshot.js"

/** What becomes of the plugins of a realm that is to go. */
export type RetireOptions =
  /** Each is removed first, whoever installed it. The default. */
  | ({ readonly plugins?: "remove" } & StopOptions)
  /** The realm goes only when it is empty, in one step. Else the call fails with `RealmInUse` and changes nothing: the realm stays open. For code that has taken out its own plugins, and does not know of others. */
  | ({ readonly plugins: "refuse" } & OperationOptions)
/** By what it does about the plugins: one that stops none takes no `drain`. */
export const RETIRE = { remove: { ...STOP, plugins: true }, refuse: { ...OPERATION, plugins: true } } satisfies { readonly [P in "remove" | "refuse"]: Names<Extract<RetireOptions, { readonly plugins?: P }>> }

export interface Realms {
  /** Defines it, or gives the one that is there and just like it. */
  readonly open: (id: string, options: RealmOptions, operation?: OperationOptions) => Effect.Effect<Realm, InvalidRealm | RealmMismatch | RealmRetiring | HostClosed | Refusal>
  /** Takes this very realm out, after its plugins or only without any. Approved as a whole before anything stops; each removal has its own approval besides. */
  readonly retire: (realm: Realm, options?: RetireOptions) => Effect.Effect<void, UnknownRealm | RealmInUse | HostClosed | Refusal>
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
      const target = { id: realm.id, realm: realm.id }
      const check = Effect.andThen(standing(registry, realm), realm.id === DEFAULT ? Effect.fail(new RealmInUse({ id: DEFAULT, plugins: [] })) : Effect.void)
      const inIt = () => Array.from(plugins.values()).filter((r) => r.realm === realm)
      /** A change of the realm. The host may have closed while the call waited, for its approval or for the plugins. */
      const change = (make: () => Effect.Effect<void, RealmInUse>) => revisions.commit((): Effect.Effect<void, UnknownRealm | RealmInUse | HostClosed> => isClosing(registry) ? Effect.fail(new HostClosed()) : Effect.flatMap(check, make))
      const takenOut = Effect.sync(() => { realms.delete(realm.id) })
      if (options.plugins === "refuse") {
        const ifEmpty = Effect.suspend(() => {
          const there = inIt().map((r) => ({ id: r.def.id }))
          return there.length > 0 ? Effect.fail(new RealmInUse({ id: realm.id, plugins: there })) : Effect.void
        })
        return byCaller(only("context", options.context))("retireRealm", { target, check: Effect.andThen(check, ifEmpty) }, () => Effect.map(change(() => Effect.andThen(ifEmpty, takenOut)), done))
      }
      // Also of one that somebody else has removed by now. That is not left in the end, so nobody hears of it.
      const removes = (r: Registration) => Effect.map(wrongWith(remove(r, options)), (reason) => reason ? [{ r, reason }] : [])
      return byCaller(only("context", options.context))("retireRealm", { target, check }, () => Effect.gen(function* () {
        const caller = yield* callerIn(registry)
        // In one step with the last look at whether it can be: whatever was not in by now stays out, so what is found below is all there will ever be.
        yield* change(() => {
          const stuck = inIt().filter(caller.holdsUp("stop"))
          if (stuck.length > 0) return Effect.fail(new RealmInUse({ id: realm.id, plugins: stuck.map((r) => ({ id: r.def.id, reason: new WouldDeadlock(nameOf(r)) })) }))
          realm.state = "retiring"
          return Effect.void
        })
        const failed = (yield* dependentsFirst(registry, inIt().filter(({ parent }) => !parent).reverse(), removes)).flat(), ofAll = failed.map(({ reason }) => reason).find((x) => isOfList(x) && x._tag !== "RealmRetiring") // no removal brings anything in
        if (ofAll) return yield* ofAll
        return done(yield* change(() => {
          const left = inIt().map((r) => ({ id: r.def.id, ...only("reason", failed.find((x) => x.r === r)?.reason) }))
          return left.length > 0 ? Effect.fail(new RealmInUse({ id: realm.id, plugins: left })) : takenOut
        }))
      }))
    }
  }
}
