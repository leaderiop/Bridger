import type { Effect, Scope } from "effect"
import { Context, Layer, Schema } from "effect"
import { describe, expect, it } from "tstyche"
import type { ChildHandle, CleanupError, Host, HostClosed, ChildInstallError, UnknownPlugin, WouldDeadlock } from "../../src/index.js"
import { Plugin } from "../../src/index.js"

declare const runtime: Plugin.RuntimeShape
declare const host: Host
declare const child: ChildHandle
class A extends Context.Service<A, string>()("test/A") {}
const kid = Plugin.fromLayer({ id: "kid", requires: [], provides: [A] }, () => Layer.succeed(A, "a"))
const tuned = Plugin.fromLayer({ id: "tuned", requires: [], provides: [], config: Schema.Struct({ port: Schema.NumberFromString }) }, () => Layer.empty)

describe("children", () => {
  it("are mounted in a scope, and refused like any plugin", () => {
    expect(runtime.install(kid)).type.toBe<Effect.Effect<ChildHandle<never>, ChildInstallError, Scope.Scope>>()
    expect(runtime.install).type.toBeCallableWith(tuned, { config: { port: "1" }, disabled: true })
    expect(runtime.install).type.not.toBeCallableWith(tuned, { config: { port: 1 } })
    expect(runtime.install).type.not.toBeCallableWith(kid, { config: { port: "1" } })
  })
  it("are mounted in nobody's name, and unmounted in somebody's", () => {
    expect(runtime.install).type.not.toBeCallableWith(kid, { context: { actor: { id: "ada", kind: "user" } } })
    // A mount does not wait for the child, so there is nothing to choose.
    expect(runtime.install).type.not.toBeCallableWith(kid, { onFailure: "report" })
    expect(child.unmount({ context: { actor: { id: "ada", kind: "user" } } })).type.toBe<Effect.Effect<void, UnknownPlugin | HostClosed | WouldDeadlock | CleanupError>>()
    expect(child.unmount).type.not.toBeCallableWith()
    expect(host.install(kid)).type.not.toBeAssignableTo<Effect.Effect<ChildHandle, unknown>>()
  })
})
describe("group", () => {
  it("is a plugin that provides nothing", () => {
    expect(Plugin.group({ id: "suite" }, [{ plugin: kid }])).type.toBe<Plugin.Plugin<readonly [], readonly [], ChildInstallError, void>>()
    expect(host.install).type.toBeCallableWith(Plugin.group({ id: "suite" }, [{ plugin: kid }, { plugin: Plugin.group({ id: "inner" }, []) }]))
  })
  it("takes only what went through define", () => {
    expect(Plugin.group).type.not.toBeCallableWith({ id: "suite" }, [{ plugin: { id: "kid", requires: [], provides: [], build: Layer.empty } }])
  })
  it("takes for each member what a mount takes", () => {
    expect(Plugin.group).type.toBeCallableWith({ id: "suite" }, [{ plugin: tuned, config: { port: "1" } }, { plugin: kid, disabled: true, realm: "tenant" }, { plugin: tuned }])
    expect(Plugin.group).type.not.toBeCallableWith({ id: "suite" }, [{ plugin: kid }, { plugin: tuned, config: { port: 1 } }])
    expect(Plugin.group).type.not.toBeCallableWith({ id: "suite" }, [{ plugin: kid, config: { port: "1" } }])
    expect(Plugin.group).type.not.toBeCallableWith({ id: "suite" }, [{ plugin: tuned, cofnig: { port: "1" } }])
    expect(Plugin.group).type.not.toBeCallableWith({ id: "suite" }, [kid])
    const members: ReadonlyArray<Plugin.Member> = [{ plugin: tuned, config: { port: "1" } }]
    expect(Plugin.group).type.toBeCallableWith({ id: "suite" }, members)
  })
})
