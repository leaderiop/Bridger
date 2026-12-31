// R14: what an author expects of versioned contracts (ADR-BR-040, BEH-BR-225 to 230). Run against #93.
import { expect, it } from "@effect/vitest"
import { Bridger, Contract, Plugin } from "@bridger/core"
import { Cause, Context, Effect, Exit, Layer } from "effect"

type Charge = { readonly charge: (cents: number) => Effect.Effect<string> }
type Refund = Charge & { readonly refund: (cents: number) => Effect.Effect<string> }

// ---- the smallest useful part: a version, member names, ranges. No codecs, no digests.
// Two copies of one package, as two bundles have them: the same identifier, different objects.
class PayOld extends Context.Service<PayOld, Charge>()("shop/Pay@2") {}
class PayNew extends Context.Service<PayNew, Refund>()("shop/Pay@2") {}
const pay20 = () => Contract.local(PayOld, { version: "2.0.0", members: ["charge"] })
const pay21 = () => Contract.local(PayNew, { version: "2.1.0", members: ["charge", "refund"] })

const charge = () => Effect.succeed("charged"), refund = () => Effect.succeed("refunded")
const oldProvider = () => Plugin.fromLayer({ id: "pay", requires: [], provides: [pay20()] }, () => Layer.succeed(PayOld, { charge }))
const newProvider = () => Plugin.fromLayer({ id: "pay", requires: [], provides: [pay21()] }, () => Layer.succeed(PayNew, { charge, refund }))
const checkout = () => Plugin.fromLayer({ id: "checkout", requires: [pay21().range("^2.1")], provides: [] }, () => Layer.empty)

const states = (host: Bridger.Host) => Effect.map(host.snapshot, ({ plugins }) => Object.fromEntries(plugins.map((x) => [x.id, x.state])))
const incompatible = { _tag: "IncompatibleContract", serviceId: "shop/Pay@2", dependent: { id: "checkout", realm: "default" }, provider: { id: "pay", realm: "default" }, required: "^2.1", provided: "2.0.0", missingMethods: [] }
const message = "plugin checkout requires shop/Pay@2 ^2.1, but plugin pay provides 2.0.0"

it.effect("today: an older provider is taken, and the call dies", () => Effect.gen(function* () {
  // Both bundles share one key object; the provider was compiled when it had no `refund`, and came as `Plugin.Any`.
  const shared: Context.Key<PayNew, Refund> = PayNew, build: Layer.Layer<never> = Layer.succeedContext(Context.makeUnsafe(new Map([[shared.key, { charge }]])))
  const host = yield* Bridger.make(), pay: Plugin.Any = { ...Plugin.fromLayer({ id: "pay", requires: [], provides: [] }, () => build), provides: [shared] }
  yield* host.install(pay)
  yield* host.install(Plugin.fromLayer({ id: "checkout", requires: [shared], provides: [] }, () => Layer.empty))
  yield* host.awaitIdle()
  expect(yield* states(host)).toEqual({ pay: "active", checkout: "active" })
  const exit = yield* Effect.exit(host.use(shared, (x) => x.refund(5)))
  expect(String(Exit.isFailure(exit) && Cause.squash(exit.cause))).toBe("TypeError: x.refund is not a function")
}))
it.effect("today: with two copies of the key the consumer fails, whatever the versions are", () => Effect.gen(function* () {
  const host = yield* Bridger.make()
  yield* host.install(Plugin.fromLayer({ id: "pay", requires: [], provides: [PayOld] }, () => Layer.succeed(PayOld, { charge })))
  yield* host.install(Plugin.fromLayer({ id: "checkout", requires: [PayNew], provides: [] }, () => Layer.empty), { onFailure: "report" })
  yield* host.awaitIdle()
  expect((yield* host.snapshot).plugins.find((x) => x.id === "checkout")).toMatchObject({ state: "failed", failure: { code: "KeyMismatch" } })
}))

it.effect("1. the consumer is refused at `install`, and nothing is registered", () => Effect.gen(function* () {
  const host = yield* Bridger.make()
  yield* host.install(oldProvider())
  expect(yield* Effect.flip(host.install(checkout()))).toMatchObject(incompatible)
  yield* host.awaitIdle()
  expect(yield* states(host)).toEqual({ pay: "active" })
}))
it.effect("2. in the other order the provider is refused, with the same error: who was there stays", () => Effect.gen(function* () {
  const host = yield* Bridger.make()
  yield* host.install(checkout())
  expect(yield* Effect.flip(host.install(oldProvider()))).toMatchObject(incompatible)
  expect(yield* states(host)).toEqual({ checkout: "waiting" })
}))
it.effect("3. the message says who needs what, and who has what", () => Effect.gen(function* () {
  const host = yield* Bridger.make()
  yield* host.install(oldProvider())
  expect((yield* Effect.flip(host.install(checkout()))).message).toBe(message)
}))
it.effect("4. a provider that is new enough binds, though its key is another object, and `inspect` names the version", () => Effect.gen(function* () {
  const host = yield* Bridger.make()
  yield* host.install(newProvider())
  yield* host.install(Plugin.fromLayer({ id: "checkout", requires: [pay20().range("^2")], provides: [] }, () => Layer.empty))
  yield* host.awaitIdle()
  expect(yield* states(host)).toEqual({ pay: "active", checkout: "active" })
  expect(yield* host.plugin("checkout").inspect).toMatchObject({ contracts: { requires: [{ serviceId: "shop/Pay@2", range: "^2", bound: "2.1.0" }], provides: [] } })
}))
it.effect("5. `replace` with an older provider is refused before anything stops: the running one keeps its activation", () => Effect.gen(function* () {
  const host = yield* Bridger.make()
  yield* host.install(newProvider())
  yield* host.install(checkout())
  yield* host.awaitIdle()
  const { revision } = yield* host.snapshot
  expect(yield* Effect.flip(host.plugin("pay").replace(oldProvider()))).toMatchObject(incompatible)
  expect((yield* host.snapshot).revision).toBe(revision)
  expect(yield* host.use(pay21(), (x) => x.refund(5))).toBe("refunded")
}))
it.effect("6. a disabled plugin is no party to it, until `enable`", () => Effect.gen(function* () {
  const host = yield* Bridger.make()
  yield* host.install(oldProvider())
  yield* host.install(checkout(), { disabled: true })
  expect(yield* Effect.flip(host.plugin("checkout").enable())).toMatchObject(incompatible)
}))
it.effect("7. optional: an older provider counts as absent, and fails no call; a newer one is then used", () => Effect.gen(function* () {
  const host = yield* Bridger.make(), log: Array<string> = [], contract = pay21()
  yield* host.install(oldProvider())
  yield* host.install(Plugin.fromLayer({
    id: "checkout", requires: [], provides: [], optional: [contract]
  }, () => Layer.effectDiscard(Effect.gen(function* () {
      const { whenAvailable } = yield* Plugin.Runtime
      yield* whenAvailable({ pay: contract }, ({ pay }) => Effect.map(pay.refund(1), (x) => { log.push(x) }))
    }))))
  yield* host.awaitIdle()
  expect([yield* states(host), log]).toEqual([{ pay: "active", checkout: "active" }, []])
  yield* host.plugin("pay").replace(newProvider())
  yield* host.awaitIdle()
  // The run is work beside the plugin, which `awaitIdle` does not wait for.
  for (let i = 0; i < 50; i++) yield* Effect.yieldNow
  expect(log).toEqual(["refunded"])
}))
it.effect("8. realms: only the provider that the consumer would get counts, and the error names both realms", () => Effect.gen(function* () {
  const host = yield* Bridger.make()
  yield* host.install(oldProvider())
  const own = yield* host.realms.open("acme", { isolate: [pay21()] }), sharing = yield* host.realms.open("globex", { isolate: [] })
  yield* own.install(newProvider())
  yield* own.install(checkout())
  expect(yield* Effect.flip(sharing.install(checkout()))).toMatchObject({ ...incompatible, dependent: { id: "checkout", realm: "globex" } })
}))
it.effect("9. a provider in `base` is named \"base\", and a version that nobody declared satisfies no range", () => Effect.gen(function* () {
  const old = { base: Bridger.base({ provides: [PayOld], build: Layer.succeed(PayOld, { charge }) }) }, versioned = { base: Bridger.base({ provides: [pay20()], build: Layer.succeed(PayOld, { charge }) }) }
  const error = { ...incompatible, provider: "base" }
  expect(yield* Effect.flip((yield* Bridger.make(versioned)).install(checkout()))).toMatchObject(error)
  const undeclared = yield* Effect.flip((yield* Bridger.make(old)).install(checkout()))
  expect(undeclared).toMatchObject({ _tag: "IncompatibleContract", provider: "base", required: "^2.1" })
  expect(undeclared).not.toHaveProperty("provided")
}))
it.effect("10. `reconcile` upgrades the provider before it installs the consumer, whatever the order of the list", () => Effect.gen(function* () {
  const host = yield* Bridger.make()
  yield* host.reconcile("default", [{ plugin: oldProvider() }], { onFailure: "report" })
  expect(yield* host.reconcile("default", [{ plugin: checkout() }, { plugin: newProvider() }], { onFailure: "report" })).toMatchObject({ rejected: [], replaced: [{ id: "pay" }], installed: [{ id: "checkout" }] })
}))
it.effect("11. a range outside the major, or one that is no range, is InvalidDefinition and names the rule", () => Effect.gen(function* () {
  const host = yield* Bridger.make()
  const named: unknown = expect.stringContaining("shop/Pay@2")
  for (const range of ["^3", ">=2.1", "2.x"]) {
    const plugin = Plugin.fromLayer({ id: "checkout", requires: [pay21().range(range)], provides: [] }, () => Layer.empty)
    expect(yield* Effect.flip(host.install(plugin))).toMatchObject({ _tag: "InvalidDefinition", id: "checkout", reason: named })
  }
}))
it("12. the range grammar", () => {
  for (const [version, range] of [["2.1.0", "^2.1"], ["2.9.3", "^2.1"], ["2.1.4", "~2.1"], ["0.3.9", "^0.3"], ["2.1.0", "2.1.0"]] as const) expect(Contract.satisfies(version, range)).toBe(true)
  for (const [version, range] of [["2.0.9", "^2.1"], ["3.0.0", "^2.1"], ["2.2.0", "~2.1"], ["0.4.0", "^0.3"], ["2.10", "^2.1"], ["2.1.0-rc.1", "^2.1"]] as const) expect(Contract.satisfies(version, range)).toBe(false)
})

// ---- past the smallest useful part: member names catch a provider that says 2.1 and has less.
it.effect("13. a provider that says it is new enough, but does not list a member that the consumer knows, is refused by name", () => Effect.gen(function* () {
  const host = yield* Bridger.make(), liar = Contract.local(PayOld, { version: "2.1.0", members: ["charge"] })
  yield* host.install(Plugin.fromLayer({ id: "pay", requires: [], provides: [liar] }, () => Layer.succeed(PayOld, { charge })))
  const error = yield* Effect.flip(host.install(checkout()))
  expect(error).toMatchObject({ ...incompatible, provided: "2.1.0", missingMethods: ["refund"] })
  expect(error.message).toBe("plugin checkout requires shop/Pay@2 ^2.1, but plugin pay provides 2.1.0, without refund: list in `sometimes` of its range what it can do without")
}))
