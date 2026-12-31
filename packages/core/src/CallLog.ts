// Who has called which service, as the application keeps it (references/core behaviour 29, BEH-BR-276 to 280; ADR-BR-044).
import { Context, Effect, Option, Schema } from "effect"
import type { AnnotationEntry } from "./Annotations.js"
import type { Actor } from "./Attribution.js"
import type { Grant, Route, ServedBy } from "./Capability.js"
import type { Consumer } from "./Interception.js"
import { forged } from "./Principal.js"

/** One service that somebody gets. */
export interface CallCapture { readonly consumer: Consumer; readonly serviceId: string; readonly provider: ServedBy; readonly route: Route }

/** A call that went to another host, or came from one. */
export interface CrossingInfo {
  readonly direction: "outbound" | "inbound"
  readonly link: string
  readonly epoch?: string
  readonly peer?: string
  /** The names of what was told of the caller, never the values. */
  readonly disclosed?: ReadonlyArray<string>
}
/** "resolve": the capability policy did not give the service. "boundary": a companion let the call go no further. */
export interface RefusalInfo { readonly stage: "resolve" | "boundary"; readonly reason: string }
export interface RevocationInfo { readonly link: string; readonly epoch?: string; readonly reason: string }
/** A named request that ran, or was answered with what is kept of an earlier run. */
export interface DispatchInfo {
  readonly command: string
  readonly digest?: string
  /** Of the input, never the input. */
  readonly inputDigest?: string
  readonly idempotencyKey?: string
  readonly replayed?: true
}
/** What an entry is about. The host itself makes "call" and, when a service was refused, "refusal"; the others are for companions. */
export type EntryInfo =
  | { readonly kind: "crossing"; readonly crossing: CrossingInfo }
  | { readonly kind: "refusal"; readonly refusal: RefusalInfo }
  | { readonly kind: "revocation"; readonly revocation: RevocationInfo }
  | { readonly kind: "dispatch"; readonly dispatch: DispatchInfo }
/** "remote": as a companion was told; the host cannot vouch for it. */
export type LoggedConsumer = Consumer | { readonly kind: "remote"; readonly principal: string; readonly host?: string }
/** "denied": the member was not granted. "refused": the call, or the service, did not come about. */
export type CallOutcome = "success" | "failure" | "defect" | "interrupted" | "denied" | "refused"
/** One line of the log. It never holds an argument, a result, a message of an error or a configuration value: those are what the log is about. */
export type CallEntry = ({ readonly kind: "call" } | EntryInfo) & {
  readonly callId: string
  readonly consumer: LoggedConsumer
  /** As the caller claims. */
  readonly actor: Actor
  readonly serviceId: string
  /** On each entry that the host itself makes. */
  readonly provider?: ServedBy
  /** On each "call". Empty for a service that is itself a function. */
  readonly member?: string
  /** The implementation that a `Broker` has chosen for the call. */
  readonly contribution?: string
  readonly outcome: CallOutcome
  /** Of a "failure": the `_tag` of the error. */
  readonly errorTag?: string
  readonly startedAt: string
  readonly durationMs: number
  readonly correlationId?: string
  /** The labels of the caller whose key declares "callLog". */
  readonly annotations?: ReadonlyArray<AnnotationEntry>
  readonly origin: "core" | { readonly companion: string }
  /** A text held half a character, which was replaced. */
  readonly sanitized?: true
}

export type OnFailure = "drop" | "refuse"
export interface CallLogShape {
  /** Whether calls of this service, by this consumer, are recorded. It cannot wait. "drop" and "refuse" decide for these calls in place of `onFailure`. One that throws has said no. */
  readonly select: (capture: CallCapture) => boolean | OnFailure
  /** Called for one entry after the other. */
  readonly record: (entry: CallEntry) => Effect.Effect<void>
  /**
   * What becomes of a call whose entry cannot be recorded. "drop", the default: the call goes on and the entry is lost, which `Host.audit.controls` counts.
   * "refuse": a call does not begin when the queue is full, and does not give its result until `record` has taken the entry; else it dies with
   * `CallLogUnavailable`. What the call did is then done all the same. A method that returns no effect cannot wait: it is only refused at the start.
   */
  readonly onFailure?: OnFailure
  /** How many entries may wait for `record`. Default 1024. */
  readonly queue?: number
}
/**
 * Gets an entry for each call of a method of a selected service. Optional, and there is no default. The host keeps no entry once `record` has it.
 *
 * It sees the calls that go through a service as the host has handed it over. A plugin that got the same object in another way is not seen, nor is
 * what a provider does by itself: so it is no complete account of who has read what.
 */
export class CallLog extends Context.Service<CallLog, CallLogShape>()("@bridger/core/CallLog") {}

/** In a call of a service a defect, and of `Host.audit.offerCallEntry` an error: the log could not take the entry, and was to refuse then. */
export class CallLogUnavailable extends Schema.TaggedError<CallLogUnavailable>()("CallLogUnavailable", {
  serviceId: Schema.String, member: Schema.optionalKey(Schema.String), why: Schema.Literals(["queue-full", "record-failed", "record-timeout", "host-closing"])
}) {
  override get message() { return `the call log could not take an entry of ${this.serviceId}${this.member === undefined ? "" : `.${this.member}`}: ${this.why}` }
}
/** The entry is not what its kind asks for. Nothing was recorded. */
export class InvalidCallEntry extends Schema.TaggedError<InvalidCallEntry>()("InvalidCallEntry", { message: Schema.String }) {}

/** What a companion says of something that the host does not see. The host fills in the rest from the fiber. */
export type OfferedCallEntry = EntryInfo & {
  /** The package that offers it, such as "@bridger/remote". */
  readonly companion: string
  readonly serviceId: string
  readonly member?: string
  /** Default: on whose behalf the fiber runs. */
  readonly consumer?: LoggedConsumer
  readonly outcome: CallOutcome
  readonly errorTag?: string
  /** Default: a new one. That of `CurrentCall` ties the entry to the call. */
  readonly callId?: string
  /** Default: now. */
  readonly startedAt?: string
  /** Default 0. */
  readonly durationMs?: number
}

/** The call of a service that the fiber answers. */
export interface CallInfo {
  /** That of the entry, if one is made. */
  readonly callId: string
  readonly consumer: Consumer
  readonly serviceId: string
  readonly member: string
  readonly grant: Grant["members"]
  /** For a broker: names the implementation that it has chosen. */
  readonly contributed: (id: string) => void
}
/** Whoever provides something here by its name is found out when it is read. */
const Carried = Context.Reference<unknown>("@bridger/core/CurrentCall", { defaultValue: Option.none }), minted = new WeakSet<object>()
const isMinted = (carried: unknown): carried is CallInfo => typeof carried === "object" && carried !== null && minted.has(carried)
/** Runs the work of one call. */
export const during = (info: CallInfo) => <A, E, R>(work: Effect.Effect<A, E, R>): Effect.Effect<A, E, R> => Effect.suspend(() => {
  minted.add(info)
  return Effect.provideService(work, Carried, info)
})
/**
 * For the provider of a service: which call it answers, by whom and under which grant, so that a proxy can send that along. Only while the effect that
 * a method has returned runs, and only where a `CapabilityPolicy` narrows the service or a `CallLog` records it.
 */
export const CurrentCall: { readonly get: Effect.Effect<Option.Option<CallInfo>> } = {
  get: Effect.flatMap(Carried, (carried) => Option.isOption(carried) && Option.isNone(carried) ? Effect.succeedNone : isMinted(carried) ? Effect.succeedSome(carried) : forged(carried))
}
