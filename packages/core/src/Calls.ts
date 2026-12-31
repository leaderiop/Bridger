// Stands between a consumer and a service: only what is granted can be called, and each call has its entry (references/core BEH-BR-275, 276, 277 and 279).
import { Cause, Clock, Context, Deferred, Effect, Exit, Fiber, Predicate, Stream } from "effect"
import { during, type CallOutcome } from "./CallLog.js"
import { callerOf, isoOf, type CallLogWriter, type Slot } from "./CallLogWriter.js"
import { consumerName, type Grant, type ServedBy } from "./Capability.js"
import { CapabilityDenied } from "./Errors.js"
import { returnedBy } from "./Contract.js"
import type { Consumer } from "./Interception.js"
import { isGiving, isGroup, isService, membersOf, methodsOf, read, runningAs, viewOf, type Method, type Work } from "./internal/members.js"
import { only } from "./internal/only.js"

/** A service that somebody has. `members` can change as long as they have it (BEH-BR-281). */
export interface Granted { readonly consumer: Consumer; readonly serviceId: string; readonly provider: ServedBy; members: Grant["members"] }
/** Where the calls are recorded, and whether they depend on that. */
export interface Recorded { readonly writer: CallLogWriter; readonly policy: "drop" | "refuse" }

/** A member, or the `part` of one: of a group, or of what a method gives that does nothing else. */
interface Place { readonly of?: string; readonly name: string }
const nameOf = ({ name, of }: Place) => of === undefined ? name : `${of}.${name}`
/** One is granted by its own name, and a part also by that of the whole. */
const allows = ({ members }: Granted, place: Place) => members === "all" || members.includes(nameOf(place)) || (place.of !== undefined && members.includes(place.of))
/** Whether the member is granted, or some part of it. */
const opens = (granted: Granted, name: string) => allows(granted, { name }) || (granted.members !== "all" && granted.members.some((x) => x.startsWith(`${name}.`)))
const denied = ({ consumer, serviceId }: Granted, place: Place) => new CapabilityDenied({ serviceId, member: nameOf(place), consumer: consumerName(consumer) })
const outcomeOf = (exit: Exit.Exit<unknown, unknown>): { readonly outcome: CallOutcome; readonly errorTag?: string } => {
  if (Exit.isSuccess(exit)) return { outcome: "success" }
  const failure = exit.cause.reasons.find(Cause.isFailReason)
  if (failure) return { outcome: "failure", ...only("errorTag", Predicate.hasProperty(failure.error, "_tag") && typeof failure.error._tag === "string" ? failure.error._tag : undefined) }
  return { outcome: Cause.hasInterruptsOnly(exit.cause) ? "interrupted" : "defect" }
}

/** What a consumer calls in place of the method, which `call` runs. */
const answering = (key: Context.Key<unknown, unknown>, granted: Granted, place: Place, call: Method, nextId: Effect.Effect<string>, recorded: Recorded | undefined) => {
  const { consumer, provider, serviceId } = granted, member = nameOf(place), returned = returnedBy(key, member), of = { serviceId, member }
  const about = { kind: "call" as const, consumer, serviceId, provider, member, origin: "core" as const }

  /** One run of an effect that the method has returned, or would have. A call begins here: until then the grant can change. */
  const running = (made?: Work): Work => Effect.uninterruptibleMask((restore) => Effect.gen(function* () {
    const { members } = granted, isAllowed = made !== undefined && allows(granted, place)
    let slot: Slot | undefined, contribution: string | undefined
    if (isAllowed && recorded?.policy === "refuse") {
      const room = recorded.writer.reserve()
      if (typeof room === "string") return yield* Effect.die(recorded.writer.unavailable(of, room))
      slot = room
    }
    const callId = yield* nextId, started = yield* Clock.currentTimeMillis
    const exit = yield* Effect.exit(isAllowed ? restore(during({ callId, consumer, serviceId, member, grant: members, contributed: (id) => { contribution = id } })(made)) : Effect.die(denied(granted, place)))
    if (recorded) {
      const draft = { ...about, callId, ...(yield* callerOf), ...only("contribution", contribution), ...(isAllowed ? outcomeOf(exit) : { outcome: "denied" as const }), startedAt: isoOf(started), durationMs: (yield* Clock.currentTimeMillis) - started }
      if (slot) {
        // The entry is queued: an interruption ends only the wait for it.
        const fate = yield* restore(Deferred.await(slot.fill(draft)))
        if (fate !== "recorded") return yield* Effect.die(recorded.writer.unavailable(of, fate))
      } else yield* recorded.writer.offer(draft)
    }
    return yield* exit
  }))

  /** The entry of a call that is over when the method returns. It is made in the step of the caller, who cannot wait. */
  const over = (outcome: CallOutcome, started: number, slot?: Slot) => {
    if (!recorded) return
    const context = Fiber.getCurrent()?.context ?? Context.empty(), clock = Context.get(context, Clock.Clock)
    Effect.runSyncWith(context)(Effect.flatMap(callerOf, (caller) => {
      const draft = { ...about, ...caller, outcome, startedAt: isoOf(started), durationMs: clock.currentTimeMillisUnsafe() - started }
      return slot ? Effect.sync(() => { slot.fill(draft) }) : recorded.writer.offer(draft)
    }))
  }
  const now = () => Context.get(Fiber.getCurrent()?.context ?? Context.empty(), Clock.Clock).currentTimeMillisUnsafe()

  return (args: ReadonlyArray<unknown>): unknown => {
    const started = now()
    if (!allows(granted, place)) switch (returned) {
      case "effect": return running()
      case "stream": return Stream.unwrap(Effect.as(running(), Stream.empty))
      // An effect would pass for an answer where one is expected, and a truthy one at that.
      case "unknown": over("denied", started); throw denied(granted, place)
    }
    let slot: Slot | undefined
    if (recorded?.policy === "refuse" && returned !== "effect") {
      const room = recorded.writer.reserve()
      if (typeof room === "string") throw recorded.writer.unavailable(of, room)
      slot = room
    }
    let made: unknown
    try { made = call(...args) } catch (error) {
      over("defect", started, slot)
      throw error
    }
    if (Effect.isEffect(made)) {
      // Each run of it takes room of its own.
      slot?.free()
      return runningAs(made, running(made))
    }
    over("success", started, slot)
    return made
  }
}

const isStandIn = <S>(_: S, given: unknown): given is S => typeof given === "object"
/** What the consumer gets. `granted` names only members that `service` has, or parts of them. */
export const guarded = <S>(service: S, key: Context.Key<unknown, S>, granted: Granted, nextId: Effect.Effect<string>, recorded: Recorded | undefined): S => {
  const answer = (self: unknown, place: Place, method: Method) => answering(key, granted, place, (...args) => Reflect.apply(method, self, args), nextId, recorded)
  const guard = <A>(place: Place, granting: () => A, denying: (error: CapabilityDenied) => A): A => allows(granted, place) ? granting() : denying(denied(granted, place))
  /** All of it, where each part is granted and recorded under the name of the whole and its own. */
  const parts = (whole: object, of: string): object => viewOf(whole, {
    method: (name, method) => answer(whole, { of, name }, method),
    work: (work, name) => Effect.suspend(() => guard({ of, name }, () => work, Effect.die)),
    stream: (stream, name) => Stream.suspend(() => guard({ of, name }, () => stream, Stream.die))
  })
  const calling = (name: string, method: Method) => {
    const call = answer(service, { name }, method)
    if (!isGiving(method)) return call
    // What is done is done by the parts of what it gives, so this itself is no call to record.
    return (args: ReadonlyArray<unknown>): unknown => {
      const given: unknown = opens(granted, name) ? Reflect.apply(method, service, args) : call(args)
      return typeof given === "object" && given !== null ? parts(given, name) : given
    }
  }
  // One that is itself a function has no names that could be granted: it is there and denied.
  if (granted.members === "all" || typeof service === "function") return isService(service) ? viewOf(service, { method: calling, group: parts }) : service
  const names = granted.members, narrowed: object = {}
  if (typeof service === "object" && service !== null) {
    const target: object = service, methods = methodsOf(target)
    for (const name of membersOf(target)) {
      const method = methods.get(name), group = read(target, name)
      if (method) {
        const call = calling(name, method)
        Object.defineProperty(narrowed, name, { enumerable: true, value: (...args: ReadonlyArray<unknown>) => call(args) })
      } else if (isGroup(group)) {
        if (opens(granted, name)) Object.defineProperty(narrowed, name, { enumerable: true, value: parts(group, name) })
      } else if (names.includes(name)) Object.defineProperty(narrowed, name, { enumerable: true, get: (): unknown => Reflect.get(target, name) })
    }
  }
  const frozen: unknown = Object.freeze(narrowed)
  // What is missing was not granted, which the compiler cannot know.
  return isStandIn(service, frozen) ? frozen : service
}
