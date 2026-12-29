import type { Effect, Scope } from "effect"
import { Context, Layer, Schema } from "effect"
import { describe, expect, it } from "tstyche"
import type { ChildNotAllowed, ChildHandle, CleanupError, Conflict, Host, HostClosed, InstallError, UnknownPlugin, WouldDeadlock } from "../../src/index.js"
import { Plugin } from "../../src/index.js"

declare const runtime: Plugin.RuntimeShape
declare const host: Host
declare const child: ChildHandle
class A extends Context.Service<A, string>()("test/A") {}
const kid = Plugin.define({ id: "kid", requires: [], provides: [A], build: Layer.succeed(A, "a") })
const tuned = Plugin.define({ id: "tuned", requires: [], provides: [], config: Schema.Struct({ port: Schema.NumberFromString }), build: Layer.empty })

describe("children", () => {
  it("are mounted in a scope, and refused like any plugin", () => {
    expect(runtime.install(kid)).type.toBe<Effect.Effect<ChildHandle, InstallError | Conflict | HostClosed | ChildNotAllowed, Scope.Scope>>()
    expect(runtime.install).type.toBeCallableWith(tuned, { config: { port: "1" }, disabled: true })
    expect(runtime.install).type.not.toBeCallableWith(tuned, { config: { port: 1 } })
    expect(runtime.install).type.not.toBeCallableWith(kid, { config: { port: "1" } })
  })
  it("are mounted in nobody's name, and unmounted in somebody's", () => {
    expect(runtime.install).type.not.toBeCallableWith(kid, { context: { actor: { id: "ada", kind: "user" } } })
    expect(child.unmount({ context: { actor: { id: "ada", kind: "user" } } })).type.toBe<Effect.Effect<void, UnknownPlugin | HostClosed | WouldDeadlock | CleanupError>>()
    expect(child.unmount).type.not.toBeCallableWith()
    expect(host.install(kid)).type.not.toBeAssignableTo<Effect.Effect<ChildHandle, unknown>>()
  })
})
describe("group", () => {
  it("is a plugin that provides nothing", () => {
    expect(Plugin.group("suite", [kid])).type.toBe<Plugin.Plugin<readonly [], readonly [], InstallError | Conflict | HostClosed | ChildNotAllowed, void>>()
    expect(host.install).type.toBeCallableWith(Plugin.group("suite", [kid, Plugin.group("inner", [])]))
  })
  it("takes only what went through define", () => {
    expect(Plugin.group).type.not.toBeCallableWith("suite", [{ id: "kid", requires: [], provides: [], build: Layer.empty }])
  })
})
