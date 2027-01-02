// The two tables of behaviour 08, checked cell by cell against their single source: no host, no clock and no fibers.
import { readFileSync } from "node:fs"
import { describe, expect, it } from "@effect/vitest"
import { Schema, Struct } from "effect"
import { isLeaving, letsStart, verdictAfter, verdictOn, verdictOnAbort, type Asked, type Verdict } from "../src/Legality.js"
import { become, OFF, type Request } from "../src/Registration.js"
import { checkInstall } from "../src/Resolver.js"
import { A, B, service, the } from "./support.js"
import { ask, elsewhere, everywhere, PUT, stop, unlocked, world, type Standing } from "./world.js"

const ledger = readFileSync(new URL("../../../references/core/transitions.yaml", import.meta.url), "utf8")
const rows = (part: "rows" | "in-flight") => the(ledger.slice(ledger.indexOf(`\n${part}:\n`) + part.length + 3).split(/\n(?=\S)/)[0]).trim().split("\n").map((line) => {
  const [, name, cells] = the(/^\s*([\w-]+): \{(.*)\}$/.exec(line))
  return { name: the(name), cells: the(cells).split(", ").map((cell): readonly [string, string] => {
    const [, asked, expected] = the(/^(\w+): (.+)$/.exec(cell))
    return [the(asked), the(expected)]
  }) }
})

const STOPS = ["remove", "replace", "restart", "reconfigure", "disable"] as const
const next = service("a", A, [])
/** The operation of that name; a `reconfigure` brings `value`. */
const requestOf = (operation: Request["operation"], value?: unknown): Request => {
  switch (operation) {
    case "remove": return { operation, onLeak: "keep" }
    case "disable": case "restart": return { operation }
    case "reconfigure": return { operation, config: { override: { raw: value } } }
    case "replace": return { operation, def: next, config: { override: undefined } }
  }
}
/** The plugin `a`, and an operation in flight on it. */
const given = (standing: Standing, inFlight?: Request["operation"], value?: unknown) => {
  const { add, registry } = world(), r = add("a", A)
  become(unlocked, r, PUT[standing](r))
  if (inFlight) ask(r, requestOf(inFlight, value))
  return { registry, r }
}

/** What the ledger calls "proceed", said more closely. */
const FOLLOWS: Readonly<Record<string, Readonly<Record<string, Verdict["kind"]>>>> = {
  dormant: { remove: "forgets", replace: "replaces", reconfigure: "stores", disable: "disables" },
  waiting: { remove: "forgets", replace: "replaces", reconfigure: "stores", disable: "disables" },
  starting: { remove: "awaits build", replace: "awaits build", restart: "awaits build", reconfigure: "awaits build", disable: "awaits build" },
  active: { remove: "stops", replace: "stops", restart: "stops", reconfigure: "stops", disable: "stops" },
  failed: { remove: "forgets", replace: "replaces", restart: "starts", reconfigure: "starts", disable: "disables", retry: "starts" },
  "failed-cleanup": { remove: "forgets", retryCleanup: "cleans" },
  disabled: { remove: "forgets", replace: "replaces", reconfigure: "stores", enable: "enables" }
}
const isStopName = Schema.is(Schema.Literals(STOPS)), STARTS = ["enable", "retry", "retryCleanup"] as const, isStartName = Schema.is(Schema.Literals(STARTS))
const askedOf = (name: string, value?: unknown): Asked => {
  if (isStopName(name)) return requestOf(name, value)
  if (isStartName(name)) return { operation: name }
  throw new Error(`the ledger names an operation that does not exist: ${name}`)
}
/** An outcome in the words of the ledger, but for what `FOLLOWS` says more closely. */
const outcomeOf = ({ r, registry }: ReturnType<typeof given>, asked: string, value?: unknown): string => {
  if (asked === "install") return checkInstall(registry, { realm: everywhere }, service("a", A, []), false)?._tag === "DuplicatePlugin" ? "duplicate-plugin" : "proceed"
  if (asked === "abort") {
    const verdict = verdictOnAbort(registry, r)
    return verdict.kind === "refused" ? `conflict:${verdict.pending}` : "abort"
  }
  const verdict = verdictOn(registry, r, askedOf(asked, value))
  switch (verdict.kind) {
    case "refused": return `conflict:${verdict.pending}`
    case "nothing": return "noop"
    case "joins": return "join"
    case "overtakes": return "supersede"
    case "resumes": return verdict.met ? { joins: "join", overtakes: "supersede" }[verdict.met.kind] : "resumes"
    case "waits": return "wait"
    case "going": case "stops": case "awaits build": case "cleans": case "forgets": case "disables": case "enables": case "replaces": case "starts": case "stores": return verdict.kind
  }
}

describe("BEH-BR-071", () => {
  const STANDINGS: Readonly<Record<string, ReadonlyArray<Standing>>> = {
    dormant: ["dormant"], waiting: ["waiting", "queued"], starting: ["building", "clearing"], active: ["active"], failed: ["broken"], "failed-cleanup": ["leaked"], disabled: ["disabled"], stopping: ["draining", "closing"]
  }
  // Of `unknown` only `install` is asked here: for the others there is no plugin to ask about, and operations.test.ts sees the host refuse them.
  for (const { cells, name } of rows("rows")) if (name !== "unknown") for (const [asked, expected] of cells) for (const standing of the(STANDINGS[name]))
    it(`${asked} of a plugin that is ${standing}`, () => {
      expect(outcomeOf(given(standing), asked)).toBe(expected === "proceed" ? the(FOLLOWS[name])[asked] : expected)
    })
  it("install of a plugin that is unknown", () => {
    expect(the(rows("rows").find(({ name }) => name === "unknown")).cells).toContainEqual(["install", "proceed"])
    expect(checkInstall(world().registry, { realm: everywhere }, service("a", A, []), false)).toBeUndefined()
  })
})

describe("BEH-BR-072, 074", () => {
  for (const { cells, name } of rows("in-flight")) for (const [asked, expected] of cells) for (const standing of ["building", "clearing", "draining", "closing", "parked"] as const) for (const value of ["same", "other"])
    it(`${asked} while ${name} is in flight on a plugin that is ${standing}, ${value} value`, () => {
      const abort = standing === "parked" ? "abort" : `conflict:${name}`, equal = value === "same" ? "join" : "supersede"
      expect(outcomeOf(given(standing, the(STOPS.find((x) => x === name)), "same"), asked, value)).toBe(expected === "abort-if-parked" ? abort : expected === "join-if-equal" ? equal : expected)
    })
})

it("BEH-BR-073, 074: a parked stop of the host is taken up by an operation that stops, and refuses the others", () => {
  for (const asked of STOPS) expect(outcomeOf(given("parked"), asked)).toBe("resumes")
  for (const asked of [...STARTS, "abort"]) expect(outcomeOf(given("parked"), asked)).toBe("conflict:dependency-loss")
})

it("BEH-BR-073, 074: a cleanup that runs again is waited for, and has nothing to take back", () => {
  for (const asked of [...STOPS, ...STARTS]) expect(outcomeOf(given("cleaning"), asked)).toBe("wait")
  expect(outcomeOf(given("cleaning"), "abort")).toBe("conflict:not-parked")
})

it("BEH-BR-072: a stop that is joined goes on for the operation that it had, one that is overtaken for the new one", () => {
  const { r, registry } = given("parked", "restart")
  expect(verdictOn(registry, r, { operation: "reconfigure", config: { override: undefined } })).toMatchObject({ kind: "resumes", request: { operation: "restart", config: { override: undefined } } })
  expect(verdictOn(registry, r, { operation: "disable" })).toMatchObject({ kind: "resumes", request: { operation: "disable" } })
})

it("BEH-BR-125: of a child that goes with its parent, only a removal takes up the parked stop", () => {
  const { add, registry } = world(), parent = add("p", A), child = add("p/c", B, [], { parent })
  stop(parent, elsewhere())
  stop(child, elsewhere(), { phase: "parked", system: true })
  ask(child, { operation: "restart" })
  for (const asked of [...STOPS, ...STARTS]) expect(verdictOn(registry, child, askedOf(asked)).kind).toBe(asked === "remove" ? "resumes" : "going")
  expect(verdictOnAbort(registry, child)).toEqual({ kind: "refused", pending: "remove" })
  expect(isLeaving(registry, child)).toBe(true)
  // At rest it stays as long as the stop of its parent can be undone, and cannot start.
  become(unlocked, child, OFF)
  for (const asked of [...STOPS, ...STARTS]) expect(verdictOn(registry, child, askedOf(asked)).kind).toBe(asked === "remove" ? "forgets" : "going")
})

it("BEH-BR-074: abort names the provider that stops, and else says who comes back", () => {
  const { add, registry } = world(), a = add("a", A), b = add("b", B, [A])
  stop(b, elsewhere(), { phase: "parked" })
  const own = ask(b, { operation: "restart" })
  const provider = a.status
  stop(a, elsewhere())
  expect(verdictOnAbort(registry, b)).toEqual({ kind: "refused", pending: "provider-stopping" })
  become(unlocked, a, provider)
  const parked = stop(b, own, { phase: "parked" })
  expect(verdictOnAbort(registry, b)).toEqual({ kind: "returns", back: new Map([[b, parked]]) })
})

it("BEH-BR-071: a plugin that the refusal list keeps off may be turned off by a call; all else is as for one that a call turned off", () => {
  const all = [...STOPS, ...STARTS], cells = (standing: Standing) => Object.fromEntries(all.map((asked) => [asked, outcomeOf(given(standing), asked)]))
  expect(cells("refused")).toEqual({ ...cells("disabled"), disable: "disables" })
})

it("BEH-BR-267: a call lets something start unless it is refused, joins another one or changes nothing", () => {
  const starting = (standing: Standing, inFlight?: Request["operation"]) => [...STOPS, ...STARTS].filter((name) => {
    const { r, registry } = given(standing, inFlight, "same"), asked = askedOf(name, "same")
    return letsStart(r, asked, verdictOn(registry, r, asked))
  })
  const stops = ["replace", "restart", "reconfigure"]
  const EXPECTED: Readonly<Record<Standing, ReadonlyArray<string>>> = {
    dormant: ["replace"], waiting: ["replace"], queued: ["replace"], building: stops, clearing: stops, active: stops, broken: [...stops, "retry"], leaked: [], disabled: ["enable"], refused: ["replace", "enable"],
    // What waits for a stop of the host's own meets what that leaves; after a cleanup the plugin stays off.
    draining: [...stops, "enable", "retry"], ending: [...stops, "enable", "retry"], closing: [...stops, "enable", "retry"], parked: stops, cleaning: []
  }
  for (const standing of Struct.keys(EXPECTED)) expect([standing, starting(standing)]).toEqual([standing, EXPECTED[standing]])
  for (const standing of ["building", "draining", "parked"] as const) {
    expect(starting(standing, "restart")).toEqual(["replace"])
    for (const last of ["disable", "remove"] as const) expect(starting(standing, last)).toEqual([])
  }
})

it("BEH-BR-077, 154: only a removal in flight makes a plugin one that is leaving", () => {
  for (const operation of STOPS) expect([operation, isLeaving(...asArgs(given("draining", operation)))]).toEqual([operation, operation === "remove"])
  for (const standing of Struct.keys(PUT)) expect([standing, isLeaving(...asArgs(given(standing)))]).toEqual([standing, false])
})
const asArgs = ({ r, registry }: ReturnType<typeof given>) => [registry, r] as const

it("BEH-BR-073, 074: once all it waited for is over, the operation meets what is left", () => {
  const after = (standing: Standing) => STOPS.map((operation) => verdictAfter(requestOf(operation), given(standing).r.status).kind)
  const fresh = ["forgets", "replaces", "starts", "starts", "disables"]
  for (const own of ["clearing", "building", "closing"] as const) expect(after(own)).toEqual(fresh)
  expect(after("waiting")).toEqual(["forgets", "replaces", "nothing", "stores", "disables"])
  expect(after("leaked")).toEqual(["forgets", "refused", "refused", "refused", "refused"])
  // A `reconfigure` joined it: its value must not be lost where nothing is to be started.
  expect(verdictAfter({ operation: "restart", config: { override: { raw: "x" } } }, { state: "waiting" })).toEqual({ kind: "stores", config: { override: { raw: "x" } } })
})
