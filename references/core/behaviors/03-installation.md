# 03 — Installation

> **Document Control**
>
> | Property       | Value                                                        |
> | -------------- | ------------------------------------------------------------ |
> | Document ID    | BRIDGER-BEH-03                                               |
> | Revision       | 0.37                                                         |
> | Effective Date | — (pending approval)                                         |
> | Status         | Draft                                                        |
> | Author         | Bridger Engineering                                          |
> | Reviewed by    | — (no independent reviewer yet; see PROC-03 §5)              |
> | Approved by    | — (pending; single maintainer, see PROC-03 §5)               |
> | Classification | Functional Specification                                     |
> | Change History | 0.37 (2027-01-01): BEH-BR-024: `awaitIdle` with a handle; Source: `Reference.ts` (CCR-BR-196)<br>0.36 (2026-12-31): BEH-BR-018: no plugin comes in with a configuration nobody has checked; Source: `Installing.ts` (CCR-BR-186)<br>0.35 (2026-12-31): BEH-BR-018: `DuplicatePlugin` carries the failure; `IncompatibleEvent` (CCR-BR-172)<br>0.34 (2026-12-31): BEH-BR-017, 021 and 068: `install` waits until the plugin runs, or waits for a service itself, and fails with `NotActive` when it does not start; BEH-BR-022: `onFailure`; `config` and `configFrom` (CCR-BR-171)<br>0.33 (2026-12-31): BEH-BR-024: a handle belongs to its host; the calls that start a plugin fail with `NotActive` (CCR-BR-170)<br>0.32 (2026-12-31): BEH-BR-024: `host.plugin(ref)`; every operation on one plugin is a member of the handle (CCR-BR-167)<br>0.31 (2026-12-30): BEH-BR-024: a handle has `id` and `realm`, and means its installation wherever it is given (CCR-BR-161)<br>0.30 (2026-12-30): BEH-BR-024: `requireActive` of a handle takes `dependents` (CCR-BR-158)<br>0.29 (2026-12-30): BEH-BR-024: a handle disables, enables, retries and inspects (CCR-BR-156)<br>0.28 (2026-12-30): BEH-BR-017: a handle reconfigures its installation (CCR-BR-155)<br>0.27 (2026-12-30): BEH-BR-018: `DefinitionError`, and `InstallError` for all that `install` fails with (CCR-BR-154)<br>0.26 (2026-12-30): BEH-BR-024: `requireActive` of a handle (CCR-BR-146)<br>0.25 (2026-12-30): BEH-BR-022: `install` checks `config` (CCR-BR-144)<br>0.24 (2026-12-29): `interceptions`, `mandatoryInterceptions`, `interceptionCatalog`, `mandatoryInterceptionIds` (CCR-BR-136)<br>0.23 (2026-12-29): BEH-BR-020: names `requireActive` (CCR-BR-128)<br>0.22 (2026-12-29): BEH-BR-024: `WaitTimeout.inactive` (CCR-BR-127)<br>0.21 (2026-12-29): Names of the functions that make a definition (CCR-BR-124)<br>Earlier revisions: [CHANGES.md](../CHANGES.md#bridger-beh-03) |

---

This file specifies `install`: what it registers, when it completes, the
definition errors that make it register nothing, why activation outcomes are
state rather than errors, `InstallOptions` (including installing a plugin
`disabled`), and the `PluginHandle` it returns, with `requireActive`. It
converts the `install` paragraphs of the SPEC.md section "Host interface",
the `DefinitionError` part of "Errors", the install row of "Operation semantics
and races", and the handle paragraph of "Plugin handles, children and
groups" (children and groups are converted in
[14 — Children and Groups](./14-children-and-groups.md)). This file owns
BEH-BR-017–024 and uses all eight.

Source: `packages/core/src/Installing.ts` (what lies between a definition and its registration), `packages/core/src/Host.ts`, `packages/core/src/Resolver.ts`,
`packages/core/src/Transitions.ts`, `packages/core/src/Reference.ts` (which installation a reference means) and `packages/core/src/Handle.ts`,
with the options `config` and `disabled` and the
handle members `id`, `realm`, `state`, `requireActive`, `remove` and `restart`.

`install` is a mutating operation. Like every such operation it is attributed,
gated and audited as specified in
[22 — Attributable Operations](../behaviors/22-attributable-operations.md) and
[23 — Audit Sink and Record](../behaviors/23-audit-sink-and-record.md); those
rules are not repeated here.

## BEH-BR-017: install registers a plugin at once and returns a handle

> **See:** [ADR-BR-006](../decisions/006-one-instance-per-id-per-realm.md), [ADR-BR-012](../decisions/012-intent-and-linearization.md)
> **Satisfies:** [URS-BR-001](../urs.md#urs-br-001-install-plugins-at-runtime-without-ordering-providers)
> **Risk:** [RSK-BR-004](../gxp/03-risk-assessment.md#rsk-br-004)

```ts
// illustrative — not type-checked
install<Raw>(
  plugin: Plugin.Configured<Raw>,              // the branded value that define and fromLayer return (01)
  options?: InstallOptions<NoInfer<Raw>>
): Effect.Effect<PluginHandle,
  InstallError>                                // and UnknownRealm on a RealmHandle (17)
install(                                   // non-generic overload (01, BEH-BR-001; 27, BEH-BR-244)
  plugin: Plugin.Any | LazyPluginDefinition,
  options?: InstallOptions
): Effect.Effect<PluginHandle,
  InstallError>                                // and UnknownRealm on a RealmHandle (17)
```

The non-generic overload accepts every defined plugin (01) without a
cast, for heterogeneous lists; `replace` accepts the same values (BEH-BR-013).
A `LazyPluginDefinition` is registered as `dormant` from its manifest
([27 — Manifest and Lazy Activation](./27-manifest-and-lazy-activation.md),
BEH-BR-244, BEH-BR-247).

```
REQUIREMENT: `install` MUST record the definition when it is called and MUST
             register the plugin in the realm it is called on (the default
             realm for `Host`, its own for a `RealmHandle`; 17, BEH-BR-147), in exactly one of these states:
             `disabled` when `options.disabled` is true; otherwise `dormant`
             for a lazy definition (27 — Manifest and Lazy Activation,
             BEH-BR-244); otherwise `waiting`
             when at least one required key has no active provider in its
             resolution scope; otherwise `starting`. A start that a wired
             `RefusalList` refuses after step 4b registers it `disabled`
             with reason "refused-digest" instead (28 — Plugin Principal and
             Mandatory Policy, BEH-BR-267).
```

```
REQUIREMENT: `install` MUST complete, returning a `PluginHandle`, once the
             snapshot revision that contains the new plugin has been
             published and the plugin has come as far as BEH-BR-068
             (08 — Operation Legality) says; with `onFailure: "report"` it MUST NOT
             wait for the plugin's `build` (CCR-BR-171).
```

```
REQUIREMENT: The host MUST emit a `plugin-installed` event for every
             successful `install`, and no such event for a failed one.
```

The caller does not order providers. Installing `audit` before `logger`
records `audit` as `waiting`; installing `logger` then starts both, provider
first ([05 — Activation](./05-activation.md)). Both calls succeed: the first ends
while `audit` waits, and the second when both run. Whoever has to know that a
plugin runs, and does not only wait, asks the handle (BEH-BR-024).

**Settled here.** SPEC.md's state diagram enters every plugin through
`waiting`, while the settled `PluginSnapshot` of
[04 — States and Snapshots](./04-states-and-snapshots.md) requires a
`waiting` entry to have at least one missing service. A plugin whose
requirements are all available at install is therefore registered directly in
`starting` (queued for a build slot), never as a `waiting` entry with nothing
missing.

## BEH-BR-018: A definition error fails the call and registers nothing

> **Invariant:** [INV-BR-012](../invariants.md#inv-br-012-a-definition-error-registers-nothing)
> **See:** [ADR-BR-008](../decisions/008-error-taxonomy.md)
> **Satisfies:** [URS-BR-001](../urs.md#urs-br-001-install-plugins-at-runtime-without-ordering-providers)

```ts
// illustrative — not type-checked
type DefinitionError = DuplicatePlugin | DuplicateProvider | DependencyCycle | InvalidDefinition
  | IncompatibleContract | IncompatibleEvent | IncompatibleEngine     // 26, 16, 27
// All that `install` of the host can fail with (CCR-BR-154).
type InstallError = DefinitionError | ConfigInvalid | ConfigFingerprintUnavailable | HostClosed
  | Unattributed | ReasonRequired | AuditUnavailable | OperationRejected
// On a RealmHandle it can fail with UnknownRealm too. That is also raised at the linearization point when the realm was retired after
// validation (08 — Operation Legality, BEH-BR-065; 33 — Realm Families, BEH-BR-335).

class DuplicatePlugin   extends Schema.TaggedError<DuplicatePlugin>()("DuplicatePlugin", { ...PluginId.fields, failure: Schema.optionalKey(Failure) }) {}
class DuplicateProvider extends Schema.TaggedError<DuplicateProvider>()("DuplicateProvider",
  { serviceId: Schema.String, provider: Schema.Union([PluginId, Schema.Literal("base")]) }) {}
class DependencyCycle   extends Schema.TaggedError<DependencyCycle>()("DependencyCycle",
  { path: Schema.Array(PluginId) }) {}
class InvalidDefinition extends Schema.TaggedError<InvalidDefinition>()("InvalidDefinition",
  { id: Schema.String, reason: Schema.String }) {}
class UnknownRealm      extends Schema.TaggedError<UnknownRealm>()("UnknownRealm", { id: Schema.String }) {}
```

```
REQUIREMENT: `install` MUST fail with:
             - `UnknownRealm`, on a `RealmHandle`, when its realm is no
               longer defined, and as `Plugin.Runtime.mount` when its
               `realm` never was;
             - `InvalidDefinition` when the definition breaks a rule of
               BEH-BR-003 (01 — Plugin Definition), or its manifest fails
               to decode or disagrees with it (27 — Manifest and Lazy
               Activation, BEH-BR-241, BEH-BR-242); manifest decoding runs
               first within this check;
             - `IncompatibleEngine` when the manifest's
               `engines["@bridger/core"]` is not satisfied (BEH-BR-241);
             - `DuplicatePlugin` when the ID is already known in the realm,
               in any state (BEH-BR-005); `failure` MUST be that of the
               plugin when it is `failed`, and its message MUST then say to call
               `retry` of the handle (CCR-BR-172);
             - `DuplicateProvider` per BEH-BR-019;
             - `DependencyCycle` per BEH-BR-020;
             - `IncompatibleContract` when a registered contract pair it
               takes part in is incompatible (26 — Versioned Contracts,
               BEH-BR-228);
             - `IncompatibleEvent` when an event that it lists does not fit
               that of another plugin (16 — Event Bus, BEH-BR-138); this
               is the last of the checks (CCR-BR-172);
             - `HostClosed` once shutdown has started.
```

```
REQUIREMENT: When `install` fails, the host MUST NOT register anything: no
             snapshot entry, no revision increment, no reserved provider
             slot, no stored configuration override, and no
             `plugin-installed` event.
```

```
REQUIREMENT: When more than one check would fail, `install` MUST report the
             first in this order: `HostClosed`; the attribution and latch
             checks (22, 23); `UnknownRealm`, `InvalidDefinition`,
             `IncompatibleEngine`, `DuplicatePlugin`, `DuplicateProvider`,
             `DependencyCycle`, `IncompatibleContract`; then
             `ConfigFingerprintUnavailable` (22, BEH-BR-188, step 4a), the
             refusal list (step 4b) and the gate (25). The definition
             checks run before the gate is consulted and before any
             `requested` record is written.
```

```
REQUIREMENT: The duplicate, provider and cycle checks MUST run within the
             plugin's resolution scope (its realm, per 17 — Realms and
             Interception) and against the definitions installed at the
             moment the call is linearized (08 — Operation Legality).
```

```
REQUIREMENT: `install` and `Plugin.Runtime.mount` MUST NOT register a plugin whose given configuration
             has not been checked against its schema, where its code is loaded (11, BEH-BR-097). What a check refuses before the
             configuration is read MUST stay refused, also when the reason is gone by the time
             that the call could be linearized. `ConfigInvalid` for a configuration that was given MUST be
             told last, once nothing above is wrong with the plugin at that moment (CCR-BR-186).
```

Definition errors are things wrong with the *definition* relative to what is
installed: an ID already taken, a key already provided, a cycle closed. They
are known at the call and they are the caller's to fix, so they fail the call.
A half-registered plugin — present in the snapshot but holding no provider
slot, or holding a slot with no entry — would be an inconsistency every later
operation would have to reason about. Registering nothing keeps the rule
simple: a failed `install` leaves the host exactly as it was.

Because the checks run against what is installed now, their result can depend
on install order: of two plugins that provide one key, whichever installs
second is rejected. That is accepted; the alternative would be to defer the
conflict to activation time, where it would surface as a race.

The definition checks are evaluated before the gate and the `requested`
record, per the common check order of [22 — Attributable
Operations](./22-attributable-operations.md) (BEH-BR-188); they are evaluated
again at the moment the call
is linearized, because another call on the same realm may have changed the
installed set in between ([08 — Operation Legality](./08-operation-legality.md)).

**Settled here.** SPEC.md lists the five errors but no precedence. A fixed
order makes the error for a given definition and installed set deterministic,
so the same inputs always produce the same rejection and the same audit
record.

## BEH-BR-019: One provider per key per resolution scope

> **Invariant:** [INV-BR-001](../invariants.md#inv-br-001-one-provider-per-service-key-per-realm)
> **See:** [ADR-BR-003](../decisions/003-one-provider-per-key-per-realm.md)

```
REQUIREMENT: `install` MUST fail with `DuplicateProvider { serviceId,
             provider }` when a key in `provides` is
             already provided in the plugin's resolution scope by the base
             services (`provider` "base") or by an
             installed plugin in any state other than `disabled`
             (`provider` that plugin's `PluginId`; CCR-BR-047). For a
             lazy definition the keys are read from its manifest
             (27 — Manifest and Lazy Activation, BEH-BR-242).
```

```
REQUIREMENT: A plugin's provider slots MUST be reserved from the revision in
             which it is registered until the revision in which it is
             unregistered or disabled, whether or not it is `active`.
```

Reserving slots at registration, not at activation, is what makes the check
mean something. If only `active` providers counted, two `waiting` plugins
could both claim one key and whichever built first would win — an outcome
decided by timing, invisible at install, and different on the next run. A
`failed` plugin (including one whose cleanup failed) and a `stopping` one keep
their slots for the same reason; a `disabled` plugin frees its slot by design
([07 — Replacement and Reactivation](./07-replacement-and-reactivation.md)).

Which slot a key occupies is fixed by the resolution rules of
[17 — Realms and Interception](./17-realms-and-interception.md): a key that is
isolated in realm R occupies R's slot, and a key that is not isolated in R,
provided by a plugin installed in R, is published in — and checked against —
the default realm's slot.

Several implementations behind one key are an application concern, normally a
`ContributionRegistry` they each register into
([19 — Contribution Registry](./19-contribution-registry.md)).

**Settled here.** SPEC.md says a key "already provided by an installed
plugin" without saying whether a non-active plugin counts. Every registered,
non-disabled plugin counts, for the reason above.

## BEH-BR-020: Dependency cycles are rejected at install

> **Invariant:** [INV-BR-002](../invariants.md#inv-br-002-the-dependency-graph-is-acyclic-per-resolution-scope)

```
REQUIREMENT: `install` MUST fail with `DependencyCycle { path }` when adding
             the definition's `requires` and `provides` edges to the graph
             of installed, non-disabled plugins in its resolution scope
             would close a cycle. `path` MUST list the plugins along the
             cycle, each as the record `{ id, realm }` (17 — Realms and
             Interception, BEH-BR-147; CCR-BR-037), beginning with the
             plugin being installed. For a lazy
             definition the edges are read from its manifest
             (27 — Manifest and Lazy Activation, BEH-BR-242).
```

```
REQUIREMENT: Keys listed in `optional` MUST NOT take part in cycle
             detection (15 — Optional and Reactive Dependencies). Base
             services MUST NOT take part, since they depend on no plugin.
```

A cycle among `requires` can never start: each plugin waits for another that
waits for it. Rejecting it at install turns a silent permanent `waiting` into
an error naming the loop. Optional keys are excluded because they never gate
activation, so a loop through one cannot deadlock.

## BEH-BR-021: Activation outcomes are state, and install tells of a failed one

> **Invariant:** [INV-BR-007](../invariants.md#inv-br-007-failure-is-sticky)
> **Satisfies:** [URS-BR-004](../urs.md#urs-br-004-know-why-a-plugin-is-not-running)
> **Risk:** [RSK-BR-016](../gxp/03-risk-assessment.md#rsk-br-016)

```
REQUIREMENT: Missing requirements MUST leave the plugin `waiting`, and a
             failed activation MUST record it as `failed` with phase "build"
             or "activation". The first MUST NOT be reported as an error of
             `install`. The second MUST be, as `NotActive`, unless the call asks
             for `onFailure: "report"`; the plugin MUST stay installed
             (CCR-BR-171).
```

```
REQUIREMENT: When plugins that need each other are installed in any order, one after the
             other or at once, each of them that can run MUST run when all of the
             calls have ended. Failures after that MUST be visible in snapshots
             (CCR-BR-171).
```

State is the one place to look, whatever triggered the activation: the snapshot
and the handle. Until CCR-BR-171 `install` told nothing of it, as an activation
may depend on plugins that come later. That holds only for a plugin that waits: one that
has failed does not get better by what is installed next, unless somebody asks for a `retry`. A caller that did not
know went on, and found a service that was not there. A plugin that waits is no failure of the call, also when its
provider has failed: which of the two is installed first must not decide whether a program works. A caller that has to know
how several plugins came out, after a `reconcile` or a `replace`, asks
`awaitIdle` with `plugins` ([05 — Activation](./05-activation.md), BEH-BR-040): it answers
with the snapshot once none of them changes by itself any more, and a plugin
that has failed is an answer and not an error of the call. One that cannot go
on without them asks `requireActive`, which fails. The UI adapter
(`docs/EFFECT-UI-API.md`) fails startup after cleanup when an initial
plugin fails; that policy is theirs.

## BEH-BR-022: InstallOptions

> **Satisfies:** [URS-BR-001](../urs.md#urs-br-001-install-plugins-at-runtime-without-ordering-providers), [URS-BR-007](../urs.md#urs-br-007-configure-plugins-safely-including-secrets-and-live-changes)

```ts
// illustrative — not type-checked
interface InstallOptions<Raw = unknown> extends OperationOptions, StartOptions {   // StartOptions: 08, BEH-BR-068; Raw: the encoded form of the plugin's configuration
  readonly config?: Raw                               // initial override, as reconfigure would set (11)
  readonly disabled?: boolean                         // register without activating (BEH-BR-023)
  readonly interceptions?: readonly Interception<any>[]   // (17)
  readonly mandatoryInterceptions?: readonly MandatoryInterception<any>[]  // inherited by every descendant (28, BEH-BR-260)
  readonly allowChildren?: boolean                    // default true; may it mount children (28, BEH-BR-263)
}
```

```
REQUIREMENT: `options.config`, when given, MUST be stored as the plugin's
             configuration override, exactly as `reconfigure({ config })`
             would store it, and decoded at each activation
             (11 — Configuration).
```

```
REQUIREMENT: `install` MUST decode `options.config` with the plugin's schema
             before anything is approved, recorded or registered, also for a
             `disabled` installation, and MUST fail with `ConfigInvalid`
             when it does not decode or the plugin takes none. For a lazy
             definition it MUST NOT, as only the loaded code has the schema:
             there a value that does not decode MUST fail the activation
             with phase "activation" and code "ConfigInvalid". What the
             configuration source has MUST NOT be read at the call
             (CCR-BR-144).
```

```
REQUIREMENT: The type of `options.config` MUST be the encoded form of the
             plugin's own `config` schema: a value of another form, a field
             the schema does not know in a literal, and any value for a
             plugin without a schema MUST NOT compile. Where only
             `Plugin.Any` is known, as in a list, the type is `unknown` and
             this check is what is left (CCR-BR-076).
```

```
REQUIREMENT: `options.context` MUST be the operation's attribution context
             (22 — Attributable Operations).
```

**Settled here.** SPEC.md calls `InstallOptions.config` an "initial override
(as reconfigure would set)", and `reconfigure` validates before it acts, yet
`install`'s error union had no `ConfigInvalid`. Until CCR-BR-144 an undecodable
initial override was an activation outcome, because the decode was said to
depend on the source. That of a value that the call brings does not: it takes
the value and the schema, and both are there. A list that is typed as any
plugins, or read from a file, was then reported as installed, and failed.

## BEH-BR-023: A plugin can be installed disabled

> **See:** [ADR-BR-003](../decisions/003-one-provider-per-key-per-realm.md)

```
REQUIREMENT: `install(plugin, { disabled: true })` MUST register the plugin
             in `disabled`, retaining its definition and any configuration
             override, without building it.
```

```
REQUIREMENT: A disabled installation MUST run the checks that concern the
             definition and its identity — `UnknownRealm`,
             `InvalidDefinition`, `IncompatibleEngine` (27 — Manifest and
             Lazy Activation, BEH-BR-242) and `DuplicatePlugin` — in the
             order of BEH-BR-018. It MUST NOT reserve a provider slot or a
             dependency edge, and the checks that concern slots, edges and
             pairs — `DuplicateProvider`, `DependencyCycle` and
             `IncompatibleContract` (26 — Versioned Contracts,
             BEH-BR-228) — MUST be deferred to `enable` (07 — Replacement
             and Reactivation, BEH-BR-062).
```

```
REQUIREMENT: A `replace` that leaves the plugin disabled MUST run the same
             checks as a disabled installation, MUST reserve nothing and
             MUST defer the same three checks to `enable` (07 — Replacement
             and Reactivation, BEH-BR-050).
```

A disabled plugin provides nothing and reserves nothing, so another plugin may
provide the same key meanwhile; that is the purpose of the state. Running the
provider and cycle checks at install would forbid exactly that. `enable`
re-checks both against the installed set of its own moment, which is the
moment they matter.

**Settled here.** SPEC.md says `install` with `disabled` "registers a plugin
directly in this state" without saying which install checks apply. The checks
that concern the definition and its identity apply at install; the checks
that concern slots and edges, which a disabled plugin does not hold, apply at
`enable`. CCR-BR-032 completes both lists with the checks files 26 and 27
added (`IncompatibleEngine` at install, `IncompatibleContract` at `enable`)
and applies them to a `replace` of a disabled plugin, which had been told to
run every `install` check and reserve both definitions' slots although a
disabled plugin holds none.

## BEH-BR-024: PluginHandle and requireActive

> **Invariant:** [INV-BR-007](../invariants.md#inv-br-007-failure-is-sticky)
> **Satisfies:** [URS-BR-004](../urs.md#urs-br-004-know-why-a-plugin-is-not-running), [URS-BR-010](../urs.md#urs-br-010-detect-a-plugin-that-waits-forever)

```ts
// illustrative — not type-checked
interface PluginHandle<Raw = unknown> {                         // Raw: the encoded configuration of the plugin
  readonly id: string                                            // with `realm` the name, so that a handle is a PluginRef
  readonly realm: string
  readonly state: Effect.Effect<PluginState | "uninstalled">     // "uninstalled" once this installation ends
  readonly changes: Stream.Stream<PluginSnapshot>                // this plugin's entries from Host.changes
  readonly requireActive: (options?: { readonly timeout?: Duration.Input; readonly dependents?: boolean }) =>
    Effect.Effect<void, NotActive | WouldDeadlock | HostClosed>
  readonly remove: (options?: StopOptions) => Effect.Effect<void,
    | UnknownPlugin | CleanupError | DrainTimeout | WouldDeadlock | HostClosed
    | Unattributed | ReasonRequired | AuditUnavailable | OperationRejected>
  reconfigure(options: ReconfigureOptions<Raw>): Effect.Effect<void,           // 11; StartOptions: 08, BEH-BR-068
    | NotActive | UnknownPlugin | Conflict | Superseded | CleanupError | DrainTimeout | WouldDeadlock | HostClosed
    | ConfigInvalid | ConfigFingerprintUnavailable
    | Unattributed | ReasonRequired | AuditUnavailable | OperationRejected>
  replace<Raw>(plugin: Plugin.Configured<Raw>, options: ReplaceOptions & (OwnConfig<NoInfer<Raw>> | ConfigFrom<"source" | "current">)):
    Effect.Effect<PluginHandle<Raw>, NotActive | DefinitionError | ConfigInvalid | ConfigFingerprintUnavailable | UnknownPlugin | Conflict
      | Superseded | CleanupError | DrainTimeout | WouldDeadlock | HostClosed                                    // 07, BEH-BR-049; `ReplaceRolledBack` only with `rollback`;
      | Unattributed | ReasonRequired | AuditUnavailable | OperationRejected | ReplaceRolledBack>                // `options` may be absent for a plugin without a schema
  readonly disable: (options?: StopOptions) => Effect.Effect<void, /* as restart */>                             // 07
  readonly enable: (options?: OperationOptions & StartOptions) => Effect.Effect<void,
    | NotActive | UnknownPlugin | Conflict | DefinitionError | WouldDeadlock | HostClosed
    | Unattributed | ReasonRequired | AuditUnavailable | OperationRejected>                                     // 07
  readonly retry: (options?: OperationOptions & StartOptions) => Effect.Effect<void,
    | NotActive | UnknownPlugin | Conflict | WouldDeadlock | HostClosed
    | Unattributed | ReasonRequired | AuditUnavailable | OperationRejected>                                     // 07
  readonly abort: (options?: OperationOptions) => Effect.Effect<void,
    | UnknownPlugin | Conflict | HostClosed
    | Unattributed | ReasonRequired | AuditUnavailable | OperationRejected>                                     // 08, BEH-BR-074
  readonly retryCleanup: (options?: OperationOptions) => Effect.Effect<void,
    | UnknownPlugin | Conflict | CleanupError | WouldDeadlock | HostClosed
    | Unattributed | ReasonRequired | AuditUnavailable | OperationRejected>                                     // 08
  readonly inspect: Effect.Effect<PluginInspection, UnknownPlugin | HostClosed>                                  // 13
  readonly restart: (options?: StopOptions & StartOptions & HandoffCallOptions) => Effect.Effect<void,   // HandoffCallOptions: 34, BEH-BR-353
    | NotActive | UnknownPlugin | Conflict | Superseded | CleanupError | DrainTimeout | WouldDeadlock | HostClosed
    | Unattributed | ReasonRequired | AuditUnavailable | OperationRejected>
}
```

```
REQUIREMENT: A handle MUST be bound to the installation that returned it —
             the plugin from that `install` until it is removed. Once that
             installation has ended, `state` MUST yield "uninstalled", and
             `remove` and `restart` MUST fail with `UnknownPlugin` and MUST
             NOT act on a later installation of the same ID.
```

```
REQUIREMENT: `host.plugin(ref)` MUST give a handle at once: it MUST NOT look
             the plugin up, ask, record or fail for a plugin that is not
             there. Given an id, a `PluginId` or a definition, the handle
             MUST stand, at each use, for whatever has that name then; given
             a handle, for what that one stands for. Where that is no
             plugin, `state` MUST yield "uninstalled", `requireActive` MUST
             say so, and every other member MUST fail with `UnknownPlugin`,
             also once the realm is gone (CCR-BR-167).
```

```
REQUIREMENT: `replace` MUST refuse a definition with another id than that of
             the handle with `InvalidDefinition`, before anything is asked
             or stops. The handle of a child MUST NOT have `replace`:
             whether its parent may mount a plugin is asked at `install`, of
             that definition (CCR-BR-167).
```

```
REQUIREMENT: `changes` MUST emit the installation's current entry first and
             then each entry that differs from the previous one, and MUST
             end when the installation ends.
```

```
REQUIREMENT: `handle.requireActive(o)` MUST be `host.requireActive([ref], o)`
             (05 — Activation, BEH-BR-040) for the handle's installation:
             - it succeeds when the plugin is or becomes `active`, and with
               it each member of a group that no caller has disabled;
             - it fails with `NotActive` once none of them changes by itself
               any more and one is not active, also when that is because
               nobody provides what it requires, or it is `disabled` or
               `dormant`; and with the state at that moment when `timeout`
               passes before;
             - `NotActive` has state "uninstalled" when the installation has
               ended, whatever has its name by then;
             - it fails with `WouldDeadlock { id, realm }`, naming the plugin
               that cannot settle, as soon as that is so because of the
               caller (09, BEH-BR-088; CCR-BR-101), and with `HostClosed`
               once the host closes (CCR-BR-146).
```

The handle is the per-plugin view an application keeps after installing: the
Bridger counterpart of Cordis's fiber handle. `requireActive` fails with the
reason rather than waiting for a timeout, because a `failed` plugin will not
become active until someone acts
([INV-BR-007](../invariants.md#inv-br-007-failure-is-sticky)). Neither will one
whose provider nobody has installed. Until CCR-BR-146 the handle had
`awaitActive`, which took that for a normal condition and went on, without an
end if nobody passed a `timeout`; the message that says what is missing came
only with one. An application that installs several plugins installs them all
and then asks, in whatever order they need each other.

**Settled here.**
(1) SPEC.md typed `PluginHandle.restart` as a bare `Effect` whose error union
lacked `DrainTimeout` and `WouldDeadlock`, although it is `Host.restart`. It is
now a function taking `StopOptions` (so it can carry `drain`, `onDrainTimeout`
and an `OperationContext`; BEH-BR-013) with exactly `Host.restart`'s union.
(2) SPEC.md did not say what a handle refers to after its plugin is removed
and the same ID installed again. A handle is bound to its own installation: a
stale handle must never remove or restart somebody else's plugin.
(3) A `disabled` plugin is not waited for: `enable` may follow, but not by
itself.
(4) A handle is accepted wherever a `PluginRef` is, and then means its own
installation (CCR-BR-161). From CCR-BR-047 until then it had its name under
`plugin`, as `host.remove(handle)` would have acted on a later plugin of the
same ID, which `handle.remove()` never does.

```
REQUIREMENT: A member of `Host` or `RealmHandle` that is given a handle in place of a name
             MUST mean its installation alone, and `requireActive` MUST say "uninstalled"
             once that has ended (CCR-BR-161, CCR-BR-167). `awaitIdle` MUST NOT wait for a
             later installation of that name then (CCR-BR-196).
```

```
REQUIREMENT: A host that is given the handle of a plugin of another host MUST refuse the call as a
             defect that names both hosts and the plugin, and MUST change nothing in either. A
             `PluginId` made from the handle is a name, and stands for the plugin of that name in the
             host that is asked (CCR-BR-170).
```

Two hosts in one process are normal in tests and in an application that hosts others. The first host took the installation of
the second for its own: it said that the plugin was removed, and the second kept a plugin that it could no longer stop.

---

_Previous: [02 — Host Construction](./02-host-construction.md)_ · _Next: [04 — States and Snapshots](./04-states-and-snapshots.md)_
