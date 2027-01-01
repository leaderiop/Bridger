// How a realm is defined and taken apart (BEH-BR-145 and 335), without a host: the plugins are plain data, a removal is what the test says, and nobody approves or records.
import { expect } from "@effect/vitest"
import { Deferred, Effect, Exit, Fiber, identity, Option } from "effect"
import { CurrentTransition } from "../src/CodeContext.js"
import { AuditUnavailable, HostClosed, InvalidRealm, RealmInUse, RealmMismatch, RealmRetiring, UnknownPlugin, UnknownRealm, WouldDeadlock, type Plugin } from "../src/index.js"
import { Events } from "../src/EventBus.js"
import type { RemoveError } from "../src/Errors.js"
import type { Oversight } from "../src/Oversight.js"
import { admitting, isDefined, realmNamed, realmOf, type Realm } from "../src/Realm.js"
import { makeRealms } from "../src/Realms.js"
import { nameOf, type Registration } from "../src/Registration.js"
import { A, B, C, D, failureOf, fork, settle } from "./support.js"
import { it } from "./watched.js"
import { wired } from "./wired.js"
import { everywhere, origin, unlimited } from "./world.js"

/** `approval` comes between the check of a call and its change. `failing` says why a plugin is not removed; `log` has the realm as each removal finds it. */
const made = ({ approval = Effect.void, failing = () => undefined, meanwhile = () => Effect.void }: {
  readonly approval?: Effect.Effect<void>
  readonly failing?: (id: string) => RemoveError | undefined
  readonly meanwhile?: (id: string) => Effect.Effect<void>
} = {}) => Effect.gen(function* () {
  const { add, plugins, registry, revisions } = yield* wired(), log: Array<string> = [], defined: Array<Realm> = []
  const tenant = realmOf("tenant", { isolate: [A, B, C, D] }), realms = new Map([[everywhere.id, everywhere], [tenant.id, tenant]])
  const own = Object.assign(registry, { realms })
  const byCaller: Oversight["byCaller"] = () => (_, { check = Effect.void }, change) => Effect.flatMap(Effect.andThen(Effect.andThen(check, approval), Effect.suspend(() => change({ origin, waits: identity }))), ({ exit }) => exit)
  const lives = makeRealms({
    registry: own, revisions, byCaller, onDefined: (realm) => Effect.sync(() => { defined.push(realm) }),
    remove: (r) => Effect.gen(function* () {
      log.push(`${r.realm.state} ${r.def.id}`)
      yield* meanwhile(r.def.id)
      const error = failing(r.def.id)
      if (error) return yield* error
      for (const [key, x] of plugins) if (x === r || x.parent?.registration === r) plugins.delete(key)
    })
  })
  const close = Effect.sync(() => { registry.life = { state: "closing", origin, limits: unlimited, wanted: new Set() } })
  const within = (name: string, key: Parameters<typeof add>[1], requires?: Plugin.Keys, parent?: Registration) => add(name, key, requires, { realm: tenant, ...(parent && { parent }) })
  return { add, close, defined, lives, log, plugins, realms, registry: own, revisions, tenant, within }
})
const why = <X, E>(call: Effect.Effect<X, E>) => Effect.map(Effect.exit(call), failureOf)

it.effect("BEH-BR-335: the realm is closed first, then its plugins go, those that depend on others first, and at last the realm", () => Effect.gen(function* () {
  const { add, lives, log, plugins, realms, registry, tenant, within } = yield* made()
  const outside = add("db", D), db = within("db", A)
  within("repo", B, [A])
  within("db/child", C, [], db)
  yield* lives.retire(tenant)
  expect(log).toEqual(["retiring repo", "retiring db"])
  expect([[...plugins.values()], [...realms.keys()], isDefined(registry, tenant)]).toEqual([[outside], ["default"], false])
  expect(yield* why(lives.retire(tenant))).toEqual(new UnknownRealm({ id: "tenant" }))
  // Whoever has the realm that is gone does nothing to the next of its name.
  const next = yield* lives.open("tenant", { isolate: [A] })
  for (const call of [lives.retire(tenant), admitting(registry, tenant)]) expect(yield* why<unknown, unknown>(call)).toEqual(new UnknownRealm({ id: "tenant" }))
  expect(yield* realmNamed(registry, "tenant")).toBe(next)
}))

it.effect("BEH-BR-335: a plugin that stays keeps the realm, which takes nothing new, and the next call goes on", () => Effect.gen(function* () {
  const stuck = new WouldDeadlock({ id: "db", realm: "tenant" })
  let reason: RemoveError | undefined = stuck
  const { lives, plugins, registry, tenant, within } = yield* made({ failing: (id) => id === "db" ? reason : undefined })
  within("db", A)
  within("other", B)
  expect(yield* why(lives.retire(tenant))).toEqual(new RealmInUse({ id: "tenant", plugins: [{ id: "db", reason: stuck }] }))
  expect([...plugins.values()].map(nameOf)).toEqual([{ id: "db", realm: "tenant" }])
  for (const call of [admitting(registry, tenant), lives.open("tenant", { isolate: [A] })]) expect(yield* why<unknown, unknown>(call)).toEqual(new RealmRetiring({ id: "tenant" }))
  reason = undefined
  yield* lives.retire(tenant)
  expect(isDefined(registry, tenant)).toBe(false)
}))

it.effect("BEH-BR-335: what came in before the realm was closed is found, one that is gone by its turn is passed over, and what refuses the call as a whole is its error", () => Effect.gen(function* () {
  let meanwhile = (): unknown => undefined
  const others = Effect.suspend(() => Effect.asVoid(Effect.sync(meanwhile))), first = yield* made({ approval: others })
  meanwhile = () => first.within("late", A)
  yield* first.lives.retire(first.tenant)
  expect([first.log, first.realms.size]).toEqual([["retiring late"], 1])

  // Also one whose change had its turn just before.
  const waits = yield* made(), free = yield* Deferred.make<void>()
  yield* fork(waits.revisions.locked(() => Effect.andThen(Deferred.await(free), Effect.sync(() => { waits.within("late", A) }))))
  const retiring = yield* fork(waits.lives.retire(waits.tenant))
  yield* Deferred.succeed(free, undefined)
  expect(yield* Fiber.join(retiring)).toEqual(Exit.void)
  expect([waits.log, waits.realms.size]).toEqual([["retiring late"], 1])

  const second = yield* made({ failing: (id) => new UnknownPlugin({ id, realm: "tenant" }), meanwhile: () => others })
  meanwhile = () => { second.plugins.clear() }
  second.within("db", A)
  yield* second.lives.retire(second.tenant)
  expect(second.realms.size).toBe(1)

  const lost = new AuditUnavailable({ operation: "remove", message: "full" }), third = yield* made({ failing: () => lost })
  third.within("db", A)
  expect(yield* why(third.lives.retire(third.tenant))).toBe(lost)
  expect(third.realms.size).toBe(2)
}))

it.effect("BEH-BR-335: a caller in its own way hears of it before anything has begun, and \"default\" is never retired", () => Effect.gen(function* () {
  const { lives, log, revisions, tenant, within } = yield* made()
  within("db", A)
  const name = { id: "db", realm: "tenant" }
  expect(yield* why(Effect.provideService(lives.retire(tenant), CurrentTransition, Option.some(name)))).toEqual(new RealmInUse({ id: "tenant", plugins: [{ id: "db", reason: new WouldDeadlock(name) }] }))
  expect(yield* why(lives.retire(everywhere))).toEqual(new RealmInUse({ id: "default", plugins: [] }))
  expect([log, tenant.state, revisions.current()]).toEqual([[], "open", 0])
}))

it.effect("BEH-BR-335, 107: a host that closes ends the call, and nothing of the realm changes from then on", () => Effect.gen(function* () {
  let close = Effect.void
  const closes = Effect.suspend(() => close), before = yield* made({ approval: closes })
  close = before.close
  before.within("db", A)
  expect(yield* why(before.lives.retire(before.tenant))).toEqual(new HostClosed())
  expect([before.log, before.tenant.state, before.revisions.current()]).toEqual([[], "open", 0])

  const during = yield* made({ meanwhile: () => closes })
  close = during.close
  during.within("db", A)
  expect(yield* why(during.lives.retire(during.tenant))).toEqual(new HostClosed())
  expect([during.realms.size, during.tenant.state, during.revisions.current()]).toEqual([2, "retiring", 1])
  expect(yield* why(during.lives.open("next", { isolate: [] }))).toEqual(new HostClosed())
}))

it.effect("BEH-BR-145: calls at the same time define one realm, once; other options, a wrong id and a service of the host are refused", () => Effect.gen(function* () {
  const open = yield* Deferred.make<void>(), { defined, lives, realms, revisions } = yield* made({ approval: Deferred.await(open) }), options = { isolate: [A] }
  const one = yield* fork(lives.open("new", options)), two = yield* fork(lives.open("new", options))
  yield* Deferred.succeed(open, undefined)
  const [mine, theirs] = [yield* Fiber.join(one), yield* Fiber.join(two)]
  yield* settle
  expect(mine).toEqual(Exit.succeed(realms.get("new")))
  expect(theirs).toEqual(mine)
  expect(defined).toEqual([realms.get("new")])
  const { length } = defined, revision = revisions.current()
  expect(yield* lives.open("new", options)).toBe(realms.get("new"))
  expect(yield* why(lives.open("new", { isolate: [A, B] }))).toEqual(new RealmMismatch({ id: "new", differs: ["isolate"] }))
  for (const call of [lives.open(" x", options), lives.open("x", { isolate: [Events] })]) expect(yield* why(call)).toBeInstanceOf(InvalidRealm)
  expect([defined.length, revisions.current()]).toEqual([length, revision])
}))
