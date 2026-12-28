// The two tables of behaviour 08, checked cell by cell against their single source: no host, no clock and no fibers.
import { readFileSync } from "node:fs"
import { describe, expect, it } from "@effect/vitest"
import { Deferred } from "effect"
import { isLeaving, verdictAfter, verdictOn, verdictOnAbort, type Asked, type Verdict } from "../src/Legality.js"
import type { Flight, Registration, Status } from "../src/Registration.js"
import { checkInstall } from "../src/Resolver.js"
import { A, B, service } from "./support.js"
import { drive, everywhere, flight, stop, world } from "./world.js"

const ledger = readFileSync(new URL("../../../references/core/transitions.yaml", import.meta.url), "utf8")
const rows = (part: "rows" | "in-flight") => ledger.slice(ledger.indexOf(`\n${part}:\n`) + part.length + 3).split(/\n(?=\S)/)[0]!.trim().split("\n").map((line) => {
  const [, name, cells] = /^\s*([\w-]+): \{(.*)\}$/.exec(line)!
  return { name: name!, cells: cells!.split(", ").map((cell) => /^(\w+): (.+)$/.exec(cell)!.slice(1) as [string, string]) }
})

const failure = { phase: "cleanup", code: "CleanupFailed", message: "stuck", causes: [{ message: "stuck" }] } as const, STOPS = ["remove", "replace", "restart", "reconfigure", "disable"] as const
/** Puts an active plugin in each state that the host tells apart. */
const PUT = {
  waiting: () => ({ state: "waiting" }),
  queued: () => ({ state: "starting", phase: "queued", activation: 1 }),
  building: (r) => ({ state: "starting", phase: "building", activation: 1, running: runningOf(r), place: { state: "held" } }),
  clearing: (r) => ({ state: "starting", phase: "clearing", activation: 1, running: runningOf(r), drive: drive() }),
  active: ({ status }) => status,
  draining: (r) => stop(r, drive(), { system: true }),
  closing: (r) => stop(r, drive(), { system: true, phase: "closing" }),
  parked: (r) => stop(r, drive(), { system: true, phase: "parked" }),
  broken: () => ({ state: "failed", phase: "broken", failure: { phase: "build", code: "BuildFailed", message: "broken" } }),
  leaked: () => ({ state: "failed", phase: "leaked", failure, leaks: [{ message: "stuck" }] }),
  cleaning: () => ({ state: "failed", phase: "cleaning", failure, over: Deferred.makeUnsafe() }),
  disabled: () => ({ state: "disabled" })
} satisfies Record<string, (r: Registration) => Status>
type Standing = keyof typeof PUT
const runningOf = ({ status }: Registration) => { if (status.state !== "active") throw new Error("it does not run"); return status.running }
/** The plugin `a`, and an operation in flight on it, which for a `reconfigure` brings `value`. */
const given = (standing: Standing, inFlight?: Flight["operation"], value?: unknown) => {
  const { add, registry } = world(), r = add("a", A)
  r.status = PUT[standing](r)
  if (inFlight) r.pending = { ...flight(r, inFlight, drive()), ...(inFlight === "reconfigure" && { config: { override: { raw: value } } }) }
  return { registry, r }
}

/** What the ledger calls "proceed", said more closely. */
const FOLLOWS: Readonly<Record<string, Readonly<Record<string, Verdict["kind"]>>>> = {
  waiting: { remove: "forgets", replace: "replaces", reconfigure: "stores", disable: "disables" },
  starting: { remove: "awaits build", replace: "awaits build", restart: "awaits build", reconfigure: "awaits build", disable: "awaits build" },
  active: { remove: "stops", replace: "stops", restart: "stops", reconfigure: "stops", disable: "stops" },
  failed: { remove: "forgets", replace: "replaces", restart: "starts", reconfigure: "starts", disable: "disables", retry: "starts" },
  "failed-cleanup": { remove: "forgets", retryCleanup: "cleans" },
  disabled: { remove: "forgets", replace: "replaces", reconfigure: "stores", enable: "enables" }
}
/** An outcome in the words of the ledger, but for what `FOLLOWS` and "waits" say more closely. */
const outcomeOf = ({ r, registry }: ReturnType<typeof given>, asked: string, value?: unknown): string => {
  if (asked === "install") return checkInstall(registry, { realm: everywhere }, service("a", A, []), false)?._tag === "DuplicatePlugin" ? "duplicate-plugin" : "proceed"
  if (asked === "abort") {
    const verdict = verdictOnAbort(registry, r)
    return verdict.kind === "refused" ? `conflict:${verdict.pending}` : "abort"
  }
  const verdict = verdictOn(registry, r, asked as Asked, asked === "reconfigure" ? { override: { raw: value } } : undefined)
  switch (verdict.kind) {
    case "refused": return `conflict:${verdict.pending}`
    case "nothing": return "noop"
    case "joins": return "join"
    case "overtakes": return "supersede"
    case "resumes": return verdict.met ? { joins: "join", overtakes: "supersede" }[verdict.met.kind] : "resumes"
    case "going": case "waits": case "stops": case "awaits build": case "cleans": case "forgets": case "disables": case "enables": case "replaces": case "starts": case "stores": return verdict.kind
  }
}

describe("BEH-BR-071", () => {
  const STANDINGS: Readonly<Record<string, ReadonlyArray<Standing>>> = {
    waiting: ["waiting", "queued"], starting: ["building", "clearing"], active: ["active"], failed: ["broken"], "failed-cleanup": ["leaked"], disabled: ["disabled"], stopping: ["draining", "closing"]
  }
  /** Remove this once the ledger's row says it: a stop of the host's own is not redirected but waited for (BEH-BR-073), and is nobody's to take back. */
  const STOPPING = (asked: string, expected: string) => asked === "install" ? expected : asked === "abort" ? "conflict:dependency-loss" : "waits"
  // `dormant` does not exist yet. Of `unknown` only `install` is asked here: for the others there is no plugin to ask about, and operations.test.ts sees the host refuse them.
  for (const { cells, name } of rows("rows")) if (name !== "unknown" && name !== "dormant") for (const [asked, expected] of cells) for (const standing of STANDINGS[name]!)
    it(`${asked} of a plugin that is ${standing}`, () => {
      expect(outcomeOf(given(standing), asked)).toBe(name === "stopping" ? STOPPING(asked, expected) : expected === "proceed" ? FOLLOWS[name]![asked] : expected)
    })
  it("install of a plugin that is unknown", () => {
    expect(rows("rows").find(({ name }) => name === "unknown")!.cells).toContainEqual(["install", "proceed"])
    expect(checkInstall(world().registry, { realm: everywhere }, service("a", A, []), false)).toBeUndefined()
  })
})

describe("BEH-BR-072, 074", () => {
  for (const { cells, name } of rows("in-flight")) for (const [asked, expected] of cells) for (const standing of ["building", "clearing", "draining", "closing", "parked"] as const) for (const value of ["same", "other"])
    it(`${asked} while ${name} is in flight on a plugin that is ${standing}, ${value} value`, () => {
      const abort = standing === "parked" ? "abort" : `conflict:${name}`, equal = value === "same" ? "join" : "supersede"
      expect(outcomeOf(given(standing, name as Flight["operation"], "same"), asked, value)).toBe(expected === "abort-if-parked" ? abort : expected === "join-if-equal" ? equal : expected)
    })
})

it("BEH-BR-073, 074: a parked stop of the host is taken up by an operation that stops, and refuses the others", () => {
  for (const asked of STOPS) expect(outcomeOf(given("parked"), asked)).toBe("resumes")
  for (const asked of ["enable", "retry", "retryCleanup", "abort"]) expect(outcomeOf(given("parked"), asked)).toBe("conflict:dependency-loss")
})

it("BEH-BR-073, 074: a cleanup that runs again is waited for, and has nothing to take back", () => {
  for (const asked of [...STOPS, "enable", "retry", "retryCleanup"]) expect(outcomeOf(given("cleaning"), asked)).toBe("waits")
  expect(outcomeOf(given("cleaning"), "abort")).toBe("conflict:not-parked")
})

it("BEH-BR-072: a stop that is joined goes on for the operation that it had, one that is overtaken for the new one", () => {
  const { r, registry } = given("parked", "restart")
  expect(verdictOn(registry, r, "reconfigure", { override: undefined })).toMatchObject({ kind: "resumes", operation: "restart" })
  expect(verdictOn(registry, r, "disable")).toMatchObject({ kind: "resumes", operation: "disable" })
})

it("BEH-BR-125: of a child that goes with its parent, only a removal takes up the parked stop", () => {
  const { add, registry } = world(), parent = add("p", A), child = add("p/c", B, [], { parent })
  stop(parent, drive())
  stop(child, drive(), { phase: "parked", system: true })
  child.pending = flight(child, "restart", drive())
  for (const asked of [...STOPS, "enable", "retry", "retryCleanup"] as const) expect(verdictOn(registry, child, asked).kind).toBe(asked === "remove" ? "resumes" : "going")
  expect(verdictOnAbort(registry, child)).toEqual({ kind: "refused", pending: "remove" })
  expect(isLeaving(registry, child)).toBe(true)
})

it("BEH-BR-074: abort names the provider that stops before the child that is gone, and else says who comes back", () => {
  const { add, registry } = world(), a = add("a", A), b = add("b", B, [A])
  stop(b, drive(), { phase: "parked", childGone: true })
  b.pending = flight(b, "restart", drive())
  const provider = a.status
  stop(a, drive())
  expect(verdictOnAbort(registry, b)).toEqual({ kind: "refused", pending: "provider-stopping" })
  a.status = provider
  expect(verdictOnAbort(registry, b)).toEqual({ kind: "refused", pending: "child-removed" })
  const parked = stop(b, drive(), { phase: "parked" })
  expect(verdictOnAbort(registry, b)).toEqual({ kind: "returns", back: new Map([[b, parked]]) })
})

it("BEH-BR-077, 154: only a removal in flight makes a plugin one that is leaving", () => {
  for (const operation of STOPS) expect([operation, isLeaving(...asArgs(given("draining", operation)))]).toEqual([operation, operation === "remove"])
  for (const standing of Object.keys(PUT) as ReadonlyArray<Standing>) expect([standing, isLeaving(...asArgs(given(standing)))]).toEqual([standing, false])
})
const asArgs = ({ r, registry }: ReturnType<typeof given>) => [registry, r] as const

it("BEH-BR-073, 074: once all it waited for is over, the operation meets what is left", () => {
  const after = (standing: Standing) => STOPS.map((operation) => verdictAfter({ operation }, given(standing).r.status).kind)
  const fresh = ["forgets", "replaces", "starts", "starts", "disables"]
  for (const own of ["clearing", "building", "closing"] as const) expect(after(own)).toEqual(fresh)
  expect(after("waiting")).toEqual(["forgets", "replaces", "nothing", "stores", "disables"])
  expect(after("leaked")).toEqual(["forgets", "refused", "refused", "refused", "refused"])
  // A `reconfigure` joined it: its value must not be lost where nothing is to be started.
  expect(verdictAfter({ operation: "restart", config: { override: { raw: "x" } } }, { state: "waiting" })).toEqual({ kind: "stores" })
})
