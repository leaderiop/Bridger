// What a change breaks beside its own plugin, and what is told of what does not fit (references/core BEH-BR-049, 068, 141, 142, 159, 241, 322).
import { describe, expect } from "@effect/vitest"
import { Context, Deferred, Effect, Fiber, Layer, Option, Result, Schema } from "effect"
import { Bridger, Contract, ContributionRegistry, Event, GateRefused, MandatoryInterception, Manifest, Plugin, type DesiredPlugin } from "../src/index.js"
import { A, B, C, audit, containing, errorOf, failureOf, gate, id, installed, logged, next, pass, problemOf, service, settle, states, untyped } from "./support.js"
import { it } from "./watched.js"

/** Provides `A`; what needs it can tell the versions apart. */
const provider = (version: string, more: Partial<Plugin.Any> = {}): Plugin.Any => ({ ...Plugin.fromLayer({ id: "a", requires: [], provides: [A], meta: { version: `${version}.0.0` } }, () => Layer.succeed(A, version)), ...more })
/** Works with the first version alone. */
const picky = <I = B>(name = "user", key: Context.Key<I, string> = untyped<Context.Key<I, string>>(B)): Plugin.Any => Plugin.fromLayer({ id: name, requires: [A], provides: [key] as const }, () => Layer.effect(key, Effect.flatMap(A, (a) => a === "1" ? Effect.succeed(name) : Effect.fail(`not with ${a}`))))
const failing = provider("3", { build: Layer.effect(A, Effect.fail("boom")) })
const one = (host: Bridger.Host, name: string) => Effect.map(host.snapshot, (s) => states(s)[name])
const same = { configFrom: "source" } as const

describe("BEH-BR-068: a change that breaks what ran before", () => {
  it.effect("fails the call, which names what broke; `report` leaves that to the state", () => Effect.gen(function* () {
    const { host } = yield* installed([provider("1"), picky(), service("last", C, [B])]), a = host.plugin("a")
    expect(yield* errorOf(a.replace(provider("2"), same))).toMatchObject({ _tag: "NotActive", plugins: [{ id: "user", state: "failed" }, { id: "last", state: "waiting" }] })
    yield* a.replace(provider("1"), { ...same, onFailure: "report" })
    yield* host.awaitIdle()
    // What had failed before is not this call's doing.
    yield* a.replace(provider("2"), same)
    yield* a.restart()
  }))
  it.effect("does not touch one that can do without the service", () => Effect.gen(function* () {
    let builds = 0
    const able = Plugin.fromLayer({ id: "able", requires: [], optional: [A], provides: [] }, () => Layer.effectDiscard(Effect.sync(() => { builds++ }))), { host } = yield* installed([provider("1"), able])
    yield* host.plugin("a").replace(provider("2"), same)
    expect([builds, yield* one(host, "able")]).toEqual([1, "active"])
  }))
  it.effect("counts the member that a group has mounted again", () => Effect.gen(function* () {
    const { host } = yield* installed([provider("1"), Plugin.fromLayer({ id: "all", requires: [A], provides: [] }, () => Layer.effectDiscard(Effect.flatMap(Plugin.Runtime, ({ mount }) => mount(picky("m")))))])
    yield* host.requireActive(["all/m"])
    expect(yield* errorOf(host.plugin("a").replace(provider("2"), same))).toMatchObject({ _tag: "NotActive", plugins: [{ id: "all/m", state: "failed" }] })
  }))
  it.effect("leaves out what somebody has turned off or removed", () => Effect.gen(function* () {
    const { host } = yield* installed([provider("1"), picky(), picky("other", C)])
    yield* host.plugin("user").disable()
    yield* host.plugin("other").remove()
    yield* host.plugin("a").replace(provider("2"), same)
    expect(states(yield* host.snapshot)).toEqual({ a: "active", user: "disabled" })
  }))
})

describe("BEH-BR-049: a rollback", () => {
  it.effect("also when the new version runs and breaks another, which then runs again", () => Effect.gen(function* () {
    const { host } = yield* installed([provider("1"), picky(), service("last", C, [B])])
    const error = yield* errorOf(host.plugin("a").replace(provider("2"), { ...same, rollback: provider("1") }))
    expect(error).toMatchObject({ _tag: "ReplaceRolledBack", failure: { state: "active", broke: [{ id: "user", state: "failed" }, { id: "last" }] }, rollback: { state: "restored" } })
    expect(String(error)).toContain("plugin a broke others")
    expect(String(error)).toContain("plugin user, which ran before, failed")
    expect(states(yield* host.snapshot)).toEqual({ a: "active", user: "active", last: "active" })
  }))
  it.effect("starts only what the change has broken: what failed by itself stays failed", () => Effect.gen(function* () {
    let builds = 0
    const alone = Plugin.fromLayer({ id: "alone", requires: [A], provides: [] }, () => Layer.effectDiscard(Effect.suspend(() => { builds++; return Effect.fail("always") })))
    const { host } = yield* installed([provider("1"), alone, picky()])
    expect(yield* errorOf(host.plugin("a").replace(provider("2"), { ...same, rollback: provider("1") }))).toMatchObject({ rollback: { state: "restored" } })
    expect([builds, states(yield* host.snapshot)]).toEqual([1, { a: "active", alone: "failed", user: "active" }])
  }))
  it.effect("says so when one that ran before does not run with the old version either", () => Effect.gen(function* () {
    let builds = 0
    const once = Plugin.fromLayer({ id: "once", requires: [A], provides: [] }, () => Layer.effectDiscard(Effect.suspend(() => ++builds === 1 ? Effect.void : Effect.fail("only once"))))
    const { host } = yield* installed([provider("1"), once])
    expect(yield* errorOf(host.plugin("a").replace(provider("2"), { ...same, rollback: provider("1") }))).toMatchObject({ rollback: { state: "failed", message: containing("plugin once, which ran before, failed: only once") } })
    expect([builds, yield* one(host, "a")]).toEqual([3, "active"])
  }))
})

describe("BEH-BR-049: the wait of a `replace` with a rollback", () => {
  const D = untyped<Context.Key<A, string>>(Context.Service<A, string>("test/D"))
  it.effect.each([false, true])("goes on for one that is still on its way, also while the caller holds up another: %s", (isHeldUp) => Effect.gen(function* () {
    const until = yield* Deferred.make<void>(), go = yield* Deferred.make<void>()
    // Fails with the second version, and takes its time for that.
    const slow: Plugin.Any = Plugin.fromLayer({ id: "slow", requires: [A], provides: [D] as const }, () => Layer.effect(D, Effect.flatMap(A, (a) => a === "1" ? Effect.succeed(a) : Effect.andThen(Deferred.await(until), Effect.fail("not with 2")))))
    const { host } = yield* installed([provider("1"), service("held", B, []), service("both", C, [A, B]), slow])
    const calling = yield* Effect.forkChild(host.use(B, () => Effect.andThen(Deferred.await(go), errorOf(host.plugin("a").replace(provider("2"), { ...same, rollback: provider("1") })))))
    yield* settle
    // `both` stops with `held`, which drains for the caller: it comes up only after the call.
    if (isHeldUp) yield* Effect.forkChild(host.plugin("held").restart({ drain: "forever", onFailure: "report" }))
    yield* settle
    yield* Deferred.succeed(go, undefined)
    yield* settle
    expect([calling.pollUnsafe(), yield* one(host, "slow")]).toEqual([undefined, "starting"])
    yield* Deferred.succeed(until, undefined)
    expect(yield* Fiber.join(calling)).toMatchObject({ _tag: "ReplaceRolledBack", failure: { broke: [{ id: "slow", state: "failed" }] }, rollback: { state: "restored" } })
    yield* host.awaitIdle()
    expect(states(yield* host.snapshot)).toEqual({ a: "active", held: "active", both: "active", slow: "active" })
  }))
})

describe("BEH-BR-322: a list that is undone", () => {
  const list = (...plugins: ReadonlyArray<Plugin.Any>): ReadonlyArray<DesiredPlugin> => plugins.map((plugin) => ({ plugin }))
  it.effect("leaves what ran before running, whether the list names it or not", () => Effect.gen(function* () {
    for (const named of [true, false]) {
      const { host } = yield* installed(named ? [] : [picky()]), of = (a: Plugin.Any) => list(a, ...(named ? [picky()] : []))
      yield* host.reconcile("app", of(provider("1")))
      yield* host.awaitIdle()
      expect(yield* errorOf(host.reconcile("app", of(provider("2")), { onFailure: "undo" }))).toMatchObject({ _tag: "ApplyRolledBack", failed: [{ id: "user" }] })
      expect(states(yield* host.snapshot)).toEqual({ a: "active", user: "active" })
      expect(yield* errorOf(host.reconcile("app", of(failing), { onFailure: "undo" }))).toMatchObject({ _tag: "ApplyRolledBack" })
      expect(states(yield* host.snapshot)).toEqual({ a: "active", user: "active" })
      expect(yield* errorOf(host.reconcile("app", of(provider("2"))))).toMatchObject({ _tag: "ListNotApplied", inactive: [{ id: "user", state: "failed" }] })
    }
  }))
  it.effect("says which of them it could not start again", () => Effect.gen(function* () {
    let builds = 0
    const once = Plugin.fromLayer({ id: "once", requires: [A], provides: [] }, () => Layer.effectDiscard(Effect.suspend(() => ++builds === 1 ? Effect.void : Effect.fail("only once"))))
    const { host } = yield* installed([])
    yield* host.reconcile("app", list(provider("1"), once))
    expect(yield* errorOf(host.reconcile("app", list(provider("2"), once), { onFailure: "undo" }))).toMatchObject({ _tag: "PartialApply", notUndone: [{ id: "once", action: "retry" }] })
  }))
  it.effect("is not undone for what it has taken away on purpose, nor for what needs that", () => Effect.gen(function* () {
    for (const onFailure of ["undo", "fail"] as const) for (const off of [[], [{ plugin: provider("1"), disabled: true }]]) {
      const { host } = yield* installed([])
      yield* host.reconcile("app", list(provider("1")))
      yield* host.install(picky())
      yield* host.install(service("last", C, [B]))
      yield* host.reconcile("app", off, { onFailure })
      expect(states(yield* host.snapshot)).toEqual({ ...(off.length > 0 && { a: "disabled" }), user: "waiting", last: "waiting" })
    }
  }))
  it.effect("nor for what a member of a group gave that it has taken away, however deep", () => Effect.gen(function* () {
    const group = Plugin.group({ id: "outer" }, [{ plugin: Plugin.group({ id: "inner" }, [{ plugin: provider("1") }]) }])
    for (const onFailure of ["undo", "fail"] as const) for (const off of [[], [{ plugin: group, disabled: true }]]) {
      const { host } = yield* installed([])
      yield* host.reconcile("app", list(group))
      yield* host.install(picky())
      yield* host.install(service("last", C, [B]))
      expect([yield* one(host, "user"), yield* one(host, "last")]).toEqual(["active", "active"])
      yield* host.reconcile("app", off, { onFailure })
      expect(states(yield* host.snapshot)).toEqual({ ...(off.length > 0 && { outer: "disabled" }), user: "waiting", last: "waiting" })
    }
  }))
})

describe("BEH-BR-049, 157, 322: what is broken is the same for a call, a rollback and a list", () => {
  const list = (...plugins: ReadonlyArray<Plugin.Any>): ReadonlyArray<DesiredPlugin> => plugins.map((plugin) => ({ plugin }))
  /** Works with the `a` of its own version alone. */
  const paired = (version: string): Plugin.Any => ({ ...Plugin.fromLayer({ id: "user", requires: [A], provides: [B], meta: { version: `${version}.0.0` } }, () => Layer.effect(B, Effect.flatMap(A, (a) => a === version ? Effect.succeed(a) : Effect.fail(`not with ${a}`)))) })
  /** The one who approves takes a while for each step back, so what can fail in between does. */
  const slowBack = (refused?: string) => gate(({ target, undo }) => undo ? settle : target?.id === refused ? Effect.fail(new GateRefused({ reason: "no" })) : Effect.void).guarded(installed([]))
  it.effect("an undo starts again what has failed only while it was taken back, also a plugin of the list", () => Effect.gen(function* () {
    const { host } = yield* slowBack()
    yield* host.reconcile("app", list(provider("1"), paired("1")))
    const error = yield* errorOf(host.reconcile("app", list(provider("2"), paired("2"), { ...service("z", C, []), build: Layer.effect(C, Effect.fail("boom")) }), { onFailure: "undo" }))
    // The user comes back first, beside the second version of a.
    expect(error).toMatchObject({ _tag: "ApplyRolledBack", failed: [{ id: "z" }] })
    expect(states(yield* host.snapshot)).toEqual({ a: "active", user: "active" })
  }))
  it.effect("and one that the list does not name, when a later change is refused before that has failed", () => Effect.gen(function* () {
    const { host } = yield* slowBack("z")
    yield* host.reconcile("app", list(provider("1")))
    yield* host.install(picky())
    expect(yield* errorOf(host.reconcile("app", list(provider("2"), service("z", C, [])), { onFailure: "undo" }))).toMatchObject({ _tag: "ApplyRolledBack", failed: [{ id: "z" }] })
    expect(states(yield* host.snapshot)).toEqual({ a: "active", user: "active" })
  }))
  it.effect("a rollback also starts again, once, what fails beside the old version only then", () => Effect.gen(function* () {
    let builds = 0
    const shaky = Plugin.fromLayer({ id: "shaky", requires: [A], provides: [] }, () => Layer.effectDiscard(Effect.suspend(() => ++builds === 2 ? Effect.fail("not yet") : Effect.void)))
    const { host } = yield* installed([provider("1"), shaky])
    expect(yield* errorOf(host.plugin("a").replace(failing, { ...same, rollback: provider("1") }))).toMatchObject({ _tag: "ReplaceRolledBack", rollback: { state: "restored" } })
    expect([builds, yield* one(host, "shaky")]).toEqual([3, "active"])
  }))
  it.effect.each([["fail", "ListNotApplied", "failed"], ["undo", "ApplyRolledBack", "active"]] as const)("a list with \"%s\" tells of a lazy plugin that it names, and that ran", ([onFailure, _tag, user]) => Effect.gen(function* () {
    const code = paired("1"), lazy = Plugin.lazy({ manifest: Manifest.of(code), load: Effect.succeed(code) }), { host } = yield* installed([])
    yield* host.reconcile("app", [{ plugin: provider("1") }, { plugin: lazy }])
    yield* host.wake({ _tag: "OnService", serviceId: B.key })
    yield* host.awaitIdle()
    expect(yield* one(host, "user")).toBe("active")
    expect(yield* errorOf(host.reconcile("app", [{ plugin: provider("2") }, { plugin: lazy }], { onFailure }))).toMatchObject({ _tag })
    expect(yield* one(host, "user")).toBe(user)
  }))
  it.effect("whatever has waited for a plugin counts, whether a call installs that or a list", () => Effect.gen(function* () {
    for (const [change, error, user] of [
      [(host: Bridger.Host) => host.install(provider("2")), { _tag: "NotActive", plugins: [{ id: "user", state: "failed" }] }, { a: "active", user: "failed" }],
      [(host: Bridger.Host) => host.reconcile("app", list(provider("2"))), { _tag: "ListNotApplied", inactive: [{ id: "user", state: "failed" }] }, { a: "active", user: "failed" }],
      [(host: Bridger.Host) => host.reconcile("app", list(provider("2")), { onFailure: "undo" }), { _tag: "ApplyRolledBack", failed: [{ id: "user" }] }, { user: "waiting" }]
    ] as const) {
      const { host } = yield* installed([picky()])
      expect(yield* errorOf(change(host))).toMatchObject(error)
      expect(states(yield* host.snapshot)).toEqual(user)
    }
  }))
})

describe("BEH-BR-141, 142: a rule that is not heard", () => {
  const May = Event.check<number, string>("test/may"), asking = (host: Bridger.Host) => host.use(Bridger.Events, (events) => events.check(May, 1))
  const rule = (build: Effect.Effect<void, string> = Effect.void) => Plugin.define({ id: "rule", requires: [Bridger.Events], listens: [May] }, () => Effect.andThen(build, Effect.flatMap(Bridger.Events, (events) => events.on(May, () => Effect.fail("no")))))
  it.effect("lets nothing pass while its plugin has failed, and passes once an operator turns that off", () => Effect.gen(function* () {
    const { host } = yield* installed([rule(Effect.fail("the rules are down"))])
    const error = yield* errorOf(asking(host))
    expect(error).toMatchObject({ _tag: "RuleMissing", event: "test/may", plugins: [{ id: "rule", state: "failed" }] })
    expect(String(error)).toContain("event test/may lacks a rule that has to be heard: plugin rule failed")
    yield* host.plugin("rule").disable()
    yield* asking(host)
  }))
  it.effect("is missed too when the plugin runs and never registered it", () => Effect.gen(function* () {
    const { host } = yield* installed([Plugin.define({ id: "rule", requires: [Bridger.Events], listens: [May] }, () => Effect.void)])
    expect(yield* errorOf(asking(host))).toMatchObject({ _tag: "RuleMissing", plugins: [{ id: "rule", state: "active" }] })
  }))
  it.effect("has to be in the definition; another kind of listener need not", () => Effect.gen(function* () {
    const Told = Event.emit<number>("test/told"), { host } = yield* installed([Plugin.define({ id: "x", requires: [Bridger.Events] }, () => Effect.flatMap(Bridger.Events, (events) => events.on(Told, () => Effect.void)))])
    expect(yield* one(host, "x")).toBe("active")
    const hidden = Plugin.define({ id: "hidden", requires: [Bridger.Events] }, () => Effect.flatMap(Bridger.Events, (events) => events.on(May, () => Effect.void)))
    expect(yield* errorOf(host.install(hidden))).toMatchObject({ _tag: "NotActive", plugins: [{ failure: { message: containing("list the event in `listens`") } }] })
  }))
})

it("BEH-BR-003: the events of a definition are keys, each once, and those of its manifest", () => {
  const Told = Event.emit("test/told"), plugin = Plugin.define({ id: "x", listens: [Told], meta: { version: "1.0.0" } }, () => Effect.void), manifest = Manifest.of(plugin)
  const said = (more: object) => problemOf(untyped<Plugin.Any>({ ...plugin, ...more }))
  expect([said({}), said({ manifest })]).toEqual([undefined, undefined])
  expect(said({ listens: "test/told" })).toBe("listens is not a list")
  expect(said({ emits: ["test/told"] })).toBe("emits holds something that is not the key of an event")
  expect(said({ listens: [Told, Told] })).toBe("listens lists test/told twice")
  expect(said({ listens: [], manifest })).toContain("listens")
})

describe.each(["approval", "configuration"] as const)("BEH-BR-049, 068, 157: what ran before is read when the change is decided, after the wait for its %s", (slow) => {
  const second: Plugin.Any = slow === "configuration" ? { ...provider("2"), config: Schema.Struct({}) } : provider("2")
  /** Runs once, and fails by itself after that. */
  const once = () => { let builds = 0; return Plugin.fromLayer({ id: "once", requires: [A], provides: [] }, () => Layer.effectDiscard(Effect.suspend(() => ++builds === 1 ? Effect.void : Effect.fail("only once")))) }
  /** Whoever does not wait for its build finds it on its way. */
  const slowly = (plugin: Plugin.Any): Plugin.Any => ({ ...plugin, build: Layer.unwrap(Effect.as(settle, untyped<Layer.Layer<never>>(plugin.build))) })
  const listed = (plugin: Plugin.Any): ReadonlyArray<DesiredPlugin> => [{ plugin }]
  const ways = {
    "a call": (host: Bridger.Host) => host.plugin("a").replace(second, same),
    "a call with a rollback": (host: Bridger.Host) => host.plugin("a").replace(second, { ...same, rollback: provider("1") }),
    "a list": (host: Bridger.Host) => host.reconcile("app", listed(second)),
    "a list that is undone": (host: Bridger.Host) => host.reconcile("app", listed(second), { onFailure: "undo" })
  }
  /** `meanwhile` happens while the call waits. */
  const during = (way: keyof typeof ways, before: Plugin.Any | undefined, meanwhile: (host: Bridger.Host) => Effect.Effect<unknown, unknown>) => Effect.gen(function* () {
    const go = yield* Deferred.make<void>(), waiting = yield* Deferred.make<void>(), held = Effect.andThen(Deferred.succeed(waiting, undefined), Deferred.await(go))
    const { guarded } = gate(({ operation }) => slow === "approval" && operation === "replace" ? held : Effect.void)
    return yield* Effect.gen(function* () {
      const { host } = yield* installed([], { config: () => Effect.as(held, {}) })
      yield* host.reconcile("app", listed(provider("1")))
      if (before) yield* host.install(before)
      const calling = yield* Effect.forkChild(Effect.result<unknown, unknown, never>(ways[way](host)))
      yield* Deferred.await(waiting)
      yield* meanwhile(host)
      yield* Deferred.succeed(go, undefined)
      return { end: yield* Fiber.join(calling), states: states(yield* host.snapshot) }
    }).pipe(guarded)
  })
  it.effect.each([
    ["a call", { _tag: "NotActive", plugins: [{ id: "user", state: "failed" }] }, "failed"],
    ["a call with a rollback", { _tag: "ReplaceRolledBack", failure: { broke: [{ id: "user" }] }, rollback: { state: "restored" } }, "active"],
    ["a list", { _tag: "ListNotApplied", inactive: [{ id: "user", state: "failed" }] }, "failed"],
    ["a list that is undone", { _tag: "ApplyRolledBack", failed: [{ id: "user" }] }, "active"]
  ] as const)("%s counts one that has started since it began", ([way, failure, user]) => Effect.gen(function* () {
    const { end, states } = yield* during(way, undefined, (host) => host.install(slowly(picky())))
    expect(end).toMatchObject({ _tag: "Failure", failure })
    expect(states).toEqual({ a: "active", user })
  }))
  it.effect.each(["a call", "a call with a rollback", "a list", "a list that is undone"] as const)("%s leaves out one that has failed by itself since it began", (way) => Effect.gen(function* () {
    const { end, states } = yield* during(way, once(), (host) => host.plugin("once").restart({ onFailure: "report" }).pipe(Effect.andThen(host.awaitIdle())))
    expect(end).toMatchObject({ _tag: "Success" })
    expect(states).toEqual({ a: "active", once: "failed" })
  }))
})

describe("BEH-BR-068, 157, 322: one that needs the changed plugin waits for the caller", () => {
  const slow = (version: string, end: Effect.Effect<string, string>) => provider(version, { build: Layer.effect(A, Effect.andThen(settle, end)) })
  const works = slow("2", Effect.succeed("2")), fails = slow("2", Effect.fail("boom")), listed = (plugin: Plugin.Any): ReadonlyArray<DesiredPlugin> => [{ plugin }]
  /** `user` needs a and p; p stops, and comes back only once the caller lets it go. */
  const holdingP = (change: (host: Bridger.Host) => Effect.Effect<unknown, unknown>) => Effect.gen(function* () {
    const { host } = yield* installed([service("p", B, [])]), go = yield* Deferred.make<void>()
    yield* host.reconcile("app", listed(provider("1")))
    yield* host.install(service("user", C, [A, B]))
    const calling = yield* Effect.forkChild(host.use(B, () => Effect.andThen(Deferred.await(go), errorOf(change(host)))))
    yield* settle
    yield* Effect.forkChild(host.plugin("p").restart({ drain: "forever", onFailure: "report" }))
    yield* settle
    yield* Deferred.succeed(go, undefined)
    const error = yield* Fiber.join(calling)
    yield* host.awaitIdle()
    return { error, states: states(yield* host.snapshot) }
  })
  const running = { a: "active", p: "active", user: "active" }, user = { id: "user", state: "waiting" }
  it.effect.each([
    ["replace", (host: Bridger.Host) => host.plugin("a").replace(works, same), { _tag: "NotActive", waited: "deadlock", plugins: [user] }],
    ["restart", (host: Bridger.Host) => host.plugin("a").restart(), { _tag: "NotActive", waited: "deadlock", plugins: [user] }],
    ["a list", (host: Bridger.Host) => host.reconcile("app", listed(works)), { _tag: "ListNotApplied", waited: "deadlock", inactive: [user] }],
    ["a list that is undone", (host: Bridger.Host) => host.reconcile("app", listed(works), { onFailure: "undo" }), { _tag: "ApplyRolledBack", failed: [{ id: "user", reason: { _tag: "WouldDeadlock", id: "user" } }] }]
  ] as const)("%s names that one, and not the changed one, which runs", ([, change, error]) => Effect.gen(function* () {
    expect(yield* holdingP(change)).toMatchObject({ error, states: running })
  }))
  it.effect("ends at once when the changed plugin itself waits for the caller", () => Effect.gen(function* () {
    const { error, states } = yield* holdingP((host) => host.plugin("a").replace(service("a", A, [B]), same))
    expect(error).toMatchObject({ _tag: "NotActive", waited: "deadlock", plugins: [{ id: "a", state: "waiting" }] })
    expect(states).toEqual(running)
  }))
  it.effect.each([
    ["replace", (host: Bridger.Host) => host.plugin("a").replace(fails, same), { _tag: "NotActive", waited: "settled", plugins: [{ id: "a", state: "failed" }] }, "failed"],
    ["a list", (host: Bridger.Host) => host.reconcile("app", listed(fails)), { _tag: "ListNotApplied", waited: "settled", inactive: [{ id: "a", state: "failed" }, user] }, "failed"],
    ["a list that is undone", (host: Bridger.Host) => host.reconcile("app", listed(fails), { onFailure: "undo" }), { _tag: "ApplyRolledBack", failed: [{ id: "a", reason: { _tag: "ActivationFailed" } }, { id: "user", reason: { _tag: "NotActive" } }] }, "active"],
    ["a list that is undone, of another plugin,", (host: Bridger.Host) => host.reconcile("app", [...listed(works), { plugin: { ...slow("1", Effect.fail("boom")), id: "alone", provides: [] } }], { onFailure: "undo" }), { _tag: "ApplyRolledBack", failed: [{ id: "alone", reason: { _tag: "ActivationFailed" } }, { id: "user", reason: { _tag: "WouldDeadlock" } }] }, "active"]
  ] as const)("%s tells what has failed", ([, change, error, a]) => Effect.gen(function* () {
    const end = yield* holdingP(change)
    expect(end).toMatchObject({ error, states: { a } })
    expect(String(end.error)).toContain("boom")
  }))
})

describe("BEH-BR-138: an event with a version", () => {
  const Own = Event.check("test/post", { version: "1.1.0", payload: Schema.Struct({ id: Schema.String, sum: Schema.Number }) }), Old = Event.check("test/post", { version: "1.0.0", payload: Schema.Struct({ id: Schema.String }) })
  const owner = Plugin.define({ id: "owner", requires: [Bridger.Events], emits: [Own] }, () => Effect.void)
  const outdated = Plugin.define({ id: "third", requires: [Bridger.Events], listens: [Old] }, () => Effect.flatMap(Bridger.Events, (events) => events.on(Old, () => Effect.void)))
  it.effect("is compared before anything changes, whoever comes first", () => Effect.gen(function* () {
    const { host } = yield* installed([owner])
    expect(yield* errorOf(host.install(outdated))).toMatchObject({ _tag: "IncompatibleEvent", ...id("third"), event: "test/post", version: "1.0.0", other: id("owner"), otherVersion: "1.1.0" })
    expect(states(yield* host.snapshot)).toEqual({ owner: "active" })
    const second = yield* installed([outdated])
    expect(yield* errorOf(second.host.install(owner))).toMatchObject({ _tag: "IncompatibleEvent", ...id("owner"), other: id("third") })
  }))
  it.effect("refuses the dispatch as a missing rule does when only the dispatcher did not say what it uses", () => Effect.gen(function* () {
    const { host } = yield* installed([outdated]), error = yield* errorOf(host.use(Bridger.Events, (events) => events.check(Own, { id: "1", sum: 2 })))
    expect(error).toMatchObject({ _tag: "RuleMissing", plugins: [{ id: "third", state: "other-version", listensFor: "1.0.0", dispatched: "1.1.0" }] })
    expect(String(error)).toContain("plugin third listens for version 1.0.0, which does not fit version 1.1.0")
  }))
})

describe("BEH-BR-241: the schemas in a manifest", () => {
  class Pay extends Context.Service<Pay, { readonly charge: (x: never) => Effect.Effect<string> }>()("test/Pay@1") {}
  const at = (version: `${number}.${number}.${number}`, payload: Schema.Codec<unknown, unknown>) => Contract.make(untyped<Context.Key<Pay, { readonly charge: (x: unknown) => Effect.Effect<string> }>>(Pay), { version, methods: { charge: Contract.method({ payload, success: Schema.String }) } })
  const pay = (contract: ReturnType<typeof at>, version = "1.0.0"): Plugin.Any => Plugin.define({ id: "pay", provides: { pay: contract }, meta: { version } }, () => Effect.succeed({ pay: { charge: () => Effect.succeed("") } }))
  const numbers = at("1.0.0", untyped(Schema.Number)), texts = at("1.1.0", untyped(Schema.String)), shop = Plugin.define({ id: "shop", requires: [numbers] }, () => Effect.void)
  it.effect("refuse a lazy provider as they do an eager one, before it is loaded", () => Effect.gen(function* () {
    const { host } = yield* installed([pay(numbers), shop]), next = pay(texts, "1.1.0")
    for (const plugin of [next, Plugin.lazy({ manifest: Manifest.of(next), load: Effect.die("loaded") })]) {
      expect(yield* errorOf(host.plugin("pay").replace(untyped<Plugin.Any>(plugin), same))).toMatchObject({ _tag: "IncompatibleContract" })
      expect(states(yield* host.snapshot)).toEqual({ pay: "active", shop: "active" })
    }
  }))
  it.effect("may be left out: then whoever needs it fails once the code is loaded, and says why", () => Effect.gen(function* () {
    const next = pay(texts, "1.1.0"), { provides, ...manifest } = Manifest.of(next), lazy = Plugin.lazy({ manifest: { ...manifest, provides: provides.map(({ schemas: _, ...rest }) => rest) }, load: Effect.succeed(next) })
    const { host } = yield* installed([shop])
    const error = yield* errorOf(host.install(lazy))
    expect(error).toMatchObject({ _tag: "NotActive", plugins: [{ id: "shop", state: "failed", failure: { code: "IncompatibleContract" } }] })
  }))
})

it.effect("BEH-BR-163: a point takes only a registry that its own `make` has made", () => Effect.gen(function* () {
  const Menu = ContributionRegistry.point("test/menu@1", { version: "1.0.0", entry: Schema.Struct({ title: Schema.NonEmptyString }) }), { host } = yield* installed([])
  const other = Effect.map(ContributionRegistry.make<{ readonly title: string }>({ name: "test/menu@1" }), (menu) => ({ menu: untyped<Effect.Success<ReturnType<typeof Menu.make>>>(menu) }))
  expect(yield* errorOf(host.install(Plugin.define({ id: "shell", provides: { menu: Menu } }, () => other)))).toMatchObject({ _tag: "NotActive", plugins: [{ failure: { code: "NotProvided", message: containing("test/menu@1") } }] })
  const { host: fine } = yield* installed([])
  yield* fine.install(Plugin.define({ id: "shell", provides: { menu: Menu } }, () => Effect.map(Menu.make(), (menu) => ({ menu }))))
}))

it.effect("BEH-BR-013: work that nobody has run is no result, also inside an Option or a Result", () => Effect.gen(function* () {
  const { host } = yield* installed([service("a", A, [])]), work = Effect.sync(() => 1)
  for (const [given, said] of [[Option.some(work), "an Option with an Effect"], [Result.succeed(work), "a Result with an Effect"]] as const)
    expect(String(failureOf(yield* Effect.exit(host.use(A, () => untyped<Effect.Effect<number>>(Effect.succeed(given))))))).toContain(said)
  for (const given of [Option.none(), Option.some(1), Result.succeed(1)]) expect(yield* host.use(A, () => Effect.succeed(given))).toEqual(given)
}))

it.effect("BEH-BR-006: a plugin that is there and has failed is named with its failure, and how to go on", () => Effect.gen(function* () {
  let builds = 0
  const flaky = Plugin.define({ id: "flaky" }, () => Effect.suspend(() => ++builds < 2 ? Effect.fail("not up yet") : Effect.void)), { host } = yield* installed([flaky])
  const error = yield* errorOf(host.install(flaky))
  expect(error).toMatchObject({ _tag: "DuplicatePlugin", failure: { message: "not up yet" } })
  expect(String(error)).toContain("retry")
  yield* host.plugin("flaky").retry()
  expect(yield* errorOf(host.install(flaky))).not.toHaveProperty("failure")
}))

it.effect("BEH-BR-212: a mandatory interception of an installation that wraps nothing is told", () => Effect.gen(function* () {
  const { layer, lines } = logged()
  yield* Effect.gen(function* () {
    const { host } = yield* installed([service("a", A, [])], { limits: { stallWarning: "1 second" } })
    yield* host.install(service("user", B, [A]), { mandatoryInterceptions: [MandatoryInterception.replace(C, (x) => x), MandatoryInterception.replace(A, (x) => x)] })
    yield* pass("2 seconds")
  }).pipe(Effect.provide(layer))
  expect(lines.filter((line) => line.includes("was installed with an interception for test/C"))).toHaveLength(1)
}))

it.effect("BEH-BR-159: a list that is in place writes no record with `onUnchanged: \"skip\"`", () => Effect.gen(function* () {
  const { records, wired } = audit(), { host } = yield* Effect.scoped(Effect.suspend(() => installed([]))).pipe(wired), list = [{ plugin: service("a", A, []) }, { plugin: service("b", B, [A]) }]
  const visit = (onUnchanged?: "record" | "skip") => host.reconcile("app", list, onUnchanged && { onUnchanged })
  yield* visit("skip")
  expect((yield* next(records)).length).toBeGreaterThan(2)
  expect(yield* visit("skip")).toMatchObject({ installed: [], unchanged: [id("a"), id("b")], expectedActive: [id("a"), id("b")] })
  expect(yield* next(records)).toEqual([])
  yield* visit()
  expect((yield* next(records)).length).toBeGreaterThan(0)
  // One that is off is put right, and leaves its trace.
  yield* host.plugin("a").disable()
  yield* next(records)
  expect(yield* visit("skip")).toMatchObject({ enabled: [id("a")] })
  expect((yield* next(records)).length).toBeGreaterThan(0)
}))
it.effect("BEH-BR-159: with \"undo\" a list is in place also while a lazy plugin of it sleeps", () => Effect.gen(function* () {
  const { records, wired } = audit(), { host } = yield* Effect.scoped(Effect.suspend(() => installed([]))).pipe(wired), code = { ...service("a", A, []), meta: { version: "1.0.0" } }
  const visit = host.reconcile("app", [{ plugin: Plugin.lazy({ manifest: Manifest.of(code, {}), load: Effect.succeed(code) }) }], { onFailure: "undo", onUnchanged: "skip" })
  yield* visit
  expect(states(yield* host.snapshot)).toEqual({ a: "dormant" })
  expect((yield* next(records)).length).toBeGreaterThan(0)
  expect(yield* visit).toMatchObject({ unchanged: [id("a")] })
  expect(yield* next(records)).toEqual([])
}))
