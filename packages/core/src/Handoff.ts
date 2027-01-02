// The state that one run of a plugin hands to the next, from the end of its drain until the next build has it or can no longer get it (references/core behaviour 34). `Ending` decides who hands on and who may still take; the value itself is known here alone.
import { Cause, Context, Duration, Effect, Exit, Fiber, Option, Predicate, Schema } from "effect"
import type { Origin } from "./Attribution.js"
import { runAs } from "./CodeContext.js"
import { mayStillTake } from "./Ending.js"
import type { HandoffLoss } from "./Events.js"
import type { HandoffStep, Injection } from "./Injection.js"
import { only } from "./internal/only.js"
import { awaitWithin, partOfChange } from "./Lifecycle.js"
import type * as Plugin from "./Plugin.js"
import { nameOf, runOf, type Activation, type Built, type Owner, type Registration } from "./Registration.js"
import { untilClosing, type Registry } from "./Resolver.js"
import type { Writer } from "./Revisions.js"
import { identified } from "./Telemetry.js"
import { about, type Transitions } from "./Transitions.js"

/** What one run has exported. No record, event, log, snapshot or error ever has anything of it (BEH-BR-348). */
export interface Exported { readonly version: string; readonly encoded: Schema.Json }
/** How a step has ended. That of a host which closes has neither failed nor succeeded: nobody would use what it makes. */
type Ended<A> = { readonly as: "done"; readonly value: A } | { readonly as: "failed" } | { readonly as: "cut short" }
/** A state that a build was given, and whose it was. */
export interface Taken { readonly exported: Exported; readonly from: Activation; readonly origin: Origin }
/** How a handoff went for the build that took it. */
export interface Handed { readonly taken: Taken; readonly received: Received }
/** How a handoff went for a build. */
export type Received =
  | { readonly as: "imported" }
  /** Nothing of the state has reached the new run, which starts without it. */
  | { readonly as: "cold"; readonly loss: HandoffLoss }
  /** It may have a part of the state, so it does not go up. */
  | { readonly as: "broken"; readonly message: string }
/** What a record says, in the words of the host: those of the plugin may quote the state. */
const SAYS: Readonly<Record<HandoffLoss, string>> = {
  HandoffExportFailed: "the plugin did not export its state",
  HandoffVersionUnaccepted: "the new definition does not read the version of the state",
  HandoffUpgradeFailed: "the state could not be upgraded to the version of the new definition",
  HandoffDecodeFailed: "the state does not fit the schema of the new definition",
  HandoffImportFailed: "the new run did not import the state",
  HandoffAbandoned: "no build came up that could have taken the state"
}

export interface Handoffs {
  /** Runs the plugin's `export`, and yields what that gives, or why there is nothing. */
  readonly exported: (owner: Owner, built: Built, handoff: Plugin.Handoff<unknown>) => Effect.Effect<Exported | HandoffLoss>
  /** The export of its run is about to begin. `keep` follows, however that goes. */
  readonly begin: (r: Registration) => void
  /** The run stops and its `export` is over: the state is held for the next build, or its loss told. */
  readonly keep: (w: Writer, from: Owner, origin: Origin, exported: Exported | HandoffLoss) => void
  readonly isHeldFor: (r: Registration) => boolean
  /** Whether a run has exported its state, or does so now, and no build has it yet, whoever may still get it. */
  readonly isOnItsWay: (r: Registration) => boolean
  /** A call that `origin` tells of wants a cold start: nobody gets what is on its way, and that is on record as what the call asked for, not as a loss. */
  readonly giveUp: (w: Writer, r: Registration, origin: Origin) => void
  /** The one record of a state that was not exported, as the call asked for a cold start. No event: nothing has arrived, and nothing was lost. */
  readonly skip: (w: Writer, r: Registration, origin: Origin) => void
  /** From here on whoever takes it tells how it went. Only while it is held. */
  readonly take: (r: Registration) => Taken | undefined
  /** The build that took it has failed, which is on record. It is held again if the call may still bring another definition back, which reads it. */
  readonly giveBack: (r: Registration, taken: Taken) => void
  /** Brings the state into a run that is built, and not yet published. */
  readonly receive: (owner: Owner, built: Built, handoff: Plugin.Handoff<unknown>, exported: Exported) => Effect.Effect<Received>
  /** The one record of a handoff, and its event: without a `loss` the state has arrived. */
  readonly tell: (w: Writer, r: Registration, origin: Origin, loss?: HandoffLoss) => void
  /** The plugin gets another definition. What was exported for that one stays, and so it does for the one that a call brings back; anything else was meant for the one that goes. */
  readonly redefines: (w: Writer, r: Registration, by: Plugin.Installable) => void
  /** Part of every change: gives up what can reach no build any more. */
  readonly sweep: (w: Writer) => void
}

/** The state of one plugin between two runs. */
type OnItsWay =
  | { readonly as: "exporting" }
  /** The export still runs, and a call has made an end of the handoff, which is on record. */
  | { readonly as: "given up" }
  | { readonly as: "held" } & Taken

/** Names the kind of failure alone: its text may quote the state, as that of a schema does. */
const kindOf = (exit: Exit.Failure<unknown, unknown>): string => {
  const thrown = Cause.squash(exit.cause)
  if (Predicate.hasProperty(thrown, "_tag") && typeof thrown._tag === "string") return thrown._tag
  return thrown instanceof Error ? thrown.name : "an error without a name"
}

export const makeHandoffs = ({ handoffTimeout, injection, note, registry }: {
  readonly registry: Registry
  readonly note: Transitions["note"]
  readonly injection: Injection
  /** For each step. */
  readonly handoffTimeout: Duration.Duration
}): Handoffs => {
  /** At most one for a plugin; almost always empty. */
  const onItsWay = new Map<Registration, OnItsWay>()
  const heldFor = (r: Registration) => {
    const mine = onItsWay.get(r)
    return mine?.as === "held" ? mine : undefined
  }

  const tell: Handoffs["tell"] = (w, r, origin, loss) => {
    note(w, "handoff", r, origin, only("error", loss && { _tag: loss, message: SAYS[loss] }))
    if (loss === undefined) { w.event({ type: "handoff-imported", ...about(r) }); return }
    w.event({ type: "handoff-lost", ...about(r), tag: loss })
    w.after(identified(nameOf(r))(Effect.logWarning(`Bridger: plugin ${r.def.id} has lost the state of its last run: ${SAYS[loss]}`)))
  }
  const skip: Handoffs["skip"] = (w, r, origin) => { note(w, "handoff", r, origin, { cold: true }) }
  const letGo = (w: Writer, r: Registration) => {
    const mine = heldFor(r)
    if (!mine) return
    onItsWay.delete(r)
    tell(w, r, mine.origin, "HandoffAbandoned")
  }

  /** One step of the plugin's own, in the services of that run. It fails too when it takes too long; the log has why. */
  const step = <A>(name: HandoffStep, owner: Owner, { services }: Built, code: Effect.Effect<A, unknown, unknown>): Effect.Effect<Ended<A>> => {
    const { registration: r } = owner, failed = (why: string) => Effect.as(Effect.logWarning(`Bridger: plugin ${r.def.id}: the ${name} of its handoff ${why}`), { as: "failed" } as const)
    const given = Effect.updateContext(code, (own: Context.Context<never>) => Context.makeUnsafe<unknown>(Context.merge(own, services).mapUnsafe))
    return Effect.gen(function* (): Effect.fn.Return<Ended<A>> {
      const fiber = yield* Effect.forkDetach(runAs({ kind: name === "export" ? "finalizers" : "build", owner })(injection.handoffOf(nameOf(r), name, given)))
      const end = yield* Effect.raceFirst(Effect.map(awaitWithin(fiber, handoffTimeout), Option.getOrElse(() => "late" as const)), Effect.as(untilClosing(registry), "closing" as const))
      if (end === "late" || end === "closing") {
        yield* Effect.forkDetach(Fiber.interrupt(fiber))
        return end === "late" ? yield* failed(`took longer than ${Duration.toMillis(handoffTimeout)} ms`) : { as: "cut short" }
      }
      return Exit.isSuccess(end) ? { as: "done", value: end.value } : yield* failed(`failed with ${kindOf(end)}. Its message may quote the state, so it is not here: log it in the step itself`)
    }).pipe(identified(nameOf(r)), partOfChange(r))
  }

  return {
    tell,
    skip,
    begin: (r) => { onItsWay.set(r, { as: "exporting" }) },
    exported: (owner, built, { export: exports, schema, version }) => Effect.map(
      step("export", owner, built, Effect.flatMap(exports, Schema.encodeUnknownEffect(Schema.toCodecJson(schema)))),
      (end) => {
        switch (end.as) {
          case "done": return { version, encoded: end.value }
          case "failed": return "HandoffExportFailed"
          case "cut short": return "HandoffAbandoned"
        }
      }),
    keep: (w, { registration: r, running: from }, origin, exported) => {
      const isGivenUp = onItsWay.get(r)?.as === "given up"
      onItsWay.delete(r)
      if (isGivenUp) return
      if (typeof exported === "string") return tell(w, r, origin, exported)
      // An operation may have come meanwhile that has no use for it: then the end of the next change lets it go (`sweep`).
      onItsWay.set(r, { as: "held", exported, from, origin })
    },
    isHeldFor: (r) => heldFor(r) !== undefined,
    isOnItsWay: (r) => onItsWay.has(r),
    giveUp: (w, r, origin) => {
      const mine = onItsWay.get(r)
      if (!mine) return
      switch (mine.as) {
        case "given up": return
        case "exporting": onItsWay.set(r, { as: "given up" }); break
        case "held": onItsWay.delete(r); break
      }
      skip(w, r, origin)
    },
    take: (r) => {
      const mine = heldFor(r)
      if (mine) onItsWay.delete(r)
      return mine
    },
    giveBack: (r, { exported, from, origin }) => { if (mayStillTake(registry, r, from)) onItsWay.set(r, { as: "held", exported, from, origin }) },
    receive: (owner, built, handoff, { encoded, version }) => Effect.gen(function* (): Effect.fn.Return<Received> {
      const isOwn = version === handoff.version, upgrade = handoff.upgrades && Object.hasOwn(handoff.upgrades, version) ? handoff.upgrades[version] : undefined
      if (!isOwn && !upgrade) return { as: "cold", loss: "HandoffVersionUnaccepted" }
      const state = upgrade && !isOwn ? yield* step("upgrade", owner, built, Effect.suspend(() => upgrade(encoded)))
        : yield* step("decode", owner, built, Schema.decodeUnknownEffect(Schema.toCodecJson(handoff.schema))(encoded))
      switch (state.as) {
        case "failed": return { as: "cold", loss: isOwn ? "HandoffDecodeFailed" : "HandoffUpgradeFailed" }
        case "cut short": return { as: "cold", loss: "HandoffAbandoned" }
        case "done": break
      }
      const { as } = yield* step("import", owner, built, Effect.suspend(() => handoff.import(state.value)))
      switch (as) {
        case "done": return { as: "imported" }
        case "failed": return { as: "broken", message: SAYS.HandoffImportFailed }
        // The host discards the run.
        case "cut short": return { as: "cold", loss: "HandoffAbandoned" }
      }
    }),
    redefines: (w, r, by) => {
      const mine = heldFor(r)
      if (mine && runOf(r) !== mine.from && r.wayBack?.asked.def !== by) letGo(w, r)
    },
    sweep: (w) => { for (const [r, mine] of onItsWay) if (mine.as === "held" && !mayStillTake(registry, r, mine.from)) letGo(w, r) }
  }
}
