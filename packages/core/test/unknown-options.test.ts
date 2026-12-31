// An option that nobody reads is refused, and not passed over (references/core BEH-BR-011, 014, 138, 153).
import { describe, expect } from "@effect/vitest"
import { Effect, Exit, Layer, type Scope } from "effect"
import { Bridger, ContributionRegistry, Desired, Event, HostLink, NextConfig, Plugin } from "../src/index.js"
import { A, B, failureOf, id, service, states } from "./support.js"
import { it } from "./watched.js"

/** Made elsewhere, so that the compiler does not look at it. */
const misspelt: object = { tiemout: 1 }
const said = <A, E, R>(call: Effect.Effect<A, E, R>) => Effect.map(Effect.exit(call), (exit) => Exit.isFailure(exit) ? String(failureOf(exit)) : "it went through")

describe("an option that does not exist", () => {
  it.effect("in an entry of a list refuses the entry, and starts nothing", () => Effect.gen(function* () {
    const host = yield* Bridger.make(), entry = { plugin: service("a", A, []), disable: true }, list = [entry, { plugin: service("b", B, []) }]
    const report = yield* host.reconcile("default", list, { onFailure: "report" })
    expect(report).toMatchObject({ installed: [id("b")], rejected: [{ ...id("a"), reason: { _tag: "InvalidDefinition", reason: 'in its entry "disable" is none of allowChildren, config, disabled, mandatoryInterceptionIds, plugin' } }] })
    expect(states(yield* host.awaitIdle())).toEqual({ b: "active" })
    const patch = { id: "b", disable: true }, { entries } = Desired.overlay([{ plugin: service("b", B, []) }], [patch])
    expect((yield* host.reconcile("default", entries, { onFailure: "report" })).rejected).toMatchObject([id("b")])
    // Nothing is misspelt in one that is merely absent.
    expect((yield* host.reconcile("default", [Object.assign({ plugin: service("b", B, []) }, { disable: undefined })], { onFailure: "report" })).rejected).toEqual([])
  }))
  it.effect("fails every call that takes options, and nothing has happened", () => Effect.gen(function* () {
    const host = yield* Bridger.make(), a = service("a", A, []), handle = yield* host.install(a), tenant = yield* host.realms.open("tenant", { isolate: [] })
    const calls: Record<string, Effect.Effect<unknown, unknown, Scope.Scope>> = {
      install: host.install(service("b", B, []), misspelt), remove: host.plugin("a").remove(misspelt), replace: host.plugin(a).replace(a, { config: NextConfig.source, ...misspelt }), reconfigure: host.plugin("a").reconfigure(NextConfig.source, misspelt),
      restart: host.plugin("a").restart(misspelt), disable: host.plugin("a").disable(misspelt), enable: host.plugin("a").enable(misspelt), retry: host.plugin("a").retry(misspelt), retryCleanup: host.plugin("a").retryCleanup(misspelt), abort: host.plugin("a").abort(misspelt),
      use: host.use(A, Effect.succeed, misspelt), useAll: host.useAll({ A }, Effect.succeed, misspelt), reconcile: host.reconcile("default", [], { onFailure: "report", ...misspelt }), requireActive: host.requireActive(["a"], misspelt),
      "realms.open": host.realms.open("acme", { isolate: [], ...misspelt }), retire: tenant.retire(misspelt), shutdown: host.shutdown(misspelt), awaitIdle: host.awaitIdle(misspelt), "requireActive of a handle": handle.requireActive(misspelt),
      wake: Effect.flatMap(HostLink.reference, () => host.wake({ _tag: "OnService", serviceId: A.key }, misspelt)),
      "ContributionRegistry.make": ContributionRegistry.make({ name: "registry", ...misspelt })
    }
    for (const [name, call] of Object.entries(calls)) expect(yield* said(call), name).toMatch(new RegExp(`^Error: ${name.replace(" of a handle", "")}: the option "tiemout" is none of `))
    // It does not wait, so there is nothing to limit.
    const limited: object = { timeout: "1 second" }
    expect(yield* said(host.reconcile("shop", [], { onFailure: "report", ...limited }))).toContain('the option "timeout" is none of')
    // Those of a stop mean nothing to a call that stops nothing.
    const drain: object = { drain: 1 }
    expect(yield* said(host.plugin("a").enable(drain))).toContain('the option "drain" is none of context')
    expect(states(yield* host.awaitIdle({ everyRealm: true }))).toEqual({ a: "active" })
  }))
  it.effect("fails the making of a host, also where it would switch attribution off", () => Effect.gen(function* () {
    expect(yield* said(Bridger.make({ ...misspelt }))).toMatch(/^Error: BridgerOptions: the option "tiemout" is none of arrange, attribution, /)
    const attribution: object = { requre: true }
    expect(yield* said(Bridger.make({ attribution }))).toBe('Error: BridgerOptions.attribution: the option "requre" is none of require, requireReason')
  }))
  it.effect("is refused in an event, a listener, a contribution and what a plugin starts", () => Effect.gen(function* () {
    const guard: object = { requireFrom: ["limits"] }, Told = Event.emit<number>("test/told")
    expect(() => Event.check<number>("test/rule", guard)).toThrow('event test/rule: the option "requireFrom" is none of digest, error, payload, realm, requiredFrom, success, version')
    const host = yield* Bridger.make(), menu = yield* ContributionRegistry.make<string>({ name: "menu" })
    expect(yield* said(host.use(Bridger.Events, (events) => Effect.scoped(events.on(Told, () => Effect.void, misspelt))))).toContain("a listener of test/told: the option")
    expect(yield* said(Effect.scoped(menu.add("x", "X", misspelt)))).toContain("registry menu, x: the option")
    const inBuild = (run: (runtime: Plugin.RuntimeShape) => Effect.Effect<unknown, unknown, Scope.Scope>) => Effect.gen(function* () {
      const seen: Array<string> = []
      const parent = Plugin.fromLayer({ id: "parent", requires: [], provides: [] }, () => Layer.effectDiscard(Effect.flatMap(Plugin.Runtime, (runtime) => Effect.map(said(Effect.suspend(() => run(runtime))), (text) => { seen.push(text) }))))
      yield* host.install(parent)
      yield* host.awaitIdle()
      yield* host.plugin("parent").remove()
      return seen[0]
    })
    expect(yield* inBuild(({ install }) => install(service("kid", B, []), misspelt))).toContain("plugin parent installs kid: the option")
    expect(yield* inBuild(({ background }) => background("work", Effect.void, misspelt))).toContain("plugin parent, background work: the option")
  }))
})

describe("a field of a definition that does not exist", () => {
  const base = { id: "a", requires: [], provides: [] }, manifest = { manifestVersion: 1, id: "a", version: "1.0.0", provides: [], requires: [] } as const
  // Made elsewhere, so that the compiler does not look at them.
  const define = { id: "a", require: { b: B } }, layer = { ...base, healthcheck: 1 }, meta = { ...base, meta: { version: "1.0.0", descripton: "x" } }
  const lazy = { manifest, load: Effect.never, idel: "1 minute" }, group = { id: "a", member: 1 }
  it.effect.each([
    ["Plugin.define", Plugin.define(define, () => Effect.void), 'the field "require" is none of '], ["Plugin.fromLayer", Plugin.fromLayer(layer, () => Layer.empty), 'the field "healthcheck" is none of '],
    ["Plugin.lazy", Plugin.lazy(lazy), 'the field "idel" is none of '], ["Plugin.group", Plugin.group(group, []), 'the field "member" is none of '], ["meta", Plugin.fromLayer(meta, () => Layer.empty), 'in its meta the field "descripton" is none of ']
  ] as const)("%s: it is refused, and nothing is installed", ([, plugin, reason]) => Effect.gen(function* () {
    const host = yield* Bridger.make()
    expect(String(yield* Effect.flip(host.install(plugin)))).toContain(reason)
    expect((yield* host.snapshot).plugins).toEqual([])
  }))
  it.effect("one that is merely absent is not misspelt", () => Effect.gen(function* () {
    const host = yield* Bridger.make()
    yield* host.install(Object.assign(service("a", A, []), { healthcheck: undefined }))
    expect(states(yield* host.awaitIdle())).toEqual({ a: "active" })
  }))
})
