// Work that nobody would run: an `Effect` inside another passes for one that gives nothing, wherever a type of the service is all that counts.
import { Context, Effect, Stream } from "effect"
import { expect, test } from "tstyche"
import { Contract, type ContributionRegistry, Event, type EventBus, type Extensible, Interception, Plugin } from "../../src/index.js"

interface Shape { readonly send: (text: string) => Effect.Effect<void>; readonly all?: Stream.Stream<number>; readonly prepare?: Effect.Effect<Effect.Effect<void>> }
class Mail extends Context.Service<Mail, Shape>()("t/Mail@1") {}
const V1 = Contract.local(Mail, { version: "1.0.0", members: ["send", "all", "prepare"] }), Posting = Event.waterfall<number, void>("t/post")
declare const events: EventBus, mails: ContributionRegistry.ContractRegistry<Shape>, extensions: Extensible.Extensions<Shape>

test("an interception", () => {
  Interception.make({ key: Mail, wrap: (mail) => ({ ...mail, send: (text) => Effect.andThen(Effect.log(text), mail.send(text)) }) })
  // Its type says that somebody runs this one.
  Interception.mandatory({ id: "x", key: Mail, wrap: (mail, who) => ({ send: (text) => who.kind === "plugin" ? mail.send(text) : Effect.void, prepare: Effect.succeed(Effect.void) }) })
  // @ts-expect-error send succeeds with an Effect, a Stream or a Promise that nobody waits for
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
  // @ts-expect-error it succeeds with an Effect, a Stream or a Promise that nobody waits for
  events.around(Posting, (_, next) => Effect.sync(() => next))
  // @ts-expect-error is not assignable
  Effect.sync(() => Effect.log("post")).pipe(events.waterfall(Posting, 1))
  // @ts-expect-error it succeeds with an Effect, a Stream or a Promise that nobody waits for
  events.waterfall(Posting, 1)(Effect.sync(() => Effect.log("post")))
})
declare const ready: boolean, later: () => Promise<void>, runtime: Plugin.RuntimeShape
test("work that is only sometimes there, a list of it, a stream and a Promise", () => {
  // @ts-expect-error send succeeds with an Effect, a Stream or a Promise that nobody waits for
  Interception.make({ key: Mail, wrap: (mail) => ({ ...mail, send: (text: string) => Effect.sync(() => ready ? mail.send(text) : undefined) }) })
  // @ts-expect-error it succeeds with an Effect, a Stream or a Promise that nobody waits for
  events.around(Posting, (_, next) => Effect.sync(() => ready ? next : undefined))
  // @ts-expect-error it succeeds with an Effect, a Stream or a Promise that nobody waits for
  runtime.background("poll", Effect.sync(() => later()), { onFailure: "ignore" })
  // @ts-expect-error it succeeds with an Effect, a Stream or a Promise that nobody waits for
  runtime.background("poll", Effect.sync(() => ready ? Effect.log("up") : undefined), { onFailure: "ignore" })
  // @ts-expect-error it succeeds with an Effect, a Stream or a Promise that nobody waits for
  runtime.background("poll", Effect.sync(() => [Effect.log("a"), Effect.log("b")]), { onFailure: "ignore" })
  // @ts-expect-error it succeeds with an Effect, a Stream or a Promise that nobody waits for
  runtime.background("poll", Effect.sync(() => Stream.make(1)), { onFailure: "ignore" })
  runtime.background("poll", Effect.promise(later), { onFailure: "ignore" })
  runtime.background("poll", Effect.sync(() => [1, 2]), { onFailure: "ignore" })
  runtime.background("poll", Effect.exit(Effect.log("up")), { onFailure: "ignore" })
})
test("an implementation and an extension", () => {
  mails.add("smtp", { send: (text) => Effect.log(text) }, { implements: V1 })
  extensions.add("loud", { send: (next, text) => next(text.toUpperCase()) })
  // @ts-expect-error send succeeds with an Effect, a Stream or a Promise that nobody waits for
  mails.add("smtp", { send: (text) => Effect.sync(() => Effect.log(text)) }, { implements: V1 })
  // @ts-expect-error send succeeds with an Effect, a Stream or a Promise that nobody waits for
  extensions.add("loud", { send: (next, text) => Effect.sync(() => next(text)) })
})

interface Mute { readonly notify: (n: number) => void; readonly on?: { readonly close: () => void }; readonly get: (n: number) => unknown }
class Bell extends Context.Service<Bell, Mute>()("t/Bell@1") {}
test("a method that returns nothing, of which nobody would look at the work", () => {
  Interception.make({ key: Bell, wrap: (bell) => ({ ...bell, notify: (n) => { bell.notify(n) } }) })
  // Whoever calls this one sees what it gives.
  Interception.make({ key: Bell, wrap: (bell) => ({ ...bell, get: () => Effect.void }) })
  // @ts-expect-error notify succeeds with an Effect, a Stream or a Promise that nobody waits for
  Interception.make({ key: Bell, wrap: (bell) => ({ ...bell, notify: (n: number) => Effect.sync(() => { bell.notify(n) }) }) })
  // @ts-expect-error notify succeeds with an Effect, a Stream or a Promise that nobody waits for
  Interception.make({ key: Bell, wrap: (bell) => ({ ...bell, notify: async () => { await later() } }) })
  // @ts-expect-error on succeeds with an Effect, a Stream or a Promise that nobody waits for
  Interception.make({ key: Bell, wrap: (bell) => ({ ...bell, on: { close: () => Effect.void } }) })
})
test("a plugin that provides one", () => {
  Plugin.define({ id: "bell", provides: { bell: Bell } }, () => Effect.succeed({ bell: { notify: () => undefined, get: () => 1 } }))
  // @ts-expect-error make does not return t/Bell@1 as bell: notify succeeds with an Effect, a Stream or a Promise that nobody waits for
  Plugin.define({ id: "bell", provides: { bell: Bell } }, () => Effect.succeed({ bell: { notify: () => Effect.log("lost"), get: () => 1 } }))
})
