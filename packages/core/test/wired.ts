// The modules below a host that every other one needs, on registrations as plain data. What comes above them is for each test to say.
import { Duration, Effect, Exit } from "effect"
import type { HostSnapshot } from "../src/index.js"
import type { Status, Registration } from "../src/Registration.js"
import { makeRevisions, type Writer } from "../src/Revisions.js"
import { atOnce } from "../src/Scheduler.js"
import { makeStops } from "../src/Stops.js"
import { makeTransitions, type Transitions } from "../src/Transitions.js"
import { brief } from "./support.js"
import { world } from "./world.js"

export const limits = { buildTimeout: Duration.minutes(1), cleanup: { each: Duration.seconds(30), share: Effect.never }, drainTimeout: Duration.seconds(30) }
/** `log` has every event in short. Without `complete` and `follows` nothing is built; without `fulfil` an operation comes to nothing. */
export const wired = ({ complete = () => Effect.void, follows = () => {}, fulfil = () => Exit.void }: {
  readonly complete?: (w: Writer) => Effect.Effect<void>
  readonly follows?: (w: Writer, r: Registration, status: Status) => void
  readonly fulfil?: (transitions: Transitions, log: Array<string>, ...end: Parameters<Parameters<typeof makeStops>[0]["fulfil"]>) => ReturnType<Parameters<typeof makeStops>[0]["fulfil"]>
} = {}) => Effect.gen(function* () {
  const { add, plugins, realms, registry } = world(), log: Array<string> = []
  const revisions = yield* makeRevisions({
    hostId: "h", eventBuffer: 16, audit: undefined, complete, observe: (event) => Effect.sync(() => { log.push(brief(event)) }),
    snapshotAt: (revision): HostSnapshot => ({ hostId: "h", revision, plugins: [], availableServiceIds: [], realms: [], audit: { state: "unwired" } })
  })
  const transitions = makeTransitions({ registry, plugins, revision: revisions.current, redacted: (_tag, message) => ({ _tag, message }), follows })
  const stops = makeStops({ registry, revisions, scheduler: atOnce, transitions, telemetry: { time: () => () => {} }, nextRecordId: Effect.undefined, ...limits, fulfil: (...end) => fulfil(transitions, log, ...end) })
  return { add, log, plugins, realms, registry, revisions, stops, transitions }
})
