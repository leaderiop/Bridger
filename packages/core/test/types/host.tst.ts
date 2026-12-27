// What the compiler must allow and refuse of a host's own types.
import { Effect } from "effect"
import { expect, test } from "tstyche"
import { Bridger, type ActivationFailed, type Host, type PluginHandle, type PluginId } from "../../src/index.js"

declare const host: Bridger.Host
declare const handle: PluginHandle

test("the host's key names its type, and what `make` and the key yield", () => {
  expect<Bridger.Host>().type.toBe<Host>()
  expect<Effect.Success<ReturnType<typeof Bridger.make>>>().type.toBe<Bridger.Host>()
  expect<Effect.Success<typeof Bridger.Host>>().type.toBe<Bridger.Host>()
})

test("a handle is not a reference: only its name can be given to an operation of the host", () => {
  expect(host.inspect).type.toBeCallableWith("a")
  expect(host.inspect).type.toBeCallableWith(handle.plugin)
  expect(host.inspect).type.not.toBeCallableWith(handle)
  expect(handle.plugin).type.toBe<PluginId>()
})

test("the phase and code of a failure are closed lists", () => {
  expect<ActivationFailed["phase"]>().type.toBe<"build" | "activation" | "cleanup">()
  expect<ActivationFailed["code"]>().type.toBe<"BuildFailed" | "BuildTimeout" | "UndeclaredAccess" | "ConfigInvalid" | "KeyMismatch" | "NotProvided" | "CleanupFailed">()
})
