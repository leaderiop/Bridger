// What the host and then a realm make of an entry, whether it is there or only declared (references/core BEH-BR-163, 250).
import { expect } from "@effect/vitest"
import { Bridger, ContributionRegistry, HostLink, Manifest, Plugin } from "../src/index.js"
import type { Arrangement } from "../src/ContributionRegistry.js"
import { Context, Effect, Option, Schema, Stream } from "effect"
import { based, failureOf } from "./support.js"
import { it } from "./watched.js"

class Menu extends Context.Service<Menu, ContributionRegistry.Registry<string>>()("test/Menu") {}
/** A registry with "home", and a plugin that sleeps and declares "late" before it. */
const places = Effect.fnUntraced(function* (ofHost: ReadonlyArray<Arrangement>, ofRealm: ReadonlyArray<Arrangement>, arrange: Arrangement<string>["arrange"] = Option.some) {
  const menu = yield* ContributionRegistry.make<string>({ name: "menu", arrange }), host = yield* Bridger.make({ base: based(Menu, menu), arrange: ofHost })
  yield* host.realms.open("acme", { isolate: [], arrange: ofRealm })
  const code = { ...Plugin.define({ id: "late", requires: [Menu] }, () => Effect.flatMap(Menu, (menu) => menu.add("late", "late"))), meta: { version: "1.0.0" } }
  yield* host.install(Plugin.lazy({ manifest: Manifest.of(code, { contributions: [{ registry: "menu", id: "late", before: ["home"] }] }), load: Effect.succeed(code) }))
  const linked = Effect.provideService(HostLink.reference, Option.some(host.link))
  yield* linked(menu.add("home", "home"))
  const listed = (realm: string) => linked(Effect.map(Stream.runHead(ContributionRegistry.listing(menu.forRealm(realm), Schema.Unknown)), Option.getOrThrow))
  const list = (realm: string) => Effect.map(listed(realm), (all) => all.map((x) => x._tag === "Present" ? x.entry.id : `${x.id}?`))
  const seen = (realm: string) => linked(Effect.map(menu.forRealm(realm).view, ({ entries }) => entries.map(({ priority, value }) => [priority, value])))
  const wake = Effect.andThen(host.wake({ _tag: "OnContribution", registry: "menu", id: "late" }), host.awaitIdle({ everyRealm: true }))
  return { list, listed, menu, seen, wake }
})
const both = (arrange: Arrangement<string>["arrange"], declared: NonNullable<Arrangement["declared"]>) => ContributionRegistry.arrangement<string>("menu", arrange, { declared })
const asIs = both(Option.some, Option.some)

it.effect("BEH-BR-163: a `before` that the host leaves out does not come back with what the realm makes of it, and the entry stays where it was when its plugin wakes", () => Effect.gen(function* () {
  const { list, wake } = yield* places([both(({ value }) => Option.some({ value, priority: 1 }), () => Option.some({ priority: 1 }))], [asIs])
  expect([yield* list("default"), yield* list("acme")]).toEqual([["home", "late?"], ["home", "late?"]])
  yield* wake
  expect([yield* list("default"), yield* list("acme")]).toEqual([["home", "late"], ["home", "late"]])
}))

it.effect("BEH-BR-163: the maker, the host and the realm arrange in this order, each what the one before has made, also one that is only declared; one for another registry has no say, and the realm is asked once", () => Effect.gen(function* () {
  let asked = 0
  const says = (who: string, place: (priority: number) => number) => both(({ priority, value }) => { asked += who === "realm" ? 1 : 0; return Option.some({ value: `${value}, ${who}`, priority: place(priority) }) }, ({ priority }) => Option.some({ priority: place(priority) }))
  const other = ContributionRegistry.arrangement<string>("other", () => Option.none(), { declared: () => Option.none() })
  const { list, listed, menu, seen, wake } = yield* places([other, says("host", (x) => x + 1)], [other, says("realm", (x) => x * 10)], ({ priority, value }) => Option.some({ value: `${value}, maker`, priority }))
  expect(yield* list("acme")).toEqual(["home", "late?"])
  expect((yield* menu.view).entries.map(({ priority, value }) => [priority, value])).toEqual([[1, "home, maker, host"]])
  expect(yield* seen("acme")).toEqual([[10, "home, maker, host, realm"]])
  expect((yield* listed("acme")).map((x) => x._tag === "Present" ? x.entry.priority : x.priority)).toEqual([10, 10])
  yield* wake
  expect(yield* seen("acme")).toEqual([[10, "home, maker, host, realm"], [10, "late, maker, host, realm"]])
  yield* seen("acme")
  expect(asked).toBe(2)
}))

it.effect("BEH-BR-163: what the host hides is not shown by what the realm makes of it", () => Effect.gen(function* () {
  const { list, wake } = yield* places([both(({ id, ...entry }) => id === "late" ? Option.none() : Option.some(entry), () => Option.none())], [asIs])
  expect(yield* list("acme")).toEqual(["home"])
  yield* wake
  expect(yield* list("acme")).toEqual(["home"])
}))

it.effect("BEH-BR-163: a `declared` that gives a priority that is no finite number is a defect that says so", () => Effect.gen(function* () {
  const { list } = yield* places([], [both(Option.some, () => Option.some({ priority: NaN }))])
  expect(failureOf(yield* Effect.exit(list("acme")))).toMatchObject({ message: "registry menu: the `declared` of an arrangement gives late a priority that is no finite number" })
}))

it.effect("BEH-BR-163: a `declared` that throws is a defect that says where", () => Effect.gen(function* () {
  const { list } = yield* places([both(Option.some, () => { throw new Error("oops") })], [])
  expect(failureOf(yield* Effect.exit(list("default")))).toMatchObject({ message: "registry menu: the `declared` of an arrangement throws for late: oops" })
}))
