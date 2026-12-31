// The one way in for a plugin (BEH-BR-018, 122, 263, 267), without a host: what comes in, on which terms, and which of several reasons keeps one out.
import { describe, expect } from "@effect/vitest"
import { Context, Effect, Exit, Fiber, Layer, Option, References, Schema } from "effect"
import { ChildNotAllowed, Interception, InvalidDefinition, MandatoryInterception, Plugin } from "../src/index.js"
import type { AccessPolicyShape } from "../src/AccessPolicy.js"
import type { Configurations } from "../src/Configuration.js"
import { ConfigInvalid, UnknownRealm } from "../src/Errors.js"
import { HostLink } from "../src/HostLink.js"
import { makeInstalling, type Installation, type Mount } from "../src/Installing.js"
import { UNBOUND } from "../src/Policy.js"
import { defaultRealm, realmOf, standing } from "../src/Realm.js"
import { nameOf, OFF, type Owner } from "../src/Registration.js"
import type { RefusalListShape } from "../src/RefusalList.js"
import { A, B, id, installed, service, the } from "./support.js"
import { it } from "./watched.js"
import { wired } from "./wired.js"
import { drive, origin, PUT, stopForGood } from "./world.js"

const given = (size: unknown) => ({ override: { raw: { size } } })
const sized = (name: string): Plugin.Any => Plugin.fromLayer({ id: name, requires: [], provides: [], config: Schema.Struct({ size: Schema.Number }), meta: { version: "1.0.0", digest: `of ${name}` } }, () => Layer.empty)
const interception = Interception.make(B, () => ({}))
/** `reads`: what happens while a configuration is read. "many" fits nothing. */
const made = ({ access, refusalList, reads = () => {} }: { readonly access?: AccessPolicyShape; readonly refusalList?: RefusalListShape; readonly reads?: () => void } = {}) => Effect.gen(function* () {
  const { add, log, plugins, realms, registry, revisions, transitions } = yield* wired(), read: Array<string> = []
  const fits: Configurations["fits"] = ({ def, realm }, { override }) => Effect.suspend(() => {
    read.push(def.id)
    reads()
    return JSON.stringify(override?.raw).includes("many") ? Effect.fail(new ConfigInvalid({ ...nameOf({ def, realm }), reason: "size" })) : Effect.void
  })
  const installing = makeInstalling({
    access, refusalList, registry, revisions, transitions, link: HostLink.none, configurations: { fits, ofInstall: (coming, own) => Effect.as(fits(coming, own), { configChange: { paths: ["size"] } }) },
    builds: { firstStatus: (_realm, _def, disabled) => disabled ? OFF : { state: "waiting" } }
  })
  const parent = add("parent", A), owner: Owner = { registration: parent, running: the(parent.status.state === "active" ? parent.status.running : undefined) }
  const install = (def: Plugin.Installable, more: Partial<Installation<UnknownRealm>> = {}) => {
    const coming: Installation<UnknownRealm> = { def, config: { override: undefined }, disabled: false, realm: standing(registry, defaultRealm), interceptions: [], policy: UNBOUND, scope: undefined, ...more }
    return { coming, call: installing.install(coming), check: installing.check(coming) }
  }
  const mount = (def: Plugin.Any, more: Partial<Mount> = {}) => installing.mount({ def, config: { override: undefined }, disabled: false, owner, realm: "default", interceptions: undefined, policy: {}, cause: origin, mounted: origin, comes: () => {}, ...more })
  return { add, install, installing, log, mount, owner, parent, plugins, read, realms, registry, revisions }
})

describe("what comes in", () => {
  it.effect("an installation has its own terms, and the state that it begins with", () => Effect.gen(function* () {
    const { install, log, registry, revisions } = yield* made(), policy = { mandatoryInterceptions: [], allowChildren: false }
    const r = yield* install(sized("p"), { config: given(1), disabled: true, interceptions: [interception], policy, scope: "tenants" }).call
    expect(r).toMatchObject({ def: { id: "p" }, realm: defaultRealm, scope: "tenants", policy, interceptions: { source: "install", list: [interception] }, override: { raw: { size: 1 } }, status: OFF })
    expect([r.parent, registry.plugins.get(JSON.stringify(["default", "p"])) === r, revisions.current(), log]).toEqual([undefined, true, 1, ["plugin-installed p"]])
  }))
  it.effect("BEH-BR-122, 260: a child has the id of its parent in front, its policy and its interceptions, and its own come on top or instead", () => Effect.gen(function* () {
    const { mount, owner, parent } = yield* made(), mandatory = MandatoryInterception.make(A, () => ({})), own = MandatoryInterception.make(B, () => ({}))
    Object.assign(parent, { policy: { allowChildren: true, mandatoryInterceptions: [mandatory] }, interceptions: { source: "install", list: [interception] } })
    const came: Array<string> = [], plain = yield* mount(sized("c"), { comes: (_w, r) => { came.push(r.def.id) } })
    expect(plain).toMatchObject({ def: { id: "parent/c" }, interceptions: { source: "inherited", list: [interception] }, policy: { allowChildren: true, mandatoryInterceptions: [mandatory] }, parent: { ...owner, mounted: origin, bond: { state: "kept" } } })
    expect(yield* mount(sized("d"), { interceptions: [], policy: { allowChildren: false, mandatoryInterceptions: [own] } })).toMatchObject({ interceptions: { source: "install", list: [] }, policy: { allowChildren: false, mandatoryInterceptions: [mandatory, own] } })
    expect(came).toEqual(["parent/c"])
  }))
  it.effect("before an approval it is only looked at", () => Effect.gen(function* () {
    const { install, registry, revisions } = yield* made(), size = registry.plugins.size
    expect(yield* install(sized("p"), { config: given(1) }).check).toEqual({ configChange: { paths: ["size"] } })
    expect((yield* Effect.flip(install(sized("p"), { config: given("many") }).check))._tag).toBe("ConfigInvalid")
    expect((yield* Effect.flip(install(service("parent", B, []), { config: given("many") }).check))._tag).toBe("DuplicatePlugin")
    expect([registry.plugins.size, revisions.current()]).toEqual([size, 0])
  }))
})

/** Undoes the first reason after each call, so that the next one shows. */
const reasons = Effect.fnUntraced(function* (call: Effect.Effect<unknown, { readonly _tag: string }>, undo: ReadonlyArray<() => void>) {
  const told: Array<string> = []
  for (const undoes of undo) { told.push((yield* Effect.flip(call))._tag); undoes() }
  yield* call
  return told
})
describe("BEH-BR-018: the first of several reasons is told, and nothing has come in", () => {
  it.effect("of an installation", () => Effect.gen(function* () {
    let isUnread = false
    const { install, log, realms, registry, revisions } = yield* made(), realm = realmOf("acme", { isolate: [B] }), wrong: { size: unknown } = { size: "many" }, def = { ...sized("p"), provides: [A] }
    const { life } = registry
    Object.assign(registry, { life: { ...life, state: "closing" } })
    realm.state = "retiring"
    const told = yield* reasons(Effect.suspend(() => install({ ...def }, { realm: standing(registry, realm), config: { override: { raw: wrong } } }).call), [
      () => { Object.assign(registry, { life }) }, () => { realms.set("acme", realm) }, () => { realm.state = "open" }, () => { def.provides = [] }, () => { isUnread = revisions.current() === 0 && log.length === 0; wrong.size = 1 }
    ])
    expect(told).toEqual(["HostClosed", "UnknownRealm", "RealmRetiring", "InvalidDefinition", "ConfigInvalid"])
    expect([isUnread, log]).toEqual([true, ["plugin-installed p"]])
  }))
  it.effect("of a mount: that the parent is over comes before its realm, what the parent may before the refusal list, and the configuration last", () => Effect.gen(function* () {
    let isRefused = true, denies = true
    const { log, mount, owner, parent, realms, registry } = yield* made({ access: { decide: () => denies ? { deny: "policy" } : "allow" }, refusalList: { refused: () => isRefused ? Option.some("revoked") : Option.none() } })
    const { life } = registry, { status } = parent, realm = realmOf("acme", { isolate: [] }), wrong: { size: unknown } = { size: "many" }, def = { ...sized("c"), provides: [A] }, seen: Array<unknown> = []
    Object.assign(registry, { life: { ...life, state: "closing" } })
    stopForGood(parent, drive())
    realm.state = "retiring"
    const call = Effect.tapError(Effect.suspend(() => mount({ ...def }, { realm: "acme", owner, config: { override: { raw: wrong } } })), (error) => Effect.sync(() => { if (error instanceof ChildNotAllowed) seen.push(error.reason) }))
    const told = yield* reasons(call, [
      () => { Object.assign(registry, { life }) }, () => { Object.assign(parent, { status }) }, () => { realms.set("acme", realm) }, () => { realm.state = "open" }, () => { def.provides = [] },
      () => { denies = false }, () => { isRefused = false }, () => { wrong.size = 1 }
    ])
    expect(told).toEqual(["HostClosed", "Conflict", "UnknownRealm", "RealmRetiring", "InvalidDefinition", "ChildNotAllowed", "ChildNotAllowed", "ConfigInvalid"])
    expect([seen, log]).toEqual([["policy", "refused-digest: revoked"], ["child-refused parent", "child-refused parent", "plugin-installed parent/c"]])
  }))
  it.effect("BEH-BR-263: a parent that allows none, or does not name it, mounts none, and nobody else is asked", () => Effect.gen(function* () {
    let asked = 0
    const { mount, parent } = yield* made({ access: { decide: () => { asked++; return "allow" } } })
    const why = Effect.map(Effect.flip(mount(sized("c"))), (error) => error instanceof ChildNotAllowed && [error.parentId, error.childId, error.reason])
    Object.assign(parent, { policy: { ...UNBOUND, allowChildren: false } })
    expect(yield* why).toEqual([id("parent"), id("parent/c"), "allowChildren: false"])
    Object.assign(parent, { policy: UNBOUND, def: { ...parent.def, manifest: { id: "parent", version: "1.0.0", mounts: ["d"] } } })
    expect([yield* why, asked]).toEqual([[id("parent"), id("parent/c"), "undeclared child"], 0])
  }))
  it.effect("a child whose own id is none says so by that id", () => Effect.gen(function* () {
    const { mount } = yield* made(), error = yield* Effect.flip(mount({ ...sized("c"), id: "" }))
    expect(error instanceof InvalidDefinition && error.id).toBe("")
  }))
})

it.effect("BEH-BR-335: a realm that is being retired still takes the children of its own plugins, and nothing else", () => Effect.gen(function* () {
  const { add, install, mount, owner, registry } = yield* made(), realm = realmOf("acme", { isolate: [A, B] }), inside = add("inside", B, [], { realm })
  realm.state = "retiring"
  const own: Owner = { registration: inside, running: the(inside.status.state === "active" ? inside.status.running : undefined) }
  expect((yield* mount(sized("c"), { owner: own, realm: "acme" })).def.id).toBe("inside/c")
  expect((yield* Effect.flip(mount(sized("c"), { owner, realm: "acme" })))._tag).toBe("RealmRetiring")
  expect((yield* Effect.flip(install(sized("p"), { realm: standing(registry, realm) }).call))._tag).toBe("RealmRetiring")
}))

describe("BEH-BR-099: a configuration is read before the plugin comes, without the lock", () => {
  it.effect("and what has changed meanwhile counts, for either way in", () => Effect.gen(function* () {
    let meanwhile = () => {}
    const { add, install, mount, parent, plugins, read, realms, registry } = yield* made({ reads: () => { meanwhile() } }), ends: Array<string> = [], realm = realmOf("acme", { isolate: [B] })
    const during = (change: () => void, call: Effect.Effect<unknown, { readonly _tag: string }>) => Effect.andThen(Effect.sync(() => { meanwhile = change }), Effect.map(Effect.flip(call), ({ _tag }) => { ends.push(_tag) }))
    const { life } = registry, { status } = parent
    for (const size of [1, "many"]) {
      realms.set("acme", realm)
      yield* during(() => { add("p", B) }, install(sized("p"), { config: given(size) }).call)
      plugins.delete(JSON.stringify(["default", "p"]))
      yield* during(() => { realms.delete("acme") }, install(sized("p"), { config: given(size), realm: standing(registry, realm) }).call)
      yield* during(() => { stopForGood(parent, drive()) }, mount(sized("c"), { config: given(size) }))
      Object.assign(parent, { status })
      yield* during(() => { Object.assign(registry, { life: { ...life, state: "closing" } }) }, mount(sized("c"), { config: given(size) }))
      Object.assign(registry, { life })
    }
    const each = ["DuplicatePlugin", "UnknownRealm", "Conflict", "HostClosed"]
    expect([ends, read]).toEqual([[...each, ...each], ["p", "p", "parent/c", "parent/c", "p", "p", "parent/c", "parent/c"]])
  }))
  it.effect("and not at all for one that cannot come, nor for one that brings none", () => Effect.gen(function* () {
    const { add, install, mount, parent, read } = yield* made()
    add("p", B)
    yield* Effect.flip(install(sized("p"), { config: given(1) }).call)
    yield* install(sized("q")).call
    Object.assign(parent, { status: PUT.broken() })
    yield* Effect.flip(mount(sized("c"), { config: given(1) }))
    expect(read).toEqual([])
  }))
})

/** Gives way to others after so many steps. */
const interleaved = (steps: number) => <X, E, R>(effect: Effect.Effect<X, E, R>) => Effect.forkChild(Effect.andThen(Effect.withFiber((fiber) => Effect.sync(() => fiber.setContext(Context.add(fiber.context, References.MaxOpsBeforeYield, steps)))), effect))
/** How `bring` ends when it begins 0, 1, 2 and so on turns after a change that takes what refuses it out of its way. */
const endsWhile = <E extends { readonly _tag: string }>(race: Effect.Effect<{ readonly change: Effect.Effect<unknown, unknown>; readonly bring: Effect.Effect<unknown, E> }>) => Effect.gen(function* () {
  const ends = new Set<string>()
  // Not every pace of the two meets the moment between the look and the lock.
  for (const steps of [1, 2, 3]) for (let turns = 0; turns < 50; turns++) {
    const { bring, change } = yield* race, changing = yield* interleaved(1)(change)
    const bringing = yield* interleaved(steps)(Effect.andThen(Effect.repeat(Effect.yieldNow, { times: turns }), Effect.match(bring, { onFailure: ({ _tag }) => _tag, onSuccess: () => "came in" })))
    ends.add(yield* Fiber.join(bringing))
    expect(Exit.isSuccess(yield* Fiber.await(changing))).toBe(true)
  }
  // Both orders came up, or this has shown nothing.
  return [...ends].sort()
})
describe("BEH-BR-099: one that was refused as it was looked at does not come in unread once the reason is gone", () => {
  it.effect("into the place of a plugin that is just going", () => Effect.gen(function* () {
    const { host } = yield* installed([])
    expect(yield* endsWhile(Effect.gen(function* () {
      const old = yield* Effect.orDie(host.install(sized("p"), { config: { size: 1 } }))
      return { change: old.remove(), bring: host.install(sized("p"), { config: { size: "many" }, onFailure: "report" }) }
    }))).toEqual(["ConfigInvalid", "DuplicatePlugin"])
  }), { timeout: 30_000 })
  it.effect("into a realm that is just being opened", () => Effect.gen(function* () {
    const { host } = yield* installed([]), mounts: Array<Plugin.RuntimeShape["mount"]> = []
    yield* host.install(Plugin.fromLayer({ id: "parent", requires: [], provides: [] }, () => Layer.effectDiscard(Effect.map(Plugin.Runtime, ({ mount }) => { mounts.push(mount) }))))
    let realm = 0
    expect(yield* endsWhile(Effect.sync(() => {
      const name = `r${++realm}`
      return { change: host.realms.open(name, { isolate: [] }), bring: Effect.scoped(the(mounts[0])(sized("p"), { config: { size: "many" }, realm: name })) }
    }))).toEqual(["ConfigInvalid", "UnknownRealm"])
  }), { timeout: 30_000 })
})
