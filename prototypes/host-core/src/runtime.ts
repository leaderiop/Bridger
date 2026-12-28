// Plugin.Runtime (references/core behaviours 10, 14, 15): one instance per activation, bound to its scope.
import { Context, type Cause, type Effect, type Option, type Schedule, type Scope } from "effect"
import type { Conflict, HostClosed, InstallError, LeaseRevoked, LeaseTimeout } from "./errors.js"
import type { AnyPlugin, InstallOptions, Keys, PluginHandle, ServicesOf } from "./plugin.js"

export type FailurePolicy = "fail-plugin" | "restart" | "ignore"

export class PluginRuntime extends Context.Service<PluginRuntime, {
  /** Runs `effect` as a fiber forked into the activation scope, under a failure policy (BEH-BR-090). It sees no service of whoever starts it (BEH-BR-036). */
  readonly background: <A, E>(
    name: string,
    effect: Effect.Effect<A, E, Scope.Scope>,
    options?: { readonly onFailure?: FailurePolicy; readonly restart?: Schedule.Schedule<unknown, unknown> }
  ) => Effect.Effect<void, never, Scope.Scope>
  /**
   * `Effect.acquireRelease` that names the resource (report 03 R3, BEH-BR-119): listed in `inspect` while held or when its release failed,
   * the failure names the label, and `irreversible` marks an effect the application cannot take back (R4). Optional: a plugin that
   * acquires through Layers or plain `acquireRelease` is simply not listed.
   */
  readonly acquire: <A, E, R>(label: string, acquire: Effect.Effect<A, E, R>, release: (a: A) => Effect.Effect<unknown, unknown>, options?: { readonly irreversible?: boolean }) => Effect.Effect<A, E, R | Scope.Scope>
  /** Report 03 R6 (BEH-BR-039): true once this activation's build can no longer publish. Cooperative: poll it, or await `whenSuperseded`, and fail fast; the host never interrupts a build. */
  readonly superseded: Effect.Effect<boolean>
  readonly whenSuperseded: Effect.Effect<void>
  /** Report 03 R5 (BEH-BR-037): `effect` runs only once this activation is published, in queue order; for a build that fails or goes stale it never runs. Emissions during `build` itself are not withheld. */
  readonly afterPublish: (effect: Effect.Effect<unknown, unknown>) => Effect.Effect<void>
  /** An unrecoverable condition detected by the plugin itself (BEH-BR-091). */
  readonly reportFailure: (cause: Cause.Cause<unknown>) => Effect.Effect<void>
  /** Mounts a child for the lifetime of this activation (BEH-BR-121). */
  readonly install: (child: AnyPlugin, options?: Omit<InstallOptions, "context">) => Effect.Effect<PluginHandle, InstallError | HostClosed | Conflict | import("./policy.js").ChildNotAllowed, Scope.Scope>
  /** Round 2 (core 28, 10, 14): this activation's principal; run under it; entitlement; attributed child removal. */
  readonly principal: import("./policy.js").PluginPrincipal
  readonly asSelf: <A, E, R>(effect: Effect.Effect<A, E, R>) => Effect.Effect<A, E, R>
  readonly entitled: import("effect").Stream.Stream<import("./policy.js").EntitlementState>
  readonly unmount: (child: PluginHandle, options: { readonly context: import("./gxp.js").OperationContext }) => Effect.Effect<void, import("./errors.js").UnknownPlugin | import("./errors.js").HostClosed | import("./errors.js").WouldDeadlock | import("./errors.js").CleanupError>
  /** Point-in-time read of an optional key; never leased (BEH-BR-130). */
  /** Existence check only (report 01, R8): `Some` when an active, compatible provider exists now; the service itself is reached only through `useOptional`, inside its lease. */
  readonly optional: <S>(key: Context.Key<any, S>) => Effect.Effect<Option.Option<void>>
  /** Runs `run` under a lease when the optional key is available (BEH-BR-131). */
  readonly useOptional: <S, A, E>(key: Context.Key<any, S>, run: (service: S) => Effect.Effect<A, E>) => Effect.Effect<Option.Option<A>, E | LeaseRevoked | LeaseTimeout>
  /** Runs `run` in a child scope whenever every key is available (BEH-BR-132). */
  readonly whenAvailable: <const K extends Keys, A, E>(
    keys: K,
    run: (services: ServicesOf<K>) => Effect.Effect<A, E, Scope.Scope>,
    options?: { readonly name?: string; readonly onFailure?: FailurePolicy }
  ) => Effect.Effect<void, never, Scope.Scope>
}>()("@bridger/core/Plugin.Runtime") {}
