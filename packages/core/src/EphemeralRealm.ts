// A realm for as long as a scope (references/core behaviour 33, BEH-BR-336).
import { type Duration, Effect, Option, type Scope } from "effect"
import { Actor, CallerContext, CurrentActor, isOfHost, type OperationContext } from "./Attribution.js"
import type { DesiredPlugin } from "./Desired.js"
import { FamilyMemberUnavailable, InvalidRealm, type HostClosed, type RealmMismatch, type RealmRetiring, type Refusal } from "./Errors.js"
import type { Host, RealmHandle } from "./Host.js"
import { defaultIdGenerator, IdGenerator } from "./IdGenerator.js"
import { checkLimits } from "./internal/duration.js"
import { only } from "./internal/only.js"
import { checkNames, type Names } from "./internal/options.js"
import { emptied, filled, logLeft, whenReady, type Why } from "./internal/ownRealm.js"
import type { RealmOptions } from "./Realm.js"

export interface EphemeralOptions {
  /** Names it in records: the realm is `ephemeral/` and this, and so ends the id of the actor that works in it. No other realm may have that name. Default: a new one of the `IdGenerator`. */
  readonly segment?: string
  /** As for `realms.open`. */
  readonly realm: RealmOptions
  readonly plugins: ReadonlyArray<DesiredPlugin>
  /** Of whoever owns the work: each change that brings the realm in and takes it out is theirs. The actor is one of the application. */
  readonly context: OperationContext
  /** How long the end may wait for who still uses a plugin, before it interrupts them. Default: the host's `timeouts.drain`. */
  readonly drain?: Duration.Input
  /** How long to wait until the plugins run. Default 30 seconds. */
  readonly activationTimeout?: Duration.Input
}
const EPHEMERAL: Names<EphemeralOptions> = { segment: true, realm: true, plugins: true, context: true, drain: true, activationTimeout: true }
export interface EphemeralRealm {
  /** `realm.use` and `realm.useAll` are for the work, and fail with `UnknownRealm` once the scope has closed. */
  readonly realm: RealmHandle
  /** For what the work itself asks of a host: its actor is the owner's, narrowed by the segment, and the correlation is the owner's. */
  readonly context: OperationContext
}

/**
 * A realm for one piece of work, such as that of an agent with tools of its own: it is there once its plugins run, and gone when the scope closes. Each change is approved and recorded as any other. When a plugin
 * does not get in, or does not run, all is taken out again and the call fails.
 * The end has to come: who still uses a plugin after `drain` is interrupted. When a gate refuses it, or somebody else has installed a plugin there, the realm stays, and the log says so at level error.
 */
export const ephemeral = (host: Host, options: EphemeralOptions): Effect.Effect<EphemeralRealm, InvalidRealm | RealmMismatch | RealmRetiring | FamilyMemberUnavailable | Refusal | HostClosed, Scope.Scope> => Effect.gen(function* () {
  checkNames("Realm.ephemeral", EPHEMERAL, options)
  const { activationTimeout = "30 seconds", drain, plugins } = options
  checkLimits("Realm.ephemeral", { activationTimeout, ...only("drain", drain) })
  const caller = yield* CallerContext.current, ids = Option.getOrElse(yield* Effect.serviceOption(IdGenerator), () => defaultIdGenerator)
  const segment = options.segment ?? (yield* ids.next), id = `ephemeral/${segment}`, list = `ephemeral:${segment}`
  const context = { ...options.context, actor: options.context.actor ?? (yield* CurrentActor) }, correlationId = context.correlationId ?? caller.correlationId
  if (segment === "" || segment.includes("/")) return yield* new InvalidRealm({ id, reason: "the segment is empty or contains \"/\"" })
  if (isOfHost(context.actor)) return yield* new InvalidRealm({ id, reason: `${context.actor.id} is no actor of the application` })
  const unavailable = (why: Why) => new FamilyMemberUnavailable({ family: "ephemeral", key: segment, why })
  return yield* Effect.uninterruptibleMask((restore) => Effect.gen(function* () {
    // The end would take that of somebody else away from them.
    if (Option.isSome(yield* Effect.option(host.realms.get(id)))) return yield* new InvalidRealm({ id, reason: "a realm of this name is there already" })
    const realm = yield* host.realms.open(id, options.realm, { context })
    const end = Effect.catch(emptied(realm, list, context, { ...only("drain", drain), onDrainTimeout: "revoke" }), logLeft(realm)).pipe(CallerContext.serve(caller))
    const made = Effect.andThen(
      Effect.mapError(filled(realm, list, plugins, context), (error) => error._tag === "HostClosed" ? error : unavailable({ reason: "rejected", error })),
      Effect.mapError(whenReady(realm, list, activationTimeout), (error) => {
        if ("reason" in error) return unavailable(error)
        return error._tag === "HostClosed" ? error : unavailable({ reason: "rejected", error })
      }))
    yield* Effect.onError(restore(made), () => end)
    yield* Effect.addFinalizer(() => end)
    return { realm, context: { actor: Actor.narrow(context.actor, segment), ...only("correlationId", correlationId) } }
  }))
})
