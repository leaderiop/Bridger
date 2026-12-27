// CCR-BR-043 (URS gap G64): a declared veto whose plugin is registered but not active is decided by `onError`,
// never just absent (BEH-BR-250, BEH-BR-309). Prototype; evidences no requirement.
import { Context, Effect, Layer, Option } from "effect"
import { describe, expect, it } from "vitest"
import { HostLink } from "../src/host.js"
import { HookPoint } from "../src/hooks.js"
import { lazy, type PluginManifest } from "../src/manifest.js"
import { define, type AnyPlugin } from "../src/plugin.js"
import type * as Testing from "../src/testing.js"
import { drive } from "./fixtures.js"
import { as, run } from "./p4fixtures.js"

const REG = "example/price-change"
type Point = HookPoint<number, never, never, "below-cost", never, never>
class Prices extends Context.Service<Prices, { readonly ok: boolean }>()("example/Prices") {}
class Rates extends Context.Service<Rates, { readonly ok: boolean }>()("example/Rates") {}
const manifest = (needsRates = false): PluginManifest => ({ manifestVersion: 1, id: "pricing", version: "1.0.0", provides: [{ serviceId: "example/Prices" }],
  requires: needsRates ? [{ serviceId: "example/Rates" }] : [], contributions: [{ registry: REG, id: "pricing/guard", role: "veto" }] })
/** The veto's owner. It passes everything, so only its absence can deny. */
const guard = (point: Point, o: { needsRates?: boolean; broken?: () => boolean; undeclared?: boolean } = {}) => define({
  id: "pricing", requires: (o.needsRates ? [Rates] : []) as unknown as readonly [], provides: [Prices] as const, meta: { version: "1.0.0", digest: "pricing-1" },
  ...(o.undeclared ? {} : { manifest: manifest(o.needsRates) }),
  build: Layer.effect(Prices, Effect.gen(function* () {
    if (o.broken?.()) return yield* Effect.die("broken")
    yield* point.register("pricing/guard", () => Effect.succeed({ _tag: "Pass" as const }), { role: "veto" })
    return { ok: true }
  }))
}) as unknown as AnyPlugin
const mk = (onError: "deny" | "skip" = "deny") =>
  HookPoint.make<number, never, never, "below-cost">(REG, { codes: ["below-cost"], who: () => true, timeout: 20, deadline: 120, onError, allowSkipOnVeto: true })
const ask = (host: Testing.TestHost, point: Point) => point.dispatch(1).pipe(Effect.provideService(HostLink.reference, Option.some(host.link)))
const denied = (cause: string) => ({ _tag: "Denied", by: "pricing/guard", cause })

describe("a declared veto of a plugin that is not active", () => {
  for (const kind of ["eager", "lazy"] as const) {
    it(`${kind}: disabled by an operator denies; enabled again it is asked; removed it takes no part`, async () => {
      await run((host) => Effect.gen(function* () {
        const point = yield* mk()
        yield* host.install(kind === "eager" ? guard(point) : lazy({ manifest: manifest(), load: Effect.sync(() => guard(point)), digest: "pricing-1" }), as())
        if (kind === "lazy") yield* host.wake({ _tag: "OnContribution", registry: REG, id: "pricing/guard" })
        yield* drive(host, host.awaitIdle)
        expect(yield* host.declaredContributions(REG)).toEqual([])                  // active: its own registration speaks
        expect((yield* ask(host, point)).verdict._tag).toBe("Allowed")
        yield* drive(host, host.disable("pricing", as()))
        const out = yield* ask(host, point)
        expect(out.verdict).toEqual(denied("wake-failed"))
        expect(out.record.steps).toMatchObject([{ id: "pricing/guard", declared: true, outcome: "wake-failed" }])
        yield* drive(host, host.enable("pricing", as()))
        yield* host.wake({ _tag: "OnContribution", registry: REG, id: "pricing/guard" })
        yield* drive(host, host.awaitIdle)
        expect((yield* ask(host, point)).verdict._tag).toBe("Allowed")
        yield* drive(host, host.remove("pricing", as()))
        expect((yield* ask(host, point)).verdict._tag).toBe("Allowed")
      }))
    })
  }

  it("failed in its build: denies under onError deny, is recorded and passed under skip", async () => {
    for (const onError of ["deny", "skip"] as const) await run((host) => Effect.gen(function* () {
      const point = yield* mk(onError)
      yield* Effect.exit(drive(host, host.install(guard(point, { broken: () => true }), as())))
      yield* Effect.exit(drive(host, host.awaitIdle))
      expect((yield* host.declaredContributions(REG)).map((d) => d.status)).toEqual(["inactive"])
      const out = yield* ask(host, point)
      if (onError === "deny") expect(out.verdict).toEqual(denied("wake-failed")); else expect(out.verdict._tag).toBe("Allowed")
      expect(out.record.steps).toMatchObject([{ declared: true, outcome: "wake-failed" }])
    }))
  })

  it("waiting for a provider: waited for within the window, then denied; the next dispatch does not wait again", async () => {
    await run((host) => Effect.gen(function* () {
      const point = yield* mk()
      yield* host.install(guard(point, { needsRates: true }), as())
      yield* drive(host, host.awaitIdle)
      expect((yield* host.declaredContributions(REG)).map((d) => d.status)).toEqual(["waking"])
      expect((yield* ask(host, point)).verdict).toEqual(denied("wake-timeout"))
      const t = Date.now()
      expect((yield* ask(host, point)).verdict).toEqual(denied("wake-timeout"))
      expect(Date.now() - t).toBeLessThan(80)                                       // the window is 100 ms
    }))
  })

  it("limit: an eager plugin without a manifest declares nothing, so its absence cannot be seen", async () => {
    await run((host) => Effect.gen(function* () {
      const point = yield* mk()
      yield* host.install(guard(point, { undeclared: true }), as())
      yield* drive(host, host.awaitIdle)
      yield* drive(host, host.disable("pricing", as()))
      expect((yield* ask(host, point)).verdict._tag).toBe("Allowed")
    }))
  })
})
