// Asks several plugins what they would do, and leaves it to the caller to do it (references/core BEH-BR-236; ADR-BR-055).
import { Cause, Context, Duration, Effect, Exit, Fiber, Option, Predicate, Schema, type Stream } from "effect"
import { runAs } from "./CodeContext.js"
import type { ContractVersion, LocalMember, MethodSpec } from "./Contract.js"
import type { ContractReader, ContractRegistry, ImplementationEntry } from "./ContributionRegistry.js"
import { LeaseTimeout, ProposalsFailed, type ProposalFailure } from "./Errors.js"
import { HostLink } from "./HostLink.js"
import { contributors, readers } from "./internal/contributors.js"
import { isPositiveFinite } from "./internal/duration.js"
import { isCount } from "./internal/isCount.js"
import { present } from "./internal/present.js"
import { callingRealm } from "./Principal.js"
import { hears } from "./Realm.js"

type PayloadOf<F> = F extends (payload: infer P) => Effect.Effect<unknown, unknown> | Stream.Stream<unknown, unknown> ? P : never
type SuccessOf<F> = F extends (payload: never) => Effect.Effect<infer A, unknown> ? A : never

/** What one contribution answered. */
export interface Proposal<V> { readonly id: string; readonly version: ContractVersion; readonly value: V }
export interface Collected<V> {
  /** In the order of the registry's view, whoever was first to answer. */
  readonly proposals: ReadonlyArray<Proposal<V>>
  /** Empty, unless `onFailure` is "report". */
  readonly failures: ReadonlyArray<ProposalFailure>
}
export interface CollectOptions {
  /** For each one asked. There is no default: how long this may take is for the caller to say. */
  readonly timeout: Duration.Input
  /** The ids that must be there, beside each that the manifest of an installed plugin declares with `role: "veto"`. */
  readonly required?: ReadonlyArray<string>
  /** "refuse", the default: unless everybody answers, there is no proposal at all. "report": the caller reads `failures`, and decides. */
  readonly onFailure?: "refuse" | "report"
  /** How many are asked at once. Default 8. */
  readonly concurrency?: number
}

/** `make` has checked a contract against the type of its service, so the schema of a method gives what the method does. */
const gives = <V>(spec: MethodSpec | LocalMember | undefined): spec is MethodSpec & { readonly success: Schema.Codec<V, unknown> } => spec !== undefined && "success" in spec
/** It needs nothing: a contract for proposals has no method that does, and one that asks for a service all the same finds none. */
const isAnswer = (answer: unknown): answer is Effect.Effect<unknown, unknown> => Effect.isEffect(answer)

/** The registries that the fiber is an answer to: one who asked its own again would do so for ever. */
const Collecting = Context.Reference<ReadonlySet<unknown>>("@bridger/core/Collecting", { defaultValue: () => new Set() })
/** How long one who ignores its interruption can still keep the caller. After that it is left behind. */
const GRACE = Duration.seconds(1)

const tagOf = (thrown: unknown): { readonly tag?: string } => {
  // It is the participant's own object, whose fields may throw.
  try { return Predicate.hasProperty(thrown, "_tag") && typeof thrown._tag === "string" ? { tag: thrown._tag } : {} } catch { return {} }
}
/** The global that copies data. It throws for a function, and hands shared memory on as it is. */
declare const structuredClone: (value: unknown) => unknown
const isShared = (value: unknown): boolean => {
  const seen = new Set([value])
  // Grows as it goes.
  for (const x of seen) {
    if (typeof x !== "object" || x === null) continue
    if (x instanceof SharedArrayBuffer || (ArrayBuffer.isView(x) && x.buffer instanceof SharedArrayBuffer)) return true
    if (!ArrayBuffer.isView(x)) for (const inside of x instanceof Map ? [...x.keys(), ...x.values()] : x instanceof Set ? x : Object.values(x)) seen.add(inside)
  }
  return false
}
/** What `value` is once it has been sent to another process: read by the schema from a copy, each time anew. */
const sent = <T>(schema: Schema.Codec<T, unknown>, value: unknown): Effect.Effect<Effect.Effect<T, unknown>, unknown> => Effect.gen(function* () {
  const encoded = yield* Schema.encodeUnknownEffect(schema)(value)
  if (isShared(encoded)) return yield* Effect.fail("shared memory is no data")
  // A function cannot be copied: a defect, which both callers catch.
  const copy = structuredClone(encoded)
  return Effect.suspend(() => Schema.decodeUnknownEffect(schema)(structuredClone(copy)))
})

/**
 * The vetoes for that realm whose plugin does not run, for whatever reason: to take one out of the decision, remove its plugin. Those that
 * sleep are woken, so that the next call finds them. Read before the view: one that is added in between is in both, and none is in neither.
 */
const declaredVetoes = (registry: string, realm: string): Effect.Effect<ReadonlyArray<string>> => Effect.flatMap(HostLink.reference, Option.match({
  onNone: () => Effect.succeed([]),
  onSome: (link) => Effect.gen(function* () {
    // A closing host cannot say, and then nobody can decide.
    const vetoes = (yield* Effect.orDie(link.declaredContributions(registry))).filter(({ owner, role }) => role === "veto" && hears(owner.realm, realm))
    yield* Effect.forEach(vetoes, ({ id, owner }) => Effect.ignore(link.wake({ _tag: "OnContribution", registry, id }, { realm: owner.realm })), { discard: true })
    return vetoes.map(({ id }) => id)
  })
}))

/**
 * Asks every contribution that a registry with a proposal contract has for the realm of the call, or for that of `forRealm`, each for `timeout` at most, and never twice. Each gets a copy of
 * `payload` and gives one of its answer; it sees no service of the caller, thus no transaction that is open. It takes a second longer
 * at most when somebody does not let itself be interrupted.
 *
 * A veto that a manifest declares, and whose plugin does not run, counts as one who does not answer. Only a host knows of those: in code
 * that no host runs, provide `HostLink.reference` with `Option.some(host.link)`.
 *
 * Nothing is written by this. The caller does that afterwards, in one transaction of its own, in which it checks first that what the
 * proposals went by is still so.
 */
export const collect = <A, K extends keyof A & string>(from: ContractReader<A> | ContractRegistry<A>, method: K, payload: PayloadOf<A[K]>, { concurrency = 8, onFailure = "refuse", required = [], timeout }: CollectOptions): Effect.Effect<Collected<SuccessOf<A[K]>>, ProposalsFailed> => Effect.gen(function* () {
  // Of one realm from here on: each participant is asked in a fiber that runs for that one.
  const registry = "forRealm" in from ? from.forRealm(yield* callingRealm) : from, { realm, registry: asked } = present(readers.get(registry), "the registry of a reader")
  const { contract, name } = registry, spec = contract.descriptor.proposal && Object.hasOwn(contract.methods, method) ? contract.methods[method] : undefined
  if (!gives<SuccessOf<A[K]>>(spec)) throw new Error(`proposals: registry ${name} has no proposal contract with a method ${method}`)
  if (!isPositiveFinite(timeout)) throw new Error("proposals: timeout must be a positive finite duration")
  if (!isCount(concurrency)) throw new Error("proposals: concurrency must be a positive integer")
  const collecting = yield* Collecting
  if (collecting.has(asked)) throw new Error(`proposals: registry ${name} is asked by one that it is asking`)
  // Its own mistake, and no failure of anybody. The message quotes nothing of it.
  const given = yield* Effect.catchCause(sent(spec.payload, payload), () => Effect.die(new Error(`proposals: the payload of ${method} in registry ${name} does not fit its schema`)))

  type Answer = { readonly value: SuccessOf<A[K]> } | { readonly failure: Omit<ProposalFailure, "id"> }
  const failed = (reason: ProposalFailure["reason"], thrown?: unknown): Answer => ({ failure: { reason, ...tagOf(thrown) } })
  const answerOf = (value: unknown): Effect.Effect<Answer> => Effect.gen(function* () {
    const member: unknown = typeof value === "object" && value !== null ? Reflect.get(value, method) : undefined
    if (typeof member !== "function") return failed("unsupported")
    const answer: unknown = Reflect.apply(member, value, [yield* Effect.orDie(given)])
    if (!isAnswer(answer)) return failed("defect")
    const said = yield* answer
    // Here, as reading an answer may run code of whoever gave it.
    return yield* Effect.match(Effect.catchDefect(Effect.flatten(sent(spec.success, said)), Effect.fail), { onFailure: () => failed("invalid"), onSuccess: (value): Answer => ({ value }) })
  }).pipe(Effect.catchCause((cause) => Effect.succeed(failed(Cause.hasFails(cause) ? "failed" : "defect", Cause.squash(cause)))))

  /** Whether the entry is still the one that the view showed: another may have come under its id. */
  const isStill = (entry: ImplementationEntry<A>) => Effect.map(registry.view, ({ entries }) => entries.some(({ id, value, version }) => id === entry.id && value === entry.value && version === entry.version))
  const ask = (entry: ImplementationEntry<A>): Effect.Effect<Answer> => Effect.uninterruptibleMask((restore) => Effect.gen(function* () {
    const asking = registry.use(entry.id, (value) => Effect.flatMap(isStill(entry), (isSame) => isSame ? answerOf(value) : Effect.succeed(failed("withdrawn"))), { timeout })
    // A fiber of its own, which was never given what the caller has.
    const fiber = yield* Effect.forkDetach(runAs({ kind: "participant", owner: contributors.get(entry) })(Effect.provideService(asking, Collecting, new Set([...collecting, asked]))))
    const end = yield* restore(Effect.timeoutOption(Fiber.await(fiber), Duration.sum(Duration.fromInputUnsafe(timeout), GRACE))).pipe(
      Effect.onInterrupt(() => Effect.andThen(Effect.forkDetach(Fiber.interrupt(fiber)), Effect.timeoutOption(Fiber.await(fiber), GRACE))))
    if (Option.isNone(end)) return failed("timeout")
    if (Exit.isSuccess(end.value)) return end.value.value
    if (Cause.squash(end.value.cause) instanceof LeaseTimeout) return failed("timeout")
    // It was taken back, or it has ended its own fiber.
    return failed((yield* isStill(entry)) ? "defect" : "withdrawn")
  }))

  const vetoes = yield* declaredVetoes(name, realm), { entries } = yield* registry.view
  const answers = yield* Effect.forEach(entries, (entry) => Effect.map(ask(entry), (answer) => ({ entry, answer })), { concurrency })
  const absent = [...new Set([...required, ...vetoes])].filter((id) => !entries.some((entry) => entry.id === id))
  const failures: ReadonlyArray<ProposalFailure> = [
    ...absent.map((id) => ({ id, reason: "absent" as const })),
    ...answers.flatMap(({ answer, entry: { id } }) => "failure" in answer ? [{ id, ...answer.failure }] : [])
  ]
  if (failures.length > 0 && onFailure === "refuse") return yield* Effect.fail(new ProposalsFailed({ registry: name, method, failures }))
  return { failures, proposals: answers.flatMap(({ answer, entry: { id, version } }) => "value" in answer ? [{ id, version, value: answer.value }] : []) }
})
