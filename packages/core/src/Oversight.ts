// What surrounds every change that somebody asks for: who asks, whether it may be, and the records of it (references/core behaviours 22, 23 and 25).
import { Cause, Deferred, Effect, Exit, Fiber, identity, Predicate, type Duration } from "effect"
import { Annotations, recorded } from "./Annotations.js"
import { Actor, checkAttribution, correlated, correlation, following, lacksReason, origin, type AttributionPolicy, type OperationContext, type OperationOptions, type Origin } from "./Attribution.js"
import type { AuditRecord, ListScope } from "./Audit.js"
import { versionOf, type AuditWriter, type RecordDraft } from "./AuditWriter.js"
import { isConfiguredAs, type Configured, type Found } from "./Configuration.js"
import type { HostControls } from "./Controls.js"
import { ApplyRolledBack, AuditUnavailable, CleanupError, HostClosed, OperationRejected, PartialApply, ReplaceRolledBack, type ReasonRequired, type Refusal, type Refused } from "./Errors.js"
import { only } from "./internal/only.js"
import { frozen } from "./internal/wellFormed.js"
import { ask, type OperationGate, type OperationRequest } from "./OperationGate.js"
import type * as Plugin from "./Plugin.js"
import type { Policy } from "./Policy.js"
import type { Wired } from "./Port.js"
import { actingOwner, refOf } from "./Principal.js"
import { logRefusal, refusalOf, refusedDigest, type RefusalListShape, type Startable } from "./RefusalList.js"
import type { Outcome, Registration } from "./Registration.js"
import { isClosing, untilClosing, type Registry } from "./Resolver.js"
import type { Mutation, PluginId, PrincipalRef } from "./Snapshot.js"

/** The attribution of a call; an undefined `correlationId` was not given. */
type Who = { readonly [K in keyof OperationContext]: OperationContext[K] | undefined } & { readonly actor: Actor } & { /** Never the caller's to say. */ readonly onBehalfOf: PrincipalRef | undefined }
/** What the gate was told of, so that its approval holds for nothing else (BEH-BR-218). */
export interface Approval {
  /** Of a call that brings its own definition, that one; else the one that was installed, if there was one. */
  readonly def: { readonly from: "call" } | { readonly from: "plugin"; readonly installed: Plugin.Installable | undefined }
  /** Absent when the call does not touch the configuration. */
  readonly against: Configured | undefined
}
/** Why the approval of a call does not cover the plugin as it is now; nothing when it does, or when no gate was asked. */
export const outdated = ({ approved }: Call, r: Registration): "definition-changed" | "config-changed" | undefined => {
  if (!approved) return undefined
  if (approved.def.from === "plugin" && approved.def.installed !== r.def) return "definition-changed"
  return approved.against && !isConfiguredAs(r, approved.against) ? "config-changed" : undefined
}
/** One call that changes something, as the change sees it. */
export interface Call extends Found {
  readonly origin: Origin
  /** When its change is recorded or approved. */
  readonly who?: Who
  /** Absent when no gate was asked. */
  readonly approved?: Approval | undefined
  /** Around every wait of which the call may still be interrupted: nothing is decided yet. */
  readonly waits: <A, E>(wait: Effect.Effect<A, E>) => Effect.Effect<A, E>
  /** Told of the plugin just before it is decided what the call does with it, or just after an `install` has brought it: of a call that has to wait and look again, the last time counts. */
  readonly finds?: (r: Registration) => void
}
/** One that is refused may as well just fail: there is nothing more to tell. */
export type Changing<A, E> = (call: Call) => Effect.Effect<Outcome<A, E>, E>
export const done = <A>(value: A): Outcome<A, never> => ({ exit: Exit.succeed(value) })
export const DONE = done(undefined), NOOP: Outcome<void, never> = { ...DONE, how: { as: "noop" } }

/** What a call is about: nothing when it is the whole host. */
export interface Subject<E> {
  readonly target?: PluginId
  /** What is there now under that name, and what a record shows of it. */
  readonly installed?: () => { readonly def: Plugin.Installable; readonly policy: Policy; readonly shown: RecordDraft["before"]; readonly holdsIrreversible: boolean } | undefined
  /** The definition it brings; else that of the plugin counts. */
  readonly def?: Plugin.Installable
  /** Of an `install`: what comes with it. */
  readonly policy?: Policy
  /** The call passes `cold: true`. */
  readonly cold?: true | undefined
  /** What can be refused before the request is recorded, and what that found out. */
  readonly check?: Effect.Effect<Found | void, E>
  /** What it would have start, if anything: the refusal list is asked about that before the gate is. */
  readonly starts?: (found: Found) => Startable | undefined
}
type Overseen<A, E> = Effect.Effect<A, E | HostClosed | Refusal>
/** Has a change attributed, approved and recorded, and answers with what became of it. */
export type Ask = <A, E>(operation: Mutation, subject: Subject<E>, change: Changing<A, E>) => Overseen<A, E>
/** The same, for whoever has to know how things were when the change was made: the approval may have taken long, and others go on meanwhile. */
export const finding = (ask: Ask, finds: NonNullable<Call["finds"]>): Ask => (operation, subject, change) => ask(operation, subject, (call) => change({ ...call, finds }))
/** The call of a `reconcile`, whose changes are calls of their own. */
export interface ListCall extends Call {
  /** For each of them: whoever answers for the list answers for it, and that was checked once. */
  readonly ask: Ask
  /** For taking back the one that `made` it. */
  readonly undoing: (made: Origin) => Ask
  /** Fails when nothing more may be changed: the host closes, or can no longer record it. */
  readonly mayGoOn: Effect.Effect<void, HostClosed | AuditUnavailable>
  /** Done once the call has ended, with its outcome on record: `overseen` sees to that, however it ends. */
  readonly ended: Effect.Effect<void>
  /** Fails when one of these needs a reason and the caller gave none. */
  readonly reasonFor: (operations: ReadonlyArray<Mutation>) => Effect.Effect<void, ReasonRequired>
}
export interface Oversight {
  /** Somebody asks for it. */
  readonly byCaller: (options: OperationOptions | undefined) => Ask
  /** Somebody asks for a `reconcile` of this list; `alsoFor` is what it would do now, for which a reason may be required. */
  readonly byList: <A, E>(options: OperationOptions | undefined, list: ListScope, alsoFor: () => ReadonlyArray<Mutation>, change: (list: ListCall) => Effect.Effect<Outcome<A, E>, E>, check?: Effect.Effect<void, E>) => Overseen<A, E>
  /** The host takes back what this call has brought, in the name of whoever made it. */
  readonly undoing: (call: Call) => Ask
  /** The host's scope ends, and nobody asked for that. */
  readonly closing: <A>(change: Changing<A, never>) => Effect.Effect<A>
  /** Waits for every `reconcile` that still owes its outcome, but no longer than this: then that is lost, and must not follow. */
  readonly endLists: (limit: Duration.Duration) => Effect.Effect<void>
  /** Until no call owes the trail a record any more, or `timeouts.audit` has passed. */
  readonly settledUp: Effect.Effect<void>
}


/** What a record says of a refusal. The call itself fails with `HostClosed` when the host closes. */
const rejection = ({ by, reason }: Refused | { readonly by: "host"; readonly reason: "host-closed" }) => ({ _tag: "OperationRejected", message: reason, refusedBy: by })

/** How many of the changes of a `reconcile` have a record of their own. */
interface Tally { children: number }
/** What a call is to others: by itself, a `reconcile`, one of the changes of that, or the host's own undo of what `made` it, as a part `of` another call. */
type Role = { readonly as: "alone" } | { readonly as: "list"; readonly list: ListScope; readonly tally: Tally; readonly ended: Deferred.Deferred<void> } | { readonly as: "entry"; readonly of: Origin; readonly tally: Tally } | { readonly as: "undo"; readonly of: Origin; readonly made: Origin; readonly tally: Tally }
/** Its target is a realm and no plugin, so that there is no definition to name. */
const isOfRealm = (operation: Mutation) => operation === "defineRealm" || operation === "retireRealm"
/** The record that it follows from. */
const causeOf = (role: Role): string | undefined => {
  switch (role.as) {
    case "alone": case "list": return undefined
    case "entry": case "undo": return role.of.recordId
  }
}

export const makeOversight = ({ attribution, audit, controls, fingerprinter, gate, nextId, redacted, refusalList, registry, withoutPorts }: {
  readonly attribution: AttributionPolicy
  readonly audit: AuditWriter | undefined
  readonly gate: Wired<OperationGate["Service"]> | undefined
  readonly refusalList: RefusalListShape | undefined
  /** Only whether there is one matters here. */
  readonly fingerprinter: unknown
  readonly controls: Pick<HostControls, "timeouts">
  readonly nextId: Effect.Effect<string>
  /** The ids of the ports that the host was made without. */
  readonly withoutPorts: ReadonlyArray<string>
  /** Makes a text of the plugin's own fit for a record. */
  readonly redacted: (tag: string, message: string) => NonNullable<AuditRecord["error"]>
  readonly registry: Pick<Registry, "life" | "catalog">
}): Oversight => {
  /** Otherwise a call can run in the fiber of its caller; not so a `reconcile`, of which an interruption would leave a part undone. */
  const isWired = audit !== undefined || gate !== undefined || fingerprinter !== undefined || refusalList !== undefined
  const errorOf = (cause: Cause.Cause<unknown>): NonNullable<AuditRecord["error"]> => {
    if (Cause.hasInterruptsOnly(cause)) return { _tag: "Interrupted", message: "caller interrupted before its intent was recorded" }
    const error = Cause.squash(cause)
    if (error instanceof CleanupError || error instanceof ReplaceRolledBack || error instanceof ApplyRolledBack || error instanceof PartialApply) return redacted(error._tag, error.message)
    if (error instanceof OperationRejected) return rejection(error.refusal)
    const text = (name: string) => Predicate.hasProperty(error, name) && typeof error[name] === "string" ? error[name] : undefined
    const _tag = text("_tag") ?? "Defect"
    return { _tag, message: text("message") || _tag }
  }
  /** What stays the same about one call that is put on record or before the gate. */
  const overseeing = (operation: Mutation, who: Who, { cold, def, installed = () => undefined, policy, starts = () => undefined, target }: Subject<unknown>, mine: string, role: Role) => {
    const { actor: { display, id, kind }, onBehalfOf, reason } = who, correlationId = who.correlationId || mine, labels = who.annotations ?? Annotations.empty, cause = causeOf(role)
    const request = { actor: { id, kind, ...only("display", display) }, ...only("reason", reason), operation, ...only("target", target), correlationId, ...only("onBehalfOf", onBehalfOf), ...only("cold", cold) }
    return {
      operation, def, installed, policy, starts, target, mine, role, labels, request, closes: operation === "shutdown", forPlugin: onBehalfOf !== undefined, acknowledges: operation === "acknowledgeAuditDegraded",
      common: { ...request, ...(audit && recorded(labels)), ...only("causationId", cause), ...only("list", role.as === "list" ? role.list : undefined), ...only("undoes", role.as === "undo" ? role.made.recordId : undefined) }
    }
  }
  type Overseeing = ReturnType<typeof overseeing>
  type Requested = Effect.Success<ReturnType<AuditWriter["add"]>>
  /** The calls that still owe the trail a record, each until its signal is done: the outcome of a shutdown comes after theirs. One whose outcome is lost is no longer among them. */
  const owing = new Map<Deferred.Deferred<void>, Overseeing>()
  const settledUp = (but?: Deferred.Deferred<void>) => Effect.suspend(() => Effect.timeoutOption(Effect.forEach([...owing.keys()].filter((over) => over !== but), Deferred.await, { discard: true }), controls.timeouts.audit))
  /** Nothing is missing from the trail. */
  const intact = (operation: Mutation) => Effect.suspend(() => {
    const trail = audit?.trail()
    return trail?.state === "degraded" ? Effect.fail(new AuditUnavailable({ operation, message: `records may be missing from the audit trail: ${trail.why}` })) : Effect.void
  })
  /** What it brings, in the words of the request for the gate and of the first record. */
  type Presented = Pick<RecordDraft, "configChange" | "configFrom" | "definition">
  const presenting = ({ def, installed, operation, target }: Overseeing, { configChange, configFrom }: Found): Presented => ({ ...only("configChange", configChange), ...only("configFrom", configFrom), ...only("definition", target && !isOfRealm(operation) ? versionOf(def ?? installed()?.def) : undefined) })
  /** The manifests are for the gate alone, and as they were given: a record has the version and the digest. */
  const manifestsOf = ({ def, installed, operation }: Overseeing, { definition }: Presented) => {
    const there = installed()?.def.manifest, brought = def ? def.manifest : there
    return { ...only("definition", definition && { ...definition, ...only("manifest", brought) }), ...only("previousManifest", operation === "replace" ? there : undefined) }
  }
  const imposedOn = ({ installed, policy = installed()?.policy }: Overseeing): Pick<OperationRequest, "allowChildren" | "mandatoryInterceptions"> => policy ? {
    allowChildren: policy.allowChildren,
    mandatoryInterceptions: policy.mandatoryInterceptions.map((x) => ({ serviceId: x.key.key, ...only("id", x.id !== undefined && registry.catalog.get(x.id) === x ? x.id : undefined) }))
  } : {}
  /** Of a `remove` or a `replace`, which are for good: what the plugin holds and no later start brings back. */
  const reversibilityOf = ({ installed, operation }: Overseeing): OperationRequest["reversibility"] =>
    (operation === "remove" || operation === "replace") && installed()?.holdsIrreversible ? "irreversible" : undefined
  const asRequested = ({ common, installed }: Overseeing, presented: Presented) =>
    ({ ...common, ...presented, ...only("before", installed()?.shown) })
  /** It has a record of its own, which the `reconcile` that it is part of counts. */
  const counted = ({ role }: Overseeing) => { if (role.as === "entry" || role.as === "undo") role.tally.children++ }
  /** The refusal list comes first: the gate is not to approve a start that cannot be. */
  const listed = Effect.fnUntraced(function* ({ starts }: Overseeing, found: Found) {
    const subject = refusalList && starts(found), reason = subject && refusalOf(refusalList, subject)
    if (!subject || reason === undefined) return undefined
    yield* logRefusal(subject, reason)
    return { by: "refusal-list", reason: refusedDigest(reason) } as const
  })
  const byGate = (o: Overseeing, presented: Presented, waits: Call["waits"]) => {
    const { operation } = o
    // A list is no change in itself: each of its changes is asked about. The application may always close its host, and a plugin may not.
    if (!gate || operation === "reconcile" || (o.closes && !o.forPlugin)) return Effect.undefined
    return ask(gate, Object.freeze({ ...frozen<Omit<OperationRequest, "annotations">>({ ...o.request, operation, ...presented, ...imposedOn(o), ...only("reversibility", reversibilityOf(o)), ...only("undo", o.role.as === "undo" ? true : undefined) }), ...manifestsOf(o, presented), annotations: Annotations.filter(o.labels, "gate") }), { closing: untilClosing(registry), timeout: controls.timeouts.gate, waits })
  }
  /** Asks whoever can refuse the call. A refusal is on record before the caller hears of it. */
  const approval = Effect.fnUntraced(function* (o: Overseeing, found: Found, presented: Presented, waits: Call["waits"]) {
    const { operation, target } = o
    const refused = (yield* listed(o, found)) ?? (yield* byGate(o, presented, waits))
    // It closes already, which is what a shutdown asks for.
    if (!refused || (o.closes && refused === "host-closed")) return
    const error = rejection(refused === "host-closed" ? { by: "host", reason: refused } : refused)
    if (audit && (yield* audit.add(() => ({ ...asRequested(o, presented), phase: "rejected", error })))) counted(o)
    return yield* refused === "host-closed" ? new HostClosed() : new OperationRejected({ operation, ...only("target", target), refusal: refused })
  })
  /** Until the request is written. A shutdown goes on without its record; nothing else does. */
  const onRecord = Effect.fnUntraced(function* ({ closes, operation }: Overseeing, requested: Requested, waits: Call["waits"]) {
    if (!audit) return
    const inTime = requested ? yield* waits(requested.written) : false
    if (!inTime && !closes) return yield* new AuditUnavailable({ operation, message: requested ? "the audit sink did not take the record of the request in time" : "too many records wait for the audit sink" })
  })
  /** The one record of how a call ended. */
  const recordOutcome = Effect.fnUntraced(function* (audit: AuditWriter, { common, installed, role }: Overseeing, { configChange, configFrom, exit, how, resumes }: Outcome<unknown, unknown>) {
    const error = Exit.isFailure(exit) ? errorOf(exit.cause) : undefined, children = role.as === "list" ? role.tally.children : undefined
    const ending = (): Pick<RecordDraft, "phase" | "noop" | "causationId"> & { readonly correlationId?: string } => {
      switch (how?.as) {
        case "joined": return { phase: "joined", correlationId: how.by.correlationId, causationId: common.correlationId }
        case "overtaken": return { phase: "superseded", ...only("causationId", how.by.recordId) }
        // So is a list of which nothing had to be changed.
        case "noop": case undefined: return error ? { phase: "failed" } : { phase: "completed", ...only("noop", how || children === 0 ? true : undefined) }
      }
    }
    yield* audit.add(() => ({ ...common, ...ending(), ...only("after", installed()?.shown), ...only("configChange", configChange), ...only("configFrom", configFrom), ...only("error", error), ...only("resumes", resumes), ...only("children", children) }))
  })
  /**
   * No change before it is approved and its request is written, and one record of how it ended, whatever becomes of the caller
   * (BEH-BR-188, 198, 203, 221). So the call runs in a fiber of the host, which an interruption reaches only in its `waits`.
   */
  const overseen = Effect.fnUntraced(function*<A, E>(operation: Mutation, who: Who, subject: Subject<E>, change: Changing<A, E>, role: Role) {
    const o = overseeing(operation, who, subject, yield* correlation, role), { check = Effect.void } = subject
    if (!o.closes && !o.acknowledges && role.as !== "undo") yield* intact(operation)
    const answered = Effect.fnUntraced(function* (found: Found, over: Deferred.Deferred<void>, waits: Call["waits"]) {
      // As the gate is told of it: the definition that is installed now, the configuration as it was at the check.
      const approved: Approval | undefined = gate && { def: o.def ? { from: "call" } : { from: "plugin", installed: o.installed()?.def }, against: found.against }, presented = presenting(o, found)
      yield* approval(o, found, presented, waits)
      const requested = audit && (yield* audit.add(() => ({ ...asRequested(o, presented), phase: "requested" })))
      if (requested) counted(o)
      const call: Call = { origin: { correlationId: o.mine, recordId: requested?.recordId, request: { operation, ...only("target", o.target) } }, who, approved, waits, ...found }
      const end = yield* Effect.exit(Effect.andThen(onRecord(o, requested, waits), Effect.suspend(() => following(call.origin)(change(call)))))
      const outcome: Outcome<A, E | AuditUnavailable> = Exit.isSuccess(end) ? end.value : { exit: Exit.failCause(end.cause) }
      // The trail of a host ends with the outcome of its shutdown.
      if (o.closes && outcome.how?.as !== "joined") yield* settledUp(over)
      if (audit && requested && owing.has(over)) yield* recordOutcome(audit, o, { ...outcome, configChange: outcome.configChange ?? found.configChange, configFrom: outcome.configFrom ?? found.configFrom })
      return yield* outcome.exit
    })
    const run = Effect.uninterruptibleMask((waits) => Effect.gen(function* () {
      const found = (yield* waits(check)) ?? {}, over = role.as === "list" ? role.ended : Deferred.makeUnsafe<void>()
      // The trail may have ended meanwhile. From here on a shutdown waits for this call.
      if (isClosing(registry) && !o.closes) return yield* new HostClosed()
      owing.set(over, o)
      return yield* Effect.ensuring(answered(found, over, waits), Effect.sync(() => {
        owing.delete(over)
        Deferred.doneUnsafe(over, Exit.void)
      }))
    }))
    return yield* Effect.uninterruptibleMask((restore) => Effect.flatMap(Effect.forkDetach(run), (fiber) => Effect.onInterrupt(restore(Fiber.join(fiber)), () => Effect.sync(() => fiber.interruptUnsafe()))))
  })
  /** When nobody records or approves anything. */
  const plain = <A, E>(origin: Origin, change: Changing<A, E>) => Effect.flatMap(change({ origin, waits: identity }), ({ exit }) => exit)
  const plainly = <A, E>(operation: Mutation, target: PluginId | undefined, change: Changing<A, E>) => Effect.flatMap(origin, (from) => {
    const mine: Origin = { ...from, request: { operation, ...only("target", target) } }
    return following(mine)(plain(mine, change))
  })
  /** A policy that the caller has and the host does not is one that the application takes to be in force. Plugins never see it: they have no service of their caller. */
  const reached = Effect.flatMap(Effect.context<never>(), ({ mapUnsafe }) => {
    const missed = withoutPorts.filter((id) => mapUnsafe.has(id))
    return missed.length === 0 ? Effect.void : Effect.die(new Error(`Bridger: ${missed.join(", ")} is provided to this call, but the host was made without it and never asks it: give it to the host, as with \`Bridger.layer({ requires: [...] }).pipe(Layer.provide(...))\`, where \`requires\` has the compiler see to it. If this host is to go without, do not provide it to whoever calls the host`))
  })
  /** What comes before every call that somebody makes: who that is, and under which id it runs. */
  const attributed = <A, E>(operation: Mutation, { context }: OperationOptions = {}, alsoFor: (() => ReadonlyArray<Mutation>) | undefined, run: (who: Who) => Overseen<A, E>): Overseen<A, E> => Effect.suspend(() => {
    if (isClosing(registry) && operation !== "shutdown") return Effect.fail(new HostClosed())
    return Effect.flatMap(Effect.andThen(operation === "shutdown" ? Effect.void : reached, actingOwner), (owner) => Effect.flatMap(checkAttribution(operation, context, operation === "acknowledgeAuditDegraded" ? { require: true, requireReason: [operation] } : attribution, alsoFor), (who) =>
      correlated(context?.correlationId, nextId)(run({ ...who, correlationId: context?.correlationId, onBehalfOf: owner && refOf(owner.running.principal) }))))
  })

  return {
    byCaller: (options) => (operation, subject, change) => attributed(operation, options, undefined, (who) => isWired ? overseen(operation, who, subject, change, { as: "alone" }) : plainly(operation, subject.target, change)),
    byList: (options, list, alsoFor, change, check) => attributed("reconcile", options, alsoFor, (who) => {
      const tally: Tally = { children: 0 }, ended = Deferred.makeUnsafe<void>()
      return overseen("reconcile", who, only("check", check && Effect.as(check, {})), (call) => change({
        ...call, ended: Deferred.await(ended),
        ask: (operation, subject, change) => isWired ? overseen(operation, who, subject, change, { as: "entry", of: call.origin, tally }) : plainly(operation, subject.target, change),
        undoing: (made) => (operation, subject, change) => isWired ? overseen(operation, who, subject, change, { as: "undo", of: call.origin, made, tally }) : plainly(operation, subject.target, change),
        mayGoOn: Effect.suspend((): Effect.Effect<void, HostClosed | AuditUnavailable> => isClosing(registry) ? Effect.fail(new HostClosed()) : intact("reconcile")),
        reasonFor: (operations) => Effect.suspend(() => lacksReason(attribution, who.reason, () => operations) ?? Effect.void)
      }), { as: "list", list, tally, ended })
    }),
    undoing: ({ origin, who }) => (operation, subject, change) => who ? overseen(operation, who, subject, change, { as: "undo", of: origin, made: origin, tally: { children: 0 } }) : plain(origin, change),
    // A trail that is broken keeps no host open, nor does a log that is. What had begun is only joined.
    closing: (change) => correlated(undefined, nextId)(audit ? Effect.catchCause(overseen("shutdown", { actor: Actor.system, annotations: undefined, correlationId: undefined, onBehalfOf: undefined, reason: undefined }, {}, change, { as: "alone" }), (cause) => Effect.andThen(Effect.catchCause(Effect.logError("Bridger: the audit trail lacks how the host closed", cause), () => Effect.void), plainly("shutdown", undefined, change))) : plainly("shutdown", undefined, change)),
    endLists: (limit) => Effect.gen(function* () {
      if (!audit) return
      const lists = () => [...owing].filter(([, { role }]) => role.as === "list")
      yield* Effect.timeoutOption(Effect.forEach(lists(), ([over]) => Deferred.await(over), { discard: true }), limit)
      for (const [over, { mine }] of lists()) {
        owing.delete(over)
        yield* audit.lose("the host closed before a reconcile had ended")
        yield* Effect.logError(`Bridger: the outcome of the reconcile ${mine} is lost: it had not ended when the host closed`)
      }
    }),
    settledUp: Effect.asVoid(settledUp())
  }
}
