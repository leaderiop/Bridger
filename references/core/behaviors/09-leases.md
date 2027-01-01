# 09 — Leases

> **Document Control**
>
> | Property       | Value                                                        |
> | -------------- | ------------------------------------------------------------ |
> | Document ID    | BRIDGER-BEH-09                                               |
> | Revision       | 0.48                                                         |
> | Effective Date | — (pending approval)                                         |
> | Status         | Draft                                                        |
> | Author         | Bridger Engineering                                          |
> | Reviewed by    | — (no independent reviewer yet; see PROC-03 §5)              |
> | Approved by    | — (pending; single maintainer, see PROC-03 §5)               |
> | Classification | Functional Specification                                     |
> | Change History | 0.48 (2027-01-01): Source: `Fit.ts` (CCR-BR-195)<br>0.47 (2026-12-31): BEH-BR-081: one of several services that nobody brings; Source: `ServiceWait.ts` (CCR-BR-185)<br>0.46 (2026-12-31): BEH-BR-088: a child whose parent drains; Source: `Reentrancy.ts` (CCR-BR-183)<br>0.45 (2026-12-31): BEH-BR-084: also inside an `Option` or a `Result` (CCR-BR-172)<br>0.44 (2026-12-31): BEH-BR-084: a callback that succeeds with work nobody has run; BEH-BR-086: a holder that does not end (CCR-BR-170)<br>0.43 (2026-12-30): BEH-BR-088: `awaitSettled` is gone (CCR-BR-161)<br>0.42 (2026-12-30): BEH-BR-081: a wait ends with what is so by then; the realm of the call (CCR-BR-160)<br>0.41 (2026-12-30): BEH-BR-081: `waitFor`; what is lent and kept is told (CCR-BR-159)<br>0.40 (2026-12-30): BEH-BR-081: streams and members in a group end with their plugin (CCR-BR-158)<br>0.39 (2026-12-30): BEH-BR-081: a closing host gives `HostClosed`; a service that is kept, and work that nobody runs (CCR-BR-157)<br>0.38 (2026-12-30): BEH-BR-087: a timeout below zero is none left (CCR-BR-153)<br>0.37 (2026-12-30): BEH-BR-083, 088: a fiber that outlives a lease holds the plugin no longer (CCR-BR-152)<br>0.36 (2026-12-30): BEH-BR-088: `requireActive` of a handle (CCR-BR-146)<br>0.35 (2026-12-29): BEH-BR-088: `requireActive` waits like `awaitSettled` (CCR-BR-128)<br>0.34 (2026-12-29): BEH-BR-081: `provider` is an `InactivePlugin` (CCR-BR-127)<br>0.33 (2026-12-29): BEH-BR-085, 086: `onDrainTimeout` in place of `force`, one limit for the whole call, and a call that runs out of time is undone; BEH-BR-088: a plugin that drains for a call the caller holds up; BEH-BR-081, 082, 087: `KeyMismatch`, what an error says of the provider and of the lease (CCR-BR-110, CCR-BR-113); who uses a contribution holds its plugin (CCR-BR-116) (CCR-BR-109)<br>0.32 (2026-12-29): BEH-BR-088: `awaitActive` (CCR-BR-101)<br>Earlier revisions: [CHANGES.md](../CHANGES.md#bridger-beh-09) |

---

A plugin can be removed while another part of the program is calling it. A
lease is how Bridger keeps that call safe: while a lease is held, the provider
it names does not close. This file converts SPEC.md "Leases: limits,
supervision and re-entrancy" together with the `use`, `useAll` and `lease`
paragraphs of "Host interface". It covers the one lease primitive, the
supervised child that makes a callback interruptible, the bounded drain, the
explicit revocation, the per-call timeout, and re-entrancy detection with its
limit. This file owns BEH-BR-081–088 and uses all eight.

Source: `packages/core/src/Fit.ts` for whether a provider will do, `packages/core/src/Lease.ts` for admission, the callback's child, the
revocation and `HeldPlugins`, `packages/core/src/CodeContext.ts` for what work
beside a plugin holds, `packages/core/src/Stops.ts` for the drain,
`packages/core/src/ContributionRegistry.ts` for the plugin of a contribution,
`packages/core/src/Reentrancy.ts` for whether a call would wait for its own caller
(BEH-BR-088), `packages/core/src/ServiceWait.ts` for `waitFor`, and `packages/core/src/Host.ts` for the realm of a call.

Removal ordering itself (dependents first, hide from new consumers) is in
[06 — Removal](./06-removal.md); the state × operation table is in
[08 — Operation Legality](./08-operation-legality.md).

## BEH-BR-081: A lease holds an active provider for the duration of a call

> **Invariant:** [INV-BR-006](../invariants.md#inv-br-006-a-leased-provider-does-not-close-under-its-lease)
> **See:** [ADR-BR-015](../decisions/015-leases-one-primitive.md)
> **Satisfies:** [URS-BR-005](../urs.md#urs-br-005-never-lose-a-provider-in-the-middle-of-a-call)
> **Risk:** [RSK-BR-001](../gxp/03-risk-assessment.md#rsk-br-001)

```ts
// illustrative — not type-checked
interface Host {
  use<Service, A, E, R>(
    key: Context.Key<any, Service>,
    run: (service: Service) => Effect.Effect<A, E, R>,
    options?: { readonly timeout?: Duration.Input }
  ): Effect.Effect<A, E | HostClosed | ServiceUnavailable | KeyMismatch | LeaseRevoked | LeaseTimeout
      | ResolutionRefused, R>                                    // ResolutionRefused: 29, BEH-BR-274
  // useAll and lease: see BEH-BR-082 and BEH-BR-083
  // on a RealmHandle all three also fail with UnknownRealm (17, BEH-BR-147)
}
```

```
REQUIREMENT: `use` MUST admit a lease only on a provider that is `active` in
             the resolution scope of the realm it is called on: the default
             realm for `Host`, its own for a `RealmHandle` (17 — Realms and
             Interception, BEH-BR-147). When no such provider exists it MUST fail with
             `ServiceUnavailable { serviceId, provider? }` and MUST NOT run
             `run`. `provider` MUST be the installed plugin that would provide
             the service, when there is one, as an `InactivePlugin`.
```

```
REQUIREMENT: An `InactivePlugin` MUST be `{ id, realm, state }`, with
             `failure` when the plugin is `failed`, and with `waitsFor` when
             it is `waiting`: one `{ serviceId, provider? }` for each service
             that keeps it waiting in the end. Where the provider of a
             missing service waits itself, those of that provider MUST
             stand in its place, each service once. `provider` is absent
             when none is installed that would provide the service
             (CCR-BR-127).
```

```
REQUIREMENT: `use`, `useAll` and `lease` MUST fail with
             `KeyMismatch { serviceId }`, admitting no lease, when the key
             they are given and the key the provider supplies the service
             under are different objects with one identifier — a plugin's,
             or one of the base (05 — Activation, BEH-BR-038).
```

```
REQUIREMENT: On a `RealmHandle` whose realm is no longer defined (17 —
             Realms and Interception), `use`, `useAll` and `lease` MUST
             fail with `UnknownRealm { id }`, admit no lease, and MUST NOT run
             `run`.
```

```
REQUIREMENT: While a lease admitted by `use` is held, the provider's
             activation scope MUST NOT begin to close. The lease is held
             from the moment the callback is admitted until the callback
             and its finalizers have ended.
```

```
REQUIREMENT: A provider that is `stopping`, failing (BEH-BR-094) or hidden
             from new consumers by a removal in progress MUST be treated as
             not `active` for admission: new leases on it fail with
             `ServiceUnavailable`, while leases admitted earlier keep it
             open until they end or are revoked. When the stop is undone
             (08 — Operation Legality, BEH-BR-074), it admits leases again
             and the earlier ones go on.
```

```
REQUIREMENT: `use`, `useAll` and `lease` are not mutating operations. They
             MUST NOT require attribution, MUST NOT consult the
             `OperationGate`, and MUST NOT write audit records.
```

The lease protects the **provider**, not every value derived from it. A
service reference stored in a variable, or a fiber forked outside the
callback, can outlive the lease, and TypeScript cannot prevent that. Callers
must keep such work inside the callback, inside a scoped lease
(BEH-BR-083), or inside a plugin activation scope. This is an author
contract, stated here so that nobody reads the lease as a guarantee it is not.

Leases are reads of the provider table, not changes to the plugin set, so the
GxP hooks of [22](./22-attributable-operations.md) to
[25](./25-operation-gate.md) do not apply to them. The revocation of a
lease is a change and is audited (BEH-BR-086).

**Settled here.** (1) After shutdown has begun, `use`, `useAll` and `lease`
fail with `HostClosed` (CCR-BR-157). Until then they gave `ServiceUnavailable`,
which a caller reads as "try again later" of a host that never comes back; an
`OptionalService` still treats it as a service that is not there. (2) A key served
by the base can be leased like any provider; such a
lease never delays the removal of any plugin, and base services remain
available until every plugin has stopped during shutdown. (3) A realm that is gone fails with
`UnknownRealm`, as in the `RealmHandle` of
[02 — Host Construction](./02-host-construction.md), rather than with
`ServiceUnavailable`: reporting it as an absent provider would send the
caller looking for a plugin that cannot be there.

```
REQUIREMENT: The methods of a service that a plugin provides, and the work that they
             return, MUST be a defect `ServiceEnded { serviceId, provider }` once the
             activation that provided it has ended (CCR-BR-157).
```

```
REQUIREMENT: When the callback of `use` or `useAll` succeeds with an `Effect` that is
             neither an error, an `Exit` nor a key, the host MUST log one warning
             that nobody runs it (CCR-BR-157).
```

```
REQUIREMENT: So MUST a run of a `Stream` that a service gives, and what a member that is an
             object literal of methods, effects and streams gives, one level deep
             (CCR-BR-158).
```

```
REQUIREMENT: With `waitFor`, `use`, `useAll` and `lease` of the host MUST wait for a
             service that has no provider now, for that time at most and not beyond the
             deadline of the caller, and MUST then take the lease in the step in which it
             finds all of them. They MUST fail with `ServiceUnavailable` at once when
             the plugin that provides it has failed, is turned off, sleeps, waits for
             what nobody is about to bring, or waits for the caller. `run` MUST begin
             once, and what it fails with MUST NOT begin the wait again (CCR-BR-159).
```

```
REQUIREMENT: A callback that succeeds with a service of a plugin that it was lent MUST be
             told of in one warning: whoever gets that holds nothing (CCR-BR-159).
```

Without `waitFor` a call fails at once, as before: a wait that nobody asked for would hide
that a plugin is missing. While a plugin is being exchanged each application had to write
such a wait itself.

```
REQUIREMENT: A call with `waitFor` that has waited in vain MUST ask once more and fail with
             what is so by then. It MUST end at once when its realm is retired.
             `ServiceUnavailable` MUST carry the realm of the call, unless that is
             "default" (CCR-BR-160).
```

```
REQUIREMENT: When `useAll` or `lease` with `waitFor` lacks several services, one that nobody is about to
             bring MUST end the wait at once, whichever of them is found missing first (CCR-BR-185).
```

## BEH-BR-082: useAll is all-or-nothing in a canonical key order

> **Invariant:** [INV-BR-006](../invariants.md#inv-br-006-a-leased-provider-does-not-close-under-its-lease)
> **See:** [ADR-BR-015](../decisions/015-leases-one-primitive.md)
> **Satisfies:** [URS-BR-005](../urs.md#urs-br-005-never-lose-a-provider-in-the-middle-of-a-call)

```ts
useAll<Keys extends Readonly<Record<string, Context.Key<any, any>>>, A, E, R>(
  keys: Keys,
  run: (services: ServicesOf<Keys>) => Effect.Effect<A, E, R>,
  options?: { readonly timeout?: Duration.Input }
): Effect.Effect<A, E | ServiceUnavailable | KeyMismatch | LeaseRevoked | LeaseTimeout
    | ResolutionRefused, R>                                      // ResolutionRefused: 29, BEH-BR-274

// Each service under the name of its key.
type ServicesOf<Keys extends Readonly<Record<string, Context.Key<any, any>>>> =
  { readonly [N in keyof Keys]: Keys[N] extends Context.Key<any, infer S> ? S : never }
```

```
REQUIREMENT: `useAll` MUST lease every listed key or none. If any key has no
             `active` provider it MUST fail with `ServiceUnavailable` naming
             one unavailable `serviceId`, MUST hold no lease afterwards, and
             MUST NOT run `run`.
```

```
REQUIREMENT: `run` MUST be given each service under the name that `keys`
             gives its key (CCR-BR-072).
```

```
REQUIREMENT: Leases for several keys MUST be acquired in one canonical order
             that does not depend on the order the caller listed them, so
             that two concurrent `useAll` calls over overlapping keys cannot
             deadlock each other.
```

```
REQUIREMENT: Removing, replacing, restarting or disabling any provider that a
             running `useAll` callback leases MUST wait for that callback,
             under the drain rules of BEH-BR-085.
```

```
REQUIREMENT: `useAll` MUST NOT extend a lease to services that a leased
             provider reaches internally. A component that needs that
             guarantee MUST use `Generation` (behaviour 20).
```

`services` is a record with the names of `keys`, so no order of the caller's
matters: `useAll({ ledger: Ledger, mailer: Mailer }, ({ ledger, mailer }) => …)`. The failure to "extend" is deliberate: a provider's own
dependencies are already protected by dependents-first removal
([INV-BR-005](../invariants.md#inv-br-005-dependents-stop-before-their-providers)),
and anything subtler — a registry generation that references several plugins'
handlers — is what [20 — Generation](./20-generation.md) exists for.

**Settled here.** The canonical order is ascending `ServiceId` compared by
UTF-16 code units, which is total, stable across processes and independent of
bundling. A key listed twice in `keys` is leased once and delivered under both
names.

## BEH-BR-083: One primitive — the scoped lease

> **See:** [ADR-BR-015](../decisions/015-leases-one-primitive.md)
> **Satisfies:** [URS-BR-005](../urs.md#urs-br-005-never-lose-a-provider-in-the-middle-of-a-call)
> **Risk:** [RSK-BR-001](../gxp/03-risk-assessment.md#rsk-br-001)

```ts
lease<Keys extends Readonly<Record<string, Context.Key<any, any>>>>(
  keys: Keys
): Effect.Effect<ServicesOf<Keys>, HostClosed | ServiceUnavailable | ResolutionRefused,
    Scope.Scope>                                                 // ResolutionRefused: 29, BEH-BR-274

// use and useAll are defined in terms of it:
//   Effect.scoped(lease(keys)), then Effect.forkChild for the callback, then join —
//   with the child interrupted and awaited on caller interruption (BEH-BR-084).
```

```
REQUIREMENT: `lease(keys)` MUST be the only lease primitive. `use` and
             `useAll` MUST be `lease` scoped to the callback plus the
             supervised child of BEH-BR-084, so that there is exactly one
             admission, one drain and one revocation path.
```

```
REQUIREMENT: `lease(keys)` MUST be all-or-nothing as `useAll` is, MUST hold
             the services for the lifetime of the caller's `Scope`, and MUST
             release them when that scope closes.
```

```
REQUIREMENT: Admitting a scoped `lease(keys)` MUST add each leased
             provider's `PluginId` to the acquiring fiber's
             `@bridger/core/HeldPlugins` (BEH-BR-088) for the life of the
             lease's scope, restoring the fiber's previous value when that
             scope closes, and every fiber the acquiring fiber forks
             afterwards MUST inherit it (CCR-BR-040).
```

```
REQUIREMENT: The drain and revocation rules of BEH-BR-085 and BEH-BR-086 MUST
             apply to scoped leases. A revocation MUST close the lease's
             contribution to the holder's scope, so that the holder observes
             interruption of fibers it forked under the lease.
```

A scoped lease is for components that hold providers beyond one callback,
such as a tenant registry generation. Two lease mechanisms would mean two
drain implementations that could disagree about when a provider is free;
the SPEC's acceptance check "`use` and `useAll` go through the same admission,
drain and revocation path as `lease`" is the observable form of this rule.

A scoped-lease holder has no callback to fail, so it never receives
`LeaseRevoked` as a value; it observes revocation as interruption.

## BEH-BR-084: Callbacks run in a supervised child

> **See:** [ADR-BR-015](../decisions/015-leases-one-primitive.md)
> **Satisfies:** [URS-BR-005](../urs.md#urs-br-005-never-lose-a-provider-in-the-middle-of-a-call)
> **Risk:** [RSK-BR-001](../gxp/03-risk-assessment.md#rsk-br-001)

```
REQUIREMENT: `use` and `useAll` MUST run the callback in a child fiber
             supervised by the host and joined by the caller. The host MUST
             NOT interrupt the caller's own fiber.
```

```
REQUIREMENT: If the caller is interrupted while the callback runs, the host
             MUST interrupt the child, await the child's finalizers, and only
             then release the lease. The caller's interruption MUST complete
             after that, not before.
```

```
REQUIREMENT: The child MUST inherit the caller's fiber references — at least
             the tracing span, the logger annotations,
             `@bridger/core/HeldPlugins` and
             `@bridger/core/CurrentTransition` — and the caller's `R`
             environment.
```

```
REQUIREMENT: The callback's own failures and defects MUST propagate to the
             caller unchanged. `LeaseRevoked` and `LeaseTimeout` MUST be
             produced only when the host interrupted the child. A child
             that a revocation interrupts and that also ends with a failure
             or defect of its own MUST fail the caller with that one, not
             with `LeaseRevoked`; the `lease-revoked` event reports the
             revocation (CCR-BR-049). The same holds for a child that a
             timeout interrupts, and `LeaseTimeout` (CCR-BR-064).
```

```
REQUIREMENT: Fibers the callback forks outside the child's scope MUST NOT be
             treated as part of the lease.
```

Running the callback in a child is what makes a revocation or a timeout possible
without the host reaching into a fiber it does not own. If the host
interrupted the caller instead, an unrelated `use` deep inside an
application request handler could abort the whole request. The ordering on
caller interruption (child finalizers, then lease release) is what keeps the
provider open for the child's own cleanup.

Inheriting `HeldPlugins` is not cosmetic: without it, a callback that calls
`remove` on its own provider would wait on itself (BEH-BR-088).

**Prototype finding (CCR-BR-003).** The obvious implementation — fork the
callback with `forkChild` inside the lease and `join` it — does **not** meet
the second requirement above: when the caller is interrupted, the lease's
release runs first and the child's finalizers only afterwards, when the
child is reaped with its parent. The implementation must handle the
interruption explicitly — interrupt the child and await it (for example
`Fiber.join(child).pipe(Effect.onInterrupt(() => Fiber.interrupt(child)))`)
before the release step runs. Both behaviours were observed on effect 4.0.0
(prototype checks E7a–E7b); the acceptance check for this requirement
(BEH-BR-183, check 12) must exercise exactly this interruption.

```
REQUIREMENT: A callback of `use`, `useAll`, `use` of a registry, and `attempt`, that
             succeeds with an `Effect` or a `Stream`, or with a list, an `Option` or a success of `Result` that has one, MUST end with a
             defect that says so: nobody would run it, and what it uses may be gone by the time
             somebody does. An `Exit`, which has ended, MUST pass (CCR-BR-170).
```

`use(Db, (db) => Effect.map(db.find(id), db.save))` saved nothing and succeeded. For `attempt` this was a warning before.
An `Effect` in a member of a plain object passes: a service or a handle is such an object, and nothing tells the two apart (CCR-BR-172).

## BEH-BR-085: Draining is bounded unless declared forever

> **Invariant:** [INV-BR-017](../invariants.md#inv-br-017-every-drain-is-bounded-unless-declared-forever)
> **See:** [ADR-BR-015](../decisions/015-leases-one-primitive.md)
> **Satisfies:** [URS-BR-002](../urs.md#urs-br-002-remove-or-replace-a-plugin-safely-while-it-is-in-use), [URS-BR-010](../urs.md#urs-br-010-detect-a-plugin-that-waits-forever)
> **Risk:** [RSK-BR-001](../gxp/03-risk-assessment.md#rsk-br-001)

```ts
interface StopOptions extends OperationOptions {
  readonly drain?: Duration.Input | "forever"              // default: BridgerOptions.drainTimeout (30 seconds)
  readonly onDrainTimeout?: "abort" | "park" | "revoke"    // default: "abort" (08, BEH-BR-074)
}
```

```
REQUIREMENT: `remove`, `replace`, `restart`, `reconfigure` and `disable` MUST
             wait for the leases on the plugin they stop, and on every
             plugin that has to stop with it, for at most `drain`, once for
             the whole call. It defaults
             to `BridgerOptions.drainTimeout` (default 30 seconds). Nothing
             closes until all of them are free (08 — Operation Legality,
             BEH-BR-079).
```

```
REQUIREMENT: When the drain limit expires, `onDrainTimeout` MUST decide
             (08 — Operation Legality, BEH-BR-074). Under "abort" and
             "park" the call MUST interrupt nobody and MUST fail with
             `DrainTimeout { id, realm, leases, target?, stop }`, whose
             fields 06 — Removal, BEH-BR-045, gives. Under "abort", the
             default, the plugin and all that stopped for the call MUST
             return to `active`, the leases on them untouched. Under "park",
             and where a plugin cannot return, the plugin MUST stay
             `stopping` and unavailable to new consumers, its stop parked;
             the operation MAY then be repeated with a longer `drain` or
             with `onDrainTimeout: "revoke"`, or the stop MAY be aborted.
             Under "revoke" the leases MUST be revoked (BEH-BR-086).
```

```
REQUIREMENT: A lease MUST NOT hold up a stop when its holder is the
             activation of a plugin that closes first in the same stop: it
             ends with that activation. A lease on a dependent, and the
             running build of one, MUST hold the stop up (08, BEH-BR-079).
```

```
REQUIREMENT: An unbounded drain MUST be requested explicitly with
             `drain: "forever"` (per call or as `drainTimeout`). A default MUST
             NOT be unbounded.
```

```
REQUIREMENT: A `DrainTimeout` MUST emit a `drain-timeout` host event whose
             `plugin` is the error's `id` and `realm` and
             whose `target` and `stop` are the error's, and each stop that
             parks MUST emit a `stop-parked` event whose `plugin`
             names the plugin whose stop parked and whose `target`
             names the plugin named by the one failing call, when it
             differs (13 — Observability and Diagnostics).
```

A lease is held for as long as a callback runs, so a stuck callback would
otherwise hold a removal forever — the failure mode
[URS-BR-010](../urs.md#urs-br-010-detect-a-plugin-that-waits-forever) exists
to rule out. What a call that gave up leaves behind is its own to say; when it
says nothing it leaves nothing, since no dependent has closed by then and the
provider only has to be shown again.

How a `DrainTimeout` interacts with the per-plugin operation order and with a
repeated call is specified in [08 — Operation Legality](./08-operation-legality.md).
A cascading call's total wait is bounded by its own drain limit, once, however
many plugins stop with the one it named: it runs while the call
waits for a build too, so another call's limit — even `drain: "forever"` — does not add to it.
Closing a scope adds at most `closeTimeout`
([06 — Removal](./06-removal.md), BEH-BR-046); with `closeTimeout: "forever"`
the bound holds for finalizers that return.

**Settled here.** When a call fails with `DrainTimeout`, every stop it was
driving is undone or parks with it, at any depth (CCR-BR-008, CCR-BR-109). A dependency-loss stop that
the failing call started and left running would have no call driving it and
no limit of its own; parking it makes it visible (`parked` true) and lets the
next call, cascade or shutdown resume it. Only the call whose options the
drain ran under fails: another call that waits for the same plugin is not told
`DrainTimeout` for a limit it did not set, and goes on under
its own options.

## BEH-BR-086: Leases are revoked only on request, and revocation is reported and audited

> **Invariant:** [INV-BR-006](../invariants.md#inv-br-006-a-leased-provider-does-not-close-under-its-lease)
> **See:** [ADR-BR-015](../decisions/015-leases-one-primitive.md), [ADR-BR-030](../decisions/030-audit-sink-port.md)
> **Satisfies:** [URS-BR-002](../urs.md#urs-br-002-remove-or-replace-a-plugin-safely-while-it-is-in-use), [URS-BR-021](../urs.md#urs-br-021-know-who-changed-the-plugin-set-when-and-why)
> **Risk:** [RSK-BR-015](../gxp/03-risk-assessment.md#rsk-br-015), [RSK-BR-004](../gxp/03-risk-assessment.md#rsk-br-004)

```
REQUIREMENT: With `onDrainTimeout: "revoke"`, after the drain limit the host MUST interrupt
             the remaining lease callbacks (and revoke remaining scoped
             leases), MUST wait for their finalizers, and only then MUST close
             the plugin's activation scope. How long a call waits for them is said
             in 08, BEH-BR-074. A callback that was granted its
             lease and has not begun yet MUST be interrupted too, as soon as
             it does (CCR-BR-062).
```

```
REQUIREMENT: A scoped lease taken with `lease(keys)` has no child fiber of its
             own, so revoking it MUST interrupt the fiber that acquired it
             (and with it the fibers forked under the lease). Documentation of
             `lease` MUST say so; a holder for whom that is unacceptable uses
             `use` or `useAll`, whose callback runs in a child.
```

**Prototype finding G12 (CCR-BR-004).** "Revoke remaining scoped leases"
named no mechanism. A scoped lease is held by the fiber that called
`lease(keys)`; there is no child to interrupt instead, so a revocation can
only interrupt that fiber. The prototype does exactly that. This is the same
trade-off `Generation.acquire` makes against `Generation.use` (behaviour 20),
and it is now stated rather than implied.

```
REQUIREMENT: An interrupted `use` or `useAll` callback MUST fail its caller
             with `LeaseRevoked { of }`, `of` being `{ kind, id }` of what
             the lease was on: the service, or the contribution, generation,
             listener or plugin where the host leases one of those. The
             caller's own fiber MUST NOT be interrupted.
```

```
REQUIREMENT: Every revocation MUST be reported as a `lease-revoked` host
             event. When an `AuditSink` is wired, it MUST also be audited as
             the system transition `lease-revoked`, attributed to
             `Actor.system`, with `causationId` set to the record id of the
             operation (or system event) that revoked the lease.
```

```
REQUIREMENT: Leases MUST NOT be revoked unless the caller said
             `onDrainTimeout: "revoke"`, except on a plugin whose stop can
             no longer be undone, once `BridgerOptions.drainTimeout` has
             passed again (08 — Operation Legality, BEH-BR-079), and where
             this specification names a path with no caller: the runtime failure transition (BEH-BR-095),
             the overall shutdown limit (behaviour 12), a refused background
             restart (28 — Plugin Principal and Mandatory Policy,
             BEH-BR-267), the close of a sub-scope or a
             `ChildHandle.unmount` that itself removes a child or takes
             over a stop of it begun outside its parent's stop, draining or
             parked (14 — Children and Groups, BEH-BR-121, BEH-BR-126), and
             a cascade whose root
             is a runtime failure, a
             dependency-loss stop with no operator call at its root, a
             refused background restart (a refused `whenAvailable` re-run
             included), shutdown, or a child's removal by its sub-scope
             close or `unmount` — the stops of the child's own dependents
             (08 — Operation Legality, BEH-BR-080).
             On such a path the host MUST revoke the
             leases still held when the drain limit expires — for shutdown,
             only once the overall shutdown limit has passed (BEH-BR-107) —
             and MUST NOT park the stop, including a parked stop that the
             path resumes.
```

```
REQUIREMENT: At the limit of an operator call that does not say "revoke", the
             host MUST revoke nothing: it fails the
             call with `DrainTimeout` and undoes or parks the stop
             (BEH-BR-085).
```

```
REQUIREMENT: A sub-scope close or `ChildHandle.unmount` that waits for a
             child removal its parent's stop or shutdown has begun — from
             the revision in which the parent becomes `stopping` or shutdown
             begins, whichever comes first — MUST NOT revoke on its own: the wait MUST follow the limits of that stop — undone or
             parked with an operator call at its root, the overall limit under
             shutdown, revocation at the drain limit only on a path with no
             caller (14 — Children and Groups, BEH-BR-121; CCR-BR-036,
             CCR-BR-039, CCR-BR-040). It MUST NOT resume a child stop that
             the parent's stop parked. A sub-scope finalizer MUST NOT fail and MUST NOT
             wait on a held lease of the closing fiber — one named in its
             `HeldPlugins` (BEH-BR-088), its own or inherited from the fiber
             that forked it — that is in the child's removal set: the child
             and every plugin its removal stops first, its dependents
             transitively. With such a lease the finalizer does not wait —
             a removal it would begin or take over goes to the host as a
             removal with no caller (10 — Runtime Failure and Health,
             BEH-BR-095), forked outside the closing fiber, a removal the
             parent's stop has begun stays the parent's — and logs a
             warning naming the child. `unmount` from a fiber with such a
             lease, or carrying a plugin of that set in `CurrentTransition`,
             MUST fail with `WouldDeadlock { id, realm }` naming the
             child, at the call and before any wait, writing no record,
             whatever removal is under way or would begin (BEH-BR-088;
             14, BEH-BR-121, BEH-BR-126; CCR-BR-038, CCR-BR-039).
```

Interruption does **not** undo external effects. A callback interrupted
halfway through writing a batch to an external system leaves that batch
however the external system leaves interrupted writes; Bridger promises only
that the callback's finalizers have run before the provider closes. That is
why revoking is never a default: a consumer whose callbacks perform regulated
writes sets `drainTimeout` long enough for the longest such write, or uses
`drain: "forever"`, and treats "revoke" as an operator decision.

SPEC.md said "forcing is audited as a host event". That conflated two
channels. `Host.events` is a lossy diagnostic feed, not an audit trail
([13 — Observability and Diagnostics](./13-observability-and-diagnostics.md));
the audit trail is the `AuditSink` record of
[23 — Audit Sink and Record](./23-audit-sink-and-record.md). A revocation is
therefore *reported* on the event feed and, when a sink is wired, *also*
recorded through the sink.

## BEH-BR-087: A per-call timeout bounds one callback

> **See:** [ADR-BR-015](../decisions/015-leases-one-primitive.md)
> **Satisfies:** [URS-BR-010](../urs.md#urs-br-010-detect-a-plugin-that-waits-forever)

```
REQUIREMENT: When `options.timeout` is given to `use` or `useAll`, expiry MUST
             interrupt the supervised child, await its finalizers, release
             the lease, and fail the caller with
             `LeaseTimeout { of?, timeout }`, `of` as in `LeaseRevoked`
             (BEH-BR-086).
```

```
REQUIREMENT: The timeout MUST be measured from admission, using the `Clock`
             service, and MUST be applied to the supervised child (for
             example `Effect.timeoutOrElse`), never by interrupting the
             caller's fiber. A negative one, such as what a caller has left
             of a limit that has gone by, MUST count, and be told, as 0
             (CCR-BR-153).
```

```
REQUIREMENT: A `LeaseTimeout` MUST emit a `lease-timeout` host event. It is
             not a revocation and MUST NOT be audited as one.
```

The per-call timeout is the caller's own bound and the drain limit is the
remover's; they are independent. A short `timeout` protects a request
handler from a slow provider; a `drainTimeout` protects a removal from a slow
callback. For `useAll`, `of` names the first key in canonical order; a call that
asked for no service has none to name, so `of` is absent and no
`lease-timeout` event follows (CCR-BR-064).

```
REQUIREMENT: When `options.timeout` is given to `use` or `useAll` and the
             calling fiber carries `Annotation.Deadline`, the effective
             per-call timeout MUST be the earlier of `options.timeout` and
             the deadline, with the same outcome (`LeaseTimeout`); a
             deadline already past fails at once
             ([30 — Operation Context Annotations](./30-operation-context-annotations.md),
             BEH-BR-291). A deadline alone, with no `options.timeout`, MUST
             NOT bound the call; it MUST NOT affect `lease`, whose
             admission does not wait; and it MUST NOT shorten a drain.
```

## BEH-BR-088: A re-entrant wait fails fast, within a stated limit

> **Invariant:** [INV-BR-016](../invariants.md#inv-br-016-a-re-entrant-wait-fails-fast)
> **See:** [ADR-BR-016](../decisions/016-reentrancy-detection.md)
> **Satisfies:** [URS-BR-010](../urs.md#urs-br-010-detect-a-plugin-that-waits-forever)
> **Risk:** [RSK-BR-011](../gxp/03-risk-assessment.md#rsk-br-011)

```ts
interface Hold { readonly plugin: PluginId; readonly isOver: () => boolean }   // exported
// Context.Reference<ReadonlyArray<Hold>>, identifier "@bridger/core/HeldPlugins",
// default: none. Inherited by forked fibers. Exported (CCR-BR-020).

// Context.Reference<Option<PluginId>>, identifier "@bridger/core/CurrentTransition",
// default: none. The plugin whose build, `load` or
// finalizer step the fiber runs. Inherited by forked fibers. Exported for
// carrying across a hand-off, on the rules of HeldPlugins (CCR-BR-035).
```

```
REQUIREMENT: A plugin MUST be named in `@bridger/core/HeldPlugins` and in
             `@bridger/core/CurrentTransition` by its `PluginId`, the record
             `{ id, realm }`, the default realm spelled "default" (17 —
             Realms and Interception, BEH-BR-147), so that a lease on or a
             step of plugin `repo` in one realm never refuses an operation
             on `repo` in another. Every check of this behaviour MUST
             compare both fields (Effect's `Equal` does, and a `HashSet`
             finds an equal record; CCR-BR-047).
             `WouldDeadlock` MUST carry the refused plugin's `id` and its
             `realm` (CCR-BR-036).
```

```
REQUIREMENT: A fiber holding a lease on plugin P, and every fiber it forks,
             MUST carry P in `@bridger/core/HeldPlugins`, in a `Hold` that is
             over once that lease has ended. Every check of this behaviour
             MUST leave out a `Hold` that is over when the check is made: a
             fiber that outlives the lease it was forked under holds P no
             longer. As long as the lease lasts the check MUST count it, as
             the host cannot tell whether the holder waits for that fiber
             (CCR-BR-152).
```

```
REQUIREMENT: Whoever uses an entry of a `ContributionRegistry` that a plugin
             added MUST hold that plugin as well as the entry: the use
             counts among the leases of the plugin, holds up its stop, is
             revoked with it, and names it in `HeldPlugins`. The entry MUST
             be out of sight while the plugin stops, and back when that stop
             is undone. An entry that the application added holds no plugin.
```

```
REQUIREMENT: A fiber running plugin P's `build` or `load`
             (27 — Manifest and Lazy Activation), or one of the finalizers
             of P's activation scope, MUST carry P in
             `@bridger/core/CurrentTransition`, and so MUST every fiber it
             forks and awaits before returning. Such a fiber MUST carry in
             `@bridger/core/HeldPlugins` only the leases it holds. Fibers
             the host forks through `background` or `whenAvailable` MUST
             carry no plugin in `CurrentTransition` and only the leases
             they hold in `HeldPlugins` — a scoped `lease(keys)` that the
             forking fiber holds or has inherited at the fork included,
             which they inherit (BEH-BR-083; CCR-BR-041), and a `use`
             that `background` or `whenAvailable` was called in not
             included, as it ends with its callback (CCR-BR-070); a fiber the step forks into the
             activation scope by other means follows the requirement on
             untracked forks below (CCR-BR-037).
```

```
REQUIREMENT: The read of a configuration source for `reconfigure` MUST carry,
             beside the plugin it is read for in `CurrentTransition`, in
             `HeldPlugins` every plugin that the caller of `reconfigure`
             carries in either reference: that caller waits for the read
             (CCR-BR-099).
```

```
REQUIREMENT: From a fiber that carries P in `HeldPlugins` or in
             `CurrentTransition`, any call that would wait for P to drain,
             or for a transition step of P, MUST fail immediately with
             `WouldDeadlock { id, realm }` without recording intent: `remove`,
             `replace`, `restart`, `disable` or `reconfigure` of P; `retry`,
             `enable` or `retryCleanup` of P while a system stop of P is
             running, or while a `retryCleanup` of P runs finalizers
             (08 — Operation Legality, BEH-BR-073, BEH-BR-074); `remove`, `replace`,
             `restart`, `disable` or `reconfigure` of any provider whose
             stopping would first stop P, or of any plugin that drains for a
             call about such a provider, or about P itself, as it stops only
             once P has drained (08, BEH-BR-079); `awaitIdle`; and
             `awaitIdle` with `plugins` and `requireActive` as long as a plugin it waits for waits for P in
             one of these ways.
```

```
REQUIREMENT: `shutdown` called from a fiber that carries a plugin P in
             `@bridger/core/CurrentTransition` MUST fail at once with
             `WouldDeadlock { id, realm }` naming P, before its `requested` record:
             it MUST write no record, MUST NOT begin shutdown and MUST NOT
             join one in progress (12 — Shutdown and Hosting, BEH-BR-105;
             22 — Attributable Operations, BEH-BR-188). `HeldPlugins` MUST
             NOT be read for this check: a lease holder's `shutdown` MUST
             NOT fail with `WouldDeadlock`.
```

```
REQUIREMENT: `ChildHandle.unmount` from a fiber that carries in
             `HeldPlugins` or in `CurrentTransition` a plugin of the child's
             removal set (CCR-BR-040) — the child
             or any plugin whose stopping its removal requires first, its
             dependents transitively (14 — Children and Groups, BEH-BR-121)
             — MUST fail at once with `WouldDeadlock { id, realm }` naming
             the child, before any wait; it writes no record, since an
             unmount writes none until it begins or takes over a removal
             (BEH-BR-126; CCR-BR-039). A child or a dependent that merely
             drains for a call that waits for P MUST NOT count: the removal
             takes it along (08, BEH-BR-079). A sub-scope finalizer, which cannot
             fail, never raises it (BEH-BR-121).
```

```
REQUIREMENT: `PluginHandle.requireActive` from a fiber that carries P in
             `HeldPlugins` or in `CurrentTransition` MUST fail with
             `WouldDeadlock { id, realm }`, naming the awaited plugin, while
             that plugin is not yet `active` and what it does waits for P:
             it is P, and builds; its stop would first stop P, or waits for
             P to drain; it is `waiting`, and a plugin that provides what it
             requires is itself in one of these cases; or it is a group with
             such a member. The check MUST be made when the call begins and
             again after every change, as a stop can begin during the wait.
             A wait for anything else that still changes by itself MUST go on
             as BEH-BR-024 says, also when `timeout` bounds it (CCR-BR-101).
```

```
REQUIREMENT: For a mutating call other than `shutdown`, the check MUST be
             made at step 7 of BEH-BR-188, before the call waits for
             anything a carried plugin can block — a step on its target, a
             step on a dependent, or the call in flight it would join — and
             MUST be made again at the linearization point, before the
             intent is recorded, since only there is it known whether the
             call joins an operation in flight. A call from such a fiber on
             a plugin whose stop would not wait for P MUST NOT wait for P's
             drain or step (08 — Operation Legality, BEH-BR-078). `abort`
             waits for nothing, so it MUST NOT fail with `WouldDeadlock`.
```

```
REQUIREMENT: `use`, `useAll` and `lease` of other services MUST remain allowed
             from such a fiber.
```

```
REQUIREMENT: The check MUST follow the carried references only. This
             specification MUST NOT be read as claiming that every re-entrant
             deadlock is detected.
```

```
REQUIREMENT: A fiber that P's build, `load` or finalizer forks without
             awaiting it, other than through `background` or
             `whenAvailable` — for example with `Effect.forkScoped` or
             `Effect.forkDaemon` — inherits P in `CurrentTransition` and
             keeps it for its whole life, since the host does not track it
             (10 — Runtime Failure and Health, BEH-BR-090). Its guarded
             calls on P, its `awaitIdle`, its `requireActive` as far as it waits for P and its `shutdown` MUST fail with
             `WouldDeadlock` after the step has returned as well, although
             no cycle remains. This false positive is a documented limit,
             carried by no step token (RSK-BR-011; CCR-BR-036): work that
             outlives the step belongs in `background`.
```

**Settled here (CCR-BR-152).** `HeldPlugins` was a set of ids, which a fiber
kept for its whole life. Work that a callback forked and that went on after it
could never remove the plugin, nor call `awaitIdle`: it got `WouldDeadlock`
although nothing was left to wait for. The lease itself knows when it has
ended, so what a fiber carries refers to it. A step has no such token: what
outlives a build belongs in `background`, as above.

A cycle of waits can be closed only by code that runs inside a lease, a build
or a finalizer and calls the host: the host's own transitions wait only along
dependency edges (08 — Operation Legality, BEH-BR-078). The carried reference
catches such a call anywhere in the fiber tree that inherited it. The limit is
real and stated: a wait that goes through another fiber — a callback that
hands work to a fiber which did not inherit the reference and which then
calls `remove` — cannot be detected. That residual is RSK-BR-011's; it is
bounded by the drain limits (BEH-BR-085) and by `buildTimeout`, exactly as
for any stuck lease or build. Failing fast where the reference makes the cycle
visible turns the commonest cases — a callback that removes its own provider,
a build or finalizer that restarts its own plugin — from a hang into a typed
error.

**Settled here.** SPEC.md's re-entrancy list did not name `reconfigure`.
Because `reconfigure` restarts through the same stop path as `replace`
([11 — Configuration](./11-configuration.md)), it waits for P to drain and is
included. For a mutating call, `WouldDeadlock` is decided after the
`requested` record and before intent is recorded (step 7 of the order in
[22 — Attributable Operations](./22-attributable-operations.md), BEH-BR-188,
and again at the linearization point), so the call changes nothing
and, with a sink wired, ends with a `failed` terminal record; this keeps one
`requested` and one terminal record per call
([INV-BR-022](../invariants.md#inv-br-022-one-requested-and-one-terminal-record-per-mutating-call)).

**Settled here.** SPEC.md attached `HeldPlugins` to lease holders only. A
`build` that calls `restart` on its own plugin, or a finalizer that calls
`remove` on it, waits for its own transition step just as a callback that
removes its own provider waits for its own drain. Builds and finalizers
therefore carry their plugin's ID as well (CCR-BR-008) — since CCR-BR-035 in
`CurrentTransition`, together with `load` — and the check is
repeated at the linearization point because a join, which waits for the
step in flight, is decided only there. The ID passes to the fibers a build or
finalizer forks and awaits, since their wait is the step's wait; it does not
pass to the fibers the host forks through `background` and
`whenAvailable`, which outlive the build and do not hold up its step — they
carry only the leases they hold, a scoped `lease(keys)` the forking fiber
held at the fork included, since that lease lasts as long as its scope, the
activation scope for the documented use (CCR-BR-041). `retry` and `enable` are on the list because
they wait for a running system stop of their plugin.

**Settled here (CCR-BR-035).** Builds and finalizers used to carry their
plugin in `HeldPlugins`, the lease holders' set. `shutdown` must refuse a
build, `load` or finalizer fiber and allow a lease callback (12 — Shutdown and
Hosting, BEH-BR-105), and one set could not tell them apart. The transition
steps therefore carry their plugin in a reference of their own,
`CurrentTransition`, and `HeldPlugins` keeps leases only. Every other guarded
call reads both references, so what it refuses is unchanged. `shutdown` reads
`CurrentTransition` alone, and decides before its `requested` record, since
it neither queues behind a turn nor joins as a plugin operation does, and a
refused shutdown must not join the one in progress.
`CurrentTransition` is exported on the same terms as `HeldPlugins`: a
companion that hands work to another fiber — a remote call whose guest calls
back while P's build awaits it — must carry it, or a callback's
`restart(P)` would wait for the build that waits for it instead of failing
with `WouldDeadlock`.

```
REQUIREMENT: Core MUST export the `@bridger/core/HeldPlugins` reference so
             that a companion that runs work on another fiber on behalf of
             a lease holder (for example a remote callback,
             [BEH-RM-022](../../remote/behaviors/03-remote-calls.md)) can
             carry the holder's set. Core MUST NOT read the reference from
             any source other than the calling fiber. A companion MAY
             provide the reference only with a set it read from a holder's
             fiber (a copy or a union of such sets), and MUST NOT provide an
             empty or reduced set to a fiber that carries one.
```

```
REQUIREMENT: Core MUST export the `@bridger/core/CurrentTransition`
             reference on the same terms, so that a companion that runs
             work on another fiber on behalf of a fiber of a build, `load`
             or finalizer step (for example a remote callback, BEH-RM-022)
             can carry its value. Core MUST NOT read the reference from any
             source other than the calling fiber. A companion MAY provide
             it only with a value it read from such a fiber, and MUST NOT
             provide none, or another plugin's key, to a fiber that carries
             one.
```

```
REQUIREMENT: A child whose parent stops goes only with that parent. While that stop is not final,
             `ChildHandle.unmount` MUST therefore also fail with `WouldDeadlock` when what the
             fiber carries has to drain before the parent can close, or before the call that the
             parent drains for can go on; and a sub-scope finalizer MUST NOT wait then
             (CCR-BR-183). What the fiber carries MUST be read again each time the check is made.
```

**Settled here (CCR-BR-020; CCR-BR-035 for `CurrentTransition`).** Exporting
a reference does not widen what it detects: a companion that hands work to
another fiber without carrying both leaves that wait undetected, the residual of
[RSK-BR-011](../gxp/03-risk-assessment.md#rsk-br-011). Exporting it lets a
companion close that gap for its own hand-offs.

---

_Previous: [08 — Operation Legality](./08-operation-legality.md)_ · _Next: [10 — Runtime Failure and Health](./10-runtime-failure-and-health.md)_
