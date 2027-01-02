// What the host tells the application's own metrics, traces and logs (references/core behaviour 13, BEH-BR-116 and 117).
import { Clock, Context, Duration, Effect, Metric } from "effect"
import { whyInactive } from "./Errors.js"
import type { HostEvent } from "./Events.js"
import type { PluginId, PluginState } from "./Snapshot.js"

// Attributes come from small fixed sets, never from a plugin's name: each value is a series that a backend keeps for good.
const plugins = Metric.gauge("bridger.plugins", { description: "Installed plugins, by state" })
const builds = Metric.timer("bridger.plugin.build.duration", { description: "How long builds took, by outcome" })
const transitions = Metric.counter("bridger.plugin.transitions", { description: "Changes of a plugin's state, by what they led from and to and what caused them", incremental: true })
const drains = Metric.counter("bridger.plugin.drain.timeouts", { description: "Stops that still met leases at their limit, by what they did then", incremental: true })
const times = {
  hold: Metric.timer("bridger.lease.duration", { description: "How long leases were held" }),
  wait: Metric.timer("bridger.lease.wait.duration", { description: "How long stopping plugins waited for their leases to end" })
}

export interface Telemetry {
  /** The state of every plugin there is now. */
  readonly show: (states: ReadonlyArray<PluginState>) => void
  readonly record: (event: HostEvent) => Effect.Effect<void>
  /** Begins to time a lease, or a stop's wait for leases; the result ends that. */
  readonly time: (what: keyof typeof times) => () => void
}

/** Measures where the host was made, whoever calls it: what one caller adds another takes away again. */
export const makeTelemetry = (context: Context.Context<never>): Telemetry => {
  const shown = new Map<PluginState, number>(), clock = Context.get(context, Clock.Clock)
  return {
    // By difference, as several hosts may share the gauge.
    show: (states) => {
      const counts = new Map(Array.from(shown.keys(), (state) => [state, 0]))
      for (const state of states) counts.set(state, (counts.get(state) ?? 0) + 1)
      for (const [state, count] of counts) {
        const change = count - (shown.get(state) ?? 0)
        if (change !== 0) Metric.withAttributes(plugins, { state }).modifyUnsafe(change, context)
        shown.set(state, count)
      }
    },
    record: (event) => {
      const say = (text: string) => "plugin" in event && event.plugin ? identified(event.plugin)(Effect.logInfo(`Bridger: plugin ${event.plugin.id} ${text}`)) : Effect.void
      switch (event.type) {
        case "plugin-installed": return say(`is installed, ${event.state}`)
        case "plugin-removed": return say("is removed")
        case "state-changed": {
          const { from, to, trigger } = event
          Metric.withAttributes(transitions, { from, to, trigger }).updateUnsafe(1, context)
          return say(`went from ${from} to ${to} (${trigger})`)
        }
        case "plugin-stalled": return identified(event.plugin)(Effect.logWarning(`Bridger: plugin ${event.plugin.id} still ${whyInactive({ ...event.plugin, state: "waiting", waitsFor: event.waitsFor })}`))
        case "contributions-missing": return identified(event.plugin)(Effect.logWarning(`Bridger: plugin ${event.plugin.id} is active, and has not added what its manifest says that it contributes: ${event.contributions.map(({ id, registry }) => `${id} to ${registry}`).join(", ")}`))
        case "build-finished": Metric.withAttributes(builds, { outcome: event.outcome }).updateUnsafe(Duration.millis(event.durationMs), context); return Effect.void
        case "drain-timeout": Metric.withAttributes(drains, { outcome: event.stop.state }).updateUnsafe(1, context); return Effect.void
        case "lease-revoked": Metric.withAttributes(drains, { outcome: "revoked" }).updateUnsafe(1, context); return Effect.void
        // Neither measured nor logged here: whoever wants them reads `Host.events`.
        case "config-rejected": case "config-updated": case "build-started": case "build-flapping": case "runtime-failure":
        case "stop-parked": case "stop-resumed": case "stop-aborted": case "lease-timeout": case "listener-failed": case "listener-overflow":
        case "handoff-imported": case "handoff-lost": case "plugin-triggered": case "plugin-idled": case "held-event-dropped": case "child-refused": case "resolution-refused":
        case "reconcile-partial": case "audit-degraded": case "audit-acknowledged": case "closed": return Effect.void
      }
    },
    time: (what) => {
      const began = clock.monotonicTimeNanosUnsafe()
      return () => { times[what].updateUnsafe(Duration.nanos(clock.monotonicTimeNanosUnsafe() - began), context) }
    }
  }
}

/** Every line that is logged inside names the plugin. */
export const identified = ({ id, realm }: PluginId) => Effect.annotateLogs({ plugin: id, realm })
/** One step of a plugin, as a span. */
export const traced = (step: "build" | "stop", { id, realm }: PluginId, activation: number) =>
  Effect.withSpan(`bridger.plugin.${step}`, { attributes: { plugin: id, realm, activation } }, { captureStackTrace: false })
