// Stands between a consumer and a service: only what is granted can be called, and each call has its entry (references/core BEH-BR-275, 276, 277 and 279).
import { Cause, type Context, Effect, Exit, Predicate, Stream } from "effect"
import { during } from "./CallLog.js"
import type { CallEnd, CallLogWriter, CallSubject } from "./CallLogWriter.js"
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
const endOf = (exit: Exit.Exit<unknown, unknown>): CallEnd => {
  if (Exit.isSuccess(exit)) return { outcome: "success" }
  const failure = exit.cause.reasons.find(Cause.isFailReason)
  if (failure) return { outcome: "failure", ...only("errorTag", Predicate.hasProperty(failure.error, "_tag") && typeof failure.error._tag === "string" ? failure.error._tag : undefined) }
  return { outcome: Cause.hasInterruptsOnly(exit.cause) ? "interrupted" : "defect" }
}

/** What a consumer calls in place of the method, which `call` runs. */
const answering = (key: Context.Key<unknown, unknown>, granted: Granted, place: Place, call: Method, nextId: Effect.Effect<string>, recorded: Recorded | undefined) => {
  const { consumer, provider, serviceId } = granted, member = nameOf(place), returned = returnedBy(key, member)
  const of: CallSubject = { kind: "call", consumer, serviceId, provider, member, origin: "core" }

  /** One run of an effect that the method has returned, or would have. A call begins here: until then the grant can change. */
  const running = (made?: Work): Work => Effect.suspend(() => {
    const { members } = granted
    // Nothing runs, so the entry of a denied call changes nothing for anybody: it follows "drop".
    if (made === undefined || !allows(granted, place)) {
      const deny = () => Effect.die(denied(granted, place))
      return recorded ? Effect.flatten(Effect.orDie(recorded.writer.during("drop", of, deny, () => ({ outcome: "denied" })))) : deny()
    }
    let contribution: string | undefined
    const run = (callId: string) => during({ callId, consumer, serviceId, member, grant: members, contributed: (id) => { contribution = id } })(made)
    return recorded ? Effect.flatten(Effect.orDie(recorded.writer.during(recorded.policy, of, run, (exit) => ({ ...only("contribution", contribution), ...endOf(exit) })))) : Effect.flatMap(nextId, run)
  })
  const deny = () => { throw denied(granted, place) }

  return (args: ReadonlyArray<unknown>): unknown => {
    if (!allows(granted, place)) switch (returned) {
      case "effect": return running()
      case "stream": return Stream.unwrap(Effect.as(running(), Stream.empty))
      // An effect would pass for an answer where one is expected, and a truthy one at that.
      case "unknown": return recorded ? recorded.writer.duringSync("drop", of, deny, () => ({ outcome: "denied" })) : deny()
    }
    const run = () => call(...args)
    // An effect is a call each time that it runs, and takes room then.
    const made = recorded ? recorded.writer.duringSync(returned === "effect" ? "drop" : recorded.policy, of, run, (exit) => Exit.isSuccess(exit) && Effect.isEffect(exit.value) ? undefined : endOf(exit)) : run()
    return Effect.isEffect(made) ? runningAs(made, running(made)) : made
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
