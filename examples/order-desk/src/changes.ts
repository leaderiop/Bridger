// A change to a shop: asked for with a plan, tried out, approved by somebody else, and then applied as planned or not at all.
import { Actor, Bridger, mismatchesAcrossRuns, PlanStale, Plugin, Realm, type Gate, type HostClosed, type ListOptions, type OperationRequest, type RealmRetiring, type ReconcileError, type UnknownRealm } from "@bridger/core"
import { Context, Effect, Schema, Semaphore } from "effect"
import { desiredOf, type NotInCatalog } from "./catalog.ts"
import { digestOf } from "./digest.ts"
import { Ledger, type Change, type Entries, type UnknownChange } from "./ledger.ts"
import { LIST, SHOP, type Shop } from "./shops.ts"

/** The application itself: it starts what was approved before. Nobody who asks over HTTP is a "service" of this name. */
export const DESK: Actor = { id: "desk", kind: "service" }

/** What was asked for is not to be done, or not now. */
export class ChangeRefused extends Schema.TaggedError<ChangeRefused>()("ChangeRefused", { reasons: Schema.Array(Schema.String) }) {
  override get message() { return this.reasons.join("; ") }
}
const refused = (...reasons: ReadonlyArray<string>) => new ChangeRefused({ reasons })

/** Lets through what was approved, for the shop that it was approved for. It is asked about each step, also about those that take a change back. */
export const gateOf = ({ changeOf }: Ledger["Service"]): Gate<OperationRequest> => ({
  decide: (request) => {
    const { actor, correlationId, target } = request
    if (actor.id === DESK.id && actor.kind === DESK.kind) return Effect.succeed({ _tag: "Allow" })
    // A rehearsal is of no shop.
    if (target?.realm.startsWith("ephemeral/") === true) return Effect.succeed({ _tag: "Allow" })
    return Effect.match(changeOf(correlationId), {
      onFailure: () => ({ _tag: "Refuse", reason: "nobody has asked for this change" } as const),
      onSuccess: ({ id, progress, shop }) => {
        if (shop !== target?.realm) return { _tag: "Refuse", reason: `${id} is about ${shop}` } as const
        switch (progress.state) {
          case "approved": return { _tag: "Allow" } as const
          case "waiting": return { _tag: "Defer", draft: { draftId: id, requests: [request], expected: [] } } as const
          case "applied": case "stale": case "failed": return { _tag: "Refuse", reason: `${id} is ${progress.state}` } as const
        }
      }
    })
  }
})

export class Changes extends Context.Service<Changes, {
  /** What the shop was last said to run. */
  readonly entriesOf: (shop: Shop) => Effect.Effect<Entries>
  readonly request: (asked: { readonly shop: Shop; readonly by: Actor; readonly reason: string; readonly entries: Entries }) => Effect.Effect<Change, ChangeRefused | NotInCatalog | UnknownRealm | RealmRetiring | HostClosed>
  readonly get: (id: string) => Effect.Effect<Change, UnknownChange>
  /** Runs the list in a realm of its own, with an empty database, and takes that away again. Succeeds when all of it runs. */
  readonly rehearse: (id: string, by: Actor) => Effect.Effect<void, ChangeRefused | NotInCatalog | UnknownChange>
  readonly approve: (id: string, by: Actor) => Effect.Effect<Change, ChangeRefused | UnknownChange>
  /** What has come of it is in `progress`: also "stale" or "failed", after which the shop is as it was. */
  readonly apply: (id: string, by: Actor) => Effect.Effect<Change, ChangeRefused | NotInCatalog | UnknownChange | UnknownRealm | ReconcileError>
}>()("desk/Changes") {}

/** The plan and the call that keeps to it have to have the same. */
const ALL_OR_NOTHING = { onFailure: "undo" } as const satisfies ListOptions

export const changes = Plugin.define({
  id: "desk/changes",
  requires: [Bridger.Host, Ledger],
  provides: { changes: Changes },
  meta: { version: "1.0.0", digest: await digestOf(import.meta.url) }
}, Effect.fnUntraced(function* () {
  const host = yield* Bridger.Host, ledger = yield* Ledger
  // What a change has come to is read, and written again: one at a time.
  const turns = yield* Semaphore.make(1), inTurn = <A, E>(work: Effect.Effect<A, E>) => turns.withPermit(work)
  const moved = (change: Change, progress: Change["progress"]) => Effect.as(ledger.save({ ...change, progress }), { ...change, progress })
  const approverOf = ({ id, progress }: Change) => {
    switch (progress.state) {
      case "approved": return Effect.succeed(progress.approvedBy)
      case "waiting": return Effect.fail(refused(`${id} waits for its approval`))
      case "applied": case "stale": case "failed": return Effect.fail(refused(`${id} is ${progress.state}`))
    }
  }
  return {
    changes: {
      get: ledger.changeOf,
      entriesOf: (shop) => Effect.map(ledger.entriesOf(shop), (entries) => entries ?? []),
      request: Effect.fnUntraced(function* ({ by, entries, reason, shop }) {
        const desired = yield* desiredOf(entries), realm = yield* host.realms.get(shop)
        const from = (yield* ledger.entriesOf(shop)) ?? []
        const plan = yield* realm.plan(LIST, desired, { ...ALL_OR_NOTHING, from: yield* desiredOf(from) })
        if (plan.rejected.length > 0) return yield* refused(...plan.rejected.map(({ reason }) => reason.message))
        if (plan.entries.length === 0) return yield* refused("it would change nothing")
        return yield* ledger.add({ shop, requestedBy: by, reason, entries, plan, from, progress: { state: "waiting" } })
      }),
      rehearse: Effect.fnUntraced(function* (id, by) {
        const { entries, reason } = yield* ledger.changeOf(id), plugins = yield* desiredOf(entries)
        yield* Effect.scoped(Realm.ephemeral(host, { realm: SHOP, plugins, context: { actor: by, reason, correlationId: id } })).pipe(
          Effect.mapError(({ message }) => refused(message)))
      }),
      approve: (id, by) => inTurn(Effect.gen(function* () {
        const change = yield* ledger.changeOf(id)
        if (change.progress.state !== "waiting") return yield* refused(`${id} is ${change.progress.state}`)
        if (by.kind !== "user") return yield* refused("only a person can approve a change")
        if (Actor.isWithin(change.requestedBy, by)) return yield* refused("somebody else has to approve what you or your agent have asked for")
        return yield* moved(change, { state: "approved", approvedBy: by })
      })),
      // Whoever asked may be gone before it ends. The host goes on with it all the same, and so what came of it has to be written down.
      apply: (id, by) => inTurn(Effect.uninterruptible(Effect.gen(function* () {
        const change = yield* ledger.changeOf(id), approvedBy = yield* approverOf(change)
        const desired = yield* desiredOf(change.entries), realm = yield* host.realms.get(change.shop)
        const applied: Change = { ...change, progress: { state: "applied", approvedBy, appliedBy: by } }
        // The desk may have been restarted since, and then the plan is of a host that is gone.
        const plan = yield* realm.plan(LIST, desired, { ...ALL_OR_NOTHING, from: yield* desiredOf(change.from) }), differs = mismatchesAcrossRuns(change.plan, plan)
        if (differs.length > 0) return yield* moved(change, { state: "stale", why: new PlanStale({ mismatches: differs }).message })
        const given = { ...ALL_OR_NOTHING, expect: plan, context: { actor: by, reason: change.reason, correlationId: id } }
        return yield* realm.reconcile(LIST, desired, given).pipe(
          Effect.andThen(Effect.as(ledger.saveApplied(applied), applied)),
          Effect.catchTags({
            PlanStale: ({ message }) => moved(change, { state: "stale", why: message }),
            ApplyRolledBack: ({ message }) => moved(change, { state: "failed", why: message }),
            PartialApply: ({ message }) => moved(change, { state: "failed", why: message }),
            WouldDeadlock: ({ message }) => Effect.fail(refused(message))
          }))
      })))
    }
  }
}))
