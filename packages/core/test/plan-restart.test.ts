// A plan that was agreed to in one run of the application and is applied in the next (references/core BEH-BR-320).
import { expect } from "@effect/vitest"
import { Effect, Schema, type Scope } from "effect"
import { type Bridger, type DesiredPlugin, type ListOptions, mismatchesAcrossRuns, Plugin, ReconcilePlan } from "../src/index.js"
import { broken, by, C, closable, id, service, settle, states } from "./support.js"
import { it } from "./watched.js"

type List = ReadonlyArray<DesiredPlugin>
const json = Schema.toCodecJson(ReconcilePlan)
const stored = (plan: ReconcilePlan) => Effect.flatMap(Schema.encodeEffect(json)(plan), (x) => Schema.decodeUnknownEffect(json)(JSON.parse(JSON.stringify(x))))
/** The same version each time. `digest` is which code it really is, when it says so. */
const made = (digest?: string): Plugin.Any => Plugin.define({
  id: "a", requires: [], provides: {}, config: Schema.Struct({ port: Schema.Finite, host: Schema.optionalKey(Schema.String) }), meta: { version: "1", ...(digest !== undefined && { digest }) }
}, () => Effect.void)
/** One definition for each, as an application has it: the host tells them apart by that. */
const codes = new Map<string | undefined, Plugin.Any>(), code = (digest?: string): Plugin.Any => {
  const known = codes.get(digest) ?? made(digest)
  codes.set(digest, known)
  return known
}
const loose = service("c", C, [])
const at = (port: number, plugin = code("old")): List => [{ plugin, config: { port } }]
const planned = (host: Bridger.Host, from: List, to: List) => Effect.flatMap(host.plan("default", to, { from }), stored)
/** A run of the application, with what the list in place has. */
const started = (from: List) => Effect.tap(Effect.map(closable(), ({ host }) => host), (host) => host.reconcile("default", from, by("start")))
interface Case { readonly from: List; readonly to: List; /** What the next run has for them. */ readonly fromThen?: List; readonly toThen?: List; readonly runs?: List; readonly inFirst?: (host: Bridger.Host) => Effect.Effect<unknown, unknown>; readonly inSecond?: (host: Bridger.Host) => Effect.Effect<unknown, unknown> }
const tried = ({ from, fromThen = from, inFirst, inSecond, runs = fromThen, to, toThen = to }: Case) => Effect.gen(function* () {
  const agreed = yield* Effect.scoped(Effect.gen(function* () { const host = yield* started(from); yield* inFirst?.(host) ?? Effect.void; return yield* planned(host, from, to) }))
  const host = yield* started(runs)
  yield* inSecond?.(host) ?? Effect.void
  const now = yield* planned(host, fromThen, toThen)
  expect(now.hostId).not.toBe(agreed.hostId)
  return { host, now, reasons: mismatchesAcrossRuns(agreed, now).map(({ reason }) => reason) }
})
const check = (name: string, given: Case, reasons: ReadonlyArray<string>) => it.effect(name, (): Effect.Effect<void, unknown, Scope.Scope> => Effect.gen(function* () {
  const { host, now, reasons: found } = yield* tried(given)
  expect(found).toEqual(reasons)
  // What still stands can be applied as it is.
  if (reasons.length === 0) yield* host.reconcile("default", given.toThen ?? given.to, { expect: now, ...by("2") })
}))
const wasNot = "the host was not as the list `from` says", isNot = "the host is not as the list `from` says", unknown = "has code without a `meta.digest`, which may be other code by now"

check("BEH-BR-320: a change of a value still stands", { from: at(1), to: at(2) }, [])
check("BEH-BR-320: new code still stands", { from: at(1), to: at(1, code("new")) }, [])
check("BEH-BR-320: an addition and a removal still stand", { from: [{ plugin: code("old"), config: { port: 1 } }], to: [{ plugin: { ...service("c", C, []), meta: { digest: "c" } } }] }, [])
check("BEH-BR-320: of a plugin that stays as it is the code need not say which it is", { from: [...at(1), { plugin: loose }], to: [...at(2), { plugin: loose }] }, [])
// The fields that change are the same ones.
check("BEH-BR-320: another value in place", { from: at(1), to: at(3), runs: at(2) }, [isNot])
check("BEH-BR-320: an operator had given it a value that is in no list", { from: at(1), to: at(3), inFirst: (host) => host.plugin("a").reconfigure({ config: { port: 2 } }) }, [wasNot])
check("BEH-BR-320: an operator has given it a value that is in no list", { from: at(1), to: at(3), inSecond: (host) => host.plugin("a").reconfigure({ config: { port: 2 } }) }, [isNot])
check("BEH-BR-320: an operator had turned it off", { from: at(1), to: at(1, code("new")), inFirst: (host) => host.plugin("a").disable() }, [wasNot, "`actions` is another one"])
check("BEH-BR-320: an operator has turned it off", { from: at(1), to: at(1, code("new")), inSecond: (host) => host.plugin("a").disable() }, [isNot, "`actions` is another one"])
check("BEH-BR-320: the host has not brought back its list yet", { from: at(1), to: at(2), runs: [] }, [isNot, "`actions` is another one", "`expected` is another one", "`incoming` is another one", "`policy` is another one"])
check("BEH-BR-320: the deployment has other code for the new one", { from: at(1), to: at(1, code("new")), toThen: at(1, code("newer")) }, ["`incoming` is another one"])
check("BEH-BR-320: the deployment has other code for the one in place", { from: at(1), to: at(2), fromThen: at(1, code("other")), toThen: at(2, code("other")) }, ["`expected` is another one"])
check("BEH-BR-320: the code in place does not say which it is", { from: at(1, code()), to: at(2, code()) }, [unknown])
check("BEH-BR-320: the new code does not say which it is", { from: at(1), to: [...at(1), { plugin: loose }] }, [unknown])

it.effect("BEH-BR-320: in one run all counts as it did", () => Effect.gen(function* () {
  const host = yield* started(at(1)), one = yield* planned(host, at(1), at(3))
  yield* host.plugin("a").reconfigure({ config: { port: 2 } })
  expect(mismatchesAcrossRuns(one, one)).toEqual([])
  expect(mismatchesAcrossRuns(one, yield* planned(host, at(2), at(3)))).toEqual([{ ...id("a"), reason: "`expected` is another one" }])
}))

it.effect("BEH-BR-317: a plan says whether the list `from` is in place, whatever its own options are", () => Effect.gen(function* () {
  const host = yield* started([...at(1), { plugin: loose }]), all = [...at(1), { plugin: loose }], before = yield* host.snapshot
  const says = (from: List, options: ListOptions = {}) => Effect.map(host.plan("default", at(2), { ...options, from }), (plan) => plan.from)
  expect(yield* host.plan("default", at(2))).not.toHaveProperty("from")
  expect(yield* says(all)).toBe("in place")
  expect(yield* says([...all].reverse())).toBe("in place")
  // One that is there and not in it, and one that is in it twice.
  expect(yield* says(at(1), { prune: false })).toBe("not in place")
  expect(yield* says([...all, { plugin: loose }])).toBe("not in place")
  expect(yield* host.snapshot).toEqual(before)
  // `expect` is about the change, and not about what the application had stored.
  const plan = yield* host.plan("default", at(2), { from: [] })
  yield* host.reconcile("default", at(2), { expect: plan })
}))

it.effect("BEH-BR-317: one that failed is in place, also for a plan that would try it again", () => Effect.gen(function* () {
  const host = (yield* closable()).host, failing: List = [{ plugin: broken("b") }]
  yield* host.reconcile("default", failing, { onFailure: "report" })
  yield* settle
  expect(states(yield* host.snapshot)).toEqual({ b: "failed" })
  const plan = yield* host.plan("default", failing, { from: failing, retryFailed: true })
  expect(plan).toMatchObject({ from: "in place", entries: [{ actions: ["retry"] }] })
}))

it.effect("BEH-BR-320: a plan without `from` is not for another run", () => Effect.gen(function* () {
  const one = yield* started(at(1)), two = yield* started(at(1)), plain = yield* one.plan("default", at(2)), now = yield* planned(two, at(1), at(2))
  expect(mismatchesAcrossRuns(plain, now)).toEqual([{ reason: "the plan was made without `from`" }])
  expect(mismatchesAcrossRuns(now, plain)).toEqual([{ reason: "the plan is made without `from`" }])
}))
