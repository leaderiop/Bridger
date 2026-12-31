// `install` and `enable` bring a plugin in, and end once that has come as far as it can (BEH-BR-017, 021 and 068).
import { expect } from "@effect/vitest"
import { Context, Deferred, Effect, Exit, Fiber, Layer } from "effect"
import { Bridger, HostClosed, NotActive, Plugin } from "../src/index.js"
import { A, B, C, closable, entry, failureOf, fork, pass, rising, service, settle, states } from "./support.js"
import { it } from "./watched.js"

const broken = (id: string) => Plugin.define({ id }, () => Effect.fail("port taken"))

it.live.each([1, 2, 3, 4])("BEH-BR-021: in whatever order plugins are installed, one by one or at once, all run when the calls have ended (from seed %i)", (from) => Effect.forEach(Array.from({ length: 40 }, (_, i) => from + 4 * i), (first) => Effect.scoped(Effect.gen(function* () {
  let seed = first * 7919
  const random = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648 }
  const { host } = yield* closable(), keys = Array.from({ length: 6 }, (_, i) => Context.Service<string>(`test/K${i}`))
  const plugins = keys.map((key, i): Plugin.Any => {
    const takes = random() * 3
    return Plugin.fromLayer({ id: `p${i}`, requires: keys.slice(0, i).filter(() => random() < 0.4), provides: [key] }, () => Layer.effect(key, Effect.as(Effect.sleep(takes), "up")))
  })
  const mixed = plugins.map((plugin) => ({ plugin, at: random() })).sort((a, b) => a.at - b.at)
  yield* Effect.forEach(mixed, ({ plugin }) => host.install(plugin), { concurrency: first % 2 === 0 ? "unbounded" : 1 })
  expect(new Set(Object.values(states(yield* host.snapshot))), `seed ${first}`).toEqual(new Set(["active"]))
})), { concurrency: 8 }))

it.effect("BEH-BR-021, 068: `install` fails when the plugin does not start, which stays; with \"report\" it does not wait", () => Effect.gen(function* () {
  const { host } = yield* closable()
  const error = yield* Effect.flip(host.install(broken("bad")))
  expect(error).toMatchObject({ _tag: "NotActive", waited: "settled", message: "plugin bad failed: port taken" })
  expect(yield* entry(host, "bad")).toMatchObject({ state: "failed" })
  const until = yield* Deferred.make<void>(), calling = yield* fork(host.install(rising("slow", A, Deferred.await(until))))
  yield* settle
  expect(calling.pollUnsafe()).toBeUndefined()
  yield* host.install(broken("other"), { onFailure: "report" })
  yield* Deferred.succeed(until, undefined)
  expect(Exit.isSuccess(yield* Fiber.join(calling))).toBe(true)
  expect(yield* entry(host, "slow")).toMatchObject({ state: "active" })
}))

it.effect("BEH-BR-021, 068: a plugin that waits for a provider is in, whatever became of that; `enable` does not mind the order either", () => Effect.gen(function* () {
  const { host } = yield* closable()
  const user = yield* host.install(service("user", B, [A]))
  expect(yield* user.state).toBe("waiting")
  yield* Effect.flip(host.install(Plugin.fromLayer({ id: "a", requires: [], provides: [A] }, () => Layer.effect(A, Effect.fail("no disk")))))
  yield* user.remove()
  const again = yield* host.install(service("user", B, [A]))
  expect(yield* again.state).toBe("waiting")
  // A change of one that is there is another matter: whoever restarts it wants it to run.
  expect(yield* Effect.flip(again.restart())).toBeInstanceOf(NotActive)
  yield* host.plugin("a").replace(service("a", A, []), { configFrom: "source" })
  expect(yield* again.state).toBe("active")
  yield* again.disable()
  yield* host.plugin("a").disable()
  yield* again.enable()
  yield* host.plugin("a").enable()
  expect(states(yield* host.snapshot)).toEqual({ a: "active", user: "active" })
}))

it.effect("BEH-BR-023, 068: one that is to stay off is as it should be; of a group each member counts", () => Effect.gen(function* () {
  const { host } = yield* closable()
  expect(yield* (yield* host.install(broken("off"), { disabled: true })).state).toBe("disabled")
  yield* host.install(Plugin.group({ id: "suite" }, [{ plugin: service("user", B, [A]) }]))
  expect(yield* entry(host, "suite/user")).toMatchObject({ state: "waiting" })
  expect(yield* Effect.flip(host.install(Plugin.group({ id: "others" }, [{ plugin: broken("bad") }])))).toMatchObject({ _tag: "NotActive", plugins: [{ id: "others/bad", state: "failed" }] })
}))

it.effect("BEH-BR-068: a plugin installs one that needs it, in its own build", () => Effect.gen(function* () {
  const { host } = yield* closable()
  yield* host.install(Plugin.define({ id: "boss", requires: [Bridger.Host], provides: { a: A } }, () => Effect.gen(function* () {
    yield* (yield* Bridger.Host).install(service("needs", B, [A]))
    return { a: "boss" }
  })))
  expect(states(yield* host.snapshot)).toEqual({ boss: "active", needs: "active" })
}))

it.effect("BEH-BR-121: a mount does not wait for the child, which may need what its parent provides", () => Effect.gen(function* () {
  const { host } = yield* closable()
  yield* host.install(Plugin.define({ id: "boss", provides: { a: A } }, () => Effect.gen(function* () {
    yield* (yield* Plugin.Runtime).install(service("kid", B, [A]))
    return { a: "boss" }
  })))
  yield* host.awaitIdle()
  expect(states(yield* host.snapshot)).toEqual({ boss: "active", "boss/kid": "active" })
}))

it.effect("BEH-BR-067, 068: whoever gives up the wait leaves the plugin where it is; the close of the host ends the wait", () => Effect.gen(function* () {
  const { close, host } = yield* closable(), until = yield* Deferred.make<void>()
  const first = yield* fork(host.install(rising("one", A, Deferred.await(until))))
  yield* settle
  yield* Fiber.interrupt(first)
  expect(yield* entry(host, "one")).toMatchObject({ state: "starting" })
  const second = yield* fork(host.install(service("two", C, [], [], Effect.void)).pipe(Effect.andThen(host.install(Plugin.define({ id: "three" }, () => Effect.never)))))
  yield* settle
  const closing = yield* fork(close)
  yield* pass("1 minute")
  yield* Fiber.join(closing)
  expect(failureOf(yield* Fiber.join(second))).toBeInstanceOf(HostClosed)
}))

it.effect("BEH-BR-012: `baseOf` gives services that are there already, under the keys that it names", () => Effect.gen(function* () {
  class Log extends Context.Service<Log, { readonly log: (line: string) => Effect.Effect<void> }>()("test/Log") {}
  const lines: Array<string> = []
  const { host } = yield* closable({ base: Bridger.baseOf([Log, { log: (line) => Effect.sync(() => { lines.push(line) }) }], [A, "base"]) })
  yield* host.install(Plugin.define({ id: "p", requires: [Log, A] }, () => Effect.gen(function* () { yield* (yield* Log).log(yield* A) })))
  expect(lines).toEqual(["base"])
  // By the key object, as for `base`.
  expect(yield* Effect.flip(host.use(Context.Service<string>(A.key), Effect.succeed))).toMatchObject({ _tag: "KeyMismatch" })
}))
