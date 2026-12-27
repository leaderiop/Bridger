// Proposals (references/core behaviour 26, BEH-BR-235, 236; ADR-BR-055): several plugins propose, the caller decides and writes.
// A helper over a contract registry, outside Host. It never opens, sees or joins a transaction: the caller writes afterwards, in its own.
import { Cause, Effect, Exit, Option, Schema } from "effect"
import { closedContext } from "./closed.js"
import type { MethodSpec } from "./contract.js"
import { ProposalsFailed, type ProposalFailure } from "./errors.js"
import { Actor, CurrentActor } from "./gxp.js"
import { PrincipalReference } from "./policy.js"
import { internals, type Registry } from "./registry.js"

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
  /** Per participant, in ms. No default: how long a decision may wait is the caller's rule. */
  readonly timeout: number
  /** Ids that must take part; one not in the registry is a failure "absent". */
  readonly required?: ReadonlyArray<string>
  /** Default "refuse": one failure fails the whole collection. "report": the caller reads `failures` and decides. */
  readonly onFailure?: "refuse" | "report"
  /** Participants asked at once; default 8. */
  readonly concurrency?: number
}

const tagOf = (e: unknown): { readonly tag?: string } => {
  const tag = (e as { readonly _tag?: unknown } | null | undefined)?._tag
  return typeof tag === "string" ? { tag } : {}
}
/** Encodes, copies and decodes, as a call to another process would: no function, handle or shared object passes. */
const copy = (schema: unknown, value: unknown): Effect.Effect<() => Effect.Effect<unknown, unknown>, unknown> =>
  Schema.encodeUnknownEffect(schema as Schema.Codec<unknown, unknown>)(value).pipe(
    Effect.flatMap((encoded) => Effect.try({ try: () => structuredClone(encoded), catch: (e) => e })),
    Effect.map((encoded) => () => Schema.decodeUnknownEffect(schema as Schema.Codec<unknown, unknown>)(structuredClone(encoded))))

const collect = <A, K extends keyof A & string>(registry: Registry<A>, method: K, payload: Arg<A[K]>, options: CollectOptions): Effect.Effect<Collected<Ok<A[K]>>, ProposalsFailed> => Effect.gen(function* () {
  const inner = internals.get(registry)
  const spec: MethodSpec | undefined = inner?.contract?.descriptor.proposal ? inner.contract.methods[method] : undefined
  if (!inner || !spec) return yield* Effect.die(new Error(`proposals: registry ${registry.name} has no proposal contract with a method ${method}`))
  const concurrency = options.concurrency ?? 8
  if (!(options.timeout > 0 && Number.isFinite(options.timeout)) || !(Number.isInteger(concurrency) && concurrency > 0)) return yield* Effect.die(new Error("proposals: timeout and concurrency must be positive and finite"))
  // A payload its own schema refuses is the caller's defect, not a participant's failure; the message quotes no value.
  const input = yield* copy(spec.payload, payload).pipe(Effect.catch(() => Effect.die(new Error(`proposals: the payload of ${registry.name}.${method} does not encode`))))

  const ask = (id: string): Effect.Effect<Ok<A[K]> | ProposalFailure, never> => Effect.gen(function* () {
    const given = yield* Effect.orDie(input())
    const answered = yield* registry.use(id, (value) => {
      const member = (value as Record<string, unknown>)[method]
      if (typeof member !== "function") return Effect.succeed(undefined)
      return Effect.exit(Effect.suspend(() => member.call(value, given) as Effect.Effect<unknown, unknown>).pipe(
        Effect.provideService(CurrentActor, Actor.unattributed),
        Effect.provideService(PrincipalReference, inner.principalOf(id)),
        // The caller may be inside a transaction: none of its services reaches the participant.
        Effect.updateContext(closedContext)))
    }, { timeout: options.timeout }).pipe(Effect.exit)
    if (Exit.isFailure(answered)) {
      const e = Cause.squash(answered.cause)
      if (Cause.hasInterrupts(answered.cause) && !Cause.hasFails(answered.cause)) return yield* Effect.interrupt
      return { id, reason: tagOf(e).tag === "LeaseTimeout" ? "timeout" as const : "withdrawn" as const, [FAILED]: true }
    }
    if (answered.value === undefined) return { id, reason: "unsupported" as const, [FAILED]: true }
    if (Exit.isFailure(answered.value)) {
      const cause = answered.value.cause
      return { id, reason: Cause.hasFails(cause) ? "failed" as const : "defect" as const, ...tagOf(Cause.squash(cause)), [FAILED]: true }
    }
    const out = yield* copy(spec.success, answered.value.value).pipe(Effect.flatMap((decode) => decode()), Effect.exit)
    return Exit.isSuccess(out) ? out.value as Ok<A[K]> : { id, reason: "invalid" as const, [FAILED]: true }
  })

  const { entries } = yield* registry.view
  const present = new Set(entries.map((e) => e.id))
  const answers = yield* Effect.forEach(entries, (e) => Effect.map(ask(e.id), (r) => ({ e, r })), { concurrency })
  const proposals: Array<Proposal<Ok<A[K]>>> = []
  const failures: Array<ProposalFailure> = (options.required ?? []).filter((id) => !present.has(id)).map((id) => ({ id, reason: "absent" as const }))
  for (const { e, r } of answers) {
    if (typeof r === "object" && r !== null && FAILED in r) { const { id, reason, tag } = r as ProposalFailure; failures.push({ id, reason, ...(tag !== undefined ? { tag } : {}) }) }
    else proposals.push({ id: e.id, version: e.version!, value: r as Ok<A[K]> })
  }
  if (failures.length > 0 && options.onFailure !== "report") return yield* Effect.fail(new ProposalsFailed({ registry: registry.name, method, failures }))
  return { proposals, failures }
})
/** Marks a failure apart from any value a participant can return: a copied value never carries this symbol. */
const FAILED = Symbol("bridger/proposal-failed")

export const Proposals = { collect } as const
