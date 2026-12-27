// Proposals (references/core behaviour 26, BEH-BR-235, 236; ADR-BR-055): several plugins propose, the caller decides and writes.
// A helper over a contract registry, outside Host. It never opens, sees or joins a transaction: the caller writes afterwards, in its own.
import { Cause, Context, Duration, Effect, Exit, Fiber, Option, Schema } from "effect"
import { ActivePlugin } from "./active.js"
import { closedContext, keepReferences } from "./closed.js"
import type { MethodSpec } from "./contract.js"
import { ProposalsFailed, type ProposalFailure } from "./errors.js"
import { Actor, CurrentActor } from "./gxp.js"
import { PrincipalReference } from "./policy.js"
import { internals, type Registry, type RegistryView } from "./registry.js"

type Arg<F> = F extends (...a: infer A) => any ? (A extends readonly [] ? void : A[0]) : never
type Ok<F> = F extends (...a: any) => Effect.Effect<infer A, any, any> ? A : never

export interface Proposal<V> { readonly id: string; readonly version: string; readonly value: V }
export interface Collected<V> {
  /** In registry order: priority ascending, then id (BEH-BR-165), whatever order the participants answered in. */
  readonly proposals: ReadonlyArray<Proposal<V>>
  /** Always empty unless `onFailure: "report"`. */
  readonly failures: ReadonlyArray<ProposalFailure>
}
export interface CollectOptions {
  /** Per participant. No default: how long a decision may wait is the caller's rule. */
  readonly timeout: Duration.Input
  /** Ids that must take part; one not in the registry is a failure "absent". */
  readonly required?: ReadonlyArray<string>
  /** Default "refuse": one failure fails the whole collection. "report": the caller reads `failures` and decides. */
  readonly onFailure?: "refuse" | "report"
  /** Participants asked at once; default 8. */
  readonly concurrency?: number
}

const tagOf = (e: unknown): { readonly tag?: string } => {
  try { const tag = (e as { readonly _tag?: unknown } | null | undefined)?._tag; return typeof tag === "string" ? { tag } : {} } catch { return {} }
}
/** `structuredClone` hands shared memory over uncopied: neither side may send it. */
const sharesMemory = (value: unknown): boolean => {
  if (typeof SharedArrayBuffer === "undefined") return false
  const seen = new Set([value])                        // grows while it is walked
  for (const v of seen) {
    if (v instanceof SharedArrayBuffer || (ArrayBuffer.isView(v) && v.buffer instanceof SharedArrayBuffer)) return true
    if (typeof v === "object" && v !== null && !ArrayBuffer.isView(v)) for (const x of v instanceof Map ? [...v.keys(), ...v.values()] : v instanceof Set ? v : Object.values(v)) if (typeof x === "object") seen.add(x)
  }
  return false
}
/** Encodes, copies and decodes, as a call to another process would: no function, handle or shared object passes. */
const copy = (schema: unknown, value: unknown): Effect.Effect<() => Effect.Effect<unknown, unknown>, unknown> =>
  Schema.encodeUnknownEffect(schema as Schema.Codec<unknown, unknown>)(value).pipe(
    Effect.flatMap((encoded) => Effect.try({ try: () => { const c = structuredClone(encoded); if (sharesMemory(c)) throw new Error("shared memory"); return c }, catch: (e) => e })),
    Effect.map((encoded) => () => Schema.decodeUnknownEffect(schema as Schema.Codec<unknown, unknown>)(structuredClone(encoded))))

/** The registries this fiber is already collecting from: a participant that asks its own registry again would do so for ever. */
const Collecting = Context.Reference<ReadonlySet<object>>("bridger/prototype/Collecting", { defaultValue: () => new Set() })
keepReferences(Collecting)
/** How long a participant that ignores its interruption may still hold the caller, in ms. After that it is left behind: it has nothing of the caller's. */
const GRACE = 1000

const collect = <A, K extends keyof A & string>(registry: Registry<A>, method: K, payload: Arg<A[K]>, options: CollectOptions): Effect.Effect<Collected<Ok<A[K]>>, ProposalsFailed> => Effect.gen(function* () {
  const inner = internals.get(registry)
  const spec: MethodSpec | undefined = inner?.contract?.descriptor.proposal ? inner.contract.methods[method] : undefined
  if (!inner || !spec) return yield* Effect.die(new Error(`proposals: registry ${registry.name} has no proposal contract with a method ${method}`))
  const concurrency = options.concurrency ?? 8
  const timeout = yield* Effect.try({ try: () => Duration.toMillis(Duration.fromInputUnsafe(options.timeout)), catch: () => 0 }).pipe(Effect.orElseSucceed(() => 0))
  if (!(timeout > 0 && Number.isFinite(timeout)) || !(Number.isInteger(concurrency) && concurrency > 0)) return yield* Effect.die(new Error("proposals: timeout and concurrency must be positive and finite"))
  const collecting = yield* Collecting
  if (collecting.has(registry)) return yield* Effect.die(new Error(`proposals: ${registry.name} is being collected already, by the caller of this participant`))
  // A payload its own schema refuses is the caller's defect, not a participant's failure; the message quotes no value.
  const input = yield* copy(spec.payload, payload).pipe(Effect.catchCause(() => Effect.die(new Error(`proposals: the payload of ${registry.name}.${method} does not encode`))))

  type Asked = RegistryView<A>["entries"][number]
  type Answer = { readonly value: Ok<A[K]> } | { readonly failure: Omit<ProposalFailure, "id"> }
  /** Everything the participant can influence happens here, in its own fiber: its accessors run while its answer is copied. */
  const answer = (value: A, given: unknown): Effect.Effect<Answer> => Effect.suspend(() => {
    const member = (value as Record<string, unknown> | null | undefined)?.[method]
    if (typeof member !== "function") return Effect.succeed<Answer>({ failure: { reason: "unsupported" } })
    const said = member.call(value, given) as Effect.Effect<unknown, unknown>
    return Effect.flatMap(said, (out) => copy(spec.success, out).pipe(Effect.flatMap((decode) => decode()), Effect.exit, Effect.map((x): Answer => Exit.isSuccess(x) ? { value: x.value as Ok<A[K]> } : { failure: { reason: "invalid" } })))
  }).pipe(Effect.catchCause((cause) => Effect.sync((): Answer => ({ failure: { reason: Cause.hasFails(cause) ? "failed" : "defect", ...tagOf(Cause.squash(cause)) } }))))

  const isStill = (e: Asked) => Effect.map(registry.view, (v) => v.entries.some((x) => x.id === e.id && x.value === e.value && x.version === e.version))
  const ask = (e: Asked): Effect.Effect<Answer> => Effect.gen(function* () {
    const given = yield* Effect.orDie(input())
    const gone: Answer = { failure: { reason: "withdrawn" } }
    // The version reported is the one of the code asked: a replacement under the same id was not in the view.
    const asking = registry.use(e.id, (value) => Effect.flatMap(isStill(e), (same) => same ? answer(value, given) : Effect.succeed(gone)), { timeout })
    return yield* Effect.uninterruptibleMask((restore) => Effect.gen(function* () {
      // The caller may be inside a transaction: the fiber is started without its services, so that none is found on it later either.
      const fiber = yield* Effect.forkDetach(asking).pipe(
        Effect.provideService(CurrentActor, Actor.unattributed), Effect.provideService(PrincipalReference, inner.principalOf(e.id)),
        Effect.provideService(ActivePlugin, Option.none()), Effect.provideService(Collecting, new Set([...collecting, registry])),
        Effect.updateContext(closedContext))
      const stop = Effect.forkDetach(Fiber.interrupt(fiber)).pipe(Effect.andThen(Fiber.await(fiber)), Effect.timeoutOption(GRACE))
      const done = yield* restore(Fiber.await(fiber).pipe(Effect.timeoutOption(timeout + GRACE))).pipe(Effect.onInterrupt(() => stop))
      if (Option.isNone(done)) return { failure: { reason: "timeout" as const } }
      if (Exit.isSuccess(done.value)) return done.value.value
      if (tagOf(Cause.squash(done.value.cause)).tag === "LeaseTimeout") return { failure: { reason: "timeout" as const } }
      return (yield* isStill(e)) ? { failure: { reason: "defect" as const } } : gone                       // it ended its own fiber, or was removed
    }))
  })

  const { entries } = yield* registry.view
  const present = new Set(entries.map((e) => e.id))
  const answers = yield* Effect.forEach(entries, (e) => Effect.map(ask(e), (r) => ({ e, r })), { concurrency })
  const proposals: Array<Proposal<Ok<A[K]>>> = []
  const failures: Array<ProposalFailure> = [...new Set(options.required)].filter((id) => !present.has(id)).map((id) => ({ id, reason: "absent" as const }))
  for (const { e, r } of answers) {
    if ("failure" in r) failures.push({ id: e.id, ...r.failure })
    else proposals.push({ id: e.id, version: e.version!, value: r.value })
  }
  if (failures.length > 0 && options.onFailure !== "report") return yield* Effect.fail(new ProposalsFailed({ registry: registry.name, method, failures }))
  return { proposals, failures }
})

export const Proposals = { collect } as const
