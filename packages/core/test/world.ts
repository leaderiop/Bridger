// Registrations as plain data, for the questions that are asked without a host.
import { Context, Deferred, Effect, Scope, SubscriptionRef } from "effect"
import type { Plugin } from "../src/index.js"
import { keeping } from "../src/Lifecycle.js"
import { DEFAULT, defaultRealm, keyOf, type Realm } from "../src/Realm.js"
import { become, type Activation, type Drive, type Flight, type Registration, type Request, type Stopping } from "../src/Registration.js"
import { resolve, type Life, type Registry } from "../src/Resolver.js"
import type { Locked } from "../src/Revisions.js"
import { service, the } from "./support.js"

export const origin = { correlationId: "x", recordId: undefined }, everywhere = defaultRealm
export const drive = (): Drive => ({ expiry: Effect.never, force: false, over: Deferred.makeUnsafe(), origin, settled: false })
export const flight = (target: Registration, request: Request, of: Drive): Flight => ({ ...of, target, request, outcome: Deferred.makeUnsafe() })

export const world = () => {
  const plugins = new Map<string, Registration>(), registry: Registry & { life: Life } = { base: Context.empty(), realms: new Map([[DEFAULT, everywhere]]), shared: "anything", plugins, life: { state: "open" } }
  let runs = 0
  /** Adds an active plugin that provides `key`, with what it requires captured from those that are there. */
  const add = <I>(name: string, key: Context.Key<I, string>, requires: Plugin.Keys = [], { parent, realm = everywhere }: { readonly parent?: Registration; readonly realm?: Realm } = {}) => {
    const running: Activation = {
      number: ++runs, providers: new Map(requires.map(({ key }) => [key, the(resolve(registry, realm, key))])), ...keeping(Scope.makeUnsafe()), ended: Deferred.makeUnsafe(),
      leases: new Set(), listeners: new Set(), reactive: [], background: [], health: "unknown", failedChecks: 0
    }
    const r: Registration = {
      def: service(name, key, requires), realm, intercept: { source: "install", list: [] }, discardedFailures: 0,
      status: { state: "active", running, built: { services: Context.make(key, name), captured: Context.mergeAll<Array<unknown>>(), config: Effect.runSync(SubscriptionRef.make<unknown>(undefined)) }, leaving: Deferred.makeUnsafe() },
      ...(parent?.status.state === "active" && { parent: { registration: parent, running: parent.status.running, mounted: origin, bond: { state: "kept" } } })
    }
    plugins.set(keyOf({ id: name, realm: realm.id }), r)
    return r
  }
  return { registry, add }
}
/** Without a host there is no lock to hold. */
export const unlocked: Locked = { assertLocked: () => {} }
/** Its stop has begun, whatever it did before. */
export const stop = (r: Registration, of: Drive, more: Partial<Stopping> = {}): Stopping => {
  if (r.status.state !== "active" && r.status.state !== "stopping") throw new Error(`${r.def.id} does not run`)
  const { built, running } = r.status
  const status: Stopping = { state: "stopping", running, built, phase: "draining", system: false, drive: of, childGone: false, seq: 1, ...more }
  become(unlocked, r, status)
  return status
}
