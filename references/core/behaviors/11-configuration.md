# 11 — Configuration

> **Document Control**
>
> | Property       | Value                                                        |
> | -------------- | ------------------------------------------------------------ |
> | Document ID    | BRIDGER-BEH-11                                               |
> | Revision       | 0.39                                                         |
> | Effective Date | — (pending approval)                                         |
> | Status         | Draft                                                        |
> | Author         | Bridger Engineering                                          |
> | Reviewed by    | — (no independent reviewer yet; see PROC-03 §5)              |
> | Approved by    | — (pending; single maintainer, see PROC-03 §5)               |
> | Classification | Functional Specification                                     |
> | Change History | 0.39 (2027-01-02): *Source*: the handoff of a `reconfigure` exists (CCR-BR-220)<br>0.38 (2027-01-02): *Source*: only the handoff of a `reconfigure` is missing (CCR-BR-219)<br>0.37 (2027-01-01): BEH-BR-102: a configuration that restarts nothing has a revision (CCR-BR-214)<br>0.36 (2026-12-31): BEH-BR-099, 101: `config` is always the value, and `configFrom` says where it comes from without one (CCR-BR-171)<br>0.35 (2026-12-31): `reconfigure` waits for the plugin (CCR-BR-170)<br>0.34 (2026-12-30): BEH-BR-100: to read a volatile field of `config` fails (CCR-BR-169)<br>0.33 (2026-12-30): BEH-BR-098: a source of a realm is made once (CCR-BR-168)<br>0.32 (2026-12-30): BEH-BR-097: a field that the plugin does not know is told (CCR-BR-162)<br>0.31 (2026-12-30): `Plugin.Config` gives `config`, as `make` is given it (CCR-BR-159)<br>0.30 (2026-12-30): BEH-BR-101: a plain value is a defect that says what to give (CCR-BR-157)<br>0.29 (2026-12-30): BEH-BR-103: `ConfigInvalid` has a `reason`; BEH-BR-097: the message names the plugin once (CCR-BR-156)<br>0.28 (2026-12-30): BEH-BR-097: what a missing configuration is told with (CCR-BR-153)<br>0.27 (2026-12-30): BEH-BR-099: any rollback brings the override back (CCR-BR-150)<br>0.26 (2026-12-30): BEH-BR-097: settings that may all be left out (CCR-BR-144)<br>0.25 (2026-12-29): BEH-BR-102: the rule holds for both functions that make a definition (CCR-BR-124)<br>0.24 (2026-12-29): BEH-BR-098: a function is told the realm, and a realm can have a source of its own (CCR-BR-117)<br>0.23 (2026-12-29): BEH-BR-097 and 100: `value` lacks the volatile fields, and a build names them; BEH-BR-099 and 101: `NextConfig` for `replace` and `reconfigure`, unknown fields of a value are refused; BEH-BR-101: `reconfigure` takes `StopOptions`, and its change is dropped when the stop is undone (CCR-BR-110)<br>0.22 (2026-12-29): Lazy registrations exist (CCR-BR-106)<br>Earlier revisions: [CHANGES.md](../CHANGES.md#bridger-beh-11) |

---

Configuration is where secrets enter a plugin, and where a bad value most
often turns into a half-started service. This file converts SPEC.md
"Configuration and metadata" and "Volatile configuration": decoding before
`build`, the `ConfigSource`, reading at every activation, the per-plugin
override and its lifetime, `reconfigure`, volatile fields, the rule that
configuration values are never observable, and `meta`. This file owns
BEH-BR-097–104 and uses all eight.

Source: `packages/core/src/Configuration.ts` reads, decodes and compares, and
decides whether a run takes a value over (BEH-BR-097 to 102 and the
"ConfigInvalid" message of BEH-BR-103), `packages/core/src/Lifecycle.ts`
delivers it to the build (BEH-BR-097, 098), and `packages/core/src/Operations.ts`
implements the call of `reconfigure`, its waits and its events (BEH-BR-101, 102).
An override is a copy of what the call gave (22, BEH-BR-188).
What a `reconfigure` hands on is in 34 — State Handoff (BEH-BR-353).

When `reconfigure` is legal in each state is specified in
[08 — Operation Legality](./08-operation-legality.md); its attribution, gate
and audit records follow [22](./22-attributable-operations.md) to
[25](./25-operation-gate.md).

## BEH-BR-097: Configuration is decoded before build

> **Invariant:** [INV-BR-003](../invariants.md#inv-br-003-publication-is-atomic)
> **See:** [ADR-BR-018](../decisions/018-configuration-decoded-before-build.md)
> **Satisfies:** [URS-BR-007](../urs.md#urs-br-007-configure-plugins-safely-including-secrets-and-live-changes)

```ts
// illustrative — not type-checked
// PluginDefinition fields (behaviour 01)
readonly config?: Schema.Codec<C, Raw>
readonly volatile?: readonly (Volatile & FieldOf<C>)[]

// Context.Service with identifier "@bridger/core/Plugin.Config". A build names the volatile fields, as `volatile` lists them:
//   yield* Plugin.Config<{ url: string; rate: number }, "rate">()
interface PluginConfig<C, Volatile extends string = never> {
  readonly config: Omit<C, Volatile>         // decoded at activation; lacks the volatile fields
  readonly current: Effect.Effect<C>         // latest decoded value, all of it
  readonly changes: Stream.Stream<C>         // SubscriptionRef.changes feed
}
```

```
REQUIREMENT: For a plugin that declares `config`, the host MUST obtain the
             raw value and decode it with the plugin's schema before `build`
             runs, and MUST provide the result to the build layer as the
             `Plugin.Config` service (identifier
             `@bridger/core/Plugin.Config`).
```

```
REQUIREMENT: A decode failure MUST fail the activation with phase
             "activation" and code "ConfigInvalid". `build`
             MUST NOT run, and the activation MUST NOT publish anything. A
             `config-rejected` host event MUST be emitted.
```

```
REQUIREMENT: When the source has nothing at all for a plugin, the host MUST
             decode `undefined` and, when that does not fit, `{}`. Only when
             neither does MUST the activation fail with a message that says
             that no configuration was given and where one can be given, after
             the name of the plugin that every `ConfigInvalid` begins with (CCR-BR-153, CCR-BR-156). This MUST NOT apply to a value that a
             call brings (CCR-BR-144).
```

A schema whose fields all have a default, or may all be left out, says that
the plugin runs without any setting. Until CCR-BR-144 it had to be given
`config: {}` to do so. A misspelt name of an environment variable then goes
unnoticed for such a plugin, as it does for one optional field of any other.

For a lazy registration whose code is not yet loaded, the raw value is read
and decoded after the load and before `build`, since the schema is part of
the loaded definition
([27 — Manifest and Lazy Activation](./27-manifest-and-lazy-activation.md),
BEH-BR-246).

Decoding first means a plugin's `build` never sees an invalid value, so no
plugin has to defend against one, and a configuration error can never leave
a half-built service published.

**Settled here.** A plugin that declares no `config` still receives a
`Plugin.Config<void>` whose `config` is `undefined` and whose `changes` never
emits; the build layer's input type is uniform.

```
REQUIREMENT: The fields of a value of the source that the schema does not know MUST be named in one
             warning for the activation, by path and never by value. Of a `ConfigProvider` only the top
             names MUST be compared, and only when one of them is that of a field, as a provider
             may write names in a way of its own (CCR-BR-162).
```

They are still ignored: a source may serve another version. But a misspelt optional setting ran
an application on its default, and nothing said so.

## BEH-BR-098: The ConfigSource

> **See:** [ADR-BR-018](../decisions/018-configuration-decoded-before-build.md)
> **Satisfies:** [URS-BR-007](../urs.md#urs-br-007-configure-plugins-safely-including-secrets-and-live-changes)
> **Risk:** [RSK-BR-008](../gxp/03-risk-assessment.md#rsk-br-008)

```ts
type ConfigSource =
  | ConfigProvider.ConfigProvider
  | ((plugin: PluginId) => Effect.Effect<unknown, unknown>)   // { id, realm }

// BridgerOptions.config?: ConfigSource   — default: the ambient ConfigProvider
// RealmOptions.config?: ConfigSource     — default: that of the host (17, BEH-BR-145)
```

```
REQUIREMENT: When `BridgerOptions.config` is absent, the host MUST read raw
             configuration from the ambient Effect `ConfigProvider`, with the
             plugin's schema, under the path of the plugin ID, so that
             environment variables, files, any provider the application
             installed and `Config.redacted` work unchanged.
```

```
REQUIREMENT: When `BridgerOptions.config` is a `ConfigProvider`, the host MUST
             read from it in the same way. When it is a function, the host
             MUST call it with the plugin's `PluginId`, which names the
             realm too, and decode its result with the plugin's schema.
```

```
REQUIREMENT: When the realm of a plugin has a source of its own
             (`RealmOptions.config`), the host MUST read that one, in the
             same way, wherever it would read `BridgerOptions.config`. It
             MUST NOT ask the host's source for what that one lacks.
```

```
REQUIREMENT: Schemas MAY use `Redacted` for secrets, and the host MUST keep
             them redacted on every path it controls (BEH-BR-103).
```

A function source covers stores such as a database without Bridger knowing
anything about them.

**Settled here.** (1) A source that fails to produce a value (the function
fails, or the provider cannot read the path) fails the activation exactly as
a decode failure does: phase "activation", code "ConfigInvalid".
(2) The path in a provider is the plugin ID only, not the realm: SPEC.md says
"the path of the plugin ID". So a definition installed in two realms reads the
same value from one provider, unless a realm has a source of its own, such as
`ConfigProvider.nested(provider, "acme")`, made once and kept, as `realms.open` compares it by identity (17, BEH-BR-145). The path stays free of the realm
because a realm and a plugin may have the same name, and because the
application, not the host, knows how its environment names a tenant. A child
plugin's path is its prefixed ID (`parent/child`).

**Settled here (CCR-BR-117).** A function used to be given the ID alone, so a
source for all tenants could not tell them apart: two tenants got the settings
of one, and nothing said so. A source that lacks something for its realm fails
the activation instead of falling back to the host's, as a tenant would
otherwise run with the settings of all; an application that wants the
fallback says so with `ConfigProvider.orElse`.

```
REQUIREMENT: Reading and decoding the configuration MUST be bounded by
             `buildTimeout`. A source that has not answered by then MUST fail
             the activation as a source that fails does.
```

**Settled here (CCR-BR-046).** The read happens inside a build slot, and a
closing host waits for the builds that run, so a source that never answers
would otherwise hold both for ever. A function returns the encoded form that
the plugin's schema decodes; a secret held as plain text decodes with
`Schema.RedactedFromValue`.

## BEH-BR-099: The source is read at every activation, and an override takes precedence

> **Invariant:** [INV-BR-014](../invariants.md#inv-br-014-every-activation-gets-a-fresh-scope-and-memo-map)
> **See:** [ADR-BR-018](../decisions/018-configuration-decoded-before-build.md)
> **Satisfies:** [URS-BR-007](../urs.md#urs-br-007-configure-plugins-safely-including-secrets-and-live-changes)

```
REQUIREMENT: The host MUST read and decode configuration afresh at every
             activation of the plugin: first start, automatic start after a
             dependency returns, `retry`, `restart`, `replace`,
             `reconfigure` and `enable`. It MUST NOT reuse a value decoded
             for an earlier activation.
```

```
REQUIREMENT: When the host holds an override for the plugin, the override
             MUST be decoded instead of the source value. Otherwise the
             source MUST be read.
```

```
REQUIREMENT: An override MUST be set by `InstallOptions.config` (initial
             override) and by a `replace` or `reconfigure` with
             a `config`; MUST be cleared by one with
             `configFrom: "source"`; MUST be dropped by `remove`; MUST be
             brought back by a rollback (07, BEH-BR-049, 054); MUST be kept by `retry`, `restart`,
             `disable` and `enable`; and, when a parked operator intent under
             which it was changed is ended, MUST revert to the override in
             effect before the first change made under that intent
             (BEH-BR-101).
```

Reading at every activation makes the source the single default: an operator
who corrects an environment variable and calls `retry` gets the corrected
value, with no hidden cache to invalidate. The override never outlives its
definition by itself: the new one may have a different schema, and an old
override decoded against it would either fail or, worse, decode into
something unintended. A `replace` therefore says what comes next, in the same
words as `reconfigure`.

## BEH-BR-100: Plugin.Config and volatile fields

> **See:** [ADR-BR-018](../decisions/018-configuration-decoded-before-build.md)
> **Satisfies:** [URS-BR-007](../urs.md#urs-br-007-configure-plugins-safely-including-secrets-and-live-changes)

```
REQUIREMENT: `Plugin.Config.config` MUST be the configuration decoded at the
             start of the activation and MUST NOT change during it. The
             fields listed in `volatile` MUST be missing from it, at run
             time and in its type: a build reads those from `current` or
             `changes`.
```

```
REQUIREMENT: `Plugin.Config<C, Volatile>()` MUST name every field that
             `volatile` lists and no other: `Plugin.define` and `Plugin.fromLayer` MUST reject any
             other list as a compile error (01 — Plugin Definition,
             BEH-BR-002). A name that only an index signature covers MUST
             NOT be allowed in `volatile`.
```

```
REQUIREMENT: `Plugin.Config.current` MUST return the latest decoded value, and
             `Plugin.Config.changes` MUST be a `SubscriptionRef.changes` feed
             of it: the current value first, then every change, latest-wins.
```

```
REQUIREMENT: Every field of `config` MUST be equal in `current` for the whole
             activation.
```

```
REQUIREMENT: Every name listed in `volatile` MUST be a field of the decoded
             configuration; a definition listing anything else MUST be
             rejected at install with `InvalidDefinition`.
```

Only volatile fields can change under a running plugin, and the plugin
declares which ones they are. A plugin that has not declared a field volatile
can rely on it never moving, which is the property that lets most plugins
ignore `changes` entirely.

**Settled here (CCR-BR-110).** `value` once had all fields, so
`value.rate` compiled and stayed at what it was when the plugin started, while
`reconfigure` reported success. Nothing shows a value that may be out of date
now: a volatile field is in `current` alone, and whoever adds a field to
`volatile` is led by the compiler to every place that read it from `value`. A
volatile field that is optional keeps a name in the type of `value`, with a
type that nothing can be done with, since `value` would otherwise pass for a
whole configuration in which that field is not set.

**Settled here.** The install-time check of `volatile` names applies to the
schema's top-level fields; a definition that declares `volatile` without
`config` is also `InvalidDefinition`. A misspelt volatile name would
otherwise turn every change to the intended field into a silent restart, or
a correct name into nothing at all.

```
REQUIREMENT: To read a volatile field of `config` all the same, as a getter of a `Schema.Class` or code
             without types may, MUST throw an error that names the plugin and the field and says to
             read it from `current`. The field MUST NOT be enumerable, so a copy and JSON of `config`
             go without it (CCR-BR-169).
```

## BEH-BR-101: reconfigure validates first, then restarts

> **Invariant:** [INV-BR-005](../invariants.md#inv-br-005-dependents-stop-before-their-providers), [INV-BR-010](../invariants.md#inv-br-010-intent-survives-caller-interruption)
> **See:** [ADR-BR-018](../decisions/018-configuration-decoded-before-build.md)
> **Satisfies:** [URS-BR-007](../urs.md#urs-br-007-configure-plugins-safely-including-secrets-and-live-changes)

```ts
// { config }: one of its own, in the encoded form; { configFrom: "source" }: what the ConfigSource has. Never both
reconfigure(ref: PluginRef, options: ReconfigureOptions & HandoffCallOptions):   // 02, BEH-BR-013; StartOptions: 08, BEH-BR-068; HandoffCallOptions: 34, BEH-BR-353
  Effect.Effect<void,
    | NotActive | UnknownPlugin | ConfigInvalid | ConfigFingerprintUnavailable | Conflict | Superseded | DrainTimeout
    | WouldDeadlock | CleanupError | HostClosed
    | Unattributed | ReasonRequired | AuditUnavailable | OperationRejected>   // ConfigFingerprintUnavailable: 22, BEH-BR-188, step 4a
```

```
REQUIREMENT: With a value, `reconfigure` MUST decode it before
             anything is stopped, and MUST refuse a field that the schema
             does not know. On `ConfigInvalid` it MUST leave the plugin
             and the existing override untouched and MUST emit a
             `config-rejected` event. On a registration not yet loaded,
             whose schema is in code not loaded, it MUST NOT decode the
             value: it stores the raw value as `install` with `config` does,
             and `ConfigInvalid` is an outcome of the next activation (27 —
             Manifest and Lazy Activation, BEH-BR-247; CCR-BR-036).
```

```
REQUIREMENT: With the source, `reconfigure` MUST clear any override and
             re-read and decode the source before anything is stopped, with
             the same `ConfigInvalid` rule; a field of the source that the
             schema does not know MUST be ignored — except on a registration not
             yet loaded, whose schema is in code not loaded: there it MUST
             clear the override without reading or decoding the source, and
             the source is decoded at the next build (27 — Manifest and
             Lazy Activation, BEH-BR-247).
```

```
REQUIREMENT: `replace` MUST take the same two options for the new
             definition and check it in the same way before anything stops:
             always for a value, and for the source while the plugin has a
             run that the call would cost it. Without such a run the source
             is read at the next start, by when what the source itself needs
             may be there. Both MAY be left out, and then means the
             source, only where the type of the definition says that it has
             no schema (07 — Replacement and Reactivation, BEH-BR-054).
```

```
REQUIREMENT: Unless the change is confined to volatile fields (BEH-BR-102),
             `reconfigure` of an active plugin MUST restart the plugin and its
             dependents through the same stop/start path as `replace`:
             dependents first, leases drained under the `drain` of the call,
             whose default is the host's `drainTimeout`, then a fresh
             activation. The new override MUST
             take effect only then, with the landing of the operation that
             carries it (08 — Operation Legality, BEH-BR-072; CCR-BR-052).
```

```
REQUIREMENT: `reconfigure` is a restart, not a live mutation. The host MUST
             NOT mutate a running plugin's non-volatile configuration in
             place.
```

```
REQUIREMENT: At its drain limit `reconfigure` MUST do what its
             `onDrainTimeout` says, like every operation that stops a plugin
             (08 — Operation Legality, BEH-BR-074). With `DrainTimeout` and
             the stop undone, the change MUST be dropped: the plugin goes on
             with the configuration it had. With the stop parked, the change
             MUST wait with it: a `restart` that resumes the stop completes
             it, and `abort` drops it.
```

```
REQUIREMENT: When a parked operator intent (08 — Operation Legality,
             BEH-BR-074) is ended by a cascade, whatever its root, by
             shutdown, or — for a child whose stop was parked outside its
             parent's stop, before the parent's stop has begun — by the
             close of its sub-scope or its
             `ChildHandle.unmount` (BEH-BR-080; 12 — Shutdown and
             Hosting, BEH-BR-105; 14 — Children and Groups, BEH-BR-121),
             every override change made under that intent — by any call: a
             parked `reconfigure`, or a `reconfigure` that joined a parked
             operation — MUST revert, in the same revision in which the
             intent ends, to the override in effect before the first of them
             (the last completed configuration), including to no override.
             The `intent-ended` record that the host writes in that revision
             (23 — Audit Sink and Record) MUST carry `configChange.paths` with
             the paths of every reverted field, and never their values; the
             plugin's later `system-stop` record MUST NOT carry them.
```

```
REQUIREMENT: A `reconfigure` that resumes a parked system stop (08 — Operation
             Legality, BEH-BR-074) MUST store its override only when it is
             decided, after the stop has settled. If its drain expires again,
             it parks as its own parked operation with nothing of it stored,
             and ending that intent MUST revert nothing of it.
```

On a plugin that is not `active`, `reconfigure` stores and validates the
value and then follows the state table: a `failed` plugin starts or waits, a
`waiting` plugin simply carries the new value into its next activation, and a
`disabled` plugin keeps it for the next `enable`
([08 — Operation Legality](./08-operation-legality.md)). On a lazy
registration not yet loaded (`dormant`, or `disabled`, `waiting` or `failed`
with phase "load" before any load succeeded), the value is stored raw and
decoded only after the load, and the call is recorded as an `install` with
`config` would be: top-level keys as paths, form "raw" for a fingerprinter
(27, BEH-BR-247).

A restarting `reconfigure` hands off state when the definition's
`handoff.alsoOn` lists it, unless the call passes `cold: true`
([34 — State Handoff](./34-state-handoff.md), BEH-BR-353); a volatile-only
change keeps the activation and hands off nothing.

**Settled here (CCR-BR-076, CCR-BR-110).** Where the configuration comes from
is named by the call. As an optional value, `reconfigure(ref, { context })`
compiled: it took the options for the configuration, and an unset variable
cleared the override. The specification says "with a value" for
`config` and "with the source" for `configFrom: "source"`.
`config: undefined` is a value, which a schema may accept, and never
the same as the source. Until CCR-BR-171 the option took a wrapped value, a
`NextConfig`, in two of the four places where a configuration is given; now `config` is
the plain value in all of them.

**Settled here.** SPEC.md's `reconfigure` signature omitted `DrainTimeout`
and `WouldDeadlock`, although a non-volatile `reconfigure` drains leases like
`restart`. Both are added to the union above, as is `Superseded`, which the
settled legality table produces when a `remove`, `replace` or `disable`
supersedes an in-flight `reconfigure`. `reconfigure` takes the `StopOptions`
of every operation that stops a plugin (CCR-BR-110). Its default is the
conservative one: at the limit nothing is interrupted, the plugin runs on as
it was, and the caller knows that nothing has changed. A caller who would
rather have the change wait in place says `onDrainTimeout: "park"`, and one
who may interrupt what still runs says "revoke".

**Settled here.** When a cascade ends a parked `reconfigure`'s intent
(CCR-BR-008), keeping the new value would let the plugin's next activation —
started by availability, not by any call — run a configuration whose change
was never completed and whose caller was told `DrainTimeout`. The override
therefore reverts with the intent, and the `intent-ended` record — written
when the intent ends, not when the stop later settles — names the reverted
paths, so the trail shows that the stored configuration changed back and which
fields did. An intent can carry more than one override change: a `reconfigure`
that joins a parked `restart` sets its override under the restart's intent,
on top of any change already made under it. Reverting only the last change
would leave an earlier one standing, so all of them revert together, to the
configuration last completed before the intent. A
`reconfigure` that resumes a parked system stop has stored nothing yet — it is
decided only once the stop settles — so there is nothing of it to revert.

**Settled here (CCR-BR-052).** The override was once stored when the intent
was recorded and taken back when the intent ended. It now travels with the
operation, like the definition of a `replace`, and is stored when the plugin
lands. "Revert" is then what happens by itself, and three cases the older text
left open have one answer: a `reconfigure` that a `disable` supersedes, that
`abort` takes back, or whose stop fails its cleanup leaves the plugin with the
configuration it had, as its caller was told. Nothing could observe the stored
value earlier: only an activation reads it, and none begins before the
landing.

```
REQUIREMENT: In code that is not typed, a `reconfigure` with neither `config` nor `configFrom`, a call with both,
             and a `configFrom` of another word MUST each be a defect that says what to give (CCR-BR-157, CCR-BR-171).
```

## BEH-BR-102: A volatile-only change does not restart

> **See:** [ADR-BR-018](../decisions/018-configuration-decoded-before-build.md)
> **Satisfies:** [URS-BR-007](../urs.md#urs-br-007-configure-plugins-safely-including-secrets-and-live-changes)

```
REQUIREMENT: `reconfigure` MUST compare the decoded old and new values field
             by field — except on a registration not yet loaded, whose value
             is stored undecoded and whose change is not compared (27 —
             Manifest and Lazy Activation, BEH-BR-247; CCR-BR-036). If every
             differing field is listed in `volatile`, it
             MUST update the stored value, publish it to
             `Plugin.Config.current` and `Plugin.Config.changes`, emit `config-updated { plugin, paths }`,
             and MUST NOT change plugin state or restart anything.
             The change MUST have a revision of its own, as MUST one that is
             only kept for the next start: the configuration is no field of a
             snapshot, but a plan is stale after it (32, BEH-BR-318).
```

```
REQUIREMENT: Any difference in a non-volatile field MUST restart the plugin
             and its dependents as in BEH-BR-101.
```

```
REQUIREMENT: `ConfigInvalid` MUST reject the change in both cases and leave
             the plugin untouched.
```

```
REQUIREMENT: `paths` in `config-updated` MUST name the changed fields only and
             MUST NOT carry their values.
```

**Settled here.** (1) Fields are compared with Effect structural equality
(`Equal.equals`) on decoded values; a field whose equality cannot be
established is treated as changed. Erring toward "changed" can at worst
cause an unnecessary restart for a non-volatile field, never a missed one.
(2) When no field differs, nothing restarts and no `config-updated` event is
emitted; the operation completes as a no-op success (audited with
`noop: true`, behaviour 23) unless the override bookkeeping itself changed.

## BEH-BR-103: Configuration values are never observable

> **Invariant:** [INV-BR-013](../invariants.md#inv-br-013-configuration-values-are-never-observable), [INV-BR-028](../invariants.md#inv-br-028-audit-records-carry-no-configuration-values)
> **See:** [ADR-BR-018](../decisions/018-configuration-decoded-before-build.md), [ADR-BR-033](../decisions/033-no-config-values-in-audit.md), [ADR-BR-039](../decisions/039-config-fingerprint-port.md)
> **Satisfies:** [URS-BR-007](../urs.md#urs-br-007-configure-plugins-safely-including-secrets-and-live-changes)
> **Risk:** [RSK-BR-008](../gxp/03-risk-assessment.md#rsk-br-008), [RSK-BR-024](../gxp/03-risk-assessment.md#rsk-br-024)

```
REQUIREMENT: Configuration values — raw, decoded, override or source, secret
             or not — MUST NOT be placed in snapshots, host events, logs,
             spans, metrics, error values, `inspect` results, audit records
             or `OperationRequest`s. The one place a value MAY leave core is
             the consumer's optional `ConfigFingerprinter` port, at step 4a
             of BEH-BR-188, and then only the values of the paths the port
             selected (22 — Attributable Operations).
```

```
REQUIREMENT: A `ConfigInvalid` MUST say in its message whose configuration is
             refused, and why in its field `reason` (CCR-BR-156). Both, whether it is the error of `reconfigure` or
             the failure code of an activation, MUST describe decode issues by path and
             expectation only and MUST NOT quote the offending value. It
             MUST NOT repeat the error of a failing source, nor a message
             that a schema's author computes from the value.
```

```
REQUIREMENT: Where an audit record or an `OperationRequest` describes a
             configuration change, it MUST carry only
             `configChange: { paths, fingerprints? }`: the paths of the
             changed fields and, when a `ConfigFingerprinter` is wired, the
             fingerprints its port returned for the selected paths
             (23 — Audit Sink and Record, BEH-BR-197). Core MUST NOT
             compute a fingerprint or hash of a value itself.
```

The only consumer of a configuration value is the plugin it belongs to.
Everything else — operators, dashboards, the audit trail, the approval gate —
needs to know *that* a value changed and *which* field, never *what* it
became. Keeping values out of every observable surface means a secret cannot
leak through a diagnostic channel added later, because no such channel ever
receives one. Audit records carry changed paths only, and at most the
fingerprints a consumer's own port returned
([ADR-BR-033](../decisions/033-no-config-values-in-audit.md),
[ADR-BR-039](../decisions/039-config-fingerprint-port.md)); an approver
who needs to see a proposed value obtains it from the consumer's own
change-control system, not from Bridger.

**Settled here.** SPEC.md says `ConfigInvalid` carries decode issues "with
`Redacted` values omitted". This specification is stricter: no value is
quoted, redacted or not, because a schema that forgot to mark a secret
`Redacted` would otherwise leak it through an error. A plugin's *own* errors
and causes are its author's responsibility; the core never inserts a
configuration value into them.

**Settled here (CCR-BR-014).** An approver who must bind an approval to the
value it covers, and not only to its path, can do so through fingerprints
supplied by the consumer's own `ConfigFingerprinter` port
([ADR-BR-039](../decisions/039-config-fingerprint-port.md)). The port is
asked for a selection by path first and receives only the selected values;
it receives no attribution, and a failure of it fails the call closed with a
message core writes itself
([22 — Attributable Operations](./22-attributable-operations.md),
BEH-BR-188, step 4a). A fingerprint is not a configuration value: it is the
port's string, carried unchanged, and core computes none. With no
fingerprinter wired, `configChange` carries paths only and no value ever
leaves core. The risk that a port passes values on is
[RSK-BR-024](../gxp/03-risk-assessment.md#rsk-br-024); the port is the
consumer's to review.

## BEH-BR-104: meta is opaque except where named

> **See:** [ADR-BR-018](../decisions/018-configuration-decoded-before-build.md)
> **Satisfies:** [URS-BR-028](../urs.md#urs-br-028-know-which-plugin-version-was-active-at-any-time)
> **Risk:** [RSK-BR-017](../gxp/03-risk-assessment.md#rsk-br-017)

```ts
readonly meta?: {
  readonly version?: string
  readonly digest?: string
  readonly description?: string
  readonly tags?: readonly string[]
}
```

```
REQUIREMENT: The core MUST treat `meta` as opaque, except in exactly these
             places, where it compares `version` and `digest` as given or
             tests whether a digest is declared:
             - `reconcile`'s comparison of definitions (behaviour 18,
               BEH-BR-154);
             - a plan's `incoming` and the comparison `expect` makes
               (32 — Generic Gate and Plan, BEH-BR-318, BEH-BR-319);
             - a definition's `manifest`, which MUST agree with them, and
               the loaded definition of a lazy registration, whose digest
               MUST equal the registered one
               ([27 — Manifest and Lazy Activation](./27-manifest-and-lazy-activation.md),
               BEH-BR-242, BEH-BR-246);
             - the `RefusalList`, which is consulted only for a definition
               that declares a digest, with that digest as the subject
               (28 — Plugin Principal and Mandatory Policy, BEH-BR-267).
             Copying `version` and `digest` unchanged into snapshots,
             records, gate requests and the plugin principal is not an
             exception: the core reads nothing into them there.
```

```
REQUIREMENT: Snapshots MUST expose `meta.version`, `meta.digest` and
             `meta.description` when present, so that adapters and admin
             screens can display them. When an `AuditSink` is wired, audit
             `before` and `after` states MUST carry `version` and `digest`
             when present.
```

```
REQUIREMENT: The core MUST NOT verify `meta.digest` against the loaded code
             and MUST NOT describe it as verified.
```

`version` and `digest` in audit records are what let a reader answer "which
version of this plugin was active at that time". They are only as truthful
as whoever set them: verifying that a digest matches the code actually
loaded belongs to the loader companion
([references/loader/](../../loader/README.md), BEH-LD-007;
[RSK-BR-017](../gxp/03-risk-assessment.md#rsk-br-017)).

---

_Previous: [10 — Runtime Failure and Health](./10-runtime-failure-and-health.md)_ · _Next: [12 — Shutdown and Hosting](./12-shutdown-and-hosting.md)_
