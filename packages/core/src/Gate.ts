// A question that may be allowed, refused or put off until somebody has approved it, and how a program asks it (references/core behaviour 32: BEH-BR-313, 314, 316, 321). `OperationGate` is the one that the host asks.
import { Context, Duration, Effect, Option } from "effect"
import { Annotation, Annotations } from "./Annotations.js"
import { wiredIn } from "./CodeContext.js"
import { checkLimits, limitOf } from "./internal/duration.js"
import { askPort } from "./Port.js"

/** What has to hold still when a draft is applied: that `key` has this `version`. Both are yours; versions are only compared. */
export interface Expectation { readonly key: string; readonly version: string }
/** What a gate would have approved. Keeping it, and who may approve it, are the application's part. */
export interface Draft<Req> {
  /** By which the approval is found when the request comes again. Not empty. */
  readonly draftId: string
  /** At least one. They are applied together or not at all. */
  readonly requests: ReadonlyArray<Req>
  /** No key twice. */
  readonly expected: ReadonlyArray<Expectation>
}
export type DraftCheck =
  | { readonly _tag: "Fresh" }
  | { readonly _tag: "Stale"; readonly mismatches: ReadonlyArray<{ readonly key: string; readonly expected: string; readonly actual: Option.Option<string> }> }

export type GateDecision<Req> =
  | { readonly _tag: "Allow" }
  | { readonly _tag: "Refuse"; readonly reason: string }
  /** Not now. Nothing is wrong with the request, and it is not approved. */
  | { readonly _tag: "Defer"; readonly draft: Draft<Req> }
export interface GateContext {
  /** The labels of whoever asks whose key declares "gate". */
  readonly annotations: Annotations
}
/** Decides about requests of one kind. `CurrentActor` says there who asks, and it sees nothing else of them but the labels in its context. There is none ready-made: one that allows all would look like a control and be none. */
export interface Gate<Req> {
  readonly decide: (request: Req, context: GateContext) => Effect.Effect<GateDecision<Req>>
}
export interface GateOptions {
  /** What messages call it. */
  readonly name: string
  /** How long it may take. The caller's `Annotation.Deadline` can shorten that. */
  readonly timeout: Duration.Input | "forever"
}
export interface GatePiece<Req> extends GateOptions { readonly gate: Gate<Req> }

const DECISIONS: Readonly<Record<GateDecision<unknown>["_tag"], true>> = { Allow: true, Refuse: true, Defer: true }
/** What is wrong with a decision: a gate may be written without the compiler. */
const faultOf = (decision: GateDecision<unknown>): string | undefined => {
  if (!Object.hasOwn(DECISIONS, decision._tag)) return "no decision"
  switch (decision._tag) {
    case "Allow": return undefined
    case "Refuse": return typeof decision.reason === "string" ? undefined : "a refusal without a reason"
    case "Defer": {
      const { draftId, expected, requests } = decision.draft
      if (typeof draftId !== "string" || draftId === "") return "a draft without a `draftId`"
      if (requests.length === 0) return `the draft ${draftId} without a request`
      const twice = expected.find(({ key }, i) => expected.findIndex((x) => x.key === key) !== i)
      return twice && `the draft ${draftId} that expects two versions of ${JSON.stringify(twice.key)}`
    }
  }
}
/** Asks once. Dies when the answer is none. */
export const decided = <Req>(gate: Gate<Req>, request: Req, context: GateContext): Effect.Effect<GateDecision<Req>> => Effect.tap(Effect.suspend(() => gate.decide(request, context)), (decision) => {
  const fault = faultOf(decision)
  return fault === undefined ? Effect.void : Effect.die(new Error(`the gate gave ${fault}`))
})
const refuse = (reason: string) => ({ _tag: "Refuse", reason }) as const
const consult = <Req>({ gate, name, timeout }: GatePiece<Req>, request: Req, context: GateContext): Effect.Effect<GateDecision<Req>> => Effect.gen(function* () {
  const { annotations } = context
  // It has all that it needs: its type asks for nothing.
  const answer = yield* askPort(wiredIn(Context.empty())(gate), {
    as: { kind: "gate", annotations }, question: () => decided(gate, request, context), isRefusal: (_): _ is never => false, timeout: limitOf(timeout), deadlineOf: annotations
  })
  switch (answer.outcome) {
    case "answered": return answer.value
    case "refused": return answer.refusal
    case "timed out": return refuse("gate-timeout")
    case "defect":
      yield* Effect.logError(`Bridger: the gate ${name} failed, so what it was asked is refused`, answer.cause)
      return refuse("gate-defect")
  }
})

export const Gate = {
  /**
   * Asks a gate, once for each call. One that dies refuses with "gate-defect", also when its draft is malformed, and one that takes too long with "gate-timeout". Interrupting the call interrupts the gate.
   * Nothing is recorded: whoever has to account for its requests does that itself, as the host does.
   */
  run: <Req>(gate: Gate<Req>, request: Req, { name, timeout }: GateOptions): Effect.Effect<GateDecision<Req>> => Effect.suspend(() => {
    checkLimits(`Gate.run of ${name}`, { timeout })
    return Effect.flatMap(Annotation.current, (bag) => consult({ gate, name, timeout }, request, { annotations: Annotations.filter(bag, "gate") }))
  }),
  /**
   * One gate of several, asked one after the other. The first that refuses ends it, and its `name` goes before the reason. One that defers does not, so that nobody is asked to approve what a later one refuses; the
   * first draft is then the answer. So list those that never defer, such as the check of a signature, before those that may.
   * Throws for an empty list, which would allow all.
   */
  all: <Req>(pieces: ReadonlyArray<GatePiece<Req>>): Gate<Req> => {
    if (pieces.length === 0) throw new Error("Gate.all: the list is empty, so nothing would be refused")
    for (const { name, timeout } of pieces) checkLimits(`Gate.all: ${name}`, { timeout })
    const inOrder = [...pieces]
    return {
      decide: (request, context) => Effect.gen(function* () {
        let deferred: GateDecision<Req> | undefined
        for (const piece of inOrder) {
          const decision = yield* consult(piece, request, context)
          switch (decision._tag) {
            case "Allow": break
            case "Refuse": return refuse(`${piece.name}: ${decision.reason}`)
            case "Defer": deferred ??= decision
          }
        }
        return deferred ?? { _tag: "Allow" }
      })
    }
  }
}

export const Draft = {
  /**
   * Whether what a draft expects still holds; `read` gives the version that a key has now, if any. Apply an approved draft only when it is "Fresh", and have a new one approved when it is "Stale".
   * Something may still change between this and the change itself, unless that compares again, as `reconcile` does with `expect`.
   */
  check: <Req, E = never, R = never>({ expected }: Draft<Req>, read: (key: string) => Effect.Effect<Option.Option<string>, E, R>): Effect.Effect<DraftCheck, E, R> =>
    Effect.map(Effect.forEach(expected, ({ key, version }) => Effect.map(read(key), (actual) => ({ key, expected: version, actual }))), (all) => {
      const mismatches = all.filter(({ actual, expected }) => !Option.contains(actual, expected))
      return mismatches.length === 0 ? { _tag: "Fresh" } : { _tag: "Stale", mismatches }
    })
}
