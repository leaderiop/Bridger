import { Context } from "effect"
import { expect, it } from "vitest"
import { servicesOf, type Get } from "../src/internal/servicesOf.js"

it("BEH-BR-082: each service comes under the name of its key, and is what the compiler says it is", () => {
  const One = Context.Service<"one", number>("one"), Two = Context.Service<"two", string>("two"), context = Context.make(One, 1).pipe(Context.add(Two, "2"))
  const get: Get = (key) => Context.getUnsafe(context, key)
  const { again, one, two } = servicesOf({ one: One, two: Two, again: One }, get)
  expect([one.toFixed(1), two.padStart(2, "0"), again + 1]).toEqual(["1.0", "02", 2])
  expect(servicesOf({}, get)).toEqual({})
})
