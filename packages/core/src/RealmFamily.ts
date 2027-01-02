// A realm for each key, made when it is first used and given back when nobody uses it (references/core behaviour 33, BEH-BR-329 to 334, 338).
import { Cause, Context, Deferred, type Duration, Effect, Exit, Fiber, type Scope, type Stream } from "effect"
import { CallerContext, type OperationContext, type OperationOptions } from "./Attribution.js"
import { runAsMaker } from "./CodeContext.js"
import type { DesiredPlugin } from "./Desired.js"
import { FamilyEvictionError, FamilyMemberUnavailable, RealmMismatch, type HostClosed, type UnknownRealm, type UseError } from "./Errors.js"
import { OPERATION } from "./Handle.js"
import type { Host, RealmHandle } from "./Host.js"
import { checkLimits, limitOf } from "./internal/duration.js"
import { makeNotices, type Numbered } from "./internal/feeds.js"
import { idProblem } from "./internal/idProblem.js"
import { only } from "./internal/only.js"
import { checkNames, withNames, type Names } from "./internal/options.js"
import { emptied, filled, logLeft, readinessIn, whenReady, type EmptyError, type Why } from "./internal/ownRealm.js"
import { HeldPlugins, type ServiceOptions } from "./Lease.js"
import type * as Plugin from "./Plugin.js"
import { differingIn, realmOf, type RealmOptions } from "./Realm.js"

/** What a member has of `RealmOptions`: its plugins provide what it isolates, and nothing to anybody else. */
export interface MemberOptions extends RealmOptions { readonly provideNonIsolated?: "refuse" }
export interface FamilyOptions<K extends string> {
  /** The realm of a key is `id/key`, as records and snapshots have it. A host may have one family of that id at a time: two would take out what the other has put in. */
  readonly id: string
  /** The same for one key each time that it is asked, which each `use` does: a function in it is the same only if it is the same object, so make those once and keep them. */
  readonly realm: (key: K) => MemberOptions
  /** What runs in the realm of that key. Asked when a member is made, and not again before that has been taken out. */
  readonly plugins: (key: K) => ReadonlyArray<DesiredPlugin>
  /** Each change that the family makes is made in this context, and never in that of who calls `use`. What it leaves out is that of the fiber that makes the family. */
  readonly context: OperationContext
  /** A member that no call has used for so long is taken out, unless one of its plugins has failed. Default: "never". */
  readonly idleAfter?: Duration.Input | "never"
  /** How long taking one out may wait for who still uses a plugin of it. Default: the host's `timeouts.drain`. */
  readonly drain?: Duration.Input
  /** How long a call waits until the plugins of its member run. Default 30 seconds. */
  readonly activationTimeout?: Duration.Input
}
const FAMILY: Names<FamilyOptions<string>> = { id: true, realm: true, plugins: true, context: true, idleAfter: true, drain: true, activationTimeout: true }

/** "creating": not all of its plugins run yet. "failed": one of them has failed or was refused, or did not get in. "evicting": it is being taken out, or that did not get to its end, and is tried again when it has been idle once more. */
export type MemberStatus = "creating" | "ready" | "failed" | "evicting"
export interface FamilyMember<K extends string> {
  readonly key: K
  readonly realm: string
  readonly status: MemberStatus
  /** The calls of `use` that use it now, or wait for it. */
  readonly holders: number
}
/** "incomplete": a plugin was still in use when the time was up. "realm-kept": its plugins are gone, and the realm stays for those of somebody else. "refused": anything else was in the way, such as a gate. */
export type EvictionOutcome = "completed" | "incomplete" | "realm-kept" | "refused"
/** A member was to be taken out. */
export interface FamilyEvent<K extends string> extends Numbered {
  readonly type: "family-eviction"
  readonly family: string
  readonly key: K
  readonly outcome: EvictionOutcome
}
export interface RealmFamily<K extends string> {
  /**
   * `useAll` of the realm of that key, which is made first if it is not there, or is just being taken out. Calls that come at the same time share that. When a plugin does not get in or does not run, the
   * call fails with `FamilyMemberUnavailable`, which says why. A member that was rejected is not made again before a `reset`; one with a plugin that failed is ready again also once somebody has had that start, as by `retry`.
   * To interrupt the call does not stop what it has made necessary. `options` are those of `useAll`, and count from when the plugins run.
   */
  readonly use: <const Keys extends Plugin.NamedKeys, A, E, R>(key: K, keys: Keys, run: (services: Plugin.ServicesOf<Keys>) => Effect.Effect<A, E, R>, options?: ServiceOptions) =>
    Effect.Effect<A, E | UseError | UnknownRealm | FamilyMemberUnavailable, R>
  /** Those that are there, each as it is now. */
  readonly members: Effect.Effect<ReadonlyArray<FamilyMember<K>>>
  /** Each time that one was to be taken out, for whatever reason, for whoever listens then. Ends with the family. */
  readonly events: Stream.Stream<FamilyEvent<K>>
  /** Takes the member out now, whatever its state: the next `use` makes it anew. It waits `drain` for who still uses it, and interrupts nobody. Nothing is done for a key without a member. Default context: that of the family. */
  readonly evict: (key: K, options?: OperationOptions) => Effect.Effect<void, FamilyEvictionError>
  /** `evict` of one that has failed, by somebody who answers for it: the next `use` runs its builds again. */
  readonly reset: (key: K, options: Required<OperationOptions>) => Effect.Effect<void, FamilyEvictionError>
}

/** What a member is made of. It gets the same again as long as not all of that is gone: definitions made anew would replace those that still run. */
interface Made { readonly options: RealmOptions; readonly plugins: ReadonlyArray<DesiredPlugin> }
interface There extends Made { readonly realm: RealmHandle }
/** Done once the member is at its next stage, whichever that is. */
interface Passing { readonly over: Deferred.Deferred<void> }
/** What the family does with a member, or has done last. Whether its plugins run is for the host to say. */
type Stage =
  | { readonly is: "absent" }
  | { readonly is: "creating" } & Passing
  | { readonly is: "in"; readonly there: There }
  /** It was not made, and is not before somebody evicts it. Whoever wants it gets `answer`. */
  | { readonly is: "refused"; readonly answer: Effect.Effect<never, FamilyMemberUnavailable | HostClosed>; readonly there: There | undefined }
  | { readonly is: "evicting"; readonly there: There } & Passing
  /** An eviction has not got to its end: some of its plugins may be gone. */
  | { readonly is: "left"; readonly there: There }
interface Member<K extends string> {
  readonly key: K
  readonly id: string
  stage: Stage
  holders: number
  /** Waits until it was idle for long enough. Only while nobody holds it, and it is "in" or "left". */
  idling: Fiber.Fiber<void> | undefined
}
const ABSENT: Stage = { is: "absent" }
const outcomeOf = (exit: Exit.Exit<void, EmptyError>): EvictionOutcome => Exit.match(exit, {
  onSuccess: () => "completed",
  onFailure: (cause) => {
    const error = cause.reasons.find((x) => x._tag === "Fail")?.error
    if (error?._tag === "RealmInUse") return "realm-kept"
    return error?._tag === "ListNotApplied" && error.report.rejected.every(({ reason }) => reason._tag === "DrainTimeout") ? "incomplete" : "refused"
  }
})
const isKey = (key: string) => idProblem(key) === undefined && !key.includes("/") && !key.startsWith("bridger:")

/**
 * A realm for each key, such as one for each customer or workspace, for keys that nobody knows beforehand. Each change is approved and recorded as any other. When the scope closes all members are taken out, and who still uses one after `drain` is interrupted.
 * A realm decides which provider a service means, and keeps nothing else apart: see `RealmOptions`.
 */
export const family = <K extends string>(host: Host, options: FamilyOptions<K>): Effect.Effect<RealmFamily<K>, never, Scope.Scope> => Effect.gen(function* () {
  checkNames("Realm.family", FAMILY, options)
  const { activationTimeout = "30 seconds", context, drain, id, idleAfter = "never" } = options, problem = idProblem(id)
  if (problem !== undefined) throw new Error(`Realm.family: the ${problem}`)
  checkLimits(`Realm.family ${id}`, { activationTimeout, ...only("drain", drain), ...(idleAfter !== "never" && { idleAfter }) })
  const members = new Map<K, Member<K>>(), notices = yield* makeNotices<Omit<FamilyEvent<K>, keyof Numbered>>(), maker = yield* CallerContext.current
  const asMaker = runAsMaker(yield* Effect.context<never>())
  let isClosed = false
  /** Goes on without whoever made it necessary. */
  const onItsOwn = <A>(work: Effect.Effect<A>, waiter?: Context.Context<never>) => Effect.forkDetach(asMaker(waiter)(CallerContext.serve(maker)(work)), { startImmediately: true })
  const listOf = (member: Member<K>) => `family:${member.id}`
  const unavailable = (key: K, why: Why) => new FamilyMemberUnavailable({ family: id, key, why })
  const optionsOf = (key: K): RealmOptions => ({ ...options.realm(key), provideNonIsolated: "refuse" })

  // ---- when nobody uses it
  const stirs = (member: Member<K>) => { member.idling?.interruptUnsafe(); member.idling = undefined }
  /** Nobody holds it any more, or it has come to another stage. */
  const rests = (member: Member<K>): Effect.Effect<void> => Effect.suspend(() => {
    if (member.holders > 0 || isClosed) return Effect.void
    switch (member.stage.is) {
      // These come here again at their end.
      case "creating": case "evicting": return Effect.void
      // It has to be seen.
      case "refused": return Effect.void
      case "absent": return Effect.sync(() => { members.delete(member.key) })
      case "in": case "left": return idles(member, member.stage)
    }
  })
  const idles = (member: Member<K>, stage: Extract<Stage, { is: "in" | "left" }>): Effect.Effect<void> => idleAfter === "never" ? Effect.void : Effect.map(onItsOwn(Effect.gen(function* () {
    yield* Effect.sleep(limitOf(idleAfter))
    const status = yield* statusOf(member)
    // From here on it is an eviction, or the next wait, and not what `stirs` ends.
    member.idling = undefined
    // One that failed has to be seen, and may yet recover.
    yield* status === "failed" ? rests(member) : Effect.asVoid(evicting(member, stage, { context }))
  })), (idling) => { member.idling = idling })

  // ---- from one stage to the next
  /** `work` gives the next stage, and what whoever asked for it gets. All that wait for its end go on then. */
  const passing = <A>(member: Member<K>, stage: (passing: Passing) => Stage, work: Effect.Effect<readonly [Stage, A]>, waiter?: Context.Context<never>): Effect.Effect<Fiber.Fiber<A>> => Effect.suspend(() => {
    const over = Deferred.makeUnsafe<void>()
    stirs(member)
    member.stage = stage({ over })
    return onItsOwn(Effect.flatMap(work, ([next, answer]) => {
      member.stage = next
      return Effect.as(Effect.andThen(Deferred.succeed(over, undefined), rests(member)), answer)
    }), waiter)
  })
  const creating = (member: Member<K>, { options, plugins }: Made) => Effect.suspend(() => {
    const { key } = member
    let there: There | undefined
    const refused = (answer: Effect.Effect<never, FamilyMemberUnavailable | HostClosed>): Stage => ({ is: "refused", answer, there })
    const made = Effect.gen(function* () {
      const realm = yield* host.realms.open(member.id, options, { context })
      there = { realm, options, plugins }
      yield* filled(realm, listOf(member), plugins, context)
      return { is: "in", there } satisfies Stage
    })
    return passing(member, (passing) => ({ is: "creating", ...passing }), Effect.map(Effect.matchCause(made, {
      onSuccess: (stage): Stage => stage,
      onFailure: (cause): Stage => {
        const failed = cause.reasons.find((x) => x._tag === "Fail")
        // Such as of a gate that throws: each call dies of it, and none asks again.
        if (!failed) return refused(Effect.failCause(Cause.fromReasons(cause.reasons.filter((x) => x._tag !== "Fail"))))
        const { error } = failed
        switch (error._tag) {
          // Somebody has retired it meanwhile, so it begins anew.
          case "UnknownRealm": return ABSENT
          case "HostClosed": return refused(Effect.fail(error))
          case "RealmMismatch": return refused(Effect.fail(unavailable(key, { reason: "options-changed", error })))
          case "InvalidRealm": case "RealmRetiring": case "ListNotApplied": case "WouldDeadlock": case "Unattributed": case "ReasonRequired": case "AuditUnavailable": case "OperationRejected":
            return refused(Effect.fail(unavailable(key, { reason: "rejected", error })))
        }
      }
    }), (stage) => [stage, undefined] as const))
  })
  /** Gives how it went. `closes`: it has to end. */
  const evicting = (member: Member<K>, before: Extract<Stage, { readonly there: There | undefined }> & { readonly there: There }, how: { readonly context: OperationContext; readonly waiter?: Context.Context<never>; readonly closes?: true }) => Effect.flatMap(passing(
    member, (passing) => ({ is: "evicting", there: before.there, ...passing }),
    Effect.gen(function* () {
      const exit = yield* Effect.exit(emptied(before.there.realm, listOf(member), how.context, { ...only("drain", drain), ...(how.closes && { onDrainTimeout: "revoke" }) })), outcome = outcomeOf(exit)
      if (how.closes && Exit.isFailure(exit)) yield* Effect.catchCause(Effect.catch(exit, logLeft(before.there.realm)), (cause) => Effect.logError(`Bridger: realm ${member.id} is not taken out`, cause))
      else yield* (outcome === "completed" ? Effect.logDebug : Effect.logWarning)(`Bridger: eviction of ${member.id}: ${outcome}`, ...(Exit.isFailure(exit) ? [exit.cause] : []))
      yield* notices.tell({ type: "family-eviction", family: id, key: member.key, outcome })
      return [nextAfter(before, outcome), exit] as const
    }), how.waiter), Fiber.join)
  const nextAfter = (before: Stage & { readonly there: There }, outcome: EvictionOutcome): Stage => {
    switch (outcome) {
      case "completed": case "realm-kept": return ABSENT
      // One that was not made stays so until it is out.
      case "incomplete": case "refused": return before.is === "refused" ? before : { is: "left", there: before.there }
    }
  }

  // ---- for whoever calls
  const statusOf = (member: Member<K>): Effect.Effect<MemberStatus> => {
    const { stage } = member
    switch (stage.is) {
      case "absent": case "creating": return Effect.succeed("creating")
      case "refused": return Effect.succeed("failed")
      case "evicting": case "left": return Effect.succeed("evicting")
      case "in": return Effect.match(stage.there.realm.snapshot, {
        // Somebody has retired it: the next call makes it anew.
        onFailure: (): MemberStatus => "creating",
        onSuccess: (snapshot) => {
          switch (readinessIn(snapshot, listOf(member))) {
            case "ready": return "ready"
            case "on its way": return "creating"
            case "failed": case "refused": return "failed"
          }
        }
      })
    }
  }
  /** Whether the fiber uses a plugin of it: who waits for that to end would wait for it. */
  const isHeldByCaller = (member: Member<K>) => Effect.map(HeldPlugins, (holds) => holds.some(({ isOver, plugin }) => plugin.realm === member.id && !isOver()))
  /** Its realm, once all its plugins are ready. */
  const entered = (member: Member<K>): Effect.Effect<RealmHandle, FamilyMemberUnavailable | HostClosed> => Effect.gen(function* () {
    while (true) {
      if (isClosed) return yield* unavailable(member.key, { reason: "closed" })
      const { stage } = member
      switch (stage.is) {
        case "refused": return yield* stage.answer
        case "evicting":
          // The host says what it can still have.
          if (yield* isHeldByCaller(member)) return stage.there.realm
          yield* Deferred.await(stage.over)
          break
        case "creating": yield* Deferred.await(stage.over); break
        // These are the application's, and die with the call that asks for them.
        case "absent": yield* creating(member, { options: optionsOf(member.key), plugins: options.plugins(member.key) }); break
        case "left": case "in": {
          const differs = differingIn(realmOf(member.id, stage.there.options), realmOf(member.id, optionsOf(member.key)))
          if (differs.length > 0) return yield* unavailable(member.key, { reason: "options-changed", error: new RealmMismatch({ id: member.id, differs }) })
          if (stage.is === "left") { yield* creating(member, stage.there); break }
          const error = yield* Effect.match(whenReady(stage.there.realm, listOf(member), activationTimeout), { onFailure: (error) => error, onSuccess: () => undefined })
          // It is being taken out, so what its plugins do says nothing about the next ones.
          if (member.stage !== stage) break
          if (error === undefined) return stage.there.realm
          if ("reason" in error) return yield* unavailable(member.key, error)
          if (error._tag === "HostClosed") return yield* error
          member.stage = ABSENT // somebody has retired its realm
        }
      }
    }
  })
  const evict = (key: K, context: OperationContext): Effect.Effect<void, FamilyEvictionError> => Effect.gen(function* () {
    const member = members.get(key), waiter = yield* Effect.context<never>()
    while (member) {
      const { stage } = member
      switch (stage.is) {
        case "absent": return
        case "creating": yield* Deferred.await(stage.over); break
        case "evicting":
          if (yield* isHeldByCaller(member)) return yield* failedToEvict(key)(emptied(stage.there.realm, listOf(member), context, { ...only("drain", drain) }))
          yield* Deferred.await(stage.over)
          break
        case "refused": {
          const { there } = stage
          if (there) return yield* failedToEvict(key)(Effect.flatten(evicting(member, { ...stage, there }, { context, waiter })))
          member.stage = ABSENT
          return yield* rests(member)
        }
        case "in": case "left": return yield* failedToEvict(key)(Effect.flatten(evicting(member, stage, { context, waiter })))
      }
    }
  })
  const failedToEvict = (key: K) => Effect.mapError((error: EmptyError) => new FamilyEvictionError({ family: id, key, error }))

  yield* Effect.addFinalizer((): Effect.Effect<void> => Effect.gen(function* () {
    isClosed = true
    const waiter = yield* Effect.context<never>()
    yield* Effect.forEach([...members.values()], (member) => Effect.gen(function* () {
      stirs(member)
      // Each of these ends: the one is a call of the host, and the other waits for `drain` at most.
      while (member.stage.is === "creating" || member.stage.is === "evicting") yield* Deferred.await(member.stage.over)
      const { stage } = member
      if (stage.is !== "absent" && stage.there) yield* evicting(member, { ...stage, there: stage.there }, { context, waiter, closes: true })
    }), { concurrency: "unbounded", discard: true })
    members.clear()
    yield* notices.end
  }))
  return {
    use: (key, keys, run, options) => Effect.suspend(() => {
      if (!isKey(key)) return Effect.fail(unavailable(key, { reason: "invalid-key" }))
      if (isClosed) return Effect.fail(unavailable(key, { reason: "closed" }))
      return Effect.acquireUseRelease(Effect.sync(() => {
        const member = members.get(key) ?? { key, id: `${id}/${key}`, stage: ABSENT, holders: 0, idling: undefined }
        members.set(key, member)
        stirs(member)
        member.holders++
        return member
      }), (member) => Effect.flatMap(entered(member), (realm) => realm.useAll(keys, run, options)), (member) => { member.holders--; return rests(member) })
    }),
    members: Effect.suspend(() => Effect.forEach([...members.values()], (member) => Effect.map(statusOf(member), (status) => ({ key: member.key, realm: member.id, status, holders: member.holders })))),
    events: notices.stream,
    evict: (key, options) => withNames(`Realm.family ${id}: evict`, OPERATION, options)(evict(key, options?.context ?? context)),
    reset: (key, { context }) => evict(key, context)
  }
})
