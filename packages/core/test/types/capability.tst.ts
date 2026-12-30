// What the compiler must allow and refuse of grants, the policy and the call log.
import { Context, Effect, Layer } from "effect"
import { expect, test } from "tstyche"
import { Bridger, CallLog, CapabilityPolicy, Grant, ResolutionRefused, type CallLogUnavailable, type InvalidCallEntry, type OfferedCallEntry } from "../../src/index.js"

class Stock extends Context.Service<Stock, { readonly site: string; readonly get: (item: string) => Effect.Effect<string> }>()("types/Stock") {}

test("a grant names members of the service", () => {
  expect(Grant.of).type.toBeCallableWith(Stock, { methods: ["get", "site"] })
  expect(Grant.of).type.not.toBeCallableWith(Stock, { methods: ["got"] })
  expect(Grant.all(Stock)).type.toBe<Grant>()
})

test("a policy fails with a refusal alone, and a host needs neither port", () => {
  const port = (answer: Effect.Effect<Grant, ResolutionRefused>) => CapabilityPolicy.of({ resolve: () => answer })
  expect(port).type.toBeCallableWith(Effect.fail(new ResolutionRefused({ serviceId: "s", consumer: "c", reason: "r" })))
  expect(port).type.not.toBeCallableWith(Effect.fail("no"))
  expect(Bridger.layer()).type.toBe<Layer.Layer<Bridger.Host>>()
})

test("a log says how it answers, and an offer has the part of its kind", () => {
  const select = (answer: boolean | "drop" | "refuse") => CallLog.of({ select: () => answer, record: () => Effect.void })
  expect(select).type.not.toBeCallableWith("keep")
  const offer = (host: Bridger.Host, entry: OfferedCallEntry) => host.link.offerCallEntry(entry)
  expect<Effect.Error<ReturnType<typeof offer>>>().type.toBe<CallLogUnavailable | InvalidCallEntry>()
  const common = { companion: "@acme/x", serviceId: "s", outcome: "success" as const }
  expect({ ...common, kind: "dispatch" as const, dispatch: { command: "c" } }).type.toBeAssignableTo<OfferedCallEntry>()
  expect({ ...common, kind: "dispatch" as const, crossing: { direction: "inbound" as const, link: "l" } }).type.not.toBeAssignableTo<OfferedCallEntry>()
  expect({ ...common, kind: "call" as const }).type.not.toBeAssignableTo<OfferedCallEntry>()
})
