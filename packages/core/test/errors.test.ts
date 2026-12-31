// Every error says what it is about (ADR-BR-008), so that a log, a test and a record tell more than its tag.
import { expect, it } from "@effect/vitest"
import { Arbitrary, Effect, Predicate, Schema } from "effect"
import * as Core from "../src/index.js"
import { id } from "./support.js"

interface Told extends Error { readonly _tag: string }
type Class = Schema.Codec<Told, unknown> & { readonly fields: Schema.Struct.Fields }
const isClass = (x: unknown): x is Class => Predicate.isFunction(x) && x.prototype instanceof Error
const classes = Object.values<unknown>(Core).filter(isClass)

/** What the fields hold for a program alone, or a whole snapshot, of which the message tells a part. "default" goes without saying. */
const LEFT_OUT = ["_tag", "by", "causes", "code", "expectedActive", "is", "kind", "phase", "snapshot", "state", "unchanged", "waited"]
/** The names and texts in the fields, at any depth. An error inside with a `message` of its own stands for itself, as below. */
const namesIn = (x: unknown): ReadonlyArray<string> =>
  x instanceof Error && isClass(x.constructor) && "message" in x.constructor.fields ? [x.message] : Predicate.isObjectOrArray(x) ? Object.entries(x).flatMap(([name, value]) => LEFT_OUT.includes(name) || (name === "realm" && value === "default") ? [] : typeof value === "string" ? [value] : namesIn(value)) : []

it.effect("ADR-BR-008: every public error names in its message what its fields name", () => Effect.gen(function* () {
  expect(classes.length).toBeGreaterThan(30)
  // A `message` among the fields is a text of whoever makes the error. Any other comes from the class.
  for (const of of classes.filter(({ fields }) => !("message" in fields))) for (const error of yield* Arbitrary.sampleEffect(Arbitrary.schema(of), { count: 50 })) {
    expect(error.message, error._tag).not.toBe("")
    for (const name of namesIn(error)) expect(error.message, error._tag).toContain(name)
  }
}))

it("ADR-BR-008: a message counts, puts in order and leaves out what goes without saying", () => {
  const a = id("a"), b = { id: "b", realm: "acme" }
  expect([
    new Core.DrainTimeout({ ...a, leases: 1, holders: [], stop: { state: "undone" } }), new Core.DrainTimeout({ ...b, leases: 2, holders: [{ of: { kind: "listener", id: "e" }, leases: 1 }, { of: { kind: "service", id: "s" }, by: a, leases: 1 }], target: a, stop: { state: "parked", because: "asked" } }), new Core.DrainTimeout({ ...a, leases: 0, holders: [], stop: { state: "undone" } }),
    new Core.DependencyCycle({ path: [a, b] }), new Core.DuplicateProvider({ serviceId: "test/A", provider: "base" }),
    new Core.LeaseTimeout({ timeout: 5 }), new Core.DuplicateProvider({ serviceId: "test/B", provider: b })
  ].map(({ message }) => message)).toEqual([
    "plugin a still had 1 lease when the time was up: plugin a goes on as before", "plugin b of realm acme still had 2 leases (its listener to e, which still runs; plugin a, which uses s) when the time was up: plugin a is parked (asked)", "plugin a was still starting or stopping when the time was up: plugin a goes on as before",
    "these need each other: plugin a -> plugin b of realm acme -> plugin a", "test/A is already provided by the base of the host",
    "the callback was interrupted after 5 ms", "test/B is already provided by plugin b of realm acme: remove that first, or name the one that you want in a list for `reconcile`, which exchanges them"
  ])
})
