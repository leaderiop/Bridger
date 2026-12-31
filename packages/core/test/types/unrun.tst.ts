// Work that nobody would run: an `Effect` inside another passes for one that gives nothing, wherever a type of the service is all that counts.
import { Context, Effect, Stream } from "effect"
import { expect, test } from "tstyche"
import { Contract, type ContributionRegistry, Event, type EventBus, type Extensible, Interception } from "../../src/index.js"

interface Shape { readonly send: (text: string) => Effect.Effect<void>; readonly all?: Stream.Stream<number>; readonly prepare?: Effect.Effect<Effect.Effect<void>> }
class Mail extends Context.Service<Mail, Shape>()("t/Mail@1") {}
const V1 = Contract.local(Mail, { version: "1.0.0", members: ["send", "all", "prepare"] }), Posting = Event.waterfall<number, void>("t/post")
declare const events: EventBus, mails: ContributionRegistry.ContractRegistry<Shape>, extensions: Extensible.Extensions<Shape>

test("an interception", () => {
  Interception.make({ key: Mail, wrap: (mail) => ({ ...mail, send: (text) => Effect.andThen(Effect.log(text), mail.send(text)) }) })
  // Its type says that somebody runs this one.
  Interception.mandatory({ id: "x", key: Mail, wrap: (mail, who) => ({ send: (text) => who.kind === "plugin" ? mail.send(text) : Effect.void, prepare: Effect.succeed(Effect.void) }) })
  // @ts-expect-error send succeeds with an Effect that nobody runs
  Interception.make({ key: Mail, wrap: (mail) => ({ ...mail, send: (text: string) => Effect.sync(() => mail.send(text)) }) })
  expect(Interception.mandatory).type.not.toBeCallableWith({ key: Mail, wrap: (mail: Shape) => ({ send: (text: string) => Effect.sync(() => mail.send(text)) }) })
})
test("one that is generic in the service", () => {
  const same = <I, S>(key: Context.Key<I, S>) => Interception.make({ key, wrap: (service) => service })
  same(Mail)
})
test("a listener around a waterfall, and what the waterfall runs", () => {
  events.around(Posting, (_, next) => Effect.andThen(Effect.log("posting"), next))
  Effect.log("post").pipe(events.waterfall(Posting, 1))
  // @ts-expect-error it succeeds with an Effect that nobody runs
  events.around(Posting, (_, next) => Effect.sync(() => next))
  // @ts-expect-error is not assignable
  Effect.sync(() => Effect.log("post")).pipe(events.waterfall(Posting, 1))
  // @ts-expect-error it succeeds with an Effect that nobody runs
  events.waterfall(Posting, 1)(Effect.sync(() => Effect.log("post")))
})
test("an implementation and an extension", () => {
  mails.add("smtp", { send: (text) => Effect.log(text) }, { implements: V1 })
  extensions.add("loud", { send: (next, text) => next(text.toUpperCase()) })
  // @ts-expect-error send succeeds with an Effect that nobody runs
  mails.add("smtp", { send: (text) => Effect.sync(() => Effect.log(text)) }, { implements: V1 })
  // @ts-expect-error send succeeds with an Effect that nobody runs
  extensions.add("loud", { send: (next, text) => Effect.sync(() => next(text)) })
})
