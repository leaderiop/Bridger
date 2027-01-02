// Who takes part before somebody asks (BEH-BR-140, 141, 142, 168, 245), with registrations as plain data: no host.
import { describe, expect } from "@effect/vitest"
import { type Context, Effect, Fiber } from "effect"
import { contributorsToCome, listenersToCome, makeAudience, missingFrom, startedByEmit, type WakeIn } from "../src/Audience.js"
import { CurrentCorrelation, Event, HeldPlugins, Manifest, Plugin, UnknownRealm } from "../src/index.js"
import { realmOf } from "../src/Realm.js"
import { become, define, type Registration, type Status } from "../src/Registration.js"
import { makeSettling } from "../src/Settling.js"
import { A, B, C, D, errorOf, id, logged, service, settle } from "./support.js"
import { it } from "./watched.js"
import { wired } from "./wired.js"
import { ask, origin, PUT, unlimited, unlocked, world } from "./world.js"

const May = Event.check<number, string>("test/may"), EVENT = May.id
const STATES = { ...PUT, idling: (r) => ({ ...PUT.ending(r), course: { kind: "idle" } }), removing: (r) => { PUT.draining(r); ask(r, { operation: "remove", onLeak: "keep" }); return r.status }, off: PUT.disabled } satisfies Record<string, (r: Registration) => Status>
type State = keyof typeof STATES
/** What a plugin has to do with the event, or with the registry. */
const KINDS = {
  eager: (r) => { define(unlocked, r, { ...r.def, listens: [May] }) },
  heard: (r) => { r.asked = new Set([EVENT]) },
  lazy: (r) => { define(unlocked, r, lazily(r, { listens: [EVENT] })) },
  "on event": (r) => { define(unlocked, r, lazily(r, { activation: [{ _tag: "OnEvent", eventId: EVENT }] })) },
  contributor: (r) => { define(unlocked, r, lazily(r, { contributions: [{ registry: "menu", id: "one" }, { registry: "menu", id: "two" }] })) },
  // Its manifest says so too, and it starts without anybody asking.
  "eager contributor": (r) => { define(unlocked, r, { ...r.def, manifest: lazily(r, { contributions: [{ registry: "menu", id: "one" }] }).manifest }) }
} satisfies Record<string, (r: Registration) => void>
const lazily = (r: Registration, more: Partial<Manifest.PluginManifest>) => Plugin.lazy({ manifest: { ...Manifest.of({ ...service(r.def.id, A, []), meta: { version: "1.0.0" } }), ...more }, load: Effect.die("loaded") })
const put = (r: Registration, state: State) => { const to: Status = STATES[state](r); become(unlocked, r, to); return r }
const names = (all: ReadonlyArray<Registration>) => all.map(({ def, realm }) => realm.id === "default" ? def.id : `${realm.id}/${def.id}`)

describe("one plugin in each state: started by an emit, waited for by a dispatch, missing from a check, waited for by a registry", () => {
  const answers = (kind: keyof typeof KINDS, state: State) => {
    const { add, registry } = world(), r = add("x", A)
    KINDS[kind](r)
    put(r, state)
    return [startedByEmit(registry, EVENT, undefined), listenersToCome(registry, EVENT, undefined), missingFrom(registry, { id: EVENT }, undefined, new Set()), contributorsToCome(registry, "menu", "default")].map((x) => x.length > 0 ? "x" : "-").join("")
  }
  const all: ReadonlyArray<State> = ["dormant", "waiting", "queued", "building", "clearing", "active", "draining", "ending", "closing", "parked", "idling", "removing", "broken", "leaked", "cleaning", "off", "refused"]
  const table = (kind: keyof typeof KINDS) => Object.fromEntries(all.map((state) => [state, answers(kind, state)]))
  const owing = { dormant: "-xx-", waiting: "-xx-", queued: "-xx-", building: "-xx-", clearing: "-xx-", active: "--x-", draining: "-xx-", ending: "-xx-", closing: "-xx-", parked: "--x-", idling: "-xx-", removing: "----", broken: "--x-", leaked: "--x-", cleaning: "--x-", off: "----", refused: "--x-" }
  it("BEH-BR-142: an eager one owes its rule in every state but those that somebody asked for, and is waited for on its way", () => {
    expect(table("eager")).toEqual(owing)
  })
  it("BEH-BR-142: one that has listened before and does not say so is waited for, and not missed", () => {
    const back = ["waiting", "queued", "building", "clearing", "draining", "ending", "closing"]
    expect(table("heard")).toEqual(Object.fromEntries(all.map((state) => [state, back.includes(state) ? "-x--" : "----"])))
  })
  it("BEH-BR-245: one that lists the event is waited for also while it sleeps; an emit starts only one that names it in `activation`", () => {
    expect(table("lazy")).toEqual(owing)
    expect(table("on event")).toMatchObject({ dormant: "xx--", waiting: "xx--", building: "xx--", idling: "xx--", active: "x---", broken: "x---", draining: "x---" })
  })
  it("BEH-BR-168: a contributor counts while it sleeps and comes up from there, and not while it only restarts", () => {
    const up = ["dormant", "waiting", "queued", "building", "clearing", "idling"]
    expect(table("contributor")).toEqual(Object.fromEntries(all.map((state) => [state, up.includes(state) ? "---x" : "----"])))
    const { add, registry } = world(), r = add("x", A)
    KINDS.contributor(r)
    put(r, "dormant")
    expect(["two", "three"].map((entry) => names(contributorsToCome(registry, "menu", "default", entry)))).toEqual([["x"], []])
    expect(table("eager contributor")).toMatchObject({ waiting: "----", building: "----", draining: "----" })
  })
})

describe("the realm", () => {
  const three = () => {
    const w = world(), acme = realmOf("acme", { isolate: [] }), other = realmOf("other", { isolate: [] })
    for (const r of [w.add("a", A), w.add("b", B, [], { realm: acme }), w.add("c", C, [], { realm: other })]) {
      define(unlocked, r, lazily(r, { listens: [EVENT], activation: [{ _tag: "OnEvent", eventId: EVENT }], contributions: [{ registry: "menu", id: "one" }] }))
      put(r, "dormant")
    }
    return w.registry
  }
  it("BEH-BR-140: what concerns a realm is for its plugins and those of the default realm, in every question", () => {
    const registry = three()
    for (const [realm, who] of [[undefined, ["a", "acme/b", "other/c"]], ["acme", ["a", "acme/b"]], ["default", ["a"]]] as const) {
      expect([startedByEmit, listenersToCome].map((f) => names(f(registry, EVENT, realm)))).toEqual([who, who])
      expect(missingFrom(registry, { id: EVENT }, realm, new Set()).map((x) => x.realm === "default" ? x.id : `${x.realm}/${x.id}`)).toEqual(who)
      if (realm) expect(names(contributorsToCome(registry, "menu", realm))).toEqual(who)
    }
  })
})

describe("BEH-BR-142: requiredFrom", () => {
  it("names each that no listener is from once, in its order, and why", () => {
    const { add, registry } = world(), rule = add("rule", A), mute = add("mute", B), off = add("off", C), fine = add("fine", D)
    KINDS.eager(rule)
    put(rule, "broken")
    put(off, "off")
    const missing = missingFrom(registry, { id: EVENT, requiredFrom: ["gone", "off", "rule", "mute", "gone", "fine"] }, undefined, new Set([fine]))
    expect(missing).toMatchObject([{ ...id("rule"), state: "failed" }, { ...id("gone"), state: "uninstalled" }, { ...id("off"), state: "disabled" }, { ...id("mute"), state: "active" }])
    expect(missing).toHaveLength(4)
    expect(missingFrom(registry, { id: EVENT, requiredFrom: ["gone"] }, "acme", new Set([rule]))).toEqual([{ id: "gone", realm: "acme", state: "uninstalled" }])
    expect(missingFrom(registry, { id: EVENT, requiredFrom: ["mute"] }, undefined, new Set([rule, mute]))).toEqual([])
  })
})

const made = Effect.gen(function* () {
  const { add, realms, registry, revisions } = yield* wired(), log: Array<string> = [], ran = new Map<Registration, Status>()
  const change = (step: () => void) => Effect.andThen(revisions.commit(() => Effect.sync(step)), settle)
  /** Each step begins with a run, as only that can stop or sleep. */
  const step = (r: Registration, state: State) => { become(unlocked, r, ran.get(r) ?? r.status); return put(r, state) }
  const adds = <I>(name: string, key: Context.Key<I, string>, kind: keyof typeof KINDS, state: State, requires: Plugin.Keys = []) => {
    const r = add(name, key, requires)
    KINDS[kind](r)
    ran.set(r, r.status)
    return put(r, state)
  }
  /** Each that it wakes comes to `state`. */
  const waking = (state: State): WakeIn => (trigger, into, { context } = {}) => Effect.gen(function* () {
    const { id: realm } = yield* into
    log.push([trigger._tag === "OnContribution" ? trigger.id : trigger._tag, realm, context?.correlationId].join(" "))
    yield* change(() => { for (const r of registry.plugins.values()) if (r.status.state === "dormant") step(r, state) })
    return { triggered: [] }
  })
  const settling = makeSettling({ registry, revisions, lending: (wait) => wait })
  const up = (wake: WakeIn = waking("building")) => makeAudience({ registry, settling, wake })
  return { adds, log, realms, registry, to: (r: Registration, state: State) => change(() => { step(r, state) }), up, waking }
})

describe("the wait before somebody asks", () => {
  it.effect("BEH-BR-141: wakes those that sleep, as part of the request, and waits for them and for those that come back", () => Effect.gen(function* () {
    const { adds, log, to, up } = yield* made, x = adds("x", A, "eager", "building"), y = adds("y", B, "on event", "dormant")
    const waiting = yield* Effect.forkScoped(CurrentCorrelation.with("r-1")(up().listenersUp(EVENT, undefined)))
    yield* settle
    yield* to(x, "active")
    expect([waiting.pollUnsafe(), y.status.state, log]).toEqual([undefined, "starting", ["OnEvent default r-1"]])
    yield* to(y, "active")
    yield* Fiber.join(waiting)
  }).pipe(Effect.scoped))
  it.effect("BEH-BR-141, 142: also for one that stops, falls asleep or comes only during the wait", () => Effect.gen(function* () {
    const { adds, log, to, up } = yield* made, x = adds("x", A, "eager", "building"), y = adds("y", B, "eager", "active"), z = adds("z", C, "lazy", "active")
    const waiting = yield* Effect.forkScoped(up().listenersUp(EVENT, undefined))
    yield* settle
    yield* to(y, "draining")
    yield* to(z, "dormant")
    const late = adds("late", D, "eager", "building")
    yield* to(x, "active")
    expect(waiting.pollUnsafe()).toBeUndefined()
    yield* to(y, "active")
    yield* to(late, "broken")
    expect([waiting.pollUnsafe(), z.status.state, log]).toEqual([undefined, "starting", ["OnEvent default "]])
    yield* to(z, "active")
    yield* Fiber.join(waiting)
  }).pipe(Effect.scoped))
  it.effect("BEH-BR-252: a trigger reaches one that is about to fall asleep before it does", () => Effect.gen(function* () {
    const { adds, log, to, up } = yield* made, x = adds("x", A, "lazy", "idling")
    const waiting = yield* Effect.forkScoped(up().listenersUp(EVENT, undefined))
    yield* settle
    expect([x.status.state, log]).toEqual(["stopping", ["OnEvent default "]])
    yield* to(x, "active")
    yield* Fiber.join(waiting)
  }).pipe(Effect.scoped))
  it.effect("ends also for one that always falls asleep again, and for a realm that goes", () => Effect.gen(function* () {
    const { adds, log, up, waking } = yield* made
    adds("x", A, "lazy", "dormant")
    yield* up(waking("dormant")).listenersUp(EVENT, undefined)
    expect(log).toEqual(["OnEvent default ", "OnEvent default "])
    yield* up(() => Effect.fail(new UnknownRealm({ id: "default" }))).listenersUp(EVENT, undefined)
  }))
  it.effect("BEH-BR-335: wakes nobody in a later realm that has the name by now", () => Effect.gen(function* () {
    const { adds, log, realms, up } = yield* made
    adds("x", A, "lazy", "dormant")
    realms.set("default", realmOf("default", { isolate: [] }))
    yield* up().listenersUp(EVENT, undefined)
    expect(log).toEqual([])
  }))
  it.effect("BEH-BR-141: passes over one that comes only after the caller, with a warning, and waits for the others", () => Effect.gen(function* () {
    const { layer, lines } = logged(), { adds, to, up } = yield* made, x = adds("x", B, "eager", "building")
    const held = adds("held", A, "heard", "active")
    adds("user", C, "eager", "waiting", [A])
    // Nobody brings what it needs, which has nothing to do with the caller.
    const stuck = adds("stuck", D, "lazy", "active")
    define(unlocked, stuck, lazily(stuck, { listens: [EVENT], requires: [{ serviceId: "test/Nobody" }] }))
    put(stuck, "waiting")
    yield* to(held, "ending")
    const waiting = yield* Effect.forkScoped(up().listenersUp(EVENT, undefined).pipe(Effect.provideService(HeldPlugins, [{ plugin: id("held"), isOver: () => false }]), Effect.provide(layer)))
    yield* settle
    expect(waiting.pollUnsafe()).toBeUndefined()
    yield* to(x, "active")
    yield* Fiber.join(waiting)
    expect(lines.filter((line) => line.includes("does not hear this dispatch of test/may")).map((line) => /plugin (\w+) does/.exec(line)?.[1])).toEqual(["held", "user"])
  }).pipe(Effect.scoped))
  it.effect("BEH-BR-168: starts a contributor by the entry that is asked for, or by the first", () => Effect.gen(function* () {
    const { adds, log, to, up, waking } = yield* made, x = adds("x", A, "contributor", "dormant"), audience = up(waking("active"))
    yield* audience.contributorsUp("menu", "default", "two")
    yield* to(x, "dormant")
    yield* audience.contributorsUp("menu", "default")
    yield* to(x, "dormant")
    yield* audience.contributorsUp("other", "default")
    yield* audience.contributorsUp("menu", "default", "three")
    expect(log).toEqual(["two default ", "one default "])
  }))
  it.effect("a host that closes starts nobody: a dispatch goes on, and who asks a registry is told", () => Effect.gen(function* () {
    const { adds, registry, up } = yield* made, audience = up()
    adds("x", A, "lazy", "parked")
    adds("y", B, "contributor", "building")
    registry.life = { state: "closing", origin, limits: unlimited, wanted: new Set() }
    yield* audience.listenersUp(EVENT, undefined)
    expect(yield* errorOf(audience.contributorsUp("menu", "default"))).toMatchObject({ _tag: "HostClosed" })
  }))
})
