// When the steps and the waits of the host go on (references/core behaviour 21, BEH-BR-177 and 178). Internal: the package does not export it.
import { Context, Effect } from "effect"
import type { PluginId } from "./Snapshot.js"

/** Every build, every stop, and every wait for one of them goes through here. What it answers may come late, so whoever has asked looks at the state again. */
export interface Scheduler {
  /** Until this step of `plugin` may begin. Interrupted when another one has taken its place. */
  readonly begins: (kind: "build" | "stop", plugin: PluginId) => Effect.Effect<void>
  /** Runs `wait`, for something that `on` does, until the call or the cascade of `waiter` may go on. */
  readonly waits: <A>(on: PluginId, waiter: PluginId, wait: Effect.Effect<A>) => Effect.Effect<A>
}
/** That of every host, unless a test holds its steps back. */
export const atOnce: Scheduler = { begins: () => Effect.void, waits: (_on, _waiter, wait) => wait }
/** Read once, when a host is made. */
export const CurrentScheduler = Context.Reference<Scheduler>("@bridger/core/internal/Scheduler", { defaultValue: () => atOnce })
