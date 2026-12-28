import * as Everything from "effect"
import { expect, it } from "vitest"
import { closedContext } from "../src/internal/closedContext.js"

const { Context } = Everything
/** Set around one attempt of a schedule or a plan of the caller's: they say nothing about the plugin. */
const LEFT_OUT = ["effect/ExecutionPlan/CurrentMetadata", "effect/Schedule/CurrentMetadata"]

it("BEH-BR-036: every Reference that `effect` exports survives in a closed context, or is left out on purpose", () => {
  const ids = Object.values(Everything).flatMap((module) => Object.values(module as object) as ReadonlyArray<unknown>).flatMap((x) => Context.isKey(x) && Context.isReference(x) ? [x.key] : [])
  const kept = closedContext(Context.makeUnsafe(new Map(ids.map((id) => [id, 0]))))
  expect(ids.length).toBeGreaterThan(20)
  expect(ids.filter((id) => !kept.mapUnsafe.has(id)).sort()).toEqual(LEFT_OUT)
})
it("BEH-BR-036: what other modules keep in a Reference is an ability, which a plugin has to require", () => {
  const ids = ["effect/http/FetchHttpClient/Fetch", "effect/crypto/WebCrypto"]
  expect(closedContext(Context.makeUnsafe(new Map(ids.map((id) => [id, 0])))).mapUnsafe.size).toBe(0)
})
