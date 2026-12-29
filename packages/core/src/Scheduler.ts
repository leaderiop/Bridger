// When the steps and the waits of the host go on (references/core behaviour 21, BEH-BR-177 and 178). Internal: the package does not export it.
import { Context, Effect } from "effect"
import type { Mutation, PluginId, StopReason } from "./Snapshot.js"

/** What a step or a wait is part of: the operation that a call asked for, or what the host does as a consequence. */
export type StepOwner = Mutation | StopReason | "system-start"

/**
 * Every build, every stop, every cleanup that runs again, and every wait for one of them goes through here. What it answers may
 * come late, so whoever has asked looks at the state again. `owner` counts when no call asked for it of that very plugin (`callFor`).
 */
export interface Scheduler {
  /** Until this step of `plugin` may begin; a cleanup that runs again is the rest of a stop. Interrupted when another one has taken its place. */
  readonly begins: (kind: "build" | "stop", plugin: PluginId, owner: StepOwner) => Effect.Effect<void>
  /** Runs `wait`, for something that `on` does, until the call or the cascade of `waiter` may go on. */
  readonly waits: <A>(on: PluginId, waiter: PluginId, owner: StepOwner, wait: Effect.Effect<A>) => Effect.Effect<A>
}
/** That of every host, unless a test holds its steps back. */
export const atOnce: Scheduler = { begins: () => Effect.void, waits: (_on, _waiter, _owner, wait) => wait }
/** Read once, when a host is made. */
export const CurrentScheduler = Context.Reference<Scheduler>("@bridger/core/internal/Scheduler", { defaultValue: () => atOnce })
