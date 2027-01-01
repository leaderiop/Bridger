// What a reference to a plugin means (BEH-BR-024, 147 and 335), without a host: the plugins and the realms are plain data.
import { describe, expect, it } from "@effect/vitest"
import { Effect } from "effect"
import { UnknownRealm } from "../src/index.js"
import { HostLink } from "../src/HostLink.js"
import { keyOf, realmOf } from "../src/Realm.js"
import { makeReferences, nameIn, namedIn } from "../src/Reference.js"
import { nameOf, type Registration } from "../src/Registration.js"
import { A, B, errorOf, failureOf, untyped } from "./support.js"
import { everywhere, world } from "./world.js"

const linkOf = (hostId: string): HostLink => ({ ...HostLink.none, hostId })
/** A host with "a" in "default" and in the realm "acme". */
const made = (hostId = "one") => {
  const { add, plugins, realms } = world(), acme = realmOf("acme", { isolate: [A, B] }), references = makeReferences({ plugins, realms, link: linkOf(hostId) })
  const inAcme = add("a", A, [], { realm: acme }), inDefault = add("a", A)
  const remove = (r: Registration) => plugins.delete(keyOf(nameOf(r)))
  /** Takes the realm out, and defines another of the same name that has an "a" too. */
  const replaced = () => {
    remove(inAcme)
    realms.delete(acme.id)
    const next = realmOf("acme", { isolate: [A, B] })
    return { next, later: add("a", A, [], { realm: next }) }
  }
  /** As a handle is given to a caller, and may be copied by it. */
  const handle = (named: Parameters<typeof references.mark>[0]) => ({ ...named.id, ...references.mark(named) })
  return { acme, add, handle, inAcme, inDefault, plugins, realms, references, remove, replaced }
}

describe("BEH-BR-147: a name", () => {
  it("means the realm that is asked, unless it says another", () => {
    expect([nameIn("acme", "a"), nameIn("acme", { id: "a" }), nameIn("acme", { id: "a", realm: "default" })]).toEqual([{ id: "a", realm: "acme" }, { id: "a", realm: "acme" }, { id: "a", realm: "default" }])
  })
  it("stands for whatever has it when somebody looks, in every form", () => {
    const { acme, add, inAcme, inDefault, references, remove } = made(), realm = references.fromRealm(acme), host = references.fromHost(everywhere)
    const names = [realm.named("a"), realm.meant("a"), realm.meant({ id: "a" }), realm.meant({ id: "a", realm: "acme" }), host.meant({ id: "a", realm: "acme" })]
    expect(names.map(({ id }) => id)).toEqual(names.map(() => ({ id: "a", realm: "acme" })))
    expect(names.map(({ find }) => find())).toEqual(names.map(() => inAcme))
    expect([host.meant("a").find(), host.named("a").find()]).toEqual([inDefault, inDefault])
    remove(inAcme)
    expect(names.map(({ find }) => find())).toEqual(names.map(() => undefined))
    const later = add("a", B, [], { realm: acme })
    for (const { find } of names) expect(find()).toBe(later)
  })
  it("is never looked at by `named`, for a definition that is none", () => {
    const { acme, references } = made()
    expect(references.fromRealm(acme).named(untyped<string>(undefined)).find()).toBeUndefined()
  })
})

describe("BEH-BR-024: a handle", () => {
  it("stands for its installation wherever it is given, as does a copy, and never for a later one", () => {
    const { add, handle, inDefault, references, remove } = made(), of = handle(references.of(inDefault)), host = references.fromHost(everywhere)
    const meant = [host.meant(of), host.meant({ ...of }), host.meant(handle(host.meant(of)))]
    for (const { find, id } of meant) expect([id, find()]).toEqual([{ id: "a", realm: "default" }, inDefault])
    remove(inDefault)
    const later = add("a", A)
    for (const { find } of meant) expect(find()).toBeUndefined()
    // Its name alone is a name.
    expect(host.meant({ id: of.id, realm: of.realm }).find()).toBe(later)
  })
  it("of an id stands for that id", () => {
    const { add, handle, inDefault, references, remove } = made(), host = references.fromHost(everywhere), { find } = host.meant(handle(host.meant("a")))
    remove(inDefault)
    expect(find()).toBeUndefined()
    const later = add("a", A)
    expect(find()).toBe(later)
  })
  it("of another host is refused, also one of the same id, and its name is not", () => {
    const one = made("one"), two = made("two"), theirs = two.handle(two.references.of(two.inDefault))
    const host = one.references.fromHost(everywhere), realm = one.references.fromRealm(everywhere), twin = made("one")
    for (const { meant } of [host, realm]) expect(() => meant(theirs)).toThrow("host one was given the handle of plugin a of host two")
    expect(() => host.meant(twin.handle(twin.references.of(twin.inDefault)))).toThrow("of host one")
    expect(host.meant({ id: theirs.id, realm: theirs.realm }).find()).toBe(one.inDefault)
  })
})

describe("BEH-BR-147, 335: a realm", () => {
  it("the handle of a realm reaches no other, whoever is named; the host in it does", () => {
    const { acme, handle, inDefault, references } = made(), realm = references.fromRealm(acme), host = references.fromHost(acme)
    for (const ref of [{ id: "a", realm: "default" }, handle(references.of(inDefault))]) {
      expect(() => realm.meant(ref)).toThrow("the handle of realm acme was given plugin a of realm default")
      expect(host.meant(ref).find()).toBe(inDefault)
    }
  })
  it("once it is retired nothing of it is found, also when another has its name", () => {
    const { acme, handle, inAcme, plugins, references, replaced } = made()
    const points = [references.fromRealm(acme), references.fromHost(acme)], before = [...points.flatMap(({ meant, named }) => [named("a"), meant("a"), meant({ id: "a", realm: "acme" }), meant(handle(references.of(inAcme)))]), namedIn({ plugins }, acme, "a")]
    for (const { find } of before) expect(find()).toBe(inAcme)
    const { later, next } = replaced()
    const after = points.flatMap(({ meant, named }) => [named("a"), meant("a"), meant({ id: "a", realm: "acme" }), meant(handle(references.fromRealm(next).meant("a")))])
    for (const { find } of [...before, ...after]) expect(find()).toBeUndefined()
    expect(references.fromRealm(next).meant("a").find()).toBe(later)
    // From elsewhere the name is a name, and the handle that of the old realm.
    const host = references.fromHost(everywhere)
    expect([host.meant({ id: "a", realm: "acme" }).find(), host.meant(handle(references.fromRealm(acme).meant("a"))).find()]).toEqual([later, undefined])
  })
  it("covers what a snapshot says of its own plugins, as long as it is there", () => {
    const { acme, references, replaced } = made(), { covers } = references.fromRealm(acme), mine = { id: "a", realm: "acme" }
    expect([covers(mine), covers({ id: "a", realm: "default" })]).toEqual([true, false])
    const { next } = replaced()
    expect([covers(mine), references.fromRealm(next).covers(mine)]).toEqual([false, true])
  })
  it.effect("is asked for at each step: its handle fails once it is gone, and for the host in it that is a defect", () => Effect.gen(function* () {
    const { acme, references, replaced } = made(), realm = references.fromRealm(acme), host = references.fromHost(acme), gone = new UnknownRealm({ id: "acme" })
    expect([yield* realm.realm, yield* host.realm]).toEqual([acme, acme])
    replaced()
    for (const call of [realm.realm, realm.gone(gone)]) expect(yield* errorOf(call)).toEqual(gone)
    for (const call of [host.realm, host.gone(gone)]) {
      const exit = yield* Effect.exit(Effect.catch(call, () => Effect.succeed("an error and no defect")))
      expect(failureOf(exit)).toEqual(gone)
    }
  }))
})
