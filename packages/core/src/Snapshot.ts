// What a host shows of itself (references/core behaviour 04): identifiers, states and messages, never a value, a key or a cause.

export type PluginState = "waiting" | "starting" | "active" | "stopping" | "failed" | "disabled"

/** A plugin and the activation that was captured, or a service of the application. */
export type ProviderId = { readonly id: string; readonly realm: string; readonly activation: number } | "base"

export interface Failure {
  /** "build": the plugin's own code. "activation": the host could not set it up. "cleanup": closing it failed, and something may have leaked. */
  readonly phase: "build" | "activation" | "cleanup"
  readonly message: string
}

/** Each state carries only the fields that mean something in it. */
export type PluginSnapshot = {
  readonly id: string
  readonly realm: string
  readonly meta?: { readonly version?: string; readonly digest?: string; readonly description?: string }
} & (
  | { readonly state: "waiting"; readonly missingServiceIds: ReadonlyArray<string> }
  | { readonly state: "starting"; readonly activation: number; readonly providerIds: ReadonlyArray<ProviderId> }
  | { readonly state: "active"; readonly activation: number; readonly providerIds: ReadonlyArray<ProviderId> }
  | { readonly state: "stopping"; readonly reason: "shutdown"; readonly next: "gone" }
  | { readonly state: "failed"; readonly failure: Failure; readonly missingServiceIds: ReadonlyArray<string> }
  | { readonly state: "disabled" }
)

export interface HostSnapshot {
  readonly hostId: string
  /** Increases on every change to any field; two snapshots of one host with one revision are equal (BEH-BR-029). */
  readonly revision: number
  /** In registration order. */
  readonly plugins: ReadonlyArray<PluginSnapshot>
  /** The services a plugin can use now, sorted. */
  readonly availableServiceIds: ReadonlyArray<string>
}
