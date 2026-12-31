// What can be extended of a service, and with what (references/core BEH-BR-168).
import { Context, Effect, Schema, type Scope, Stream } from "effect"
import { expect, test } from "tstyche"
import { Contract, type DuplicateContribution, Extensible, type IncompatibleContract } from "../../src/index.js"

interface Shape {
  readonly post: (cents: number, note?: string) => Effect.Effect<string, "refused">
  readonly all: () => Stream.Stream<number>
  readonly count: Effect.Effect<number>
  readonly currency: () => string
  readonly name: string
}
class Books extends Context.Service<Books, Shape>()("app/Books") {}

declare const shape: Shape, registry: Extensible.ContractExtensions<Shape>
const plain = () => Extensible.make(Books, () => shape)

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
test("with a contract, whoever extends the service says for which", () => {
  const books = Contract.local(Books, { version: "1.0.0", members: ["post", "all", "count", "currency", "name"], streams: ["all"] })
  expect<Effect.Success<ReturnType<typeof make>>["registry"]>().type.toBe<Extensible.ContractExtensions<Shape>>()
  const make = () => Extensible.make(books, () => shape)
  expect(registry.add).type.toBeCallableWith("x", {}, { extends: books, priority: 1 })
  expect(registry.add).type.not.toBeCallableWith("x", {})
  expect(registry.add).type.not.toBeCallableWith("x", {}, { priority: 1 })
  expect(registry.add("x", {}, { extends: books })).type.toBe<Effect.Effect<void, DuplicateContribution | IncompatibleContract, Scope.Scope>>()
})
test("also when the contract knows its methods by name", () => {
  class Rate extends Context.Service<Rate, { readonly of: (country: string) => Effect.Effect<number> }>()("app/Rate@1") {}
  const rates = Contract.make(Rate, { version: "1.0.0", methods: { of: Contract.method({ payload: Schema.String, success: Schema.Number }) } })
  const make = () => Extensible.make(rates, () => ({ of: () => Effect.succeed(20) }))
  expect<Effect.Success<ReturnType<typeof make>>["registry"]>().type.toBe<Extensible.ContractExtensions<Context.Service.Shape<typeof Rate>>>()
})
test("with a plain key, nobody can", () => {
  expect<Effect.Success<ReturnType<typeof plain>>["registry"]>().type.toBe<Extensible.Extensions<Shape>>()
})
