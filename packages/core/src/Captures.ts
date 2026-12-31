// One service on its way to one consumer: granted, wrapped, narrowed and recorded (references/core behaviour 29, BEH-BR-273 to 276 and 281).
import { Cause, Clock, Context, type Duration, Effect, Exit, Option, Predicate, Scope, Stream } from "effect"
import { Annotations, CurrentAnnotations, withinDeadline } from "./Annotations.js"
import { Actor, CurrentActor } from "./Attribution.js"
import { callerOf, isoOf, type CallLogWriter } from "./CallLogWriter.js"
import { guarded, type Granted } from "./Calls.js"
import { consumerName, type CapabilityPolicyShape, type Grant, type ResolutionRequest, type ResolveAgain, type Route, type ServedBy } from "./Capability.js"
import { ResolutionRefused } from "./Errors.js"
import { providedBy } from "./Contract.js"
import { detached } from "./internal/detached.js"
import { grantableOf } from "./internal/members.js"
import { asApplication } from "./internal/principal.js"
import { refOf } from "./Principal.js"
import type { Provider } from "./Registration.js"
import type { PluginId } from "./Snapshot.js"
import type { Recipient } from "./Wrapping.js"

/** What brings services to one consumer. */
export interface Delivery extends Pick<Recipient, "keysFor"> {
  /** The service of `key`, as the consumer is to have it until `scope` closes. Dies with what a `wrap` throws. */
  readonly deliver: <S>(key: Context.Key<unknown, S>, from: Provider, route: Route, scope: Scope.Scope) => Effect.Effect<S, ResolutionRefused>
  /** Whether `deliver` would give an optional service now. Nothing is wrapped for that. */
  readonly wouldDeliver: (key: Context.Key<unknown, unknown>, from: Provider) => Effect.Effect<boolean>
}
export interface Captures {
  readonly deliveryTo: (recipient: Recipient) => Delivery
  /** Asks again about what somebody has, whenever the policy says so. Ends with its stream. */
  readonly followPolicy: Effect.Effect<void>
}

type Members = Grant["members"]
/** The policy may have changed since: then the answer on its way is an old one. */
interface Asking { readonly state: "asking"; isOutdated: boolean }
/** What somebody has, or is about to. */
type Capture = { readonly request: ResolutionRequest } & { at:
  | Asking
  | { readonly state: "held"; readonly granted: Granted; readonly service: unknown } }

const servedBy = ({ owner }: Provider): ServedBy => {
  if (owner === "base") return { kind: "base" }
  const { revision: _, ...provider } = refOf(owner.running.principal)
  return { kind: "plugin", ...provider }
}
const requestFor = ({ consumer }: Recipient, serviceId: string, from: Provider, route: Route): Effect.Effect<ResolutionRequest> => Effect.map(CurrentAnnotations, (annotations) => {
  const contract = from.key && providedBy(from.key)
  return { consumer, serviceId, provider: servedBy(from), route, ...(contract && { contract: { name: contract.name, version: contract.version } }), annotations: Annotations.filter(annotations, "policy") }
})
const refusalOf = ({ consumer, serviceId }: ResolutionRequest, reason: string) => new ResolutionRefused({ serviceId, consumer: consumerName(consumer), reason })
/** A policy may be written without the compiler. */
const membersIn = (grant: unknown, serviceId: string): Members | undefined => {
  if (!Predicate.hasProperty(grant, "serviceId") || !Predicate.hasProperty(grant, "members") || grant.serviceId !== serviceId) return undefined
  const { members } = grant
  if (members === "all") return members
  return Array.isArray(members) && members.every((name) => typeof name === "string") ? [...members] : undefined
}
/** Asks once. `bag` is where a deadline comes from. */
const ask = Effect.fnUntraced(function* (policy: CapabilityPolicyShape, request: ResolutionRequest, bag: Annotations, timeout: Duration.Duration): Effect.fn.Return<Members, ResolutionRefused> {
  const { annotations, serviceId } = request, limit = yield* withinDeadline(bag, timeout)
  if (limit === "past") return yield* refusalOf(request, "policy-timeout")
  const answer = yield* detached(() => policy.resolve(request)).pipe(
    asApplication, Effect.provideService(CurrentAnnotations, annotations), Effect.provideService(CurrentActor, Actor.unattributed), Effect.timeoutOption(limit))
  if (Option.isNone(answer)) return yield* refusalOf(request, "policy-timeout")
  if (Exit.isSuccess(answer.value)) return membersIn(answer.value.value, serviceId) ?? (yield* refusalOf(request, "malformed grant"))
  const refusal = Option.getOrUndefined(Exit.findErrorOption(answer.value))
  if (refusal instanceof ResolutionRefused) return yield* refusalOf(request, refusal.reason)
  yield* Effect.logError(`Bridger: the capability policy failed, so ${consumerName(request.consumer)} does not get ${serviceId}`, answer.value.cause)
  return yield* refusalOf(request, "policy-defect")
})
/** A grant of what the service does not have is none. */
const fitting = (request: ResolutionRequest, members: Members, service: unknown): Effect.Effect<Members, ResolutionRefused> => {
  const has = grantableOf(service)
  return members === "all" || members.every((name) => has.has(name)) ? Effect.succeed(members) : Effect.fail(refusalOf(request, "malformed grant"))
}
const isMeant = ({ consumers, serviceIds }: ResolveAgain, { consumer, serviceId }: ResolutionRequest) =>
  (consumers === undefined || consumers.includes(consumerName(consumer))) && (serviceIds === undefined || serviceIds.includes(serviceId))
/** Whether whoever asks this way is only told that the service is absent. */
const isSilent = (route: Route): boolean => {
  switch (route) {
    case "optional": case "whenAvailable": return true
    case "required": case "use": case "useAll": case "lease": return false
  }
}

export const makeCaptures = ({ log, nextId, policy, resolutionTimeout, tell }: {
  readonly policy: CapabilityPolicyShape | undefined
  readonly log: CallLogWriter | undefined
  readonly resolutionTimeout: Duration.Duration
  readonly nextId: Effect.Effect<string>
  /** Publishes that somebody who is not told goes without. `plugin`: the consumer, unless that is the application. */
  readonly tell: (refused: { readonly plugin?: PluginId; readonly serviceId: string; readonly route: Route }) => Effect.Effect<void>
}): Captures => {
  /** Only of a policy that can change its mind. */
  const captures = new Set<Capture>(), changes = policy?.changes
  const warn = ({ consumer, serviceId }: ResolutionRequest, { reason }: ResolutionRefused) => Effect.logWarning(`Bridger: ${consumerName(consumer)} does not get ${serviceId}: ${JSON.stringify(reason)}`)
  const published = ({ consumer, route, serviceId }: ResolutionRequest) => tell({ ...(consumer.kind === "plugin" && { plugin: { id: consumer.principal.id, realm: consumer.principal.realm } }), serviceId, route })
  /** Tells of a service that was asked for in vain since `started`. */
  const refused = (request: ResolutionRequest, started: number) => (error: ResolutionRefused) => Effect.gen(function* () {
    const { consumer, provider, route, serviceId } = request
    yield* warn(request, error)
    if (isSilent(route)) yield* published(request)
    // Nobody waits for this entry: there is nothing left that it could refuse.
    if (log && (yield* log.selected({ consumer, serviceId, provider, route })) !== undefined) yield* log.offer({
      kind: "refusal", refusal: { stage: "resolve", reason: error.reason }, consumer, serviceId, provider, ...(yield* callerOf), outcome: "refused", startedAt: isoOf(started), durationMs: (yield* Clock.currentTimeMillis) - started, origin: "core"
    })
  })

  const deliveryTo: Captures["deliveryTo"] = (recipient) => {
    const { consumer, keysFor, wrap } = recipient
    const serviceIn = <S>(key: Context.Key<unknown, S>, from: Provider) => Context.getUnsafe(from.services, key)
    /** The members that the policy grants, which `service` has. */
    const granted = Effect.fnUntraced(function* (policy: CapabilityPolicyShape, capture: Capture, service: () => unknown) {
      const started = yield* Clock.currentTimeMillis, bag = yield* CurrentAnnotations, { request } = capture
      return yield* Effect.gen(function* () {
        let members: Members, asking: Asking
        do {
          capture.at = asking = { state: "asking", isOutdated: false }
          members = yield* ask(policy, request, bag, resolutionTimeout)
        } while (asking.isOutdated)
        return yield* Effect.suspend(() => fitting(request, members, service()))
      }).pipe(Effect.tapError(refused(request, started)))
    })
    const captured = Effect.fnUntraced(function*<S>(key: Context.Key<unknown, S>, service: S, capture: Capture, members: Members, scope: Scope.Scope) {
      const { provider, route, serviceId } = capture.request, granted: Granted = { consumer, serviceId, provider, members }
      if (changes) {
        capture.at = { state: "held", granted, service }
        yield* Scope.addFinalizer(scope, Effect.sync(() => { captures.delete(capture) }))
      }
      const recorded = log && (yield* log.selected({ consumer, serviceId, provider, route }))
      return members === "all" && !changes && !recorded ? service : guarded(service, key, granted, nextId, log && recorded && { writer: log, policy: recorded })
    })
    const deliver = Effect.fnUntraced(function*<S>(key: Context.Key<unknown, S>, from: Provider, route: Route, scope: Scope.Scope): Effect.fn.Return<S, ResolutionRefused> {
      const capture: Capture = { request: yield* requestFor(recipient, key.key, from, route), at: { state: "asking", isOutdated: false } }
      let made: { readonly service: S } | undefined
      const service = () => (made ??= { service: wrap(key, serviceIn(key, from)) }).service
      if (!policy) return yield* captured(key, service(), capture, "all", scope)
      if (changes) captures.add(capture)
      return yield* Effect.flatMap(granted(policy, capture, service), (members) => captured(key, service(), capture, members, scope)).pipe(Effect.onError(() => Effect.sync(() => { captures.delete(capture) })))
    })
    return {
      keysFor,
      deliver: (key, from, route, scope) => policy || log ? deliver(key, from, route, scope) : Effect.sync(() => wrap(key, serviceIn(key, from))),
      wouldDeliver: (key, from) => !policy ? Effect.succeed(true) : Effect.flatMap(requestFor(recipient, key.key, from, "optional"), (request) =>
        Effect.match(granted(policy, { request, at: { state: "asking", isOutdated: false } }, () => serviceIn(key, from)), { onFailure: () => false, onSuccess: () => true }))
    }
  }

  const askAgain = (policy: CapabilityPolicyShape, capture: Capture): Effect.Effect<void> => Effect.suspend(() => {
    const { at, request } = capture
    switch (at.state) {
      case "asking": at.isOutdated = true; return Effect.void
      case "held": return ask(policy, request, Annotations.empty, resolutionTimeout).pipe(
        Effect.flatMap((members) => fitting(request, members, at.service)),
        Effect.catch((error) => Effect.as(captures.has(capture) ? Effect.andThen(warn(request, error), published(request)) : Effect.void, [])),
        Effect.map((members) => { at.granted.members = members }))
    }
  })
  return {
    deliveryTo,
    followPolicy: !policy || !changes ? Effect.void : Effect.flatMap(
      Effect.exit(asApplication(Stream.runForEach(changes, (again) => Effect.forEach([...captures].filter(({ request }) => isMeant(again, request)), (capture) => askAgain(policy, capture), { concurrency: "unbounded", discard: true })))),
      (end) => Effect.logError("Bridger: `changes` of the capability policy is over, so grants stay as they are now", Exit.isFailure(end) ? end.cause : Cause.empty))
  }
}
