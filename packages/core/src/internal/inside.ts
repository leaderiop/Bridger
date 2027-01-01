// What the code of a fiber is inside of, so that no loop goes round without an end. Each guard adds to its own part and looks at no other; what a run of other code keeps is for `CodeContext` to say.
import { Context } from "effect"

/** The events that have led to this, outermost first, also those of an `emit`, which has not waited for it (references/core BEH-BR-144). */
export const CurrentDispatchChain = Context.Reference<ReadonlyArray<string>>("@bridger/core/CurrentDispatchChain", { defaultValue: () => [] })

/** What cannot end before the fiber does, as it waits for its answer. */
export interface Waiters {
  /** Calls of listeners: one whose scope is closed from here would wait for itself (BEH-BR-140). */
  readonly listeners: ReadonlyArray<unknown>
  /** The registries that it is an answer to: one who asked its own again would do so for ever (BEH-BR-236). */
  readonly registries: ReadonlySet<unknown>
  /** How many times each member runs inside itself (BEH-BR-168). */
  readonly members: ReadonlyMap<string, number>
}
export const nobodyWaits: Waiters = { listeners: [], registries: new Set(), members: new Map() }
export const CurrentWaiters = Context.Reference<Waiters>("@bridger/core/CurrentWaiters", { defaultValue: () => nobodyWaits })
