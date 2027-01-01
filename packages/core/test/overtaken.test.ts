// A call, or a wait, that is still going on while what it names is taken away and something else comes under the same name (references/core BEH-BR-024, 040, 147, 153 and 335).
import { expect } from "@effect/vitest"
import { Deferred, Effect, Exit, Fiber, Layer, Scheduler } from "effect"
import { Bridger, ListNotApplied, NotActive, Plugin, UnknownRealm, type RealmHandle } from "../src/index.js"
import { A, audit, B, closable, failureOf, fork, gate, matching, rising, service, settle, states, the } from "./support.js"
import { it } from "./watched.js"

const ACME = { isolate: [A] }, name = { id: "a", realm: "acme" }
/** Takes the realm out, and opens another of that name with the same plugin. */
const replaced = (host: Bridger.Host, acme: RealmHandle, plugin: Plugin.Any | Plugin.Lazy) => Effect.gen(function* () {
  yield* acme.retire()
  const next = yield* host.realms.open("acme", ACME)
  yield* next.install(plugin, { onFailure: "report" })
})

it.effect("BEH-BR-024: `awaitIdle` with a handle does not wait for a later installation of that name; with the name it does", () => Effect.gen(function* () {
  const free = yield* Deferred.make<void>(), host = yield* Bridger.make(), first = yield* host.install(service("a", A, []))
  yield* first.remove()
  yield* host.install(rising("a", A, Deferred.await(free)), { onFailure: "report" })
  const byHandle = yield* fork(host.awaitIdle({ plugins: [first] })), byName = yield* fork(host.awaitIdle({ plugins: [{ id: first.id, realm: first.realm }] }))
  expect([byHandle, byName].map((x) => x.pollUnsafe() !== undefined)).toEqual([true, false])
  yield* Deferred.succeed(free, undefined)
  yield* settle
  expect(byName.pollUnsafe()).toBeDefined()
}))

it.effect("BEH-BR-040, 335: the host that code of a retired realm has kept does not wait for the plugins of the next realm of that name", () => Effect.gen(function* () {
  const free = yield* Deferred.make<void>(), host = yield* Bridger.make(), acme = yield* host.realms.open("acme", ACME), given: Array<Bridger.Host> = []
  yield* acme.install(Plugin.fromLayer({ id: "keeps", requires: [Bridger.Host], provides: [] }, () => Layer.effectDiscard(Effect.map(Bridger.Host, (x) => { given.push(x) }))))
  yield* replaced(host, acme, rising("a", A, Deferred.await(free)))
  const kept = the(given[0]), waits = yield* Effect.forEach([kept.awaitIdle(), kept.awaitIdle({ plugins: ["a"] }), kept.awaitIdle({ everyRealm: true })], fork)
  expect(waits.map((x) => x.pollUnsafe() !== undefined)).toEqual([true, true, false])
  yield* Deferred.succeed(free, undefined)
}))

it.effect("BEH-BR-335: the records of an `install` whose realm was replaced meanwhile say nothing of the plugin in the next one", () => Effect.gen(function* () {
  let meanwhile: Effect.Effect<unknown> = Effect.void
  const { records, wired } = audit(), { guarded } = gate(({ operation }) => operation === "install" ? Effect.suspend(() => { const now = meanwhile; meanwhile = Effect.void; return Effect.asVoid(now) }) : Effect.void)
  const { host } = yield* closable().pipe(wired, guarded), acme = yield* host.realms.open("acme", ACME), a = service("a", A, [])
  meanwhile = Effect.orDie(replaced(host, acme, a))
  expect(failureOf(yield* Effect.exit(acme.install(a, { context: { reason: "late" } })))).toMatchObject({ _tag: "UnknownRealm" })
  yield* settle
  expect(records.filter(({ reason }) => reason === "late").map(({ after, before, error, phase }) => [phase, before, after, error?._tag]))
    .toEqual([["requested", undefined, undefined, undefined], ["failed", undefined, undefined, "UnknownRealm"]])
}))

it.effect("BEH-BR-322, 335: a whole list that is taken back once its realm is gone does not wait for the plugins of the next realm of that name", () => Effect.gen(function* () {
  const approves = yield* Deferred.make<void>(), free = yield* Deferred.make<void>()
  const { guarded } = gate(({ operation, target }) => operation === "install" && target?.id === "b" ? Deferred.await(approves) : Effect.void)
  const { host } = yield* closable().pipe(guarded), acme = yield* host.realms.open("acme", { isolate: [A, B] })
  const list = yield* fork(acme.reconcile("l", [{ plugin: service("a", A, []) }, { plugin: service("b", B, []) }], { onFailure: "undo" }))
  yield* replaced(host, acme, rising("a", A, Deferred.await(free)))
  yield* Deferred.succeed(approves, undefined)
  yield* settle
  // The next "a" still builds.
  expect(list.pollUnsafe()).toBeDefined()
  expect(failureOf(yield* Fiber.join(list))).toMatchObject({ _tag: "PartialApply", failed: [{ id: "b", reason: { _tag: "UnknownRealm" } }], notUndone: [{ id: "a", reason: { _tag: "ChangedSinceApply" } }] })
  expect(states(yield* host.snapshot)).toEqual({ a: "starting" })
  yield* Deferred.succeed(free, undefined)
}))

/**
 * Has the fiber of `call` stand still after so many of its steps while the realm is replaced by one with the same plugin, and then go on. Any fiber
 * gives way to others after some steps, wherever it is then. Gives nothing when the call was over by then.
 */
const overtaken = <X, E>(steps: number, plugin: Plugin.Any | Plugin.Lazy, before: (acme: RealmHandle) => Effect.Effect<unknown, unknown>, call: (acme: RealmHandle) => Effect.Effect<X, E>) => Effect.scoped(Effect.gen(function* () {
  const free = yield* Deferred.make<void>(), host = yield* Bridger.make(), acme = yield* host.realms.open("acme", ACME), tasks: Array<() => void> = []
  let isFree = false
  yield* host.install(rising("provider", B, Deferred.await(free)), { onFailure: "report" })
  yield* Effect.orDie(before(acme))
  const scheduler = new Scheduler.MixedScheduler("async", (task) => { if (isFree) queueMicrotask(task); else tasks.push(task); return () => {} })
  // However the test ends, or what is left of the call would never end.
  yield* Effect.addFinalizer(() => Effect.sync(() => { isFree = true; for (const task of tasks.splice(0)) task() }))
  const calling = yield* fork(call(acme).pipe(Effect.provideService(Scheduler.Scheduler, scheduler), Effect.provideService(Scheduler.MaxOpsBeforeYield, 1)))
  const goOn = Effect.fnUntraced(function* (most: number) {
    for (let i = 0; i < most && calling.pollUnsafe() === undefined; i++) {
      for (let j = 0; j < 40 && tasks.length === 0; j++) yield* Effect.yieldNow
      const task = tasks.shift()
      if (!task) return
      task()
    }
  })
  yield* goOn(steps)
  const wasOver = calling.pollUnsafe() !== undefined, replacing = yield* fork(replaced(host, acme, plugin))
  yield* goOn(1000)
  yield* Deferred.succeed(free, undefined)
  yield* settle
  yield* goOn(1000)
  yield* settle
  expect([replacing, calling].map((x) => x.pollUnsafe() !== undefined)).toEqual([true, true])
  return wasOver ? undefined : { exit: yield* Fiber.join(calling), inNext: states(yield* host.snapshot)["a"] }
}))
/** At every fifth step, until the call is over before that. */
const atEachStep = <X, E>(...[plugin, before, call]: [Plugin.Any | Plugin.Lazy, (acme: RealmHandle) => Effect.Effect<unknown, unknown>, (acme: RealmHandle) => Effect.Effect<X, E>]) => Effect.gen(function* () {
  const all: Array<{ readonly exit: Exit.Exit<X, E>; readonly inNext: string | undefined }> = []
  for (let steps = 0; steps < 500; steps += 5) {
    const one = yield* overtaken(steps, plugin, before, call)
    if (!one) break
    all.push(one)
  }
  expect(all.length).toBeGreaterThan(5)
  return all
})
const a = service("a", A, [B])

it.effect("BEH-BR-335: `requireActive` of a realm never says that the plugin of a later realm runs", () => Effect.gen(function* () {
  for (const { exit } of yield* atEachStep(a, (acme) => acme.install(a, { onFailure: "report" }), (acme) => acme.requireActive(["a"])))
    expect([new UnknownRealm({ id: "acme" }), new NotActive({ plugins: [{ ...name, state: "uninstalled" }], waited: "settled" })]).toContainEqual(failureOf(exit))
}), { timeout: 30_000 })
it.effect("BEH-BR-245, 335: `wake` of a realm starts nothing in a later one", () => Effect.gen(function* () {
  const lazy = Plugin.lazy({ manifest: { manifestVersion: 1, id: "a", version: "1.0.0", requires: [], provides: [{ serviceId: A.key }] }, load: Effect.sync(() => ({ ...service("a", A, []), meta: { version: "1.0.0" } })) })
  for (const { exit, inNext } of yield* atEachStep(lazy, () => Effect.void, (acme) => acme.wake({ _tag: "OnService", serviceId: A.key }))) {
    expect(inNext).toBe("dormant")
    if (Exit.isSuccess(exit)) expect(exit.value.triggered).toEqual([])
  }
}), { timeout: 30_000 })
it.effect("BEH-BR-153, 335: a list of a realm takes nothing in a later one for its own, nor for somebody else's in its way", () => Effect.gen(function* () {
  for (const { exit } of yield* atEachStep(a, () => Effect.void, (acme) => acme.reconcile("list", [{ plugin: a }]))) {
    const error = failureOf(exit)
    expect(error).toMatchObject({ _tag: matching(/^(UnknownRealm|RealmRetiring|ListNotApplied)$/) })
    if (error instanceof ListNotApplied) expect([error.report.rejected, error.inactive]).toEqual([[], [{ ...name, state: "uninstalled" }]])
  }
}), { timeout: 30_000 })
