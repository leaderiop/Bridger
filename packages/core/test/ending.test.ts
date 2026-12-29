// How a build, a run and a repeated cleanup end for their plugin: no host, no clock and no fibers.
import { describe, expect, it } from "@effect/vitest"
import { Exit } from "effect"
import { answerAfterCleanup, verdictOnCleanup } from "../src/Ending.js"
import { leakedWith, remainsOf } from "../src/Lifecycle.js"
import { become } from "../src/Registration.js"
import type { Fate } from "../src/Resolver.js"
import { A, B, failureOf, the } from "./support.js"
import { drive, origin, PUT, stop, unlocked, world, type Standing } from "./world.js"

const FATES = ["stays", "host-closes", "removed", "parent-ends"] as const satisfies ReadonlyArray<Fate["kind"]>
/** The child `kid`, in a state and with a fate; `going` is what it goes under, should it have to. */
const given = (standing: Standing, fate: Fate["kind"]) => {
  const { add, registry } = world(), app = add("app", A), kid = add("kid", B, [], { parent: app }), going = drive()
  become(unlocked, kid, PUT[standing](kid))
  switch (fate) {
    case "stays": break
    case "host-closes": registry.life = { state: "closing", origin }; break
    case "removed": the(kid.parent).bond = { state: "leaving", by: "unmount", drive: going }; break
    case "parent-ends": stop(app, going); break
  }
  return { registry, app, kid, going }
}
const left = leakedWith(undefined, [{ message: "still stuck" }]), clean = remainsOf(undefined, [])

describe("BEH-BR-074, 106, 126: a cleanup that ran again", () => {
  const EXPECTED = {
    stays: ["rests", "leaks"], "host-closes": ["goes with the host", "leaks"], removed: ["rests, then goes", "leaks, then goes"], "parent-ends": ["rests, then goes", "leaks, then goes"]
  } as const satisfies Record<Fate["kind"], readonly [string, string]>
  for (const fate of FATES) it(`of a plugin whose fate is "${fate}"`, () => {
    const { going, kid, registry } = given("cleaning", fate), [whenClean, whenLeaked] = EXPECTED[fate], under = whenClean === "rests, then goes" ? { drive: going } : {}
    expect(verdictOnCleanup(registry, kid, clean)).toEqual({ kind: whenClean, ...under })
    expect(verdictOnCleanup(registry, kid, left)).toEqual({ kind: whenLeaked, left, ...under })
  })
  it("tells its caller first that the host closes, then what still leaks", () => {
    for (const fate of FATES) for (const standing of ["leaked", "disabled"] as const) {
      const { kid, registry } = given(standing, fate), told = answerAfterCleanup(registry, kid)
      if (fate === "host-closes") expect(failureOf(told)).toMatchObject({ _tag: "HostClosed" })
      else if (standing === "leaked") expect(failureOf(told)).toMatchObject({ _tag: "CleanupError", id: "kid", message: "stuck" })
      else expect(told).toEqual(Exit.void)
    }
  })
})
