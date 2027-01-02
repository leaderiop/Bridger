# 33 — Realm Families

> **Document Control**
>
> | Property       | Value                                                        |
> | -------------- | ------------------------------------------------------------ |
> | Document ID    | BRIDGER-BEH-33                                               |
> | Revision       | 0.27                                                         |
> | Effective Date | — (pending approval)                                         |
> | Status         | Draft                                                        |
> | Author         | Bridger Engineering                                          |
> | Reviewed by    | — (no independent reviewer yet; see PROC-03 §5)              |
> | Approved by    | — (pending; single maintainer, see PROC-03 §5)               |
> | Classification | Functional Specification                                     |
> | Change History | 0.27 (2027-01-01): BEH-BR-329–334, 336 and 338 are implemented: `idleAfter` and `drain`; typed errors; a member keeps its list until it is out; who uses a member does not wait for its eviction (CCR-BR-218)<br>0.26 (2027-01-01): BEH-BR-335: `retire({ plugins: "refuse" })` takes out only an empty realm; BEH-BR-337 exists (CCR-BR-217)<br>0.25 (2027-01-01): Source: `Reference.ts` (CCR-BR-196)<br>0.24 (2026-12-31): BEH-BR-335: a `retire` whose turn comes once the host closes changes nothing (CCR-BR-178)<br>0.23 (2026-12-31): `mount` of `Plugin.Runtime` (CCR-BR-172)<br>0.22 (2026-12-31): BEH-BR-335: a realm that is retired takes nothing in (CCR-BR-170)<br>0.21 (2026-12-31): BEH-BR-335: `retire` of a handle removes the plugins first; `retireRealm` is the step that takes an empty realm out (CCR-BR-167)<br>0.20 (2026-12-30): BEH-BR-335: `removeAll` names all that failed (CCR-BR-157)<br>0.19 (2026-12-30): BEH-BR-335: `removeAll` removes at the same time (CCR-BR-156)<br>0.18 (2026-12-30): BEH-BR-335: `removeAll` (CCR-BR-155)<br>0.17 (2026-12-29): BEH-BR-335 is implemented; a `reconcile` whose realm was retired fails as a whole (CCR-BR-119)<br>0.16 (2026-12-29): BEH-BR-329 to 333 and 336: the family prunes through `reconcile` of the member's `RealmHandle`, with `drain` and `onDrainTimeout`; an eviction out of time is undone and parks nothing(CCR-BR-109, CCR-BR-110, CCR-BR-112)<br>0.15 (2026-12-29): BEH-BR-332, 336: `use` goes through the `RealmHandle` (CCR-BR-086)<br>0.14 (2026-12-28): `use` of a family and of an ephemeral realm takes a record of keys, as `useAll` does (CCR-BR-072)<br>0.13 (2026-12-28): `Attribution.ts` exists, without `Actor.narrow` (CCR-BR-056)<br>0.12 (2026-11-22): BEH-BR-330 a member realm is defined with `provideNonIsolated: "refuse"`, so a member plugin providing a key the realm does not isolate is rejected (report 02 R6)<br>Earlier revisions: [CHANGES.md](../CHANGES.md#bridger-beh-33) |

---

A realm runs a plugin once per resolution namespace
([17 — Realms and Interception](./17-realms-and-interception.md)). Some
applications need a realm per *key* — per customer organisation, per
workspace, per open document — for keys that are not known when the host
starts, most of which are idle most of the time. Others need a realm per
*task*: a short-lived scope for delegated work, such as a sub-agent with its
own tools, that disappears when the task ends. Today both must be assembled
by hand from `realms.open`, `reconcile` and `retire`. This file adds three
helpers — `Realm.family`, created lazily per key and evicted when idle only
through lease drain; `Realm.ephemeral`, bound to a scope; and `Actor.narrow`,
a derived label for work done on someone's behalf — and one operation of a realm,
`retireRealm`. It has no SPEC.md source section
([ADR-BR-048](../decisions/048-realm-families-and-retirement.md), amending
[ADR-BR-019](../decisions/019-realms-are-resolution-namespaces.md) for realm
retirement only). This file owns BEH-BR-329–344 and uses BEH-BR-329–338;
numbers 339–344 of the block are reserved.

> **What core does not do — and who does**
>
> A realm family is **not** tenancy, isolation or data separation, and core
> offers no "tenant" option. Members of a family share one process, one heap,
> one event bus and every base service, exactly as realms do
> ([BEH-BR-150](./17-realms-and-interception.md#beh-br-150-a-realm-is-not-a-security-boundary)).
> A consumer that needs one customer's data kept from another builds that in
> its services (separate credentials and connections) or runs separate
> processes, and justifies it in its own risk assessment. `Actor.narrow`
> confers no authority and restricts none: it is a label. Restricting what a
> narrowed actor may do is the consumer's gate or capability policy
> ([29 — Capability Grants and Call Log](./29-capability-grants-and-call-log.md)).

Source: `RealmHandle.retire` (BEH-BR-335) in `packages/core/src/Realms.ts`, and
`packages/core/src/Reference.ts` for calls that outlive their realm.
`packages/core/src/Attribution.ts` has `Actor.narrow` and `Actor.isWithin` (BEH-BR-337).
`packages/core/src/RealmFamily.ts` has `Realm.family` and `packages/core/src/EphemeralRealm.ts` has
`Realm.ephemeral`; what they share is in `packages/core/src/internal/ownRealm.ts`. Tests:
`packages/core/test/realm-family.test.ts`. Model: `formal/RealmFamily.tla`.

## BEH-BR-329: A realm family is a helper outside the Host, with one owner

> **Invariant:** [INV-BR-020](../invariants.md#inv-br-020-a-realm-changes-resolution-only)
> **See:** [ADR-BR-048](../decisions/048-realm-families-and-retirement.md), [ADR-BR-024](../decisions/024-shared-state-helpers.md)
> **Satisfies:** [URS-BR-038](../urs.md#urs-br-038-create-a-plugin-set-per-key-on-demand-and-reclaim-it-when-idle)
> **Risk:** [RSK-BR-034](../gxp/03-risk-assessment.md#rsk-br-034), [RSK-BR-013](../gxp/03-risk-assessment.md#rsk-br-013)

```ts
// illustrative — not type-checked
interface FamilyOptions<K extends string> {
  readonly id: string                                          // member realms are `${id}/${key}`
  readonly realm: (key: K) => RealmOptions & { readonly provideNonIsolated?: "refuse" }   // equal for one key every time
  readonly plugins: (key: K) => ReadonlyArray<DesiredPlugin>   // asked when a member is made
  readonly context: OperationContext                           // of every host call the family makes
  readonly idleAfter?: Duration.Input | "never"                // default "never"
  readonly drain?: Duration.Input                              // default: the host's `timeouts.drain`
  readonly activationTimeout?: Duration.Input                  // default 30 seconds
}

interface RealmFamily<K extends string> {
  readonly use: <const Keys extends Plugin.NamedKeys, A, E, R>(
    key: K, keys: Keys, run: (services: Plugin.ServicesOf<Keys>) => Effect.Effect<A, E, R>,   // as `useAll` (09)
    options?: ServiceOptions
  ) => Effect.Effect<A, E | UseError | UnknownRealm | FamilyMemberUnavailable, R>
  readonly members: Effect.Effect<ReadonlyArray<{ readonly key: K; readonly realm: string;
    readonly status: "creating" | "ready" | "failed" | "evicting"; readonly holders: number }>>
  readonly events: Stream.Stream<FamilyEvent<K>>  // BEH-BR-333; the family's own feed, not Host.events
  readonly evict: (key: K, options?: OperationOptions) => Effect.Effect<void, FamilyEvictionError>
  readonly reset: (key: K, options: Required<OperationOptions>) => Effect.Effect<void, FamilyEvictionError>
}

declare const Realm: {
  family<K extends string>(host: Host, options: FamilyOptions<K>):
    Effect.Effect<RealmFamily<K>, never, Scope.Scope>
}

interface FamilyEvent<K extends string> {
  readonly type: "family-eviction"
  readonly family: string
  readonly key: K
  readonly outcome: "completed" | "incomplete" | "realm-kept" | "refused"
                                  // "refused": anything was in the way but a lease or a plugin of
                                  // somebody else, such as a gate, the latch or HostClosed
  readonly at: string; readonly seq: number   // without a gap, from 1
}

class FamilyMemberUnavailable extends Schema.TaggedError<FamilyMemberUnavailable>()("FamilyMemberUnavailable", {
  family: Schema.String, key: Schema.String,
  why: Schema.Union([   // the reason, and the typed error that belongs to it
    Schema.Struct({ reason: Schema.Literals(["invalid-key", "closed"]) }),
    Schema.Struct({ reason: Schema.Literal("options-changed"), error: RealmMismatch }),
    Schema.Struct({ reason: Schema.Literal("rejected"), error: RejectedError }),   // ListNotApplied among them
    Schema.Struct({ reason: Schema.Literals(["failed", "not-ready"]), error: Schema.Union([NotActive, WouldDeadlock]) })
  ])
}) {}

class FamilyEvictionError extends Schema.TaggedError<FamilyEvictionError>()("FamilyEvictionError", {
  family: Schema.String, key: Schema.String,
  // of the step that stopped it: ListNotApplied and WouldDeadlock are the `reconcile`'s, RealmInUse the `retire`'s
  error: Schema.Union([ListNotApplied, RealmInUse, RealmRetiring, WouldDeadlock, HostClosed,
    Unattributed, ReasonRequired, AuditUnavailable, OperationRejected])
}) {}
```

```
REQUIREMENT: `Realm.family` MUST be a helper outside the `Host` interface.
             Every change it makes MUST be made through public host
             operations — `realms.open`, `reconcile` of the member's
             `RealmHandle` (with `drain`, `onDrainTimeout` and
             `pruneAcknowledgeLeaks`, 18 — Reconciliation and Confluence,
             BEH-BR-155),
             `retire({ plugins: "refuse" })` (BEH-BR-335) — under
             `options.context`, so that each is attributed, gated and
             audited as every operator mutation is (22 — Attributable
             Operations, 25 — Operation Gate).
```

```
REQUIREMENT: A family MUST assume one owner: the code that made it. Family
             ids MUST be unique per host; that is a precondition on the
             owner, documented with `Realm.family`. Core MUST NOT claim to
             detect a duplicate: a second family with the same `id` fails
             only where one of its operations collides with the first's
             (for example `RealmMismatch` when a member realm is there
             with other options), and otherwise shares the first's reconcile scopes.
```

```
REQUIREMENT: Core names, types, errors, events and documentation for
             families MUST NOT use the words "tenant", "tenancy",
             "isolation" or "sandbox" to describe a family or a member.
             The family's key type MUST be a plain string type.
```

```
REQUIREMENT: When the scope given to `Realm.family` closes, the family MUST
             stop creating members and MUST evict every member as
             BEH-BR-333 specifies, except that it MUST pass
             `onDrainTimeout: "revoke"`, so that a lease still held at the
             limit is taken back (the host reports each such plugin with
             `lease-revoked`, 13), and then retire the realm. It MUST first
             wait for a creation or an eviction that has begun. A plugin whose cleanup
             fails during that eviction MUST be handled as BEH-BR-333
             states — unregistered by the system acknowledgement of the
             prune (06 — Removal, BEH-BR-047) — and retirement MUST follow, as for an ephemeral
             realm (BEH-BR-336) (CCR-BR-041, CCR-BR-110).
```

```
REQUIREMENT: When a step of the scope-close eviction of a member cannot
             complete — any error of any step, an entry action or
             `retireRealm` refused by the `OperationGate`, `AuditUnavailable`,
             `Unattributed`, `ReasonRequired`, `HostClosed` or `RealmInUse`
             included, but not a prune entry rejected with `CleanupError`
             whose plugin the system acknowledgement unregistered
             (BEH-BR-333) — the family MUST treat that member as BEH-BR-336
             treats a teardown step that cannot complete: no bypass of the
             gate or the latch, no retry, the realm left defined with the
             plugins not removed, an error-level log naming the realm and
             the error, and a `family-eviction` event with outcome
             "refused" ("realm-kept" for `RealmInUse`, "incomplete" when only
             leases were in the way). Of a host that has closed there is
             nothing to log: it takes everything with it. The family MUST then go on
             with the other members, and the close MUST complete, since it
             runs in a finalizer (CCR-BR-035).
```

The family is the generic form of "a realm per customer": nothing in it
knows what a key means. Making its changes through public operations is what
keeps a lazily created member as reviewable as one an operator created by
hand: the trail shows who (the family's context), what (each install and
remove) and why (the context's reason), and the gate sees every one.

**Settled here.** (1) A family takes an `OperationContext`, not an implicit
actor: the calls it makes are made on behalf of whoever configured it,
usually a service actor, and nothing in an end user's request is carried
into them. What the context leaves out is that of the fiber that makes the
family. A plugin that makes a family is named in `onBehalfOf` of each record. (2) The scope-close path forces at the limit, as a generation's
scope close does (BEH-BR-169): a finalizer must end. Idle eviction never
forces (BEH-BR-333).

## BEH-BR-330: A member is a realm per key, with options fixed per key

> **Invariant:** [INV-BR-020](../invariants.md#inv-br-020-a-realm-changes-resolution-only)
> **See:** [ADR-BR-048](../decisions/048-realm-families-and-retirement.md), [ADR-BR-019](../decisions/019-realms-are-resolution-namespaces.md)
> **Satisfies:** [URS-BR-038](../urs.md#urs-br-038-create-a-plugin-set-per-key-on-demand-and-reclaim-it-when-idle), [URS-BR-011](../urs.md#urs-br-011-run-the-same-plugin-once-per-tenant-or-database)

```
REQUIREMENT: The member of key K MUST be the realm `${id}/${K}` together
             with the plugins installed in it by the reconcile scope
             `family:${id}/${K}`. A key that is empty, has
             surrounding whitespace, contains "/", or begins with "bridger:"
             MUST be refused with
             `FamilyMemberUnavailable` ("invalid-key") and MUST
             cause no host call.
```

```
REQUIREMENT: A member realm MUST be defined with
             `provideNonIsolated: "refuse"` (17, BEH-BR-146), so a member
             plugin that provides a key `realm(K)` does not isolate is
             rejected and the member is "failed" (`reason: "rejected"`).
```

```
REQUIREMENT: Every entry of `plugins(K)` MUST be installed into the member
             realm, as the list is that of its `RealmHandle`. An entry that
             names a realm is refused with `InvalidDefinition` (18,
             BEH-BR-153), and the member is "failed" (`reason: "rejected"`)
             (CCR-BR-112).
```

```
REQUIREMENT: When a member realm is defined again after retirement, the
             options returned by `realm(K)` MUST equal those it was defined
             with before — the same isolated `ServiceId`s and the same
             interceptor objects in the same order. While the realm is
             still defined, a `use` whose `realm(K)` returns different
             options MUST fail with
             `FamilyMemberUnavailable` ("options-changed"), whose
             `RealmMismatch` names the options that differ.
```

Realm definitions are immutable (BEH-BR-145), so a key must mean the same
realm every time it is created. A function that returned different isolated
keys for one key on two creations would make the same member resolve
differently on two days, which is a configuration change no operation named.

## BEH-BR-331: A member is created lazily, once, on first use

> **See:** [ADR-BR-048](../decisions/048-realm-families-and-retirement.md), [ADR-BR-023](../decisions/023-desired-state-reconcile.md)
> **Satisfies:** [URS-BR-038](../urs.md#urs-br-038-create-a-plugin-set-per-key-on-demand-and-reclaim-it-when-idle)
> **Risk:** [RSK-BR-034](../gxp/03-risk-assessment.md#rsk-br-034)

```
REQUIREMENT: The first `use` of a key with no member MUST create it:
             `realms.open(${id}/${K}, realm(K))`, then `reconcile(family:${id}/${K},
             plugins(K), { onFailure: "report" })` of its `RealmHandle`, both with
             `options.context`. Creation MUST be serialized per key:
             concurrent `use` calls of one key MUST share one creation.
```

```
REQUIREMENT: When `defineRealm` fails, or the reconcile fails or reports
             any entry in `rejected`, the member MUST be marked "failed" and
             the waiting calls MUST fail with
             `FamilyMemberUnavailable` ("rejected") and the error. Entry
             actions that completed MUST NOT be undone. When `realm` or
             `plugins` itself dies, the call that asked dies with it, and
             the next one asks again.
```

```
REQUIREMENT: After the reconcile, each call MUST wait with `requireActive`,
             bounded by `activationTimeout` and never by polling, until the
             member is *ready*: every plugin
             of the member is `active`, `dormant` (a lazy plugin nothing has
             triggered, 27 — Manifest and Lazy Activation, BEH-BR-244), or
             `disabled` by an operator (its entry's `disabled: true`, or an
             operator's `disable`; no `reason`). The member is then "ready".
             A plugin that is `failed` MUST make the member "failed"
             (reason "failed"); one that is `disabled` with reason
             "refused-digest" (28 — Plugin Principal and Mandatory Policy,
             BEH-BR-267) MUST make it "failed" (reason "rejected").
             Both MUST be read from the host each time, so that they hold
             whenever it happens: BEH-BR-334 then governs the member, and
             idle eviction never takes it (CCR-BR-035, CCR-BR-218).
```

```
REQUIREMENT: When `activationTimeout` expires first, or a plugin waits for a
             service that nobody is about to bring, the waiting calls MUST
             fail with reason "not-ready" and the `NotActive` that says
             which, and the member MUST stay "creating": the family MUST
             make no host call for it, and its plugins continue as the host
             moves them. The next `use` of the key MUST NOT create the
             member again; it MUST wait again for readiness, with the same
             outcomes. `family.evict` and `family.reset` MAY be called on
             such a member, and idle eviction applies to it (BEH-BR-333).
```

```
REQUIREMENT: Creation MUST NOT run for a key that is not used. The family
             MUST NOT create members ahead of use.
```

Readiness counts what the member's plugins can reach on their own. A lazy
plugin stays `dormant` until a trigger applies, and a read never triggers
(BEH-BR-245), so a `use` through the family does not wake it either: a key it
provides answers `ServiceUnavailable` as through `Host.useAll`, and a caller
that wants it loaded calls `wake`. A plugin the entry lists as disabled is
where its owner wants it. A plugin the `RefusalList` disabled will not start
until the list changes, which is a refusal of the member as a reconcile
rejection is. An expiry, by contrast, says only that the member was slow:
its plugins may still be building or waiting for a provider, and nothing
failed, so the member is neither marked "failed" (which would need a reset,
BEH-BR-334) nor created again (which would issue a second reconcile for no
change); the next `use` waits for it again (CCR-BR-033).

Using `reconcile` with a scope per member reuses ownership (BEH-BR-155): the
family prunes only what it installed for that key, an operator's hand-installed
diagnostic plugin in the same realm is never touched, and a member's plugin
set can be changed by the next creation without a second mechanism.

`plugins(K)` is asked when a member is made, and not again before that has
been taken out. An eviction that did not get to its end leaves plugins that
run; definitions made anew would replace those, which waits for the very lease
that stopped the eviction (CCR-BR-218).

A realm that somebody else has retired is no member: the next `use` makes it
anew.

## BEH-BR-332: Use through the family holds the member

> **Invariant:** [INV-BR-006](../invariants.md#inv-br-006-a-leased-provider-does-not-close-under-its-lease), [INV-BR-044](../invariants.md#inv-br-044-a-realm-is-retired-only-when-empty-and-eviction-never-forces)
> **See:** [ADR-BR-048](../decisions/048-realm-families-and-retirement.md), [ADR-BR-015](../decisions/015-leases-one-primitive.md)
> **Satisfies:** [URS-BR-038](../urs.md#urs-br-038-create-a-plugin-set-per-key-on-demand-and-reclaim-it-when-idle), [URS-BR-005](../urs.md#urs-br-005-never-lose-a-provider-in-the-middle-of-a-call)

```
REQUIREMENT: `family.use(K, keys, run)` MUST ensure the member is "ready",
             then run `run` through `useAll(keys, run)` of the
             `RealmHandle` of `${id}/${K}` with the edge rules of 09 — Leases. For the
             duration of the call the family MUST count one holder on the
             member.
```

```
REQUIREMENT: A `use` that arrives while the member is "evicting" MUST wait
             for the eviction to settle and then create the member again. Its
             `timeout` counts from when it has the services (09).
```

```
REQUIREMENT: A fiber that uses a plugin of the member MUST NOT wait for an
             eviction of it, which waits for that fiber: its `use` MUST go to
             the realm as it is, and its `evict` MUST fail with
             `WouldDeadlock` or a `ListNotApplied` that holds it.
```

```
REQUIREMENT: A member's idle time MUST be measured, with the `Clock`
             service, from the moment its holder count last fell to zero.
```

The family counts its own holders to decide idleness; host leases are what
keeps a provider open, and they remain the only thing the eviction's removal
waits for (BEH-BR-333). A plugin of the member reached by some other path —
`Host.use` with the member's realm, a lease taken by a sibling plugin — is
therefore still protected, even though the family did not see it.

## BEH-BR-333: Idle eviction happens only through lease drain

> **Invariant:** [INV-BR-044](../invariants.md#inv-br-044-a-realm-is-retired-only-when-empty-and-eviction-never-forces), [INV-BR-017](../invariants.md#inv-br-017-every-drain-is-bounded-unless-declared-forever)
> **See:** [ADR-BR-048](../decisions/048-realm-families-and-retirement.md), [ADR-BR-015](../decisions/015-leases-one-primitive.md)
> **Satisfies:** [URS-BR-038](../urs.md#urs-br-038-create-a-plugin-set-per-key-on-demand-and-reclaim-it-when-idle)
> **Risk:** [RSK-BR-034](../gxp/03-risk-assessment.md#rsk-br-034), [RSK-BR-015](../gxp/03-risk-assessment.md#rsk-br-015)

```
REQUIREMENT: When `idleAfter` is a duration and a "ready" member, or a "creating"
             member whose wait expired (BEH-BR-331) and that no call is
             waiting on, has had no holder for that long, the family
             MUST evict it: mark it
             "evicting", call `reconcile(family:${id}/${K}, [], { onFailure: "report",
             drain, pruneAcknowledgeLeaks: true })` of
             the realm's `RealmHandle`
             with `options.context` (18 — Reconciliation and Confluence,
             BEH-BR-155), and then `retire({ plugins: "refuse" })`
             (BEH-BR-335).
```

```
REQUIREMENT: Idle eviction MUST leave `onDrainTimeout` at its default,
             "abort", and MUST NOT revoke a lease. When a prune fails with
             `DrainTimeout`, that plugin and what depends on it run on as if
             nobody had asked (08 — Operation Legality, BEH-BR-074); the
             eviction MUST stop before the `retire`, the family MUST report
             it as incomplete, and MUST re-issue the eviction once the
             member has been idle for `idleAfter` again. A `use` before that MUST create the member again,
             which puts back what the eviction has removed already
             (CCR-BR-109, CCR-BR-110).
```

```
REQUIREMENT: When the `retire` fails with `RealmInUse` — a plugin not owned
             by the family's scope is installed in the realm — the family
             MUST leave the realm defined, MUST mark the member absent, and
             MUST report it. A later `use` MUST reinstall into the existing
             realm.
```

```
REQUIREMENT: Every prune a family issues to empty a member realm — idle
             eviction, `family.evict`, `family.reset`, the family's scope
             close (BEH-BR-329) and the undo of a failed creation — MUST
             pass `pruneAcknowledgeLeaks: true` (18 — Reconciliation and
             Confluence, BEH-BR-155). A plugin of the scope whose cleanup
             fails during the prune is then unregistered by the system
             acknowledgement (06 — Removal, BEH-BR-047), its entry listed
             in `rejected` with `CleanupError`; such an entry, whose plugin
             is gone, MUST NOT stop the eviction, which goes on to the
             `retire`. A plugin the prune finds already `failed` with
             phase "cleanup" is unregistered by the prune's own `remove`,
             the operator acknowledgement of 06, BEH-BR-047, under the
             call's context, since the call named it; gated, it stops the
             eviction when refused, as any other step does (below). A child
             of a pruned plugin never stays in the realm: its removal by its
             parent's stop makes the system acknowledgement when its cleanup
             fails or it is met already `failed` with phase "cleanup" (14 —
             Children and Groups, BEH-BR-121, BEH-BR-125). A failed cleanup
             therefore never keeps the realm or makes the member's next
             creation fail with `DuplicatePlugin` (CCR-BR-041).
```

```
REQUIREMENT: `family.evict(K)` MUST perform the same eviction at once, with
             the caller's context when given, and MUST fail with
             `FamilyEvictionError` carrying the typed error of the step that
             stopped the eviction when it cannot complete: a `ListNotApplied`
             with every plugin that was not removed and why, the `RealmInUse`
             of the `retire`, which fails the call after the
             member is marked absent as the rule above states, or what
             either call itself failed with. `family.reset` MUST fail the
             same way. Of a key without a member it MUST do nothing
             (CCR-BR-036, CCR-BR-218).
```

```
REQUIREMENT: Every eviction outcome — completed, incomplete, realm kept,
             refused (an eviction step failing with any other error,
             such as a gate refusal or the latch, which stops the eviction
             as `DrainTimeout` does, above, and never bypasses the gate or
             the latch) — MUST be logged and published on the family's own
             `events` stream as a `family-eviction` event naming the family,
             the key and the outcome. A family MUST NOT publish on
             `Host.events`, which carries only what the host itself assigns
             a `seq` to (13 — Observability and Diagnostics, BEH-BR-115).
```

Eviction is an ordinary removal: dependents first, leases drained, scope
closed, records written. That is the guarantee the review asked for — no
customer request in flight is cut off because its realm looked idle to a
counter — and it costs only that an eviction may have to wait, or try again
later.

**Settled here.** An eviction that times out is abandoned, not forced:
"idle" is the family's guess, and a guess must never interrupt a call. Nor may
it hang half done: a plugin that is still in use at the limit goes on serving,
as for any call that runs out of time (CCR-BR-109).

## BEH-BR-334: A failed member is not recreated by itself

> **Invariant:** [INV-BR-007](../invariants.md#inv-br-007-failure-is-sticky)
> **See:** [ADR-BR-048](../decisions/048-realm-families-and-retirement.md), [ADR-BR-005](../decisions/005-failure-is-sticky.md)
> **Satisfies:** [URS-BR-038](../urs.md#urs-br-038-create-a-plugin-set-per-key-on-demand-and-reclaim-it-when-idle), [URS-BR-006](../urs.md#urs-br-006-recover-from-failure-explicitly-and-never-silently)
> **Risk:** [RSK-BR-003](../gxp/03-risk-assessment.md#rsk-br-003)

```
REQUIREMENT: A member marked "failed" MUST NOT be evicted by idleness and
             MUST NOT be created again by `use`; `use` MUST fail with
             `FamilyMemberUnavailable` carrying the reason — "failed" for a failed plugin, "rejected" for a
             rejected creation or a refused digest (BEH-BR-331) — until the
             member is reset or recovers.
```

```
REQUIREMENT: `family.reset(K, { context })` MUST evict the failed member
             with the given context (BEH-BR-333) and mark it absent, so that
             the next `use` creates it again. When an operator's own calls
             bring every plugin of a "failed" member back to what readiness
             requires (BEH-BR-331) — a failed plugin by `retry`, a plugin
             disabled "refused-digest" by an `enable` or `replace` the
             `RefusalList` no longer refuses (28, BEH-BR-267) — the member
             MUST be "ready" again; a member marked failed because its
             creation was rejected recovers only by reset.
```

Evicting a failed member when it went idle and reinstalling it on the next
use would re-run its build — and the side effects of that build — with no
operator decision, which is exactly the automatic retry
[ADR-BR-005](../decisions/005-failure-is-sticky.md) refuses. A failure stays
visible until someone resets it, under their own name.

## BEH-BR-335: A realm is retired with its plugins, or stays

> **Invariant:** [INV-BR-044](../invariants.md#inv-br-044-a-realm-is-retired-only-when-empty-and-eviction-never-forces), [INV-BR-022](../invariants.md#inv-br-022-one-requested-and-one-terminal-record-per-mutating-call)
> **See:** [ADR-BR-048](../decisions/048-realm-families-and-retirement.md), [ADR-BR-019](../decisions/019-realms-are-resolution-namespaces.md)
> **Satisfies:** [URS-BR-038](../urs.md#urs-br-038-create-a-plugin-set-per-key-on-demand-and-reclaim-it-when-idle), [URS-BR-039](../urs.md#urs-br-039-run-a-short-lived-plugin-set-for-delegated-work), [URS-BR-021](../urs.md#urs-br-021-know-who-changed-the-plugin-set-when-and-why)
> **Regulatory:** supports 21 CFR 11.10(e)

```ts
// illustrative — not type-checked
interface RealmHandle {
  retire(options?: ({ readonly plugins?: "remove" } & StopOptions) | ({ readonly plugins: "refuse" } & OperationOptions)):   // default "remove"
    Effect.Effect<void,
      | UnknownRealm | RealmInUse | HostClosed
      | Unattributed | ReasonRequired | AuditUnavailable | OperationRejected>
}
class RealmInUse extends Schema.TaggedError<RealmInUse>()("RealmInUse", {
  id: Schema.String,
  plugins: Schema.Array(Schema.Struct({ id: Schema.String, reason: Schema.optionalKey(EntryReason) }))   // why it could not be removed; none for one that came meanwhile
}) {}
// Operation gains "retireRealm" (22 — Attributable Operations, BEH-BR-185).
```

```
REQUIREMENT: `retire`, unless it is given `plugins: "refuse"`, MUST ask for approval once for the realm, before
             anything stops. It MUST then remove every plugin that is
             installed in the realm and is no child, whoever installed it, all at
             the same time, but each only after those that depend on it have
             ended, each as `remove` does with the same options, with a
             request and a record of its own. When one fails the others MUST
             go on; one that is gone by its turn MUST be passed over. It MUST
             then take the realm out as `retireRealm` below, and when a
             plugin is still there MUST fail with `RealmInUse`, which names
             each with the `reason` of its failure, and leave the realm. What
             refuses the call as a whole MUST fail with an error of its own
             (CCR-BR-167).
```

```
REQUIREMENT: `retireRealm(R)` is the step that takes an empty realm out, and
             all that `retire({ plugins: "refuse" })` does: it MUST NOT make
             the realm `retiring`, and when it fails the realm MUST stay as it
             was, open to whoever uses it. It takes no `drain` and no
             `onDrainTimeout`, as it stops nothing (CCR-BR-217). A
             realm family and an ephemeral realm (BEH-BR-329, BEH-BR-336)
             and a companion that says `retireRealm` MUST use it alone,
             without the removals before it: what others have installed
             there is not theirs to remove (CCR-BR-167).
```

```
REQUIREMENT: `retireRealm(R)` MUST be a mutating operation following the
             call order of BEH-BR-188. Its validation (step 4) MUST fail with
             `UnknownRealm` when R is not defined, MUST refuse "default" with
             `RealmInUse { id: "default", plugins: [] }`, and MUST fail with
             `RealmInUse` naming the plugins when any plugin — in any
             state, including `disabled`, `failed` and parked `stopping` —
             is installed in R. The emptiness check MUST be repeated at the
             linearization point.
```

```
REQUIREMENT: Each realm R MUST have a realm turn, a serialisation point
             separate from the per-plugin linearization points of
             BEH-BR-065. `retireRealm(R)` MUST take R's turn at its
             linearization point and make its emptiness check and the
             retirement within it. Every operation that registers a plugin
             into R — `install`, `replace` naming R, each `install` or
             `replace` entry of a `reconcile` into R, and
             `Plugin.Runtime.mount` of a child into R — MUST take R's turn
             at its own linearization point, MUST re-validate there that R
             is defined, and MUST fail with `UnknownRealm`, registering
             nothing, when R was retired after its validation. A
             registration that took R's turn before a `retireRealm(R)` makes
             that `retireRealm` fail with `RealmInUse`.
```

```
REQUIREMENT: On success the realm MUST disappear from `HostSnapshot.realms`
             in one revision; afterwards `install`, `use`, `useAll` and
             `lease` naming R MUST fail with `UnknownRealm`, and
             `defineRealm(R, options)` MUST be allowed again.
```

```
REQUIREMENT: `retireRealm` MUST NOT stop, remove or revoke anything. A realm
             with a plugin in it MUST NOT be retired by any path.
```

```
REQUIREMENT: The records of `retireRealm` MUST have `operation:
             "retireRealm"` and `target: { id: R, realm: R }`, as
             `defineRealm` does (BEH-BR-196).
```

BEH-BR-145 gave no `removeRealm` because removing a realm would mean
deciding what happens to the plugins still in it. Retirement answers that by
refusing whenever there are any. `retire` of the handle removes them first, for whoever ends a
tenant and means all of it, and taking the empty namespace out is then a
bookkeeping step with nothing to decide. Without it, a family whose keys
keep changing and every ephemeral realm would leave one entry in
`HostSnapshot.realms` each, forever, against NFR-BR-007.

**Settled here.** (1) A retired id may be defined again, because a family
recreates the same member realm after eviction. Records stay unambiguous:
they are ordered by `auditSeq`, and the `retireRealm` and later
`defineRealm` records mark where one definition ends and the next begins.
(2) Retiring "default" is refused with `RealmInUse` rather than a new error
tag, because the default realm is never empty in the sense that matters:
it holds the base services.

**Settled here (CCR-BR-119).** (3) In `packages/core` the one lock under which
the host changes its registrations is the turn of every realm: `defineRealm`,
`retireRealm` and each registration look the realm up again while they hold
it. (4) A `reconcile` is for the realm that had the name when it was called.
When that was retired before its turn came, or before one of its installations,
the call as a whole fails with `UnknownRealm`, also when another realm has the
name by then: it registers nothing there, and changes no plugin of it.

**Settled here (CCR-BR-167).** (5) Until then the host had `retireRealm` for an empty realm and `removeAll` for
its plugins, with an error of its own, `RemoveAllFailed`. Every tenant that left took both calls, and a plugin that came
between them failed the second.

```
REQUIREMENT: `retire` that removes the plugins MUST first refuse with `RealmInUse`, and leave the realm open, when a plugin of the
             realm cannot close before the caller lets go of what it holds. Else it MUST make the
             realm `retiring`, in the snapshot too, in one revision and before it removes anything. From
             then on `install`, `reconcile` and `realms.open` for the realm, and the mount of a child
             from another realm, MUST fail with `RealmRetiring { id }` and change nothing; a plugin of
             the realm that still runs MAY mount its own children, which go with it. A realm MUST NOT
             return to `open`. When `retire` fails with `RealmInUse` after that, a repeated `retire`
             MUST go on with what is left (CCR-BR-170).
```

```
REQUIREMENT: A `retire` whose turn to change the realm comes once the host has begun to close MUST
             fail with `HostClosed` and leave the realm as it is then: `open` when it had not begun,
             and `retiring` when it had (CCR-BR-178).
```

**Settled here (CCR-BR-170).** (6) A `retire` that ran out of time left the tenant with half of its plugins and open for new ones, and nothing told
that somebody was taking it down. A list that ran every minute put back what the call had just removed. There is no way back, because the
plugins that are gone took their state along; an application that wants the tenant again retires it to the end and opens it anew.

**Settled here (CCR-BR-178).** (7) Until then only the last step of `retire`, which takes the realm out, looked whether the host was
still open. A call whose request was on record only once the host had closed made the realm `retiring` in it, and published that
after the last snapshot.

## BEH-BR-336: Realm.ephemeral is a realm bound to a scope

> **Invariant:** [INV-BR-044](../invariants.md#inv-br-044-a-realm-is-retired-only-when-empty-and-eviction-never-forces), [INV-BR-020](../invariants.md#inv-br-020-a-realm-changes-resolution-only)
> **See:** [ADR-BR-048](../decisions/048-realm-families-and-retirement.md)
> **Satisfies:** [URS-BR-039](../urs.md#urs-br-039-run-a-short-lived-plugin-set-for-delegated-work)
> **Risk:** [RSK-BR-034](../gxp/03-risk-assessment.md#rsk-br-034)

```ts
// illustrative — not type-checked
interface EphemeralRealm {
  readonly realm: RealmHandle                     // of `ephemeral/${segment}`: its `use` and `useAll` are for the work
  readonly context: OperationContext              // { actor: Actor.narrow(owner.actor, segment), correlationId: owner's }
}

declare const Realm: {
  ephemeral(host: Host, options: {
    readonly segment?: string                     // default: IdGenerator.next, used as drawn
    readonly realm: RealmOptions
    readonly plugins: ReadonlyArray<DesiredPlugin>
    readonly context: OperationContext            // the owner's context
    readonly drain?: Duration.Input               // default: the host's `timeouts.drain`
    readonly activationTimeout?: Duration.Input   // default 30 seconds
  }): Effect.Effect<EphemeralRealm,
      InvalidRealm | RealmMismatch | RealmRetiring | FamilyMemberUnavailable | Refusal | HostClosed,
      Scope.Scope>
}
```

```
REQUIREMENT: `Realm.ephemeral` MUST check, before any host call, that the
             segment — given, or drawn once from `IdGenerator` (24 — Time,
             Identifiers and Sequence, BEH-BR-210) and used as drawn — and
             the owner's actor `options.context.actor` are ones
             `Actor.narrow` accepts (BEH-BR-337): the segment non-empty and
             without "/", the actor neither `Actor.system` nor
             `Actor.unattributed` and its id not beginning with "bridger:".
             When either check fails it MUST fail with `InvalidRealm { id:
             "ephemeral/" + segment, reason }`, `reason` naming the segment
             or the actor rule broken, MUST NOT call `Actor.narrow` and MUST
             make no host call, so nothing is defined, reconciled or
             recorded (CCR-BR-037). It MUST fail the same way when a realm of
             that name is there: the end would take that away from its owner
             (CCR-BR-218).
```

```
REQUIREMENT: `Realm.ephemeral` MUST define the realm `ephemeral/${segment}`,
             reconcile `plugins` into it under the scope
             `ephemeral:${segment}`, and wait, bounded by
             `activationTimeout`, until its plugins are ready as BEH-BR-331
             defines readiness, all with `options.context`. A failure at any
             step — an expiry of that wait included, failing with
             `FamilyMemberUnavailable` ("not-ready") —
             MUST undo the steps already taken, in reverse order, before the
             effect fails. An undo step that cannot complete MUST be handled
             as a teardown step that cannot complete (below): the undo stops
             there, leaves the realm and what it did not remove, logs, and
             the effect fails with the original error (CCR-BR-035).
             A `reconcile` whose report lists a rejected entry fails that
             step: the effect MUST fail with `FamilyMemberUnavailable
             { family: "ephemeral", key: segment }` and reason "rejected",
             and a plugin that ends `failed` or `disabled` with reason
             "refused-digest" during the wait with that error and reason
             "failed" or "rejected", as BEH-BR-331 marks a member; every
             `FamilyMemberUnavailable` of `Realm.ephemeral` carries `family`
             "ephemeral" and `key` the segment (CCR-BR-036).
```

```
REQUIREMENT: When the caller's scope closes, the ephemeral realm MUST be
             torn down with `options.context`: `reconcile(ephemeral:${segment}, [],
             { onFailure: "report", drain: options.drain, onDrainTimeout:
             "revoke", pruneAcknowledgeLeaks: true })` of its `RealmHandle`,
             the host reporting each plugin whose leases were taken back, and
             then `retire({ plugins: "refuse" })`. Every prune of `Realm.ephemeral`, the undo of a
             failed creation included, MUST pass `pruneAcknowledgeLeaks:
             true`, and a plugin whose cleanup fails, or that the prune
             finds already `failed` with phase "cleanup", MUST be handled
             as BEH-BR-333 states, retirement following
             (CCR-BR-041, CCR-BR-110).
```

```
REQUIREMENT: When a teardown step cannot complete — any error of any step,
             including an entry action or the `retire` itself refused by
             the `OperationGate` (`OperationRejected`), the call failing
             with `AuditUnavailable` (the audit-degraded latch),
             `Unattributed`, `ReasonRequired` or `HostClosed`, and
             the `retire` failing with `RealmInUse`, but not a prune entry
             rejected with `CleanupError` whose plugin the system
             acknowledgement unregistered (BEH-BR-333) — the teardown MUST
             NOT bypass the gate or the latch and MUST NOT retry; it MUST
             stop at that step, leave the realm defined with the plugins it
             did not remove, log at error level naming the realm and the
             error (nothing when the host has closed), and
             then complete, since it runs in a finalizer that cannot fail.
             What it left stays visible in the snapshot until an operator
             removes it and retires the realm.
```

```
REQUIREMENT: `EphemeralRealm.realm` MUST be the `RealmHandle` of the realm
             (02 — Host Construction, BEH-BR-013; 09 — Leases), so that the
             work uses it as it would any other; after the realm is retired
             each of its calls fails with `UnknownRealm`.
```

```
REQUIREMENT: `EphemeralRealm.context` MUST be the context a caller passes for
             host calls made on behalf of the task, with its actor produced
             by `Actor.narrow` (BEH-BR-337).
```

An ephemeral realm is what a sub-agent, a preview or a one-off job needs: a
set of plugins that see their own providers of some keys, that exist exactly
as long as the task, and that leave no realm behind. Its teardown takes
leases back at the drain limit because it runs in a finalizer, which must end; that is the
owner's explicit end of the task, not an inference from idleness, and every
such plugin is reported and recorded.

## BEH-BR-337: Actor.narrow derives a label for work done on someone's behalf

> **Invariant:** [INV-BR-025](../invariants.md#inv-br-025-no-mutation-proceeds-without-required-attribution)
> **See:** [ADR-BR-048](../decisions/048-realm-families-and-retirement.md), [ADR-BR-029](../decisions/029-attributable-mutations.md)
> **Satisfies:** [URS-BR-039](../urs.md#urs-br-039-run-a-short-lived-plugin-set-for-delegated-work), [URS-BR-021](../urs.md#urs-br-021-know-who-changed-the-plugin-set-when-and-why)
> **Risk:** [RSK-BR-005](../gxp/03-risk-assessment.md#rsk-br-005)
> **Regulatory:** supports 21 CFR 11.10(e); ALCOA+ Attributable

```ts
// illustrative — not type-checked
declare const Actor: {
  // ...system, unattributed (BEH-BR-185)
  narrow(parent: Actor, segment: string, display?: string): Actor
  // = { id: `${parent.id}/${segment}`, kind: "service", display }
  isWithin(actor: Actor, ancestor: Actor): boolean
  // = actor.id === ancestor.id || actor.id.startsWith(`${ancestor.id}/`)
}

const sub = Actor.narrow({ id: "u-1042", kind: "user" }, "task-7f3a", "Research sub-agent")
// { id: "u-1042/task-7f3a", kind: "service", display: "Research sub-agent" }
```

```
REQUIREMENT: `Actor.narrow` MUST be a pure function returning
             `{ id: parent.id + "/" + segment, kind: "service", display }`
             (`display` absent when not given). It MUST NOT add a field to
             `Actor`.
```

```
REQUIREMENT: `Actor.narrow` MUST throw a defect when `segment` is empty or
             contains "/", or when `parent.id` begins with "bridger:".
             `Actor.system` and `Actor.unattributed` MUST NOT be narrowed.
```

```
REQUIREMENT: A narrowed actor's id MUST begin with its parent's id followed
             by "/", at every depth, so that the parent — and every actor
             the parent's narrowings derive — stays recognisable.
             `Actor.isWithin(actor, ancestor)` MUST be the pure test of the
             comment above, offered for a consumer's gate, for example to
             refuse an approval given by an agent, or by any narrowing of
             it, for a request that agent made.
```

```
REQUIREMENT: "/" is the narrowing delimiter. An application MUST NOT give
             an actor an id containing "/" unless `Actor.narrow` produced
             it; an application whose own actor ids contain "/" MUST map
             them to ids without "/" before it narrows or compares them.
             `isWithin` is specified only for ids that keep this rule.
             Core MUST NOT check the rule, since it does not interpret
             actor ids (22 — Attributable Operations, BEH-BR-185).
             Documentation MUST state the rule and its consequence:
             `isWithin({ id: "acme/alice" }, { id: "acme" })` is true
             (CCR-BR-028).
```

```
REQUIREMENT: Core MUST NOT confer or restrict anything on the basis of a
             narrowed actor, MUST NOT itself call `isWithin` or otherwise
             parse an actor id to find its parent,
             and MUST record a narrowed actor exactly as any other actor.
             Core documentation MUST state that narrowing is a label and
             that restriction is the consumer's gate or capability policy.
```

A record that says `u-1042/task-7f3a` tells a reviewer, from the record
alone, that the change was made by a delegated task started for user
`u-1042` — the attribution a sub-agent's actions need. The kind is
"service" because the task is not a person; giving it the parent's kind
would make an agent's change look like a human one at a glance (the
argument BEH-BR-185 makes for `Actor.unattributed`).

**Settled here.** BEH-BR-185 says core does not derive an actor.
`Actor.narrow` is a function the *caller* invokes, deterministically, from
an actor it already holds; core still never derives an actor on its own or
interprets one. The rule of BEH-BR-185 is amended to name this exception
(CCR-BR-019 integration note).

**Settled (CCR-BR-028).** The host-core prototype found that `isWithin`
reads an application id such as `acme/alice` as a narrowing of `acme`
(finding G-P8). A prefix test cannot tell the two apart, and a different
delimiter only moves the collision, so the rule is put on the ids: "/" is
reserved for narrowings, by the application, because core does not inspect
actor ids. This settles the actor half of URS gap G47; realm ids are a
separate namespace that `isWithin` never reads, and whether `defineRealm`
should reserve "/" for family members stays open there.

## BEH-BR-338: Families and ephemeral realms are observable as realms

> **See:** [ADR-BR-048](../decisions/048-realm-families-and-retirement.md), [ADR-BR-014](../decisions/014-discriminated-plugin-snapshot.md)
> **Satisfies:** [URS-BR-004](../urs.md#urs-br-004-know-why-a-plugin-is-not-running), [URS-BR-038](../urs.md#urs-br-038-create-a-plugin-set-per-key-on-demand-and-reclaim-it-when-idle)

```
REQUIREMENT: Members and ephemeral realms MUST appear in
             `HostSnapshot.realms` and their plugins in
             `HostSnapshot.plugins` exactly as hand-defined realms and their
             plugins do (BEH-BR-149). Core MUST NOT add a snapshot field
             marking a realm as a family member.
```

```
REQUIREMENT: `family.members` MUST report each member's key, realm, status
             and the family's holder count, and MUST NOT report a member
             that has been evicted and not recreated.
```

A family is a pattern of ordinary operations, so the host's view of it is
the ordinary view; the family adds only what it alone knows — which key a
realm belongs to and how many of its own calls hold it.

---

## Acceptance checks

These checks extend BEH-BR-184 (21 — Testing Host); their scenarios are
allocated in [traceability.md](../traceability.md) §5. Those of families and ephemeral realms are in
`packages/core/test/realm-family.test.ts`, by behaviour.

| Scenario | Check | Behaviours |
| --- | --- | --- |
| REQ-BR-084 | A family creates a member once per key on first use through attributed, gated, audited `defineRealm` and `reconcile`; concurrent uses share one creation; invalid keys and changed options are refused; a member is ready when every plugin is `active`, `dormant` or disabled by an operator, and a "refused-digest" plugin fails it; after the activation timeout ("not-ready") the member stays "creating", the next use waits again without a host call, and idle eviction can evict it unless a plugin has since failed or been refused, which marks it "failed"; a failed member is not recreated until reset or recovery, and `use` fails with the reason it was marked with | BEH-BR-329, BEH-BR-330, BEH-BR-331, BEH-BR-333, BEH-BR-334 |
| REQ-BR-085 | Idle eviction prunes with drain and never forces: a held host lease makes it time out, the plugin it holds runs on, and the eviction is retried at the next check; a use during or after it creates the member again; `retireRealm` refuses a non-empty realm and "default", retires an empty one in one revision, and allows redefinition; `family.evict` that cannot complete fails with `FamilyEvictionError` carrying the error of the step that stopped it; a plugin whose cleanup fails during an eviction, `reset` or teardown, a parent's child included, is unregistered by the system acknowledgement (a `leak-acknowledged` record) before `retireRealm`, and the member's next creation succeeds | BEH-BR-332, BEH-BR-333, BEH-BR-335, BEH-BR-338 |
| REQ-BR-086 | `Realm.ephemeral` refuses with `InvalidRealm`, before any host call, a segment (given or generated) or an owner actor that `Actor.narrow` would refuse; it defines, installs and activates under the owner's context, undoes on failure (an expired readiness wait included, and a rejected reconcile entry, which fails it with `FamilyMemberUnavailable` "rejected"), its `realm` is the handle of the realm, tears down at scope close (forcing only at the limit, reported) and retires its realm, and a teardown or undo step failing with any error stops, logs and leaves the realm (per member, with a "refused" event, at a family's scope close); `Actor.narrow` returns the documented value at every depth, refuses invalid input and reserved actors, and is recorded as any actor; `Actor.isWithin` recognises the actor itself and every narrowing of it, and nothing else, among ids that keep the delimiter rule | BEH-BR-336, BEH-BR-337 |

---

_Previous: [32 — Generic Gate and Plan](./32-generic-gate-and-plan.md)_ · _Next: [34 — State Handoff](./34-state-handoff.md)_
