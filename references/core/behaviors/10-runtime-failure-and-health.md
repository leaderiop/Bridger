# 10 — Runtime Failure and Health

> **Document Control**
>
> | Property       | Value                                                        |
> | -------------- | ------------------------------------------------------------ |
> | Document ID    | BRIDGER-BEH-10                                               |
> | Revision       | 0.37                                                         |
> | Effective Date | — (pending approval)                                         |
> | Status         | Draft                                                        |
> | Author         | Bridger Engineering                                          |
> | Reviewed by    | — (no independent reviewer yet; see PROC-03 §5)              |
> | Approved by    | — (pending; single maintainer, see PROC-03 §5)               |
> | Classification | Functional Specification                                     |
> | Change History | 0.37 (2027-01-02): the three members in the interface; *Source*: only `entitled` is missing (CCR-BR-221)<br>0.36 (2027-01-01): BEH-BR-090: work of `start` that is over is forgotten (CCR-BR-212)<br>0.35 (2026-12-30): BEH-BR-090: work of `start` in a build that fails (CCR-BR-169)<br>0.34 (2026-12-30): BEH-BR-090: `start` always says what a failure means; it is told of when the plugin has stopped (CCR-BR-162)<br>0.33 (2026-12-30): BEH-BR-090: `background` asks what happens to the plugin, as `start` does (CCR-BR-161)<br>0.32 (2026-12-30): BEH-BR-090: `resetAfter` (CCR-BR-159)<br>0.31 (2026-12-30): BEH-BR-090: `background` that ends with a call is told of (CCR-BR-156)<br>0.30 (2026-12-30): BEH-BR-089, 092: `checkHealth` in the build, in place of `health` in the definition (CCR-BR-155)<br>0.29 (2026-12-30): BEH-BR-089: `ChildInstallError` (CCR-BR-154)<br>0.28 (2026-12-30): BEH-BR-089, 090: `start`, for work that a method starts (CCR-BR-149)<br>0.27 (2026-12-29): BEH-BR-089: `Plugin.Runtime.plugin`, one form of `install`; BEH-BR-090: `schedule` beside `onFailure: "restart"` (CCR-BR-115); BEH-BR-091, 093 to 095: a stop is undone at a drain limit too, a runtime failure never is (CCR-BR-109, CCR-BR-110)<br>0.26 (2026-12-29): The `RefusalList`, `principal` and `asSelf` exist (CCR-BR-107)<br>0.25 (2026-12-29): Source: `Builds.ts` (CCR-BR-095)<br>0.24 (2026-12-29): BEH-BR-089: `optional` and `useOptional` left `Plugin.Runtime` for `Plugin.Optional` (CCR-BR-080)<br>0.23 (2026-12-29): BEH-BR-089: `unmount` left `Plugin.Runtime` for the handle of a child (CCR-BR-078)<br>0.22 (2026-12-29): BEH-BR-089 and BEH-BR-090: the restart schedule is part of the failure policy (CCR-BR-076)<br>0.21 (2026-12-28): the type of `whenAvailable` (CCR-BR-072)<br>0.20 (2026-12-28): BEH-BR-089 and 090 the work asks for no service but its scope (CCR-BR-071)<br>0.19 (2026-12-28): Source: `CodeContext.ts` (CCR-BR-070)<br>Earlier revisions: [CHANGES.md](../CHANGES.md#bridger-beh-10) |

---

An `active` plugin can fail after its `build` succeeded: a background loop
dies, a health probe stops answering, or the plugin itself detects that it
can no longer do its job. This file converts SPEC.md "Runtime failure and
health": the `Plugin.Runtime` service, its `background` and `reportFailure`
members, health check semantics, the single runtime failure transition, and
the host's revocation when a drain expires with no caller to report to. This
file owns BEH-BR-089–096 and uses all eight.

Source: `packages/core/src/PluginRuntime.ts`, with
`packages/core/src/CodeContext.ts` for what the work sees, implements `background`
(BEH-BR-090), `plugin` and the health checks (BEH-BR-092, 093), and
`packages/core/src/Builds.ts` the runtime failure transition (BEH-BR-091, 094 to
096). `packages/core/src/RefusalList.ts` is asked before a restart. `whenAvailable`
(15), `install` (14), `principal` and `asSelf` (28), `afterPublish`, `superseded` and
`whenSuperseded` (05) exist too. Not implemented: `entitled`.

The other `Plugin.Runtime` members are specified where they belong:
`whenAvailable` in
[15 — Optional and Reactive Dependencies](./15-optional-and-reactive.md),
`install` in [14 — Children and Groups](./14-children-and-groups.md).

## BEH-BR-089: Plugin.Runtime is provided to every build

> **See:** [ADR-BR-017](../decisions/017-runtime-failure-one-transition.md)
> **Satisfies:** [URS-BR-006](../urs.md#urs-br-006-recover-from-failure-explicitly-and-never-silently)

```ts
// illustrative — not type-checked
// Context.Service with identifier "@bridger/core/Plugin.Runtime"
interface PluginRuntime {
  // The plugin itself, by the name the host knows it by (17, BEH-BR-147).
  readonly plugin: PluginId
  // Runs `effect`, in a scope of its own, as a fiber scoped to the plugin's activation (BEH-BR-090).
  readonly background: <A, E>(
    name: string,
    effect: Effect.Effect<A, E, Scope.Scope>,
    options?:
      | { readonly onFailure?: "fail-plugin" | "ignore" }          // a `schedule` does not compile
      | { readonly onFailure: "restart"; readonly schedule?: Schedule.Schedule<unknown, unknown>; readonly resetAfter?: Duration.Input | "forever" }
  ) => Effect.Effect<void, never, Scope.Scope>
  // The same for work that outlives the call of a method: no scope of the caller ends it (BEH-BR-090).
  readonly start: <A, E>(name: string, effect: Effect.Effect<A, E, Scope.Scope>, options?: /* as background */) => Effect.Effect<void>
  // Asks `check` again and again while the plugin is active (BEH-BR-092). Defaults: 30 seconds, 5 seconds, 3.
  readonly checkHealth: <A, E>(
    check: Effect.Effect<A, E, Scope.Scope>,
    options?: { readonly every?: Duration.Input; readonly timeout?: Duration.Input; readonly failureThreshold?: number }
  ) => Effect.Effect<void>
  // Once the activation is published, or never: behaviour 05 (BEH-BR-037).
  readonly afterPublish: <A, E>(effect: Effect.Effect<A, E, Scope.Scope>) => Effect.Effect<void>
  // Whether the build is certain to be discarded, and until it is: behaviour 05 (BEH-BR-039).
  readonly superseded: Effect.Effect<boolean>
  readonly whenSuperseded: Effect.Effect<void>
  // Report an unrecoverable condition detected by the plugin itself (BEH-BR-091).
  readonly reportFailure: (cause: Cause.Cause<unknown>) => Effect.Effect<void>
  // Reactive dependencies: behaviour 15, as is Plugin.Optional.
  readonly whenAvailable: <const K extends Readonly<Record<string, OptionalService<unknown>>>, A, E>(
    services: K,
    run: (services: OptionalServicesOf<K>) => Effect.Effect<A, E, Scope.Scope>,
    options?: { readonly name?: string; readonly onFailure?: "fail-plugin" | "restart" | "ignore" }
  ) => Effect.Effect<void, never, Scope.Scope>
  // Children: behaviour 14; the handle of a child also unmounts it (BEH-BR-126). It takes any definition (Plugin.Any, 01).
  readonly install: <Raw>(child: Plugin.Configured<Raw>, options?: MountOptions<NoInfer<Raw>>) =>
    Effect.Effect<ChildHandle, ChildInstallError, Scope.Scope>
  // Plugin principal: behaviour 28 (BEH-BR-258).
  readonly principal: PluginPrincipal
  readonly asSelf: <A, E, R>(effect: Effect.Effect<A, E, R>) => Effect.Effect<A, E, R>
  // Entitlement of this activation, from the optional EntitlementView port (below).
  // Latest wins: each subscriber receives the latest state first (once one exists), then changes.
  readonly entitled: Stream.Stream<EntitlementState>
}

// Optional port, read with Effect.serviceOption (CCR-BR-020)
interface EntitlementState {
  readonly mode: "full" | "grace" | "read-only" | "none"   // from the port
    | "unmetered"                    // core only: no EntitlementView is wired
    | "unknown"                      // no state known: the port ended before giving any (core), or a port serving "unknown" itself (entitlement BEH-EN-005)
  readonly validUntil?: string
  readonly graceUntil?: string
  readonly reason?: string
  readonly asOf: string
  readonly stale?: true
}
interface EntitlementViewShape {
  readonly watch: (target: { readonly id: string; readonly realm: string; readonly version?: string }) =>
    Stream.Stream<EntitlementState>
}
class EntitlementView extends Context.Service<EntitlementView, EntitlementViewShape>()("@bridger/core/EntitlementView") {}
```

```
REQUIREMENT: The host MUST provide a `Plugin.Runtime` service (identifier
             `@bridger/core/Plugin.Runtime`) to the `build` layer of every
             activation, bound to that activation's scope and plugin
             identity.
```

```
REQUIREMENT: `Plugin.Runtime.plugin` MUST be the `PluginId` under which the
             plugin is installed: for a child "<parent>/<child>" as its `id`
             (14 — Children and Groups), and as its `realm` the realm it was
             installed into. It is the name that snapshots, events and
             records use.
```

```
REQUIREMENT: A `Plugin.Runtime` instance MUST NOT outlive its activation:
             work it starts MUST be owned by that activation's scope and end
             when the scope closes.
```

```
REQUIREMENT: `principal` and `asSelf` MUST behave as
             [28 — Plugin Principal and Mandatory Policy](./28-plugin-principal-and-mandatory-policy.md),
             BEH-BR-258, specifies; `install` MUST fail with
             `ChildNotAllowed` as BEH-BR-263 specifies.
```

```
REQUIREMENT: The host MUST read `EntitlementView` with `Effect.serviceOption`
             at construction; it MUST NOT appear in the requirements of
             `Bridger.layer` or `Bridger.make`. `Plugin.Runtime.entitled`
             MUST be fed by `watch` called with the activation's own id,
             realm and installed `meta.version`, ending when the activation's
             scope closes. With no `EntitlementView` wired it MUST emit one
             state `{ mode: "unmetered", asOf }` read from `Clock` and stay
             open. Core MUST NOT interpret `mode`, MUST NOT change plugin
             state, call any operation or write any record because of it, and
             MUST NOT describe the unwired state as an entitlement.
```

```
REQUIREMENT: Core MUST call `watch` at most once per activation, when
             `entitled` is first subscribed, and MUST share its elements
             among every subscriber of that activation, latest wins: a
             subscriber MUST receive the latest state received so far, if
             any, and then each later one. Core MUST NOT bound the wait for
             the port's first element; until it arrives a subscriber
             receives nothing, and a plugin that needs a bound applies its
             own.
```

```
REQUIREMENT: When `watch` fails, dies or ends before the activation's scope
             closes, core MUST log it at warning level, MUST emit the last
             state received with `stale: true` and `reason:
             "entitlement-view-ended"` — or, when none was received,
             `{ mode: "unknown", stale: true, reason:
             "entitlement-view-ended", asOf }` read from `Clock` — and then
             keep `entitled` open with no further element, and MUST NOT call
             `watch` again for that activation. It MUST NOT fail the plugin
             or change any state.
```

One instance per activation is what lets every member close over the right
scope without the author passing it around, and what makes a restarted
plugin start from a clean runtime rather than inheriting fibers from a
closed scope. A definition cannot know its own name: it runs in several realms
and as a child under several parents. So a plugin that names itself, in a log,
a table or a contribution, reads `plugin` and does not repeat its `id`
(CCR-BR-115).

**Settled here (CCR-BR-020).** `entitled` is a domain-free seam requested by
the entitlement companion ([references/entitlement/](../../entitlement/README.md),
BEH-EN-013): core passes a stream from an optional port to the plugin and
reads nothing in it, so a lapse can never become a lifecycle state
([INV-BR-026](../invariants.md#inv-br-026-an-unwired-sink-or-gate-changes-nothing)).
The unwired constant has its own mode, `unmetered`, outside the port's
vocabulary, so that a plugin testing `mode === "full"` does not mistake "no
port" for "entitled"; `unknown` is likewise core's own, for a port that went
away before saying anything. Acceptance check 91 of BEH-BR-184 covers it.

## BEH-BR-090: Supervised background work and its failure policy

> **See:** [ADR-BR-017](../decisions/017-runtime-failure-one-transition.md)
> **Satisfies:** [URS-BR-006](../urs.md#urs-br-006-recover-from-failure-explicitly-and-never-silently)
> **Risk:** [RSK-BR-016](../gxp/03-risk-assessment.md#rsk-br-016)

```
REQUIREMENT: `background(name, effect, options)` MUST run `effect` as a fiber
             forked into the activation scope (`Effect.forkIn(effect,
             activationScope)`) and apply the failure policy
             `options.onFailure`, whose default MUST be "fail-plugin".
```

```
REQUIREMENT: The type of `effect` MUST NOT ask for any service but `Scope`:
             the work runs in a closed context (05, BEH-BR-036), so the
             plugin provides what the work needs inside `effect`
             (CCR-BR-071).
```

```
REQUIREMENT: Each run of `effect` MUST have a scope of its own, which closes
             when that run ends. The fiber MUST also end when the scope in
             which `background` was called closes: when a build fails, the
             layer's own resources are released as part of the build, before
             the host closes the activation, and the work MUST NOT outlive
             them (CCR-BR-053).
```

```
REQUIREMENT: When a finalizer of `effect` fails while the activation closes,
             the failure MUST count as one of that cleanup (06 — Removal,
             BEH-BR-046), its message naming the `name` of the work and
             listed after those of the plugin's other finalizers
             (CCR-BR-053). When only the scope in which `background` was
             called closes, and the plugin stays active, the failure MUST be
             logged and MUST NOT count as one of a later cleanup; `inspect`
             MUST then show the work as not running (CCR-BR-064), also when
             that scope closed before the work began (CCR-BR-149).
```

```
REQUIREMENT: `start(name, effect, options)` MUST run `effect` as `background`
             does, under the same policies and shown in the same way, but
             MUST need no scope: the work MUST go on until it ends or the
             activation does, whatever becomes of the caller. Documentation
             MUST name `background` for a build and `start` for a method
             (CCR-BR-149).
```

```
REQUIREMENT: Under "fail-plugin", a failure or defect of the fiber MUST be
             reported through `reportFailure` and so start the runtime
             failure transition (BEH-BR-094).
```

```
REQUIREMENT: The host MUST supervise each background fiber from outside it
             (CCR-BR-041): it awaits the fiber's exit and classifies it — a
             failure or defect; an interruption by the revocation of a
             scoped lease the fiber holds (09 — Leases, BEH-BR-086); an
             interruption by the activation scope closing — and applies
             the policy to it. Under "restart", the host MUST fork the
             effect again into the activation scope after the delay that
             `schedule` yields for that attempt, a schedule
             the supervisor steps, since a retry wrapped inside the fiber
             (`Effect.retry`) cannot catch the fiber's own interruption. A
             restart MUST restart only that fiber and MUST NOT change
             plugin state, except as the next requirement states.
```

```
REQUIREMENT: When a `RefusalList` is wired and the plugin's definition
             declares a digest, the host MUST consult the list before each
             restart. A refusal MUST leave the fiber stopped and MUST stop
             the plugin into `disabled` with reason "refused-digest", as
             28 — Plugin Principal and Mandatory Policy, BEH-BR-267,
             states.
```

```
REQUIREMENT: Under "ignore", a failure MUST NOT change plugin state, but it
             MUST still be logged at error level with the plugin ID and the
             background `name`.
```

```
REQUIREMENT: Interruption of a background fiber caused by its activation
             scope closing MUST NOT be treated as a failure.
```

```
REQUIREMENT: Interruption of a background fiber by the revocation of a
             scoped lease it holds (09 — Leases, BEH-BR-086) — a hand-off of
             a child's removal (14 — Children and Groups, BEH-BR-121)
             included — MUST be treated as a failure under the fiber's
             policy: under "fail-plugin" it MUST be reported through
             `reportFailure`; under "restart" the fiber MUST be restarted as
             after a failure; under "ignore" it MUST be logged at error
             level as a failure is. Its outcome MUST be shown in `inspect`
             through that fiber's `running` and `restarts` (13 —
             Observability and Diagnostics) (CCR-BR-040). The supervisor
             tells this exit apart from the scope's close by whether the
             activation scope is closing (CCR-BR-041).
```

```
REQUIREMENT: Fibers forked in `build` without `background` are not tracked
             by the host. The host MUST NOT claim to supervise them. Such a
             fiber, when the build does not await it, keeps its plugin in
             `@bridger/core/CurrentTransition` for its whole life, a stated
             false positive of the re-entrancy check (09 — Leases,
             BEH-BR-088; CCR-BR-036).
```

`inspect` reports each background fiber by name, policy, restart count and
whether it is running ([13 — Observability and Diagnostics](./13-observability-and-diagnostics.md)).
A fiber that dies silently is how a plugin ends up `active` while doing
nothing, which is the hidden runtime failure
[RSK-BR-016](../gxp/03-risk-assessment.md#rsk-br-016) names; hence even
"ignore" logs.

**Settled here (CCR-BR-041).** A revocation is a failure here and not for a
`whenAvailable` run (15 — Optional and Reactive Dependencies, BEH-BR-134):
a run exists only while its keys are available, so a revocation of its
lease on one of them is that availability ending, and the run is re-run
when the keys return; a background fiber has no such keys, so a revocation
interrupts work its plugin expects to keep running, and only its policy can
say whether that is acceptable. The policy is applied by a supervisor
outside the fiber, because an interruption ends the fiber before any
wrapper inside it could react.

**Settled here.** (1) `onFailure` names the policy and nothing else, and
`schedule` stands beside it. The type allows a `schedule` only with "restart",
so that none can be given which no policy uses (CCR-BR-115). Without one a
default schedule is applied that is bounded (finite
attempts) and spaced (non-zero delay): five restarts, after 1, 2, 4, 8 and 16
seconds (CCR-BR-053). (2) When a restart schedule is exhausted, the final failure is
handled as "fail-plugin". Both settle a gap in SPEC.md in the direction that
never leaves a failure unbounded or unreported.

**Settled here (CCR-BR-159).** A run that has lasted `resetAfter`, one minute by
default, was a good one: the schedule begins anew with the failure that ends it.
Until then one schedule counted for the whole activation, since the host cannot
know how long is long enough; so work that failed once a day stopped its plugin
within a week. The author can know it, and says "forever" to have the count go on. `inspect` lists work that is over until other work of
the same name begins, so that a plugin may start one for each job it gets
without the list growing. `running` is false between a failure and the
restart.

```
REQUIREMENT: When work that a method of the plugin began with `background` is cut
             short because the scope of the call closed, while the plugin runs, the
             host MUST log one warning that names the plugin and the work and says to use `start`. It MUST
             NOT do so for work that the plugin itself began (CCR-BR-156).
```

```
REQUIREMENT: The type of `background` MUST ask for `onFailure` when the work can fail, as those of
             `start` and `whenAvailable` do (CCR-BR-161).
```

```
REQUIREMENT: The type of `start` MUST ask for `onFailure` whatever the error type of the work is, as
             any work can die. Work that is started after the plugin has stopped MUST NOT run, and
             MUST be told of in one warning (CCR-BR-162).
```

```
REQUIREMENT: The host MUST keep nothing of work of `start` once that is over, so
             that a plugin may start one for each piece of work. Work of `background`
             MUST stay in `inspect` until the plugin stops (CCR-BR-212).
```

```
REQUIREMENT: Work that `start` began while the plugin was building, also that which such work began,
             MUST have ended, its finalizers included, before a build that fails, takes too long or is
             interrupted releases anything that it has acquired. Once the build has succeeded, the work
             MUST go on until the plugin stops (CCR-BR-169).
```

`make` may call its own methods, so `start` is not refused there. Effect releases what a layer holds as soon as
that fails, before the host closes the activation in which such work runs: a job then worked with a connection
that was closed. `formal/BuildWork.tla` is a model of this order.

## BEH-BR-091: reportFailure is an immediate runtime failure

> **See:** [ADR-BR-017](../decisions/017-runtime-failure-one-transition.md)
> **Satisfies:** [URS-BR-006](../urs.md#urs-br-006-recover-from-failure-explicitly-and-never-silently)
> **Risk:** [RSK-BR-016](../gxp/03-risk-assessment.md#rsk-br-016)

```
REQUIREMENT: `reportFailure(cause)` on an `active` plugin MUST start the
             runtime failure transition of BEH-BR-094 immediately.
```

```
REQUIREMENT: Several runtime failure signals for the same activation MUST
             result in one transition. Signals after the first MUST be
             logged and MUST NOT start a second transition. A signal
             swallowed because the plugin is `stopping` under a parked stop
             (BEH-BR-091) is not "the first": it is retained, and if the stop
             is undone (08, BEH-BR-074), by `abort` or at the drain limit
             of its call, it starts the runtime failure transition
             (BEH-BR-094) in the revision after that. The same holds for a
             signal that comes while the stop still drains.
```

```
REQUIREMENT: The full `cause` MUST stay inside the core's diagnostics (logs).
             Snapshots, events and errors MUST carry only the plugin ID and a
             message.
```

**Settled here.** SPEC.md does not say what a runtime failure signal does
when the plugin is not `active`. (1) A signal raised while the plugin is
still `starting` (from a background fiber or `reportFailure` inside `build`)
fails that activation with phase `activation` and code "RuntimeFailed" once
the build has ended — a build that fails by itself keeps its own failure — and
emits no `runtime-failure` event (CCR-BR-053); nothing is published, so no
partially working plugin becomes visible
([INV-BR-003](../invariants.md#inv-br-003-publication-is-atomic)). (2) A
signal raised while the plugin is already `stopping` for another reason is
logged and emitted as a `runtime-failure` event but does not change the
destination of the stop already in flight: the plugin is already leaving
service, and redirecting a caller's `remove` into `failed` would contradict
the operation that caller recorded. If that stop is undone, at its drain limit
or by `abort` (08 — Operation Legality, BEH-BR-074), the plugin returns to `active`, so the
first swallowed signal is retained and then starts the runtime failure
transition; a signal swallowed under a stop that completes is dropped with
the activation. A signal that arrives while the plugin is still `starting` and
whose build is stale (05 — Activation, BEH-BR-039) is discarded with the
build's outcome and counted in `discardedFailures`. One `runtime-failure` event is emitted for an
activation, for its first signal after the build; when the stop that swallowed
it is undone, the `state-changed` that follows names that event in `causeSeq`.
A signal from an activation that is over is logged and changes nothing.

## BEH-BR-092: Health checks run only while active

> **See:** [ADR-BR-017](../decisions/017-runtime-failure-one-transition.md)
> **Satisfies:** [URS-BR-004](../urs.md#urs-br-004-know-why-a-plugin-is-not-running), [URS-BR-006](../urs.md#urs-br-006-recover-from-failure-explicitly-and-never-silently)
> **Risk:** [RSK-BR-016](../gxp/03-risk-assessment.md#rsk-br-016)

```ts
// Plugin.Runtime.checkHealth (BEH-BR-089), inside `make`:
yield* checkHealth(pool.ping, { every: "10 seconds" })
```

```
REQUIREMENT: If the build called `checkHealth`, the host MUST run `check` every `every`,
             each run bounded by `timeout`, and only while the plugin is
             `active`.
```

```
REQUIREMENT: The check MUST run in a scope of its own that closes with it, and
             in the closed context of BEH-BR-036, thus with no service of the
             build but what it has captured. It MUST count as a short lease on
             the plugin itself, bounded by `timeout`, so that the scope never
             closes under a running check.
```

```
REQUIREMENT: When a stop of the plugin begins — in the revision in which it
             becomes `stopping`, before the drain — the host MUST interrupt
             an in-flight check and await its end, so that the check's lease
             ends at once and the drain never waits for it (BEH-BR-093).
```

```
REQUIREMENT: `checkHealth` MUST be a defect outside the build of its
             activation, when the activation has a check already, when
             `failureThreshold` is not a positive integer, and when `every` or
             `timeout` is not a positive finite duration (CCR-BR-155).
```

```
REQUIREMENT: `failureThreshold` consecutive failed checks MUST count as one
             runtime failure (BEH-BR-094). A successful check MUST reset the
             consecutive count to zero.
```

```
REQUIREMENT: The snapshot of an `active` plugin MUST show `health` as
             "healthy" (last check succeeded), "degraded" (at least one
             consecutive failure, below the threshold) or "unknown" (no check
             asked for, or none completed yet in this activation).
```

```
REQUIREMENT: When `health` becomes "degraded" from another value and an
             `AuditSink` is wired, the host MUST write the system transition
             `health-degraded`, attributed to `Actor.system`.
```

Timing comes from the `Clock` service
([INV-BR-024](../invariants.md#inv-br-024-time-and-identifiers-come-only-from-services)),
so a test drives health checks with `TestClock` rather than waiting.

**Settled here.** (1) Each new activation starts with `health: "unknown"`
and a zero count; failures do not carry across a restart. (2)
`failureThreshold` that is not a positive integer fails the build, since a
threshold of 0 would fail a plugin that never failed a check. (3) Only the
transition into "degraded" is audited, not each failed check, so a flapping
probe cannot flood the audit trail; the counts are visible in logs and
metrics.

**Settled here (CCR-BR-053).** The check once saw only what the plugin
requires, so it could ask whether a dependency is well but not whether the
plugin itself is, which is what the snapshot reports. `every` runs from the
end of one check, or the start of the activation, to the start of the next:
two checks of one plugin never overlap.

**Settled here (CCR-BR-155).** The check was a field of the definition. It saw
the services of the plugin and not the state that says whether it is well, such
as a connection, so authors put that state outside of `make`. It is asked for in
the build now, where the state is. There is one check, so that `health` in the
snapshot has one meaning; it can look at several things.

## BEH-BR-093: A health check is not a transition

> **See:** [ADR-BR-017](../decisions/017-runtime-failure-one-transition.md)
> **Satisfies:** [URS-BR-006](../urs.md#urs-br-006-recover-from-failure-explicitly-and-never-silently)

```
REQUIREMENT: When the plugin leaves `active` for any reason (removal,
             replacement, dependency loss, runtime failure, disable, restart,
             reconfigure or shutdown), an in-flight check MUST be interrupted
             and its outcome discarded. It MUST NOT be counted as a failure.
             When its stop is undone, by `abort` or at the drain limit of its
             call (08, BEH-BR-074), and the plugin is `active` again, the
             host MUST resume the check loop in that revision: `health` and
             the consecutive-failure count are those held when the stop began,
             the interrupted check is discarded and not counted, and no
             `health-degraded` record is written for the return.
```

```
REQUIREMENT: A check that exceeds `timeout` MUST count as a failed check, at
             that moment, also when it cannot be interrupted and still runs;
             its lease ends when it does (CCR-BR-053).
```

```
REQUIREMENT: Checks MUST NOT be transitions: `awaitIdle` MUST neither wait
             for them nor treat them as activity, and a check MUST NOT change
             the snapshot `revision` except through a change of `health`.
```

**Settled here.** BEH-BR-092 made a check a short lease "so that a drain
waits for at most one in-flight check", while this behaviour interrupts the
check as soon as the plugin leaves `active`, which is when its stop begins. The
host-core prototype (URS gap G17) showed both can hold: interrupting the check
when the stop begins ends its lease at once, so the scope still never closes
under a running check, and a removal does not wait up to `timeout` for a probe
whose result would be discarded anyway (CCR-BR-009).

Counting an interrupted check as a failure would let a routine removal push
a plugin over its threshold in the instant before it stops, producing a
runtime failure that never happened.

## BEH-BR-094: Three signals, one runtime failure transition

> **Invariant:** [INV-BR-005](../invariants.md#inv-br-005-dependents-stop-before-their-providers), [INV-BR-006](../invariants.md#inv-br-006-a-leased-provider-does-not-close-under-its-lease)
> **See:** [ADR-BR-017](../decisions/017-runtime-failure-one-transition.md)
> **Satisfies:** [URS-BR-006](../urs.md#urs-br-006-recover-from-failure-explicitly-and-never-silently), [URS-BR-021](../urs.md#urs-br-021-know-who-changed-the-plugin-set-when-and-why)
> **Risk:** [RSK-BR-016](../gxp/03-risk-assessment.md#rsk-br-016), [RSK-BR-004](../gxp/03-risk-assessment.md#rsk-br-004)

```
REQUIREMENT: A failing `background` fiber under "fail-plugin", a health check
             reaching `failureThreshold`, and `reportFailure` MUST all end in
             the same transition, in this order:
             1. the plugin is marked failing: new leases and new dependents
                are blocked and it is hidden from new consumers;
             2. its dependents are stopped first, as a cascade whose root is
                this runtime failure (08 — Operation Legality, BEH-BR-079,
                BEH-BR-080);
             3. its leases drain under the normal drain limit (BEH-BR-085,
                and BEH-BR-095 on expiry);
             4. its activation scope is closed;
             5. it ends `failed` with `failure.phase = "runtime"`.
             Nobody can undo this transition: neither `abort` nor a drain
             limit returns the plugin to `active` (08, BEH-BR-074).
```

```
REQUIREMENT: The dependents' stops of step 2 MUST drain under
             `BridgerOptions.drainTimeout` and, on expiry, MUST revoke as
             BEH-BR-095 requires; they MUST NOT park. A dependent whose stop
             is already parked MUST be resumed under those options and
             revoked on expiry, and the parked operator intent it carries
             MUST end as BEH-BR-080 requires, with its `intent-ended` record
             (23 — Audit Sink and Record). The system records of these stops,
             and that `intent-ended` record, MUST carry as `causationId` the
             record id of the `runtime-failure` record.
```

```
REQUIREMENT: While the transition runs, the snapshot MUST show the plugin as
             `stopping` with `reason: "runtime-failure"` and
             `next: "failed"`. A `runtime-failure` host event MUST be
             emitted.
```

```
REQUIREMENT: When an `AuditSink` is wired, the transition MUST be audited as
             the system transition `runtime-failure`, attributed to
             `Actor.system`, with before and after states.
```

One transition for three signals means one set of guarantees to test and
one shape for operators to read. The dependents-first and drain steps are the
same as removal's ([06 — Removal](./06-removal.md)), so a failing provider
does not tear down a dependent mid-call any more than a removed one does.

**Settled here.** If closing the scope in step 4 itself fails, the plugin
ends `failed` with phase `cleanup` (the message records that the stop was a
runtime failure), not phase `runtime`. Cleanup failure is the stricter state
([08 — Operation Legality](./08-operation-legality.md)): it withholds
restarting operations until the leak is acknowledged, and Bridger must not
imply that a leaked resource was released.

## BEH-BR-095: With no caller, the host revokes at the drain limit

> **Invariant:** [INV-BR-017](../invariants.md#inv-br-017-every-drain-is-bounded-unless-declared-forever)
> **See:** [ADR-BR-017](../decisions/017-runtime-failure-one-transition.md), [ADR-BR-015](../decisions/015-leases-one-primitive.md)
> **Satisfies:** [URS-BR-006](../urs.md#urs-br-006-recover-from-failure-explicitly-and-never-silently)
> **Risk:** [RSK-BR-015](../gxp/03-risk-assessment.md#rsk-br-015)

```
REQUIREMENT: If the drain limit expires during a runtime failure transition,
             the host MUST revoke the remaining leases — the failing
             plugin's and those of its dependents being stopped by the
             transition (callbacks fail with `LeaseRevoked`) — await their
             finalizers, and complete the transition. It MUST NOT leave the
             plugin or any of those dependents `stopping` waiting for a
             caller that does not exist.
```

```
REQUIREMENT: The same MUST hold for every cascade with no caller at its
             root: a dependency-loss stop with no operator call at its root,
             a refused background restart (28 — Plugin Principal and
             Mandatory Policy, BEH-BR-267), shutdown, and a child's removal
             by its sub-scope close or `ChildHandle.unmount`, for the
             stops of the child's own dependents (14 — Children and Groups,
             BEH-BR-121, BEH-BR-126). Its stops MUST
             drain under `BridgerOptions.drainTimeout` and MUST never park; they MUST
             revoke on expiry — shutdown only once the overall shutdown limit
             has passed (12 — Shutdown and Hosting, BEH-BR-107). A parked
             stop such a cascade meets MUST be resumed under those options
             and revoked as above, and a parked operator intent it ends MUST
             get its `intent-ended` record (08 — Operation Legality,
             BEH-BR-080). An expiry while such a cascade waits for a running
             build step MUST continue the wait under `buildTimeout`. The
             system records of these stops MUST carry the `causationId` that
             22 — Attributable Operations (BEH-BR-190) gives for the cascade
             root.
```

```
REQUIREMENT: Each such revocation MUST be reported as a `lease-revoked` host
             event and, when an `AuditSink` is wired, audited as the system
             transition `lease-revoked` with `causationId` set to the
             record id of the `runtime-failure` record (for another cascade
             root, as BEH-BR-190 gives it).
```

A removal has a caller who can receive `DrainTimeout` and decide; a runtime
failure does not. Without this rule a failing plugin with one stuck callback
would hold its dependents, its provider slot and every `awaitIdle` hostage
indefinitely. Only a path whose cascade root is an operator call ends with
`DrainTimeout`, its stop undone or parked, because only there is a caller to
be told and to decide what comes next (08 — Operation Legality, BEH-BR-074,
BEH-BR-080).

**Settled here.** When `BridgerOptions.drainTimeout` is `"forever"`, the
runtime failure transition waits indefinitely and does not revoke: the
application declared unbounded drains explicitly
([INV-BR-017](../invariants.md#inv-br-017-every-drain-is-bounded-unless-declared-forever)),
and an automatic revocation could interrupt a regulated write
([RSK-BR-015](../gxp/03-risk-assessment.md#rsk-br-015)). The stuck plugin
remains visible as `stopping` in snapshots, with `parked` false: it is still
draining, not waiting for a call.

**Settled here.** CCR-BR-008 extends the no-caller rule from the failing
plugin to the whole cascade below it, and to every cascade whose root has no
caller. A dependent stopped by a runtime failure, by a dependency-loss stop
that no operator call began, or by shutdown has nobody to receive
`DrainTimeout`; undoing it is no choice, since its provider leaves; parking it would leave a stop that only a later, unrelated
call could resume. Shutdown is the one root that does not revoke at the drain
limit: it drains under `drainTimeout`, reports an expiry in `CloseReport`, and
revokes once its overall limit has passed, but it never parks either. A
cascade with no caller that meets a running build has no drain to revoke; it
waits for the build, which `buildTimeout` bounds.

## BEH-BR-096: Runtime failure is sticky

> **Invariant:** [INV-BR-007](../invariants.md#inv-br-007-failure-is-sticky)
> **See:** [ADR-BR-005](../decisions/005-failure-is-sticky.md)
> **Satisfies:** [URS-BR-006](../urs.md#urs-br-006-recover-from-failure-explicitly-and-never-silently)
> **Risk:** [RSK-BR-003](../gxp/03-risk-assessment.md#rsk-br-003)

```
REQUIREMENT: A plugin `failed` with phase "runtime" MUST stay `failed` until
             one of these explicit operations: `retry`, `restart`, `replace`,
             `reconfigure`, `disable` or `remove` — or until shutdown begins
             and unregisters it, which ends the host rather than recovering
             the plugin (12 — Shutdown and Hosting, BEH-BR-105; CCR-BR-036).
             The host MUST NOT retry it automatically, including when its
             requirements disappear and return.
```

```
REQUIREMENT: A "restart" policy on a background fiber MUST NOT be used by the
             host to restart the plugin; it restarts only that fiber
             (BEH-BR-090).
```

SPEC.md's runtime failure paragraph listed the exit operations as `retry`,
`restart`, `replace`, `reconfigure` or `remove`, omitting `disable`, while
its state rules list `disable` among the operations that leave `failed`. The
state rules are correct and this list is aligned with them: every failure
phase other than `cleanup`, `runtime` included, is left by the same six
operations or by shutdown's unregistration, and a `cleanup` failure only by
`remove` or `retryCleanup`
([08 — Operation Legality](./08-operation-legality.md)).

Automatic restart after a runtime failure would repeat whatever side effects
`build` performs on every attempt, and could loop. A caller who wants a
restart policy builds it on `changes` and `retry`, where it is visible and
attributable.

---

_Previous: [09 — Leases](./09-leases.md)_ · _Next: [11 — Configuration](./11-configuration.md)_
