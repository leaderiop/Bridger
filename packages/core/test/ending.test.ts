// How a build, a run and a repeated cleanup end for their plugin: no host, no clock and no fibers.
import { describe, expect, it } from "@effect/vitest"
import { Effect, Exit, Struct, SubscriptionRef } from "effect"
import { verdictOnConfig } from "../src/Configuration.js"
import { answerAfterCleanup, isSuperseded, verdictOnBuild, verdictOnCleanup, verdictOnEnd } from "../src/Ending.js"
import { leakedWith, remainsOf } from "../src/Lifecycle.js"
import { become, define, driveOf, isAtRest, runOf, stopOf, verdictOnClose, verdictOnRemoval, type AtClose, type AtRemoval, type Flight, type Request } from "../src/Registration.js"
import { verdictOnSignal, type AfterSignal, type Fate } from "../src/Resolver.js"
import { A, B, C, failureOf, the } from "./support.js"
import { ask, drive, elsewhere, origin, PUT, stop, stopForGood, unlimited, unlocked, world, type Standing } from "./world.js"

const FATES = ["stays", "host-closes", "removed", "parent-stops", "parent-ends"] as const satisfies ReadonlyArray<Fate["kind"]>
/** The child `kid`, in a state and with a fate; `going` is what it goes under, should it have to. */
const given = (standing: Standing, fate: Fate["kind"]) => {
  const { add, registry } = world(), app = add("app", A), kid = add("kid", B, [], { parent: app }), going = elsewhere()
  become(unlocked, kid, PUT[standing](kid))
  switch (fate) {
    case "stays": break
    case "host-closes": registry.life = { state: "closing", origin, limits: unlimited, wanted: new Set() }; break
    case "removed": the(kid.parent).bond = { state: "leaving", by: "unmount", drive: going }; break
    case "parent-stops": stop(app, going); break
    case "parent-ends": stopForGood(app, going); break
  }
  return { registry, app, kid, going }
}
const of = the(runOf(world().add("gone", A)))
const left = leakedWith(of, undefined, [{ message: "still stuck" }]), clean = remainsOf(of, { kind: "asked" }, []), broke = remainsOf(of, { kind: "broken", failure: { phase: "runtime", code: "RuntimeFailed", message: "no route" } }, [])

describe("BEH-BR-039, 091, 125: a build that made what it should", () => {
  const mine = { correlationId: "mine", recordId: undefined }, theirs = { correlationId: "theirs", recordId: undefined }
  /** `kid` builds, and requires what `a` provides. */
  const building = (fate: Fate["kind"]) => {
    const { add, registry } = world(), app = add("app", A), a = add("a", C), kid = add("kid", B, [C], { parent: app }), running = the(runOf(kid)), going = { ...elsewhere(), origin: theirs }
    become(unlocked, kid, PUT.building(kid))
    if (fate === "host-closes") registry.life = { state: "closing", origin: theirs, limits: unlimited, wanted: new Set() }
    if (fate === "removed") the(kid.parent).bond = { state: "leaving", by: "unmount", drive: going }
    if (fate === "parent-stops") stop(app, going, { seq: 7 })
    if (fate === "parent-ends") stopForGood(app, going, { seq: 7 })
    return { registry, a, app, kid, running, going, verdict: () => verdictOnBuild(registry, kid, running, mine) }
  }
  const own = (origin: typeof mine) => ({ kind: "own", origin })

  it("goes up when nothing wants it gone", () => { expect(building("stays").verdict()).toEqual({ kind: "goes up" }) })
  it("broke when it said so, whatever else is the case", () => {
    for (const fate of FATES) {
      const { running, verdict } = building(fate)
      running.signal = { message: "no route" }
      expect(verdict()).toEqual({ kind: "broke" })
    }
  })
  it("is discarded for its fate, then for the operation that waits, then for what it lost", () => {
    const operation = { why: { trigger: "operator" }, system: false, under: own(origin) }
    for (const [fate, alone, whenAsked] of [
      ["host-closes", { why: { trigger: "shutdown" }, system: true, under: own(theirs) }, undefined],
      ["removed", { why: { trigger: "system" }, system: true, under: { kind: "removal" } }, undefined],
      ["parent-ends", { why: { trigger: "dependency-loss", causeSeq: 7 }, system: true, under: own(theirs) }, operation]
    ] as const) {
      const { kid, verdict } = building(fate)
      expect(verdict()).toMatchObject({ kind: "discarded", unwanted: alone })
      ask(kid, { operation: "disable" })
      expect(verdict()).toMatchObject({ kind: "discarded", unwanted: whenAsked ?? alone })
    }
  })
  it("is superseded exactly when it would be discarded, also if it broke; and for good once it has ended without having been published", () => {
    for (const fate of FATES) for (const importing of [false, true]) for (const asked of [false, true]) {
      const { kid, registry, running, verdict } = building(fate), owner = { registration: kid, running }, superseded = () => isSuperseded(registry, owner, mine)
      running.publication = { state: "to come" }
      if (asked) ask(kid, { operation: "disable" })
      const { status } = kid
      if (importing && status.state === "starting" && status.phase === "building") become(unlocked, kid, { ...status, phase: "importing", origin: mine })
      const isDiscarded = importing ? fate === "host-closes" : verdict().kind === "discarded"
      expect([fate, importing, asked, superseded()]).toEqual([fate, importing, asked, isDiscarded])
      running.signal = { message: "no route" }
      expect(superseded()).toBe(isDiscarded)
      running.publication = { state: "done" }
      expect(superseded()).toBe(false)
    }
    const { kid, registry, running } = building("stays")
    running.publication = { state: "to come" }
    for (const status of [PUT.broken(), PUT.waiting(), PUT.queued()]) {
      become(unlocked, kid, status)
      expect(isSuperseded(registry, { registration: kid, running }, mine)).toBe(true)
    }
  })
  it("goes under the very drive of its removal", () => {
    const { going, verdict } = building("removed"), found = verdict()
    expect(found.kind === "discarded" && found.unwanted.under.kind === "removal" && found.unwanted.under.drive).toBe(going)
  })
  it("joins the stop of its parent or its provider while that can be undone, but not one that has lost another", () => {
    const { a, app, kid, verdict } = building("parent-stops"), status = the(stopOf(app))
    expect(verdict()).toEqual({ kind: "joins the stop", loss: { kind: "may return", of: app, status } })
    stopForGood(a, drive())
    expect(verdict()).toMatchObject({ kind: "discarded" })
    const other = building("stays"), parked = stop(other.a, elsewhere(), { phase: "parked" })
    expect(other.verdict()).toEqual({ kind: "joins the stop", loss: { kind: "may return", of: other.a, status: parked } })
    ask(kid, { operation: "disable" })
    expect(verdict()).toMatchObject({ kind: "discarded", unwanted: { system: false } })
  })
  it("a lost provider is named by its stop, and one at rest by nothing: then it follows what began the build", () => {
    const { a, verdict } = building("stays")
    stopForGood(a, { ...drive(), origin: theirs }, { seq: 9 })
    expect(verdict()).toEqual({ kind: "discarded", unwanted: { why: { trigger: "dependency-loss", causeSeq: 9 }, system: true, under: own(theirs) } })
    become(unlocked, a, { state: "waiting" })
    expect(driveOf(a)).toBeUndefined()
    expect(verdict()).toEqual({ kind: "discarded", unwanted: { why: { trigger: "system" }, system: true, under: own(mine) } })
  })
})

describe("BEH-BR-074, 106, 126: a cleanup that ran again", () => {
  const EXPECTED = {
    stays: ["rests", "leaks"], "host-closes": ["goes with the host", "leaks"], removed: ["rests, then goes", "leaks, then goes"], "parent-stops": ["rests", "leaks"], "parent-ends": ["rests, then goes", "leaks, then goes"]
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

describe("BEH-BR-047, 073, 074, 105, 125: a run that ended", () => {
  /** The same with an operation that waits for it. */
  const asked = (standing: Standing, fate: Fate["kind"], request: Request) => {
    const g = given(standing, fate)
    return { ...g, pending: ask(g.kid, request) }
  }
  const [disable, remove, restart] = [{ operation: "disable" }, { operation: "remove", onLeak: "keep" }, { operation: "restart" }] as const

  it("goes with a closing host, but for a leak; the report lists it only if it had been built", () => {
    for (const [standing, stopped] of [["closing", true], ["clearing", false]] as const) {
      const { kid, registry } = given(standing, "host-closes")
      expect(verdictOnEnd(registry, kid, clean).next).toEqual({ kind: "goes with the host", stopped })
      expect(verdictOnEnd(registry, kid, left).next).toEqual({ kind: "leaks", left })
    }
  })
  it("stays as what it left when nobody waited for it", () => {
    for (const standing of ["closing", "clearing"] as const) {
      const { kid, registry } = given(standing, "stays")
      for (const as of [clean, broke]) expect(verdictOnEnd(registry, kid, as).next).toEqual({ kind: "rests", as })
      expect(verdictOnEnd(registry, kid, left).next).toEqual({ kind: "leaks", left })
    }
  })
  it("a stop of the operation's own carries that out, unless it leaked", () => {
    for (const standing of ["clearing", "closing"] as const) {
      const { kid, pending, registry } = asked(standing, "stays", restart)
      if (kid.status.state === "stopping") become(unlocked, kid, { ...kid.status, system: false })
      for (const remains of [clean, broke]) expect(verdictOnEnd(registry, kid, remains).next).toEqual({ kind: "carries out", flight: pending, verdict: { kind: "starts" } })
      expect(verdictOnEnd(registry, kid, left).next).toEqual({ kind: "fails the operation", left, flight: pending })
      const forgetting = ask(kid, { operation: "remove", onLeak: "acknowledge" })
      expect(verdictOnEnd(registry, kid, left).next).toEqual({ kind: "leaks, then goes", left, flight: forgetting })
    }
  })
  it("after a stop of the host's own the operation meets what that left, a failure not included", () => {
    const waiting = { state: "waiting" }
    for (const [request, whenClean, whenLeaked] of [[restart, { kind: "nothing" }, { kind: "refused", pending: "cleanup-failure" }], [disable, { kind: "disables" }, { kind: "refused", pending: "cleanup-failure" }], [remove, { kind: "forgets" }, { kind: "forgets" }]] as const) {
      const { kid, pending, registry } = asked("closing", "stays", request)
      for (const remains of [clean, broke]) expect(verdictOnEnd(registry, kid, remains).next).toEqual({ kind: "meets", left: waiting, flight: pending, verdict: whenClean })
      expect(verdictOnEnd(registry, kid, left).next).toEqual({ kind: "meets", left, flight: pending, verdict: whenLeaked })
    }
    // Then the call meets a plugin that has leaked, and forgets it as any `remove` does.
    const { kid, pending, registry } = asked("closing", "stays", { operation: "remove", onLeak: "acknowledge" })
    expect(verdictOnEnd(registry, kid, left).next).toEqual({ kind: "meets", left, flight: pending, verdict: { kind: "forgets" } })
  })
  it("a plugin that the refusal list has stopped is met as one that is off", () => {
    const { kid, pending, registry } = asked("closing", "stays", restart), off = { state: "disabled", by: "refusal-list", reason: "bad" } as const
    expect(verdictOnEnd(registry, kid, off).next).toEqual({ kind: "meets", left: off, flight: pending, verdict: { kind: "refused", pending: "disabled" } })
  })
  it("goes when it has to, on record under the stop that is that of the removal", () => {
    for (const fate of ["removed", "parent-ends"] as const) {
      const { going, kid, registry } = given("closing", fate), then = (onRecord: boolean, own?: Flight) => ({ kind: "goes", onRecord, drive: going, flight: own })
      // `PUT` stops it under a drive of its own, with an origin that all share.
      expect(verdictOnEnd(registry, kid, clean).next).toEqual(then(true))
      stop(kid, { ...elsewhere(), origin: { ...origin } })
      expect(verdictOnEnd(registry, kid, clean).next).toEqual(then(false))
      for (const request of [remove, disable]) {
        const own = ask(kid, request, { ...drive(), origin: { ...origin } })
        expect(verdictOnEnd(registry, kid, clean).next).toEqual(then(request === remove, own))
        expect(verdictOnEnd(registry, kid, left).next).toEqual({ kind: "leaks, then goes", left, flight: own })
      }
      // No stop, so no record of one.
      become(unlocked, kid, PUT.clearing(given("active", "stays").kid))
      expect(verdictOnEnd(registry, kid, clean).next).toEqual(then(false))
    }
  })
  it("is on record as a stop with what it failed with, of which a close tells leaks alone", () => {
    for (const fate of FATES) for (const [remains, failure] of [[clean, undefined], [broke, fate === "host-closes" ? undefined : { message: "no route" }], [left, { message: "still stuck" }]] as const) {
      const { kid, registry } = given("closing", fate), { record } = verdictOnEnd(registry, kid, remains)
      expect(the(record).operation).toBe("system-stop")
      if (failure) expect(the(record).failure).toMatchObject(failure)
      else expect(the(record).failure).toBeUndefined()
    }
  })
  it("a build that ended is on record when it leaked, or failed with nobody to tell and nothing that wants it gone", () => {
    for (const fate of FATES) {
      const { kid, registry } = given("clearing", fate), on = (remains: typeof left | typeof broke) => ({ operation: "system-start", failure: remains.state === "failed" ? remains.failure : undefined })
      expect(verdictOnEnd(registry, kid, clean).record).toBeUndefined()
      expect(verdictOnEnd(registry, kid, left).record).toEqual(on(left))
      expect(verdictOnEnd(registry, kid, broke).record).toEqual(fate === "stays" || fate === "parent-stops" ? on(broke) : undefined)
      ask(kid, restart)
      expect(verdictOnEnd(registry, kid, left).record).toEqual(on(left))
      expect(verdictOnEnd(registry, kid, broke).record).toBeUndefined()
    }
  })
  it("ends under what it goes by now, or under the close", () => {
    for (const fate of FATES) {
      const { kid, registry } = given("closing", "stays"), own = { correlationId: "own", recordId: undefined }, closing = { correlationId: "close", recordId: undefined }
      stopForGood(kid, { ...drive(), origin: own }, { phase: "closing" })
      if (fate === "removed") the(kid.parent).bond = { state: "leaving", by: "unmount", drive: drive() }
      if (fate === "host-closes") registry.life = { state: "closing", origin: closing, limits: unlimited, wanted: new Set() }
      expect(verdictOnEnd(registry, kid, clean).origin).toBe(fate === "host-closes" ? closing : own)
    }
  })
})

describe("BEH-BR-105, 106: a close of the host", () => {
  const EXPECTED: Readonly<Record<Standing, AtClose["kind"]>> = {
    dormant: "forgets", waiting: "forgets", queued: "forgets", building: "lets end", clearing: "lets end", active: "stops", draining: "takes over", ending: "takes over", parked: "resumes", closing: "lets close",
    broken: "forgets", leaked: "keeps", cleaning: "lets end", disabled: "forgets", refused: "forgets"
  }
  for (const standing of Struct.keys(EXPECTED)) it(`${EXPECTED[standing]} a plugin that is ${standing}`, () => {
    const kind = EXPECTED[standing], { status } = given(standing, "stays").kid, brings = kind === "stops" || kind === "takes over" || kind === "resumes" || kind === "lets close"
    expect(verdictOnClose(status)).toEqual({ kind, ...(brings && { status }) })
  })
})

describe("BEH-BR-121: the removal of a child", () => {
  const EXPECTED: Readonly<Record<Standing, AtRemoval["kind"]>> = {
    dormant: "forgets", waiting: "forgets", queued: "forgets", building: "waits", clearing: "waits", active: "stops", draining: "waits", ending: "waits", parked: "waits", closing: "waits",
    broken: "forgets", leaked: "forgets", cleaning: "lets end", disabled: "forgets", refused: "forgets"
  }
  for (const standing of Struct.keys(EXPECTED)) it(`${EXPECTED[standing]} one that is ${standing}`, () => {
    const kind = EXPECTED[standing], { kid } = given(standing, "stays"), { status } = kid
    expect(verdictOnRemoval(status)).toEqual({ kind, ...(kind === "stops" && { status }), ...(kind === "waits" && { running: runOf(kid) }) })
    // Both ask whether it can go in one step.
    expect(isAtRest(status)).toBe(kind === "forgets")
  })
})

describe("BEH-BR-102: a configuration that fits", () => {
  const before = { host: "a", pool: 1, tries: 2 }
  /** `kid` runs with `before`, and can take two of the fields over while it does. */
  const running = () => {
    const { kid } = given("active", "stays")
    if (kid.status.state === "active") Effect.runSync(SubscriptionRef.set(kid.status.built.config, before))
    define(unlocked, kid, { ...kid.def, volatile: ["pool", "tries"] })
    kid.override = { raw: before }
    return kid
  }
  const verdict = (value: unknown, raw: unknown = value) => verdictOnConfig(running(), { override: { raw } }, value)

  it("is taken over while the plugin runs when every field that changes allows it", () => {
    expect(verdict({ ...before, pool: 5 })).toMatchObject({ kind: "updates", paths: ["pool"] })
    expect(verdict({ ...before, pool: 5, tries: 3 })).toMatchObject({ kind: "updates", paths: ["pool", "tries"] })
  })
  it("needs a fresh start for any other field, and for a difference that no field accounts for", () => {
    for (const value of [{ ...before, host: "b" }, { ...before, host: "b", pool: 5 }, { pool: 1, tries: 2 }, "text", undefined]) expect(verdict(value)).toEqual({ kind: "restarts" })
  })
  it("changes nothing only when it is also written the same: else a later start would read another one", () => {
    expect(verdict({ ...before })).toEqual({ kind: "changes nothing" })
    expect(verdict({ ...before }, { ...before, pool: "1" })).toEqual({ kind: "stores" })
    expect(verdictOnConfig(running(), { override: undefined }, before)).toEqual({ kind: "stores" })
  })
  it("needs a fresh start of whatever does not run", () => {
    for (const standing of Struct.keys(PUT)) if (standing !== "active") expect(verdictOnConfig(given(standing, "stays").kid, { override: { raw: before } }, before)).toEqual({ kind: "restarts" })
  })
})

describe("BEH-BR-091: a run that reports itself broken", () => {
  const EXPECTED: Readonly<Record<Standing, AfterSignal["kind"]>> = {
    dormant: "ignored", waiting: "ignored", queued: "ignored", building: "fails the build", clearing: "fails the build", active: "breaks down", draining: "is kept", ending: "is kept", parked: "is kept", closing: "is kept",
    broken: "ignored", leaked: "ignored", cleaning: "ignored", disabled: "ignored", refused: "ignored"
  }
  for (const standing of Struct.keys(EXPECTED)) it(`${EXPECTED[standing]} when the plugin is ${standing}, and never for another run, a second time or once it is gone`, () => {
    const { kid, registry } = given("active", "stays"), running = the(runOf(kid)), kind = () => verdictOnSignal(registry, { registration: kid, running }).kind
    const other = the(runOf(given("active", "stays").kid))
    become(unlocked, kid, PUT[standing](kid))
    expect(kind()).toBe(EXPECTED[standing])
    expect(verdictOnSignal(registry, { registration: kid, running: other }).kind).toBe("ignored")
    expect(verdictOnSignal(world().registry, { registration: kid, running }).kind).toBe("ignored")
    running.signal = { message: "no route" }
    expect(kind()).toBe("ignored")
  })
})
