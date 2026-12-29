// What can be extended of a service, and with what (references/core BEH-BR-168).
import { Context, Effect, Stream } from "effect"
import { expect, test } from "tstyche"
import { Extensible } from "../../src/index.js"

interface Shape {
  readonly post: (cents: number, note?: string) => Effect.Effect<string, "refused">
  readonly all: () => Stream.Stream<number>
  readonly count: Effect.Effect<number>
  readonly currency: () => string
  readonly name: string
}
class Books extends Context.Service<Books, Shape>()("app/Books") {}

test("the members that do work can be extended, and no others", () => {
  expect<keyof Extensible.Extension<Shape>>().type.toBe<"post" | "all" | "count">()
})
test("an extension gets the member and its arguments, and answers as the member does", () => {
  expect<NonNullable<Extensible.Extension<Shape>["post"]>>().type.toBe<(next: Shape["post"], cents: number, note?: string) => Effect.Effect<string, "refused">>()
  expect<{ readonly post: () => Effect.Effect<string, "refused"> }>().type.toBeAssignableTo<Extensible.Extension<Shape>>()
  expect<{ readonly post: () => Effect.Effect<string, "other"> }>().type.not.toBeAssignableTo<Extensible.Extension<Shape>>()
  expect<{ readonly post: () => Effect.Effect<number> }>().type.not.toBeAssignableTo<Extensible.Extension<Shape>>()
  expect<{ readonly count: (next: Effect.Effect<number>) => Effect.Effect<number> }>().type.toBeAssignableTo<Extensible.Extension<Shape>>()
})
test("the service has to be that of the key", () => {
  expect(Extensible.make).type.not.toBeCallableWith(Books, { name: "x" })
})
