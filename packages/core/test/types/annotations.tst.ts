// What the compiler must allow and refuse of annotations.
import { Effect, Option, Schema } from "effect"
import { expect, test } from "tstyche"
import { Annotation, Annotations, type AnnotationKey } from "../../src/index.js"

declare const ticket: AnnotationKey<string>

test("a value has the type of its key, which the value cannot widen", () => {
  expect(Annotations.add).type.toBeCallableWith(Annotations.empty, ticket, "T-1")
  expect(Annotations.add).type.not.toBeCallableWith(Annotations.empty, ticket, 1)
  expect(Annotation.add).type.toBeCallableWith(ticket, "T-1")
  expect(Annotation.add).type.not.toBeCallableWith(ticket, 1)
  expect(Annotation.replace).type.not.toBeCallableWith(ticket, Option.some(1))
  expect(Annotations.empty.get(ticket)).type.toBe<Option.Option<string>>()
  expect(Annotation.key<string>).type.not.toBeCallableWith("a/b", { schema: Schema.Number, combine: (a: string) => a, monotonic: false, flows: [] })
  expect(Annotations.decode).type.toBeCallableWith([], [ticket, Annotation.Taint, Annotation.Deadline])
})
test("labels change nothing about the effect that carries them", () => {
  expect(Annotation.add(ticket, "T-1")(Effect.fail("no"))).type.toBe<Effect.Effect<never, string>>()
})
