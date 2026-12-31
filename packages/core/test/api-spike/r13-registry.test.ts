// R13 (#91): what the registry gives to the authors of a menu, of its entries, and of an application with tenants.
import { expect, it } from "@effect/vitest"
import { Bridger, ContributionRegistry, Event, Plugin } from "@bridger/core"
import { Cause, Deferred, Effect, Exit, Fiber, Layer, type Duration, Stream } from "effect"
import { TestClock } from "effect/testing"
import { contributor, menu, Menu, shell, unseen, type MenuItem } from "./shell.js"

const installed = (host: Bridger.Host, plugins: ReadonlyArray<Plugin.Any>) => Effect.andThen(Effect.forEach(plugins, (x) => host.install(x), { discard: true }), host.awaitIdle())
const states = (host: Bridger.Host) => Effect.map(host.snapshot, ({ plugins }) => Object.fromEntries(plugins.map((x) => [x.realm === "default" ? x.id : `${x.realm}:${x.id}`, x.state])))
/** Runs an entry, as a click does. */
const click = (host: Bridger.Host, id: string) => host.use(Menu, (items) => items.use(id, (item) => item.run))
/** Lets forked fibers go as far as they can. */
const settle = TestClock.adjust(0)
const pass = (time: Duration.Input) => Effect.andThen(TestClock.adjust(time), settle)
const failureOf = (exit: Exit.Exit<unknown, unknown>) => Exit.isFailure(exit) ? Cause.squash(exit.cause) : undefined
const matching = (pattern: RegExp): unknown => expect.stringMatching(pattern)

it.effect("two authors, one list: order, the feed, and removal with the contributor", () => Effect.gen(function* () {
  const screens: Array<ReadonlyArray<string>> = [], host = yield* Bridger.make()
  yield* installed(host, [menu(), shell(screens), contributor("orders", { priority: 2 }), contributor("customers", { priority: 1 })])
  yield* settle
  expect(screens.at(-1)).toEqual(["customers", "orders"])
  yield* host.plugin("customers").remove()
  yield* settle
  expect(screens.at(-1)).toEqual(["orders"])
  expect((yield* host.plugin("orders").inspect).contributions).toEqual([{ registry: "menu", id: "orders/open", policed: false }])
}))

it.effect(" a duplicate fails the second author, and the snapshot says of which entry", () => Effect.gen(function* () {
  const host = yield* Bridger.make()
  const rival = Plugin.fromLayer({ ...contributor("orders"), id: "rival" })
  yield* installed(host, [menu(), contributor("orders"), rival])
  const failed = (yield* host.snapshot).plugins.find((x) => x.id === "rival")
  expect(failed).toMatchObject({ state: "failed", failure: { code: "BuildFailed", message: matching(/orders\/open/) } })
}))

it.effect("problem 1: an entry that runs keeps the database of its contributor open", () => Effect.gen(function* () {
  const seen = unseen(), open = yield* Deferred.make<void>(), host = yield* Bridger.make()
  yield* installed(host, [menu(), contributor("orders", { seen, work: Deferred.await(open) })])
  const clicked = yield* Effect.forkChild(click(host, "orders/open"))
  yield* settle
  const removing = yield* Effect.forkChild(host.plugin("orders").remove())
  yield* settle
  expect([seen.isOpen, removing.pollUnsafe()]).toEqual([true, undefined])
  yield* Deferred.succeed(open, undefined)
  yield* Fiber.join(removing)
  expect([yield* Fiber.join(clicked), seen.isOpen]).toEqual(["orders saved", false])
}))

it.effect("problem 1, still there for who runs what `view` gave", () => Effect.gen(function* () {
  const open = yield* Deferred.make<void>(), host = yield* Bridger.make()
  yield* installed(host, [menu(), contributor("orders", { work: Deferred.await(open) })])
  const { entries } = yield* host.use(Menu, (items) => items.view)
  const clicked = yield* Effect.forkChild(Effect.exit(Effect.forEach(entries, (x) => x.value.run)))
  yield* settle
  yield* host.plugin("orders").remove()
  yield* Deferred.succeed(open, undefined)
  expect(String(yield* Fiber.join(clicked))).toContain("the database is closed")
}))

it.effect("problem 2: the renderer restarts, and no contributor does", () => Effect.gen(function* () {
  const seen = unseen(), screens: Array<ReadonlyArray<string>> = [], host = yield* Bridger.make()
  yield* installed(host, [menu(), shell(screens), contributor("orders", { seen })])
  yield* host.plugin("shell").restart()
  yield* host.awaitIdle()
  yield* settle
  expect([seen.builds, screens.at(-1)]).toEqual([1, ["orders"]])
}))

it.effect("problem 2, still there when the renderer provides the registry itself", () => Effect.gen(function* () {
  const seen = unseen(), host = yield* Bridger.make()
  yield* installed(host, [menu(), contributor("orders", { seen })])
  yield* host.plugin("menu").restart()
  yield* host.awaitIdle()
  expect(seen.builds).toBe(2)
}))

it.effect("problem 2, solved also there by a contributor that takes the menu as optional", () => Effect.gen(function* () {
  let builds = 0
  const host = yield* Bridger.make(), orders = Plugin.fromLayer({
    id: "orders", requires: [], provides: [], optional: [Menu],
    build: Layer.effectDiscard(Effect.gen(function* () {
      builds++
      const { whenAvailable } = yield* Plugin.Runtime
      yield* whenAvailable({ items: Menu }, ({ items }) => items.add("orders/open", { label: "orders", run: Effect.succeed("saved") }), { onFailure: "fail-plugin" })
    }))
  })
  yield* installed(host, [orders])
  expect(yield* states(host)).toEqual({ orders: "active" })
  yield* installed(host, [menu()])
  yield* settle
  yield* host.plugin("menu").restart()
  yield* host.awaitIdle()
  yield* settle
  expect([builds, yield* click(host, "orders/open")]).toEqual([1, "saved"])
  expect((yield* host.use(Menu, (items) => items.view)).entries[0]?.owner).toMatchObject({ id: "orders" })
}))

// ---- who uses an entry holds its plugin, as a listener of the event bus does
/** Removes "orders" while its entry runs for `work`. */
const removedWhile = (work: "20 seconds" | "40 seconds", options?: { readonly drain: "5 seconds" | "2 minutes" }) => Effect.gen(function* () {
  const host = yield* Bridger.make()
  yield* installed(host, [menu(), contributor("orders", { work: Effect.sleep(work) })])
  const clicked = yield* Effect.forkChild(Effect.exit(click(host, "orders/open")))
  yield* settle
  const removing = yield* Effect.forkChild(Effect.exit(host.plugin("orders").remove(options)))
  yield* settle
  return { host, clicked, removing }
})
it.effect("with every default, a plugin whose entry runs for 40 seconds is not removed, and nothing is lost", () => Effect.gen(function* () {
  const { clicked, host, removing } = yield* removedWhile("40 seconds")
  yield* pass("30 seconds")
  expect(failureOf(yield* Fiber.join(removing))).toMatchObject({ _tag: "DrainTimeout", id: "orders", leases: 1, stop: { state: "undone" } })
  yield* pass("10 seconds")
  expect([yield* states(host), yield* Fiber.join(clicked)]).toEqual([{ menu: "active", orders: "active" }, Exit.succeed("orders saved")])
}))
it.effect("`drain` of the call counts for who runs an entry", () => Effect.gen(function* () {
  const { clicked, host, removing } = yield* removedWhile("40 seconds", { drain: "2 minutes" })
  yield* pass("41 seconds")
  expect([yield* Fiber.join(removing), yield* Fiber.join(clicked)]).toEqual([Exit.void, Exit.succeed("orders saved")])
  expect(yield* states(host)).toEqual({ menu: "active" })
}))
it.effect("an entry is out of sight while its plugin stops, and there again once that is undone", () => Effect.gen(function* () {
  const { clicked, host, removing } = yield* removedWhile("20 seconds", { drain: "5 seconds" })
  const shown = host.use(Menu, (items) => Effect.map(items.view, ({ entries, revision }) => [revision, entries.map((x) => x.id)]))
  const seen: Array<unknown> = [], watching = yield* Effect.forkChild(host.use(Menu, (items) => Stream.runForEach(items.changes, ({ entries }) => Effect.sync(() => { seen.push(entries.length) }))))
  expect(yield* shown).toEqual([2, []])
  yield* pass("5 seconds")
  expect([yield* shown, seen]).toEqual([[3, ["orders/open"]], [0, 1]])
  yield* Fiber.interrupt(watching)
  yield* pass("20 seconds")
  expect(failureOf(yield* Fiber.join(removing))).toMatchObject({ _tag: "DrainTimeout", id: "orders", leases: 1 })
  expect([yield* Fiber.join(clicked), yield* states(host)]).toEqual([Exit.succeed("orders saved"), { menu: "active", orders: "active" }])
}))

const Uninstall = Event.parallel<void, string>("shell/uninstall")
/** How `host.remove` ends when an entry, or a listener, of the plugin calls it. */
const uninstalledBy = (use: (host: Bridger.Host) => Effect.Effect<unknown, unknown>) => Effect.gen(function* () {
  const host = yield* Bridger.make(), answers: Array<Exit.Exit<unknown, unknown>> = []
  const work = Effect.exit(host.plugin("orders").remove()).pipe(Effect.map((exit) => { answers.push(exit); return "asked" }))
  yield* installed(host, [menu(), Plugin.fromLayer({
    id: "orders", requires: [Menu, Bridger.Events], provides: [],
    build: Layer.effectDiscard(Effect.gen(function* () {
      yield* (yield* Menu).add("orders/uninstall", { label: "Uninstall", run: work })
      yield* (yield* Bridger.Events).on(Uninstall, () => work)
    }))
  })])
  yield* Effect.forkChild(Effect.exit(use(host)))
  yield* pass("1 second")
  const answer = answers[0]
  yield* pass("2 minutes")
  return { answer: answer && failureOf(answer), states: yield* states(host) }
})
it.effect("a listener that removes its own plugin is refused at once", () => Effect.gen(function* () {
  expect(yield* uninstalledBy((host) => host.use(Bridger.Events, (bus) => bus.parallel(Uninstall)))).toMatchObject({ answer: { _tag: "WouldDeadlock" }, states: { orders: "active" } })
}))
it.effect("an entry that removes its own plugin is refused at once, as a listener is", () => Effect.gen(function* () {
  expect(yield* uninstalledBy((host) => click(host, "orders/uninstall"))).toMatchObject({ answer: { _tag: "WouldDeadlock" }, states: { orders: "active" } })
}))

// ---- tenants
it.effect("a registry of the application serves all tenants, and each sees its own entries (it was gap 3)", () => Effect.gen(function* () {
  const host = yield* Bridger.make({ base: Bridger.base({ provides: [Menu], build: Layer.effect(Menu, ContributionRegistry.make<MenuItem>({ name: "menu" })) }) })
  for (const name of ["acme", "globex"]) yield* (yield* host.realms.open(name, { isolate: [] })).install(contributor("orders"))
  yield* host.awaitIdle({ everyRealm: true })
  expect(yield* states(host)).toEqual({ "acme:orders": "active", "globex:orders": "active" })
  const seen = yield* (yield* host.realms.get("globex")).use(Menu, (items) => items.view)
  expect(seen.entries.map((x) => x.owner?.realm)).toEqual(["globex"])
}))
it.effect("tenants, with the registry provided by a plugin in each realm: nothing is shared", () => Effect.gen(function* () {
  const host = yield* Bridger.make({ shared: [] })
  for (const name of ["acme", "globex"]) {
    const realm = yield* host.realms.open(name, { isolate: [Menu] })
    yield* realm.install(menu())
    yield* realm.install(contributor("orders"))
  }
  yield* host.awaitIdle({ everyRealm: true })
  yield* (yield* host.realms.get("acme")).plugin("orders").remove()
  const items = (name: string) => Effect.flatMap(host.realms.get(name), (realm) => realm.use(Menu, (m) => Effect.map(m.view, ({ entries }) => entries.map((x) => x.owner?.realm))))
  expect([yield* items("acme"), yield* items("globex")]).toEqual([[], ["globex"]])
}))

// ---- where the registry comes from
it.effect("a plugin that comes at run time brings its extension point with it, as a plugin of its own", () => Effect.gen(function* () {
  const host = yield* Bridger.make()
  yield* installed(host, [contributor("orders")])
  expect(yield* states(host)).toEqual({ orders: "waiting" })
  yield* installed(host, [Plugin.group({ id: "shell-app" }, [{ plugin: menu() }, { plugin: shell([]) }])])
  expect(yield* states(host)).toMatchObject({ orders: "active" })
  expect(yield* click(host, "orders/open")).toBe("orders saved")
}))
