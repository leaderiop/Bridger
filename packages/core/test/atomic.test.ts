// A list that is applied as a whole or taken back (references/core behaviour 32, BEH-BR-322 to 326; INV-BR-048).
import { expect } from "@effect/vitest"
import { Deferred, Effect, Exit, Fiber, Layer, Option, Schema, type Scope } from "effect"
import { ApplyRolledBack, AuditWriteFailed, GateRefused, PartialApply, Plugin, RefusalList, type Bridger, type DesiredPlugin, type HostEvent } from "../src/index.js"
import { A, audit, B, brief, broken, by, C, closable, digested, entry, failureOf, fork, gate, holding, id, logged, pass, recorder, service, settle, states, the } from "./support.js"
import { it } from "./watched.js"

const listing = (plugin: Plugin.Any, more: Omit<DesiredPlugin, "plugin"> = {}): DesiredPlugin => ({ plugin, ...more })
/** Provides `A` as another plugin does, and does not start. */
const failing = Plugin.fromLayer({ id: "a2", requires: [], provides: [A] }, () => Layer.effect(A, Effect.fail("no database")))
const tuned = (version: string, build: Effect.Effect<void, string> = Effect.void): Plugin.Any => Plugin.fromLayer({
  id: "tuned", requires: [], provides: [], config: Schema.UndefinedOr(Schema.Struct({ port: Schema.Number })), meta: { version, digest: `sha-${version}` }
}, () => Layer.effectDiscard(Effect.andThen(Plugin.Config<{ readonly port: number } | undefined>(), build)))
const a = service("a", A, []), b = service("b", B, [A])
/** What a list that was not applied says. */
const outcome = <E extends { readonly _tag: string }>(call: Effect.Effect<unknown, E | ApplyRolledBack | PartialApply>) => Effect.gen(function* () {
  const error = yield* Effect.flip(call)
  if (!(error instanceof ApplyRolledBack || error instanceof PartialApply)) return yield* Effect.die(error)
  const { failed, undone } = error, notUndone = error instanceof PartialApply ? error.notUndone : []
  return [error._tag, failed.map((x) => `${x.id} ${x.reason._tag}`), undone.map((x) => `${x.action} ${x.id}`), notUndone.map((x) => `${x.action} ${x.id} ${x.reason._tag}`)]
})
const whole = { onFailure: "undo" } as const
const failureOrValue = (exit: Exit.Exit<unknown, unknown>) => Exit.isSuccess(exit) ? exit.value : failureOf(exit)
/** What the host has of each plugin that a list can change. */
const held = (host: Bridger.Host) => Effect.map(host.snapshot, ({ plugins }) => plugins.map(({ id, meta, scope, state }) => ({ id, meta, scope, state })))

it.effect("BEH-BR-322: when a provider of another id does not start, the one before it is back, and so is what needs it", () => Effect.gen(function* () {
  const { host } = yield* closable()
  yield* host.reconcile("default", [listing(a), listing(b)], whole)
  const before = yield* held(host)
  expect(before.map((p) => p.state)).toEqual(["active", "active"])
  const error = yield* Effect.flip(host.reconcile("default", [listing(failing), listing(b)], whole))
  expect(error).toMatchObject({ _tag: "ApplyRolledBack", failed: [{ ...id("a2"), reason: { _tag: "ActivationFailed" } }, { ...id("b"), reason: { _tag: "NotActive" } }], undone: [{ ...id("a2"), action: "install" }, { ...id("a"), action: "remove" }] })
  expect(error.message).toBe("the list was not applied: plugin a2: plugin a2 failed: no database; plugin b: plugin b waits for test/A, whose provider plugin a2 failed: no database; undone: install of plugin a2, remove of plugin a")
  yield* host.awaitIdle()
  expect((yield* held(host)).toSorted((x, y) => x.id < y.id ? -1 : 1)).toEqual(before)
  expect(yield* host.use(B, Effect.succeed)).toBe("b")
  // Without it the new one stays, and what needs it waits.
  yield* host.reconcile("default", [listing(failing), listing(b)], { onFailure: "report" })
  expect(states(yield* host.awaitIdle())).toEqual({ a2: "failed", b: "waiting" })
}))

it.effect("BEH-BR-322: a list that works is reported as any other, once its plugins have started", () => Effect.gen(function* () {
  const { host } = yield* closable()
  const report = yield* host.reconcile("default", [listing(b), listing(a), listing(service("c", C, [B]), { disabled: true })], whole)
  expect(report).toEqual({ installed: [id("a"), id("b"), id("c")], replaced: [], reconfigured: [], enabled: [], disabled: [], removed: [], retried: [], unchanged: [], rejected: [], expectedActive: [id("b"), id("a")] })
  expect(states(yield* host.snapshot)).toEqual({ a: "active", b: "active", c: "disabled" })
}))

it.effect("BEH-BR-322: a list that leaves out what one of its plugins needs is not applied, also when that plugin waited before", () => Effect.gen(function* () {
  const { host } = yield* closable()
  const refused = yield* Effect.flip(host.reconcile("default", [listing(b)], whole))
  expect(refused).toMatchObject({ _tag: "ApplyRolledBack", failed: [{ ...id("b"), reason: { _tag: "NotActive", plugins: [{ state: "waiting", waitsFor: [{ serviceId: A.key }] }] } }] })
  expect(refused.message).toBe("the list was not applied: plugin b: plugin b waits for test/A, which nobody provides; undone: install of plugin b")
  expect(states(yield* host.awaitIdle())).toEqual({})
  yield* host.reconcile("default", [listing(a), listing(b)], whole)
  // It takes the provider away from one that it lists.
  expect(yield* outcome(host.reconcile("default", [listing(b)], whole))).toEqual(["ApplyRolledBack", ["b NotActive"], ["remove a"], []])
  expect(states(yield* host.awaitIdle())).toEqual({ a: "active", b: "active" })
  yield* host.reconcile("default", [listing(b)], { onFailure: "report" })
  expect(yield* outcome(host.reconcile("default", [listing(b), listing(service("c", C, []))], whole))).toEqual(["ApplyRolledBack", ["b NotActive"], ["install c"], []])
  expect(yield* outcome(host.reconcile("default", [listing(service("b", B, [A]))], { ...whole, prune: false }))).toEqual(["ApplyRolledBack", ["b NotActive"], ["replace b"], []])
}))

it.effect("BEH-BR-322: what had failed before counts when the list names it, and no other does", () => Effect.gen(function* () {
  const { host } = yield* closable()
  yield* host.reconcile("default", [listing(broken("x"))], { onFailure: "report" })
  yield* host.awaitIdle()
  expect(yield* host.reconcile("default", [listing(a)], { ...whole, prune: false })).toMatchObject({ installed: [id("a")] })
  const x = broken("y")
  yield* host.reconcile("other", [listing(x)], { onFailure: "report" })
  yield* host.awaitIdle()
  expect(yield* outcome(host.reconcile("other", [listing(x), listing(b)], { ...whole }))).toEqual(["ApplyRolledBack", ["y ActivationFailed"], ["install b"], []])
  // Nothing to change does not mean that it runs.
  expect(yield* outcome(host.reconcile("other", [listing(x)], { ...whole }))).toEqual(["ApplyRolledBack", ["y ActivationFailed"], [], []])
}))

it.effect("BEH-BR-322: a member that does not start counts as its group", () => Effect.gen(function* () {
  const { host } = yield* closable()
  expect(yield* outcome(host.reconcile("default", [listing(Plugin.group({ id: "app" }, [{ plugin: broken("x") }]))], whole))).toEqual(["ApplyRolledBack", ["app/x ActivationFailed"], ["install app"], []])
  expect((yield* host.awaitIdle()).plugins).toEqual([])
}))

it.effect("BEH-BR-322: a list that cannot be applied changes nothing, and says all that is wrong", () => Effect.gen(function* () {
  const { records, wired } = audit(), list = Layer.succeed(RefusalList, { refused: ({ digest }) => digest === "sha-2" ? Option.some("revoked") : Option.none() })
  const { host } = yield* Effect.provide(wired(closable()), list)
  yield* host.reconcile("default", [listing(digested("1"))], whole)
  yield* host.install(service("theirs", C, []))
  yield* host.awaitIdle()
  const { revision } = yield* host.snapshot
  records.length = 0
  expect(yield* outcome(host.reconcile("default", [listing(service("theirs", C, [])), listing(digested("2")), listing(b)], whole))).toEqual(["ApplyRolledBack", ["theirs NotOwned", "a OperationRejected"], [], []])
  expect((yield* host.snapshot).revision).toBe(revision)
  yield* settle
  expect(records.filter((r) => r.phase !== "system").map((r) => [r.operation, r.phase, r.children, r.error?._tag])).toEqual([["reconcile", "requested", undefined, undefined], ["reconcile", "failed", 0, "ApplyRolledBack"]])
}))

it.effect("BEH-BR-323: each change is taken back to the definition, configuration, state, policy and scope from before", () => Effect.gen(function* () {
  const { host } = yield* closable(), one = tuned("1"), off = service("off", B, []), on = service("on", C, []), mine = "mine"
  const gone = Plugin.fromLayer({ id: "gone", requires: [], provides: [] }, () => Layer.empty)
  yield* host.reconcile(mine, [listing(one, { config: { port: 1 } }), listing(off, { disabled: true }), listing(on), listing(gone, { allowChildren: false, disabled: true })], whole)
  const before = yield* held(host), own = { config: { port: 1 } }
  const list = [listing(tuned("2"), { config: { port: 2 } }), listing(off), listing(on, { disabled: true }), listing(broken("z"))]
  expect(yield* outcome(host.reconcile(mine, list, whole))).toEqual(["ApplyRolledBack", ["z ActivationFailed"], ["install z", "enable off", "replace tuned", "disable on", "remove gone"], []])
  yield* host.awaitIdle()
  const sorted = (all: typeof before) => all.toSorted((x, y) => x.id < y.id ? -1 : 1)
  expect(sorted(yield* held(host))).toEqual(sorted(before))
  // The very list from before finds nothing to do, so the configuration and the policy are those as well.
  expect(yield* host.reconcile(mine, [listing(one, own), listing(off, { disabled: true }), listing(on), listing(gone, { allowChildren: false, disabled: true })], whole)).toMatchObject({ unchanged: ["tuned", "off", "on", "gone"].map(id) })
  // A new value alone.
  expect(yield* outcome(host.reconcile(mine, [listing(one, { config: { port: 9 } }), listing(broken("z"))], { ...whole, prune: false }))).toEqual(["ApplyRolledBack", ["z ActivationFailed"], ["install z", "reconfigure tuned"], []])
  expect(yield* host.reconcile(mine, [listing(one, own)], { ...whole, prune: false })).toMatchObject({ unchanged: [id("tuned")] })
}))

it.effect("BEH-BR-323: several changes of one plugin are taken back one by one", () => Effect.gen(function* () {
  const { host } = yield* closable()
  yield* host.reconcile("default", [listing(tuned("1"), { config: { port: 1 } })], whole)
  expect(yield* outcome(host.reconcile("default", [listing(tuned("2"), { config: { port: 2 }, disabled: true }), listing(broken("z"))], whole))).toEqual(["ApplyRolledBack", ["z ActivationFailed"], ["install z", "replace tuned", "disable tuned"], []])
  expect(yield* entry(host, "tuned")).toMatchObject({ meta: { version: "1" } })
  expect(states(yield* host.awaitIdle())).toEqual({ tuned: "active" })
}))

it.effect("BEH-BR-323, 324: what another call has changed meanwhile stays, and is named", () => Effect.gen(function* () {
  const { layer, lines } = logged(), { host } = yield* closable(), seen = yield* recorder(host), go = yield* Deferred.make<void>()
  const slow = Plugin.fromLayer({ id: "slow", requires: [], provides: [] }, () => Layer.effectDiscard(Effect.andThen(Deferred.await(go), Effect.fail("late"))))
  yield* host.reconcile("default", [listing(tuned("1"))], whole)
  const call = yield* fork(Effect.provide(outcome(host.reconcile("default", [listing(tuned("2")), listing(slow), listing(a)], { ...whole, ...by("c-1") })), layer))
  yield* host.plugin("tuned").reconfigure({ config: { port: 7 } })
  yield* host.plugin("a").remove()
  yield* Deferred.succeed(go, undefined)
  const expected = ["PartialApply", ["slow ActivationFailed"], ["install slow"], ["install a ChangedSinceApply", "replace tuned ChangedSinceApply"]]
  expect(yield* Effect.flatten(Fiber.join(call))).toEqual(expected)
  expect(yield* entry(host, "tuned")).toMatchObject({ meta: { version: "2" } })
  yield* settle
  const told = seen.filter((e): e is Extract<HostEvent, { type: "reconcile-partial" }> => e.type === "reconcile-partial")
  expect(told).toMatchObject([{ realm: "default", scope: "default", correlationId: "c-1", notUndone: [{ ...id("a"), action: "install" }, { ...id("tuned"), action: "replace" }] }])
  expect(lines.filter((x) => x.includes("reconcile"))).toEqual([expect.stringContaining("reconcile c-1 of the list default in realm default: the list was applied in part: plugin slow: plugin slow failed: late; undone: install of plugin slow; not undone: install of plugin a (another call has changed plugin a meanwhile)")])
}))

it.effect("BEH-BR-322, 325: a refused change stops the list, and each step back is approved and recorded as what it is", () => Effect.gen(function* () {
  const { records, wired } = audit(), { asked, guarded } = gate((r) => r.operation === "install" && r.target?.id === "b" ? Effect.fail(new GateRefused({ reason: "no" })) : Effect.void)
  const { host } = yield* wired(guarded(closable()))
  yield* host.reconcile("default", [listing(service("old", C, []))], whole)
  records.length = asked.length = 0
  expect(yield* outcome(host.reconcile("default", [listing(a), listing(b), listing(broken("never"))], { ...whole, ...by("c-1", "switch") }))).toEqual(["ApplyRolledBack", ["b OperationRejected"], ["install a", "remove old"], []])
  expect(asked.map((r) => [r.operation, r.target?.id, r.undo, r.reason, r.correlationId])).toEqual([
    ["remove", "old", undefined, "switch", "c-1"], ["install", "a", undefined, "switch", "c-1"], ["install", "b", undefined, "switch", "c-1"], ["remove", "a", true, "switch", "c-1"], ["install", "old", true, "switch", "c-1"]
  ])
  yield* settle
  const list = the(records.find((r) => r.operation === "reconcile" && r.phase === "requested")), made = (name: string, operation: string) => the(records.find((r) => r.target?.id === name && r.operation === operation && r.phase === "requested")).recordId
  const back = records.filter((r) => r.undoes !== undefined)
  expect(back.map((r) => [r.operation, r.target?.id, r.phase, r.undoes, r.causationId])).toEqual([
    ["remove", "a", "requested", made("a", "install"), list.recordId], ["remove", "a", "completed", made("a", "install"), list.recordId],
    ["install", "old", "requested", made("old", "remove"), list.recordId], ["install", "old", "completed", made("old", "remove"), list.recordId]
  ])
  expect(records.filter((r) => r.phase === "failed")).toMatchObject([{ operation: "reconcile", children: 5, error: { _tag: "ApplyRolledBack" } }])
}))

it.effect("BEH-BR-323: what another call has changed before the approval came is what comes back", () => Effect.gen(function* () {
  const go = yield* Deferred.make<void>(), { guarded } = gate((r) => r.reason === "slow" && r.operation === "remove" ? Deferred.await(go) : Effect.void), { host } = yield* guarded(closable())
  yield* host.reconcile("default", [listing(tuned("1"), { config: { port: 1 } })], whole)
  const call = yield* fork(outcome(host.reconcile("default", [listing(broken("z"))], { ...whole, ...by("c-1", "slow") })))
  yield* host.plugin("tuned").reconfigure({ config: { port: 7 } })
  yield* Deferred.succeed(go, undefined)
  expect(yield* Effect.flatten(Fiber.join(call))).toEqual(["ApplyRolledBack", ["z ActivationFailed"], ["install z", "remove tuned"], []])
  expect(yield* host.reconcile("default", [listing(tuned("1"), { config: { port: 7 } })], whole)).toMatchObject({ unchanged: [id("tuned")] })
}))

it.effect("BEH-BR-324: a step back that is refused stays undone, and the others go on", () => Effect.gen(function* () {
  const { guarded } = gate((r) => r.undo === true && r.target?.id === "b" ? Effect.fail(new GateRefused({ reason: "no" })) : Effect.void), { host } = yield* guarded(closable())
  yield* host.reconcile("default", [listing(service("old", C, []))], whole)
  expect(yield* outcome(host.reconcile("default", [listing(a), listing(b), listing(broken("z"))], whole))).toEqual(["PartialApply", ["z ActivationFailed"], ["install z", "install a", "remove old"], ["install b OperationRejected"]])
  expect(states(yield* host.awaitIdle())).toEqual({ b: "waiting", old: "active" })
}))

it.effect("BEH-BR-326: a stop that runs out of time leaves nothing, or is named when it stays parked", () => Effect.gen(function* () {
  const { host } = yield* closable(), go = yield* Deferred.make<void>()
  yield* host.reconcile("default", [listing(a), listing(service("c", C, []))], whole)
  yield* host.awaitIdle()
  const use = yield* holding(host, C, go), next = [listing(b)]
  const undone = yield* fork(outcome(host.reconcile("default", next, { ...whole, drain: "1 second" })))
  yield* pass("1 second")
  expect(yield* Effect.flatten(Fiber.join(undone))).toEqual(["ApplyRolledBack", ["c DrainTimeout"], ["remove a"], []])
  expect(states(yield* host.awaitIdle())).toEqual({ a: "active", c: "active" })
  const parked = yield* fork(outcome(host.reconcile("default", next, { ...whole, drain: "1 second", onDrainTimeout: "park" })))
  yield* pass("1 second")
  expect(yield* Effect.flatten(Fiber.join(parked))).toEqual(["PartialApply", ["c DrainTimeout"], ["remove a"], ["remove c DrainTimeout"]])
  yield* Deferred.succeed(go, undefined)
  yield* Fiber.join(use)
}))

it.effect("BEH-BR-326: a plugin that fails to close is named, as nobody puts that right", () => Effect.gen(function* () {
  const { host } = yield* closable()
  yield* host.reconcile("default", [listing(a), listing(service("c", C, [], [], Effect.die("stuck")))], whole)
  expect(yield* outcome(host.reconcile("default", [listing(b)], whole))).toEqual(["PartialApply", ["c CleanupError"], ["remove a"], ["remove c CleanupError"]])
  expect(states(yield* host.awaitIdle())).toEqual({ a: "active", c: "failed" })
}))

it.effect("BEH-BR-326: a closing host, or a trail that has lost a record, ends it at once, and what was done is named", () => Effect.gen(function* () {
  const stuck = Plugin.fromLayer({ id: "stuck", requires: [], provides: [] }, () => Layer.effectDiscard(Effect.never))
  const { host } = yield* closable(), call = yield* fork(outcome(host.reconcile("default", [listing(a), listing(stuck)], whole)))
  yield* fork(host.shutdown())
  yield* pass("1 minute")
  expect(yield* Effect.flatten(Fiber.join(call))).toEqual(["PartialApply", ["stuck HostClosed"], [], ["install stuck HostClosed", "install a HostClosed"]])
  // Nothing was done yet, so nothing is left of it.
  let isLost = false
  const { wired } = audit((r) => isLost && r.target ? Effect.fail(new AuditWriteFailed({ message: "full" })) : Effect.void), { host: other } = yield* wired(closable({ timeouts: { audit: "1 second" } }))
  isLost = true
  const lost = yield* fork(other.reconcile("default", [listing(a)], whole))
  yield* pass("1 minute")
  expect(failureOf(yield* Fiber.join(lost))).toMatchObject({ _tag: "ApplyRolledBack", failed: [{ ...id("a"), reason: { _tag: "AuditUnavailable" } }], undone: [] })
  expect((yield* other.snapshot).plugins).toEqual([])
}))

it.effect("BEH-BR-326: once a record is lost, nothing is taken back either", () => Effect.gen(function* () {
  const { wired } = audit((r) => r.target?.id === "z" && r.phase === "completed" ? Effect.fail(new AuditWriteFailed({ message: "full" })) : Effect.void), { host } = yield* wired(closable({ timeouts: { audit: "1 second" } }))
  const call = yield* fork(outcome(host.reconcile("default", [listing(a), listing(broken("z"))], whole)))
  yield* pass("1 minute")
  expect(yield* Effect.flatten(Fiber.join(call))).toEqual(["PartialApply", ["z ActivationFailed"], [], ["install z AuditUnavailable", "install a AuditUnavailable"]])
  expect(states(yield* host.snapshot)).toEqual({ a: "active", z: "failed" })
}))

it.effect("BEH-BR-326: a caller that goes stops nothing, and the next list waits for all of it", () => Effect.gen(function* () {
  const { host } = yield* closable(), go = yield* Deferred.make<void>()
  const slow = Plugin.fromLayer({ id: "a2", requires: [], provides: [A] }, () => Layer.effect(A, Effect.andThen(Deferred.await(go), Effect.fail("late"))))
  yield* host.reconcile("default", [listing(a), listing(b)], whole)
  const call = yield* fork(host.reconcile("default", [listing(slow), listing(b)], whole))
  yield* Fiber.interrupt(call).pipe(Effect.forkChild)
  const next = yield* fork(host.reconcile("default", [listing(a), listing(b)], whole))
  yield* settle
  expect(next.pollUnsafe()).toBeUndefined()
  yield* Deferred.succeed(go, undefined)
  expect(failureOf(yield* Fiber.join(next))).toBeUndefined()
  expect(states(yield* host.awaitIdle())).toEqual({ a: "active", b: "active" })
}))

it.effect("BEH-BR-326: who holds a plugin cannot take it away with a list; a build can apply one that does not touch its own", () => Effect.gen(function* () {
  const { host } = yield* closable()
  yield* host.reconcile("default", [listing(a)], whole)
  expect(yield* Effect.flip(host.use(A, () => host.reconcile("default", [], whole)))).toMatchObject({ _tag: "WouldDeadlock", id: "a" })
  expect(yield* host.reconcile("default", [listing(a)], { onFailure: "report" })).toMatchObject({ unchanged: [id("a")] })
  const built: Array<unknown> = []
  yield* host.install(Plugin.fromLayer({ id: "p", requires: [], provides: [] }, () => Layer.effectDiscard(Effect.flatMap(Effect.exit(host.reconcile("default", [], whole)), (exit) => Effect.sync(() => { built.push(failureOf(exit)) })))))
  yield* host.awaitIdle()
  expect(built).toEqual([undefined])
}))

it.effect("BEH-BR-322: once the failure is told, what the list had stopped runs again", () => Effect.gen(function* () {
  const { host } = yield* closable(), slow = Plugin.fromLayer({ id: "a", requires: [], provides: [A] }, () => Layer.effect(A, Effect.delay(Effect.succeed("a"), "1 second")))
  const first = yield* fork(host.reconcile("default", [listing(slow), listing(b)], whole))
  yield* pass("1 second")
  yield* Fiber.join(first)
  const call = yield* fork(Effect.andThen(Effect.flip(host.reconcile("default", [listing(failing), listing(b)], whole)), host.use(B, Effect.succeed)))
  yield* pass("1 second")
  expect(yield* Effect.flatten(Fiber.join(call))).toBe("b")
}))

it.effect("BEH-BR-158, 323: a reason that only taking it back needs is required of the list too, before anything changes", () => Effect.gen(function* () {
  const { records, wired } = audit(), { host } = yield* wired(closable({ attribution: { requireReason: ["remove"] } })), list = [listing(a), listing(broken("x"))]
  expect(failureOf(yield* Effect.exit(host.reconcile("default", list, { ...whole, ...by("c") })))).toMatchObject({ _tag: "ReasonRequired", operation: "remove" })
  expect(records).toEqual([])
  // Only such a list takes back.
  yield* host.reconcile("default", [listing(a)], { onFailure: "report", ...by("c") })
  expect(yield* outcome(host.reconcile("default", list, { ...whole, ...by("c", "why") }))).toEqual(["ApplyRolledBack", ["x ActivationFailed"], ["install x"], []])
}))

// ---- what leaks when a list removes it
const leaky = (name = "a") => service(name, A, [], [], Effect.die("disk full"))

it.effect("BEH-BR-155, 047: with `pruneAcknowledgeLeaks` a plugin that leaks when it is pruned is forgotten, rejected all the same, and its leak is on record", () => {
  const { layer, lines } = logged()
  return Effect.gen(function* () {
    const { records, wired } = audit(), { host } = yield* wired(closable()), report = { onFailure: "report" } as const
    yield* host.reconcile("default", [listing(leaky())])
    const seen: Array<HostEvent> = yield* recorder(host)
    const { rejected, removed } = yield* host.reconcile("default", [], { ...report, pruneAcknowledgeLeaks: true, ...by("r-1") })
    expect([rejected, removed]).toMatchObject([[{ ...id("a"), reason: { _tag: "CleanupError", causes: [{ message: "disk full" }] } }], []])
    yield* settle
    expect((yield* host.snapshot).plugins).toEqual([])
    expect(seen.map(brief)).toEqual(["active>stopping a operator", "stopping>failed a system", "plugin-removed a"])
    const stop = the(records.findLast((r) => r.operation === "system-stop")), leak = the(records.find((r) => r.operation === "leak-acknowledged")), asked = the(records.findLast((r) => r.operation === "remove" && r.phase === "requested"))
    expect([stop.causationId, leak.causationId]).toEqual([asked.recordId, stop.recordId])
    expect(leak).toMatchObject({ actor: { id: "bridger:system" }, correlationId: "r-1", before: { state: "failed" }, error: { _tag: "CleanupError", causes: [{ message: "disk full" }] } })
    expect(lines.some((l) => /^Warn.*disk full/.test(l))).toBe(true)
    // Its name is free; and without the option it stays, as after any other `remove`.
    yield* host.reconcile("default", [listing(leaky())])
    expect((yield* host.reconcile("default", [], report)).rejected).toMatchObject([{ id: "a", reason: { _tag: "CleanupError" } }])
    expect(states(yield* host.snapshot)).toEqual({ a: "failed" })
    yield* settle
    expect(records.filter((r) => r.operation === "leak-acknowledged")).toHaveLength(1)
  }).pipe(Effect.provide(layer))
})

it.effect("BEH-BR-155, 326: it is so for what an undo removes too, and only what the list itself removes", () => Effect.gen(function* () {
  const { host } = yield* closable(), list = [listing(leaky()), listing(tuned("1", Effect.fail("no")))]
  for (const prune of [true, false]) {
    expect(yield* outcome(host.reconcile("default", list, { ...whole, prune, pruneAcknowledgeLeaks: true }))).toEqual(["PartialApply", ["tuned ActivationFailed"], ["install tuned"], ["install a CleanupError"]])
    expect((yield* host.snapshot).plugins).toEqual([])
  }
  // One that stops only because another goes is not the list's to forget.
  yield* host.reconcile("other", [listing(Plugin.fromLayer({ id: "user", requires: [A], provides: [] }, () => Layer.effectDiscard(Effect.addFinalizer(() => Effect.die("stuck")))))], { onFailure: "report" })
  yield* host.reconcile("default", [listing(a)])
  yield* host.reconcile("default", [], { onFailure: "report", pruneAcknowledgeLeaks: true })
  expect(states(yield* host.snapshot)).toEqual({ user: "failed" })
}))

it.effect("BEH-BR-047, 072: of two removals at once one that acknowledges the leak is enough", () => Effect.gen(function* () {
  for (const first of ["the list", "somebody"]) {
    const { host } = yield* closable(), until = yield* Deferred.make<void>()
    yield* host.reconcile("default", [listing(leaky())])
    yield* holding(host, A, until)
    yield* settle
    const list = host.reconcile("default", [], { onFailure: "report", pruneAcknowledgeLeaks: true }), remove = Effect.flip(host.plugin("a").remove())
    const one = yield* fork<unknown, unknown, Scope.Scope>(first === "the list" ? list : remove)
    yield* settle
    const two = yield* fork<unknown, unknown, Scope.Scope>(first === "the list" ? remove : list)
    yield* settle
    yield* Deferred.succeed(until, undefined)
    const ends = [failureOrValue(yield* Fiber.join(one)), failureOrValue(yield* Fiber.join(two))], [ofList, ofRemove] = first === "the list" ? ends : ends.toReversed()
    expect(ofList).toMatchObject({ rejected: [{ id: "a", reason: { _tag: "CleanupError" } }] })
    expect(ofRemove).toMatchObject({ _tag: "CleanupError", id: "a" })
    expect((yield* host.snapshot).plugins).toEqual([])
  }
}))

it.effect("BEH-BR-155, 319: whether leaks are acknowledged is part of what a plan says", () => Effect.gen(function* () {
  const { host } = yield* closable(), plan = yield* host.plan("default", [listing(a)], { pruneAcknowledgeLeaks: true })
  expect(plan.pruneAcknowledgeLeaks).toBe(true)
  expect(yield* Effect.flip(host.reconcile("default", [listing(a)], { expect: plan }))).toMatchObject({ _tag: "PlanStale", mismatches: [{ reason: "pruneAcknowledgeLeaks was true and is false" }] })
  yield* host.reconcile("default", [listing(a)], { expect: plan, pruneAcknowledgeLeaks: true })
}))
