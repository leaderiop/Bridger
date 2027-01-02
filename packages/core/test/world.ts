// Registrations as plain data, for the questions that are asked without a host.
import { Context, Deferred, Effect, Scope, SubscriptionRef } from "effect"
import type { Plugin } from "../src/index.js"
import { wiredIn } from "../src/CodeContext.js"
import { HostLink } from "../src/HostLink.js"
import { Plugins } from "../src/Installed.js"
import { keeping } from "../src/Lifecycle.js"
import { UNBOUND } from "../src/Policy.js"
import { principalFor } from "../src/Principal.js"
import { defaultRealm, keyOf, type Realm } from "../src/Realm.js"
import { awaitBuild, become, isUnderway, OFF, type Activation, type Drive, type Final, type Flight, type Registration, type Request, type Returnable, type Status, type Stopping } from "../src/Registration.js"
import { resolve, type Life, type Registry } from "../src/Resolver.js"
import type { Locked } from "../src/Revisions.js"
import { DEFAULT } from "../src/Snapshot.js"
import { service, the } from "./support.js"

export const origin = { correlationId: "x", recordId: undefined }, everywhere = defaultRealm
export const drive = (): Drive => ({ expiry: Effect.never, over: Deferred.makeUnsafe(), origin, settled: false })
export const flight = (target: Registration, request: Request, of: Drive & Partial<Pick<Flight, "onDrainTimeout">>): Flight => ({ onDrainTimeout: "park", ...of, target, request, outcome: Deferred.makeUnsafe() })

/** Of a call on a plugin that is not there: what stops under it does not do so for a call of its own. */
export const elsewhere = (): Flight => flight(world().add("elsewhere", Elsewhere), { operation: "restart" }, drive())
class Elsewhere extends Context.Service<Elsewhere, string>()("test/Elsewhere") {}

export const world = () => {
  const plugins = new Plugins(), realms = new Map([[DEFAULT, everywhere]]), registry: Registry & { life: Life } = { base: { keys: new Map(), services: Context.empty() }, baseFor: Context.empty, interceptions: [], mandatoryInterceptions: [], catalog: new Map(), realms, shared: "anything", requireDigest: false, plugins, life: { state: "open", over: Deferred.makeUnsafe() } }
  let runs = 0
  /** Adds an active plugin that provides `key`, and defines its realm, with what it requires captured from those that are there. */
  const add = <I>(name: string, key: Context.Key<I, string>, requires: Plugin.Keys = [], { parent, realm = everywhere, scope }: { readonly parent?: Registration; readonly realm?: Realm; readonly scope?: string } = {}) => {
    realms.set(realm.id, realm)
    const running: Activation = {
      number: ++runs, principal: principalFor({ def: service(name, key, requires), realm }, runs), providers: new Map(requires.map(({ key }) => [key, the(resolve(registry, realm, key))])), ...keeping(Scope.makeUnsafe()), ended: Deferred.makeUnsafe(),
      leases: new Set(), listeners: new Set(), contributions: new Set(), registries: new Set(), resources: new Set(), reactive: [], background: [], health: "unknown", failedChecks: 0, publication: { state: "done" }
    }
    const r: Registration = {
      def: service(name, key, requires), realm, ...(scope !== undefined && { scope }), interceptions: { source: "install", list: [] }, policy: UNBOUND, link: HostLink.none, discardedFailures: 0, registeredAt: 0,
      status: { state: "active", running, built: { services: Context.make(key, name), offered: Context.make(key, name), captured: Context.mergeAll<Array<unknown>>(), config: Effect.runSync(SubscriptionRef.make<unknown>(undefined)) }, leaving: Deferred.makeUnsafe() },
      ...(parent?.status.state === "active" && { parent: { registration: parent, running: parent.status.running, mounted: origin, bond: { state: "kept" } } })
    }
    plugins.set(keyOf({ id: name, realm: realm.id }), r)
    return r
  }
  return { registry, plugins, realms, add }
}
/** Without a host there is no lock to hold. */
export const unlocked: Locked = { assertLocked: () => {} }
/** Has an operation in flight on a plugin that builds or stops: one that builds goes on, and one that stops does so for the operation. */
export const ask = (r: Registration, request: Request, of: Drive = drive()): Flight => {
  const { status } = r, own = flight(r, request, of)
  if (isUnderway(status) && status.phase !== "importing") awaitBuild(unlocked, status, own)
  else if (status.state === "stopping") become(unlocked, r, { ...status, drive: own })
  else throw new Error(`${r.def.id} neither builds nor stops`)
  return own
}
type More = Partial<Pick<Stopping, "system" | "seq" | "awaitedBy">>
const stopping = (r: Registration, how: Pick<Returnable, "phase" | "drive"> | Pick<Final, "phase" | "drive">, more: More): Stopping => {
  if (r.status.state !== "active" && r.status.state !== "stopping") throw new Error(`${r.def.id} does not run`)
  const { built, running } = r.status
  const status: Stopping = { state: "stopping", running, built, system: false, course: { kind: "asked" }, seq: 1, ...how, ...more }
  become(unlocked, r, status)
  return status
}
/** Its stop has begun for a call, whatever it did before. */
export const stop = (r: Registration, of: Flight, { phase = "draining", ...more }: More & { readonly phase?: Stopping["phase"] } = {}): Stopping => stopping(r, { phase, drive: of }, more)
/** Its stop can not be undone any more, whoever began it. */
export const stopForGood = (r: Registration, of: Drive, { phase = "ending", ...more }: More & { readonly phase?: Final["phase"] } = {}): Stopping => stopping(r, { phase, drive: of }, more)

const failure = { phase: "cleanup", code: "CleanupFailed", message: "stuck", causes: [{ message: "stuck" }] } as const
/** Puts an active plugin in each state that the host tells apart. */
export const PUT = {
  dormant: () => ({ state: "dormant" }),
  waiting: () => ({ state: "waiting" }),
  queued: () => ({ state: "starting", phase: "queued", activation: 1, revision: 1 }),
  building: (r) => ({ state: "starting", phase: "building", activation: 1, running: runningOf(r), config: undefined, unwanted: Deferred.makeUnsafe<void>(), place: { state: "held" } }),
  clearing: (r) => ({ state: "starting", phase: "clearing", activation: 1, running: runningOf(r), config: undefined, drive: drive() }),
  active: ({ status }) => status,
  draining: (r) => stop(r, elsewhere(), { system: true }),
  ending: (r) => stopForGood(r, drive(), { system: true }),
  closing: (r) => stopForGood(r, drive(), { system: true, phase: "closing" }),
  parked: (r) => stop(r, elsewhere(), { system: true, phase: "parked" }),
  broken: () => ({ state: "failed", phase: "broken", failure: { phase: "build", code: "BuildFailed", message: "broken" } }),
  leaked: (r) => ({ state: "failed", phase: "leaked", of: runningOf(r), failure, leaks: [{ message: "stuck" }] }),
  cleaning: (r) => ({ state: "failed", phase: "cleaning", of: runningOf(r), failure, over: Deferred.makeUnsafe() }),
  disabled: () => OFF,
  refused: () => ({ state: "disabled", by: "refusal-list", reason: "bad" })
} satisfies Record<string, (r: Registration) => Status>
export type Standing = keyof typeof PUT
/** The run it has, or the one whose cleanup it is left with. */
const runningOf = ({ status }: Registration) => {
  if (status.state === "active") return status.running
  if (status.state === "failed" && status.phase !== "broken") return status.of
  throw new Error("it does not run")
}
/** Of a shutdown that has all the time there is. */
export const unlimited = { half: Effect.never, share: Effect.never }

/** As an application gives it that has nothing else. */
export const alone = wiredIn(Context.empty())
