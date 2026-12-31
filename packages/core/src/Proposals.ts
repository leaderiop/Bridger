// Asks several plugins what they would do, or whether something may be done, and leaves it to the caller to do it (references/core BEH-BR-236 and 237; ADR-BR-055, 057).
import { Cause, Clock, Context, Duration, Effect, Exit, Fiber, Option, Predicate, Schema, type Stream } from "effect"
import { Annotation, withinDeadline } from "./Annotations.js"
import type { DeclaredContribution } from "./Arrangement.js"
import { runAs } from "./CodeContext.js"
import type { ContractVersion, LocalMember, MethodSpec } from "./Contract.js"
import type { ContractReader, ContractRegistry, ImplementationEntry } from "./ContributionRegistry.js"
import { LeaseTimeout, ProposalsFailed, type ProposalFailure } from "./Errors.js"
import { HostLink } from "./HostLink.js"
import { contributors, readers } from "./internal/contributors.js"
import { isPositiveFinite } from "./internal/duration.js"
import { isCount } from "./internal/isCount.js"
import { withNames, type Names } from "./internal/options.js"
import { present } from "./internal/present.js"
import { callingRealm } from "./Principal.js"
import { hears } from "./Realm.js"
import type { PluginId } from "./Snapshot.js"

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
export interface AskOptions {
  /** For each one asked. There is no default: how long this may take is for the caller to say. */
  readonly timeout: Duration.Input
  /** For all of it. Who has not answered by then, or was not asked yet, counts as one that took too long. Default: none but `Annotation.Deadline` of the caller. */
  readonly deadline?: Duration.Input
  /** The ids that must be there, beside each that the manifest of an installed plugin declares with `role: "veto"`. */
  readonly required?: ReadonlyArray<string>
  /** The ids of the plugins that must have an entry, whatever its id, as in `Event.check`: anybody can add an entry with an id of `required`. */
  readonly requiredFrom?: ReadonlyArray<string>
  /** How many are asked at once. Default 8. */
  readonly concurrency?: number
}
export interface CollectOptions extends AskOptions {
  /** "refuse", the default: unless everybody answers, there is no proposal at all. "report": the caller reads `failures`, and decides. */
  readonly onFailure?: "refuse" | "report"
}

const ASK: Names<AskOptions> = { timeout: true, deadline: true, required: true, requiredFrom: true, concurrency: true }
const COLLECT: Names<CollectOptions> = { ...ASK, onFailure: true }

/** By code, what a refusal with it says besides, such as the limit that was passed. */
type Codes = Readonly<Record<string, object>>
interface Allows { readonly _tag: "Allow" }
type Refuses<C extends Codes> = { [K in keyof C & string]: { readonly _tag: "Refuse"; readonly code: K; readonly details: C[K] } }[keyof C & string]
/** What a rule says. `typeof MyAnswer.Type` gives it for a schema. */
export type Answer<C extends Codes = Codes> = Allows | Refuses<C>
/** The details of a code are data: a schema for each field. */
type CodeFields = Readonly<Record<string, Readonly<Record<string, Schema.Codec<unknown, unknown>>>>>
type DetailsOf<F extends CodeFields> = { readonly [K in keyof F]: { readonly [N in keyof F[K]]: F[K][N]["Type"] } }
/**
 * The schema of what a rule says, for the `success` of the method that `decide` asks: each code with the fields of its details, `{}` for none.
 * A rule can refuse with these alone, so whoever shows a refusal has the words for each: `Answer({ closed: {}, "over-limit": { limit: Schema.Number } })`.
 */
export const Answer = <const F extends CodeFields>(codes: F): Schema.Codec<Answer<DetailsOf<F>>, unknown> => {
  const refusals = Object.entries(codes).map(([code, details]) => Schema.TaggedStruct("Refuse", { code: Schema.Literal(code), details: Schema.Struct(details) }))
  if (refusals.length === 0) throw new Error("Proposals.Answer: a rule that has no code can never refuse")
  const schema = Schema.Union([Schema.TaggedStruct("Allow", {}), ...refusals])
  if (!answers<DetailsOf<F>>(schema)) throw new Error("Proposals.Answer: this is no schema")
  return schema
}
/** The compiler loses which details belong to which code when they are made in a loop. */
const answers = <C extends Codes>(schema: Schema.Top): schema is Schema.Codec<Answer<C>, unknown> => Schema.isSchema(schema)
export const allow: Allows = { _tag: "Allow" }
/** `details` are those that `Answer` lists for the code; leave them out where it lists none. */
export function refuse<const Code extends string>(code: Code): { readonly _tag: "Refuse"; readonly code: Code; readonly details: {} }
export function refuse<const Code extends string, Details extends object>(code: Code, details: Details): { readonly _tag: "Refuse"; readonly code: Code; readonly details: Details }
export function refuse(code: string, details: object = {}): Refuses<Codes> { return { _tag: "Refuse", code, details } }

/** Who is against it: a rule that says so, or one that has not answered, which allows nothing. */
export type Refusal<C extends Codes = Codes> =
  | { [K in keyof C & string]: { readonly _tag: "Refused"; readonly by: string; readonly code: K; readonly details: C[K] } }[keyof C & string]
  | ({ readonly _tag: "NoAnswer"; readonly by: string } & Omit<ProposalFailure, "id">)
export type Verdict<C extends Codes = Codes> =
  | { readonly _tag: "Allowed" }
  /** First those that said so, in the order of the registry's view, then those that have not answered. */
  | { readonly _tag: "Refused"; readonly refusals: readonly [Refusal<C>, ...others: ReadonlyArray<Refusal<C>>] }
/** The methods of `A` that give an `Answer`. */
type Judging<A> = { [K in keyof A & string]: [SuccessOf<A[K]>] extends [Answer] ? K : never }[keyof A & string]
type CodesOf<V> = { readonly [R in Extract<V, Refuses<Codes>> as R["code"]]: R["details"] }

/** `make` has checked a contract against the type of its service, so the schema of a method gives what the method does. */
const gives = <V>(spec: MethodSpec | LocalMember | undefined): spec is MethodSpec & { readonly success: Schema.Codec<V, unknown> } => spec !== undefined && "success" in spec
/** It needs nothing: a contract for proposals has no method that does, and one that asks for a service all the same finds none. */
const isAnswer = (answer: unknown): answer is Effect.Effect<unknown, unknown> => Effect.isEffect(answer)

const isAnswerOfRule = Schema.is(Schema.Union([Schema.TaggedStruct("Allow", {}), Schema.TaggedStruct("Refuse", { code: Schema.String, details: Schema.ObjectKeyword })]))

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
const sent = Effect.fnUntraced(function*<T>(schema: Schema.Codec<T, unknown>, value: unknown): Effect.fn.Return<Effect.Effect<T, unknown>, unknown> {
  const encoded = yield* Schema.encodeUnknownEffect(schema)(value)
  if (isShared(encoded)) return yield* Effect.fail("shared memory is no data")
  // A function cannot be copied: a defect, which both callers catch.
  const copy = structuredClone(encoded)
  return Effect.suspend(() => Schema.decodeUnknownEffect(schema)(structuredClone(copy)))
})

/**
 * The vetoes that manifests declare for that realm. One that the registry lacks counts as absent, whether its plugin does not run or has
 * not added it: to take one out of the decision, remove its plugin.
 */
const declaredVetoes = (registry: string, realm: string): Effect.Effect<ReadonlyArray<DeclaredContribution>> => Effect.flatMap(HostLink.reference, Option.match({
  onNone: () => Effect.succeed([]),
  // A closing host cannot say, and then nobody can decide.
  onSome: (link) => Effect.map(Effect.orDie(link.declaredContributions(registry)), (all) => all.filter(({ owner, role }) => role === "veto" && hears(owner.realm, realm)))
}))
/** Starts those whose plugin sleeps, whatever their role. One that takes longer than that is not there. */
const awake = (registry: string, realm: string, limit: Duration.Duration): Effect.Effect<void> => Effect.flatMap(HostLink.reference, Option.match({
  onNone: () => Effect.void,
  onSome: (link) => Effect.asVoid(Effect.timeoutOption(Effect.orDie(link.awaitContributors(registry, { realm })), limit))
}))

const isOf = ({ id, realm }: PluginId) => ({ owner }: Pick<ImplementationEntry<unknown>, "owner">): boolean => owner?.id === id && owner.realm === realm

type Asked<A> = ContractReader<A> | ContractRegistry<A>
/** Runs `effect` with a deadline that is `within` from now, unless the caller has an earlier one. */
const endingWithin = <A, E, R>(within: Duration.Input | undefined, effect: Effect.Effect<A, E, R>): Effect.Effect<A, E, R> => {
  if (within === undefined) return effect
  if (!isPositiveFinite(within)) throw new Error("proposals: deadline must be a positive finite duration")
  return Effect.flatMap(Clock.currentTimeMillis, (now) => Annotation.add(Annotation.Deadline, { at: now + Duration.toMillis(Duration.fromInputUnsafe(within)) })(effect))
}

/** What everybody answers, and who does not: what `collect` and `decide` have in common. */
const gather = <A, K extends keyof A & string>(from: Asked<A>, method: K, payload: PayloadOf<A[K]>, { concurrency = 8, deadline, required = [], requiredFrom = [], timeout }: AskOptions): Effect.Effect<Collected<SuccessOf<A[K]>>> => Effect.suspend(() => endingWithin(deadline, Effect.gen(function* () {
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
    const left = yield* withinDeadline(yield* Annotation.current, timeout)
    if (left === "past") return failed("timeout")
    const asking = registry.use(entry.id, (value) => Effect.flatMap(isStill(entry), (isSame) => isSame ? answerOf(value) : Effect.succeed(failed("withdrawn"))), { timeout })
    // A fiber of its own, which was never given what the caller has.
    const fiber = yield* Effect.forkDetach(runAs({ kind: "participant", owner: contributors.get(entry) })(Effect.provideService(asking, Collecting, new Set([...collecting, asked]))))
    const end = yield* restore(Effect.timeoutOption(Fiber.await(fiber), Duration.sum(Duration.millis(left), GRACE))).pipe(
      Effect.onInterrupt(() => Effect.andThen(Effect.forkDetach(Fiber.interrupt(fiber)), Effect.timeoutOption(Fiber.await(fiber), GRACE))))
    if (Option.isNone(end)) return failed("timeout")
    if (Exit.isSuccess(end.value)) return end.value.value
    if (Cause.squash(end.value.cause) instanceof LeaseTimeout) return failed("timeout")
    // It was taken back, or it has ended its own fiber.
    return failed((yield* isStill(entry)) ? "defect" : "withdrawn")
  }))

  const waits = yield* withinDeadline(yield* Annotation.current, timeout)
  if (waits !== "past") yield* awake(name, realm, Duration.millis(waits))
  const vetoes = yield* declaredVetoes(name, realm), { entries } = yield* registry.view
  const answers = yield* Effect.forEach(entries, (entry) => Effect.map(ask(entry), (answer) => ({ entry, answer })), { concurrency })
  // Of the plugin that declares it: that another has an entry of the same id does not make up for it.
  const lacking = vetoes.filter(({ id, owner }) => !entries.some((entry) => entry.id === id && isOf(owner)(entry)))
  const failures: ReadonlyArray<ProposalFailure> = [
    ...[...new Set(required)].filter((id) => !entries.some((entry) => entry.id === id) && !lacking.some((veto) => veto.id === id)).map((id) => ({ id, reason: "absent" as const })),
    ...lacking.map(({ id, owner }) => ({ id, plugin: owner, reason: "absent" as const })),
    ...[...new Set(requiredFrom)].filter((plugin) => !entries.some(({ owner }) => owner?.id === plugin) && !lacking.some(({ owner }) => owner.id === plugin)).map((plugin) => ({ id: "any", plugin: { id: plugin, realm }, reason: "absent" as const })),
    ...answers.flatMap(({ answer, entry: { id } }) => "failure" in answer ? [{ id, ...answer.failure }] : [])
  ]
  return { failures, proposals: answers.flatMap(({ answer, entry: { id, version } }) => "value" in answer ? [{ id, version, value: answer.value }] : []) }
})))

/**
 * Asks every contribution that a registry with a proposal contract has for the realm of the call, or for that of `forRealm`, each for `timeout` at most, and never twice. Each gets a copy of
 * `payload` and gives one of its answer; it sees no service of the caller, thus no transaction that is open. It takes a second longer
 * at most when somebody does not let itself be interrupted.
 *
 * A veto that a manifest declares, and that is not there, counts as one who does not answer: its plugin does not run, or has not added it. An entry of another plugin with that id does not stand in for it. Only a host knows of those: in code
 * that no host runs, provide `HostLink.reference` with `Option.some(host.link)`.
 *
 * Nothing is written by this. The caller does that afterwards, in one transaction of its own, in which it checks first that what the
 * proposals went by is still so.
 */
export const collect = <A, K extends keyof A & string>(from: Asked<A>, method: K, payload: PayloadOf<A[K]>, { onFailure = "refuse", ...options }: CollectOptions): Effect.Effect<Collected<SuccessOf<A[K]>>, ProposalsFailed> => withNames("collect", COLLECT, { ...options, onFailure })(
  Effect.flatMap(gather(from, method, payload, options), (collected) => collected.failures.length > 0 && onFailure === "refuse"
    ? Effect.fail(new ProposalsFailed({ registry: from.name, method, failures: collected.failures })) : Effect.succeed(collected)))

/**
 * Asks every rule of a registry whether something may be done, as `collect` asks. It is allowed when each says so, thus also when there is no rule:
 * name in `required` those that must be there, or in `requiredFrom` the plugins that must have one. All are asked, so the verdict names each that is against it, and one that fails, takes too long or
 * does not run is against it. What else plugins have to add, such as a discount, goes into the payload: `collect` it before.
 */
export function decide<A, K extends Judging<A>>(from: Asked<A>, method: K, payload: PayloadOf<A[K]>, options: AskOptions): Effect.Effect<Verdict<CodesOf<SuccessOf<A[K]>>>>
// That the method gives an `Answer` is lost here, so it is looked at: this overload is not visible to callers.
export function decide<A, K extends keyof A & string>(from: Asked<A>, method: K, payload: PayloadOf<A[K]>, options: AskOptions): Effect.Effect<Verdict> {
  return withNames("decide", ASK, options)(Effect.map(gather(from, method, payload, options), ({ failures, proposals }): Verdict => {
    const [first, ...others]: ReadonlyArray<Refusal> = [
      ...proposals.flatMap(({ id, value }) => {
        if (!isAnswerOfRule(value)) throw new Error(`proposals: ${method} of registry ${from.name} does not give an Answer`)
        return value._tag === "Refuse" ? [{ _tag: "Refused" as const, by: id, code: value.code, details: value.details }] : []
      }),
      ...failures.map(({ id, ...why }) => ({ _tag: "NoAnswer" as const, by: id, ...why }))
    ]
    return first === undefined ? { _tag: "Allowed" } : { _tag: "Refused", refusals: [first, ...others] }
  }))
}
