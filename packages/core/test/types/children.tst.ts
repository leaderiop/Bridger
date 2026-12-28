import type { Effect, Scope } from "effect"
import { Context, Layer } from "effect"
import { describe, expect, it } from "tstyche"
import type { CleanupError, Conflict, Host, HostClosed, InstallError, PluginHandle, UnknownPlugin, WouldDeadlock } from "../../src/index.js"
import { Plugin } from "../../src/index.js"

declare const runtime: Plugin.RuntimeShape
declare const host: Host
class A extends Context.Service<A, string>()("test/A") {}
const kid = Plugin.define({ id: "kid", requires: [], provides: [A], build: Layer.succeed(A, "a") })

describe("children", () => {
  it("are mounted in a scope, and refused like any plugin", () => {
    expect(runtime.install(kid)).type.toBe<Effect.Effect<PluginHandle, InstallError | Conflict | HostClosed, Scope.Scope>>()
    expect(runtime.install).type.toBeCallableWith(kid, { config: { port: 1 }, disabled: true })
  })
  it("are mounted in nobody's name, and unmounted in somebody's", () => {
    expect(runtime.install).type.not.toBeCallableWith(kid, { context: { actor: { id: "ada", kind: "user" } } })
    expect(runtime.unmount("app/kid", { context: { actor: { id: "ada", kind: "user" } } })).type.toBe<Effect.Effect<void, UnknownPlugin | HostClosed | WouldDeadlock | CleanupError>>()
    expect(runtime.unmount).type.not.toBeCallableWith("app/kid")
  })
})
describe("group", () => {
  it("is a plugin that provides nothing", () => {
    expect(Plugin.group("suite", [kid])).type.toBe<Plugin.Plugin<readonly [], readonly [], InstallError | Conflict | HostClosed, void>>()
    expect(host.install).type.toBeCallableWith(Plugin.group("suite", [kid, Plugin.group("inner", [])]))
  })
  it("takes only what went through define", () => {
    expect(Plugin.group).type.not.toBeCallableWith("suite", [{ id: "kid", requires: [], provides: [], build: Layer.empty }])
  })
})
