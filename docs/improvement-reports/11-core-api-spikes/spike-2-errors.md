# Spike: errors that cannot be mistaken, and say what they are about (R4, R5)

**Verdict: land all three commits.** R4 as a new tag, `KeyMismatch`: the kill rule does not fire. R5 with a message in every class, and one extra field on `ServiceUnavailable`. The last commit is the one to drop if the owner wants less.

Base: 8d5fc28. Commits: `b035654` (R4), `45050c6` (R5, messages), `24c5fce` (R5, the field).

## Question

- **R4.** `requires` refuses a second key object of one id. `use`, `useAll`, `lease`, `Plugin.Optional` and `whenAvailable` did not, and handed over a service of another type. New tag, or a `reason` on `ServiceUnavailable`?
- **R5.** What should an error say in a log, a test, a record?

## R4: a new tag

| | New tag `KeyMismatch` | `reason` on `ServiceUnavailable` |
|---|---|---|
| Code that catches `ServiceUnavailable` to fall back | the mismatch passes through, and the compiler shows it | the mismatch becomes "not there", silently |
| `Optional.use`, which says `None` for "not there" | one honest member more | needs `ServiceUnavailable` in a type that promises it never fails with it |
| An adapter that retries after `ServiceUnavailable` (`docs/EFFECT-UI-PLUGINS.md`, line 469) | stops | retries for ever: nothing but another bundle helps |
| Members of the error union | `use`, `useAll`: 3 to 4. `lease`: 1 to 2. `Optional.use`: 2 to 3 | 0, 0, and `Optional.use` 2 to 3 |

**Kill rule.** No source file, test or fixture had to change because a union grew, except the 5 type tests that spell the unions out. Who feels it: a caller that catches the only error of `lease` and expects `never`. That caller had the bug.

**A defect was the third option**, as `DuplicateAnnotationKey` is one, and no type would grow. Rejected: the mismatch comes from what is installed at that moment, not from the caller's code, and another plugin can bring it in while the app runs. ADR-BR-008 already lists `KeyMismatch` as an error.

### What each caller sees

| Caller | Before | Now |
|---|---|---|
| `requires` | plugin `failed`, code "KeyMismatch" | the same; the text now comes from the error class |
| `use`, `useAll`, `lease`, also of a realm | a service of another type | `KeyMismatch`, no lease taken, callback not run |
| `Optional.use` | a service of another type | `KeyMismatch`, never `None` |
| `Optional.isThere` | `true` | `true`. A provider is there (BEH-BR-130), and `false` would be the silent "not there" |
| `whenAvailable` | runs with another type | a failed run, by its `onFailure`, as when a `wrap` throws (BEH-BR-134). "ignore" logs it once and runs when the right provider comes |
| `inspect` | `running: true` | `running: false` |

Every key given is compared, so `useAll({ a: Db, b: DbCopy })` fails in either order. The check itself is one function, `isUnderOtherKey`, that both paths ask.

### A service of `base`

Nothing is done. An Effect `Context` keeps the id and the service, not the key object, so there is nothing to compare. Ways round it, all rejected:

- **Remember the first key object asked for.** Timing would decide who is refused, and the first may be the wrong one.
- **Compare only two keys inside one call.** It would catch `useAll({ a, copy })` but not `use(copy)`: a rule nobody can predict.
- **Have `base` name its keys.** A new option for a case that already has an answer: provide the service from a plugin.

A test pins this limit.

## R5: messages

Before, 26 of the 34 public error classes had an empty message: a log showed the tag alone.

| Class | Before | Now (example) |
|---|---|---|
| `Unattributed` | (empty) | remove: nobody is named for it, or the id of the actor is blank or reserved |
| `ReasonRequired` | (empty) | remove: a reason is required |
| `OperationRejected` | (empty) | remove of plugin a: refused by the gate: not today |
| `InvalidDefinition` | (empty) | the definition of plugin a is refused: not-shared: shop/Db |
| `DuplicatePlugin` | (empty) | plugin a is already installed |
| `DuplicateProvider` | (empty) | shop/Db is already provided by plugin b of realm acme |
| `DependencyCycle` | (empty) | these need each other: plugin a -> plugin b -> plugin a |
| `UnknownPlugin` | (empty) | plugin a is not installed |
| `UnknownRealm` | (empty) | realm acme is not defined |
| `DuplicateRealm` | (empty) | realm acme is already defined |
| `InvalidRealm` | (empty) | realm acme is refused: @bridger/core/Host belongs to the host: every realm shares it |
| `ReplaceError` | (empty) | plugin a is not replaced: shop/Db is already provided by the base of the host |
| `Conflict` | (empty) | not possible for plugin a now (pending: remove) |
| `Superseded` | (empty) | a later operation on plugin a took this one over |
| `DrainTimeout` | (empty) | plugin b still had 2 leases when the time was up, so plugin a cannot stop yet |
| `DrainTimeout`, 0 leases | (empty) | plugin a was still starting or stopping when the time was up |
| `ServiceUnavailable` | (empty) | shop/Db is not available: plugin db, which provides it, is failed |
| `ServiceUnavailable`, no provider | (empty) | shop/Db is not available |
| `LeaseRevoked` | (empty) | the provider of shop/Db had to stop, so the callback was interrupted |
| `LeaseTimeout` | (empty) | the callback with shop/Db was interrupted after 1000 ms |
| `HostClosed` | (empty) | the host is closing or closed |
| `PluginRemoved` | (empty) | plugin a was removed |
| `WaitTimeout` | (empty) | plugin a was not active after 1000 ms |
| `IdleTimeout` | (empty) | the host was not idle in time: plugin a is starting |
| `WouldDeadlock` | (empty) | this would wait for plugin a, which waits for the caller |
| `DuplicateAnnotationKey` | (empty) | annotation app/ticket: another key has this id, or it is reserved for the host |
| `MonotonicAnnotation` | (empty) | annotation app/ticket can only be combined, never replaced or removed |
| `GateRefused` | (empty) | the gate refused: not today |
| `ActivationFailed` | no connection | plugin a failed: no connection |
| `ReplaceRolledBack` | no connection | plugin a failed and was rolled back: no connection |
| `ReplaceRolledBack`, rollback failed | no connection | plugin a failed and could not be rolled back (no disk): no connection |
| `KeyMismatch` | (new) | shop/Db: the provider declares it under another key object of the same id; is a package bundled twice? |
| `AuditUnavailable`, `ConfigFingerprintUnavailable`, `ConfigInvalid`, `CleanupError`, `AuditWriteFailed`, `ConfigFingerprintFailed` | their own `message` field | unchanged: that field is data with a contract, so it does not name the plugin |

The realm is told only when it is not "default". A message is a getter, not a field: what is encoded stays the same.

**Audit records.** `Oversight` worked a text out from the fields, "leases: 1". It now takes the error's own message, which is what BEH-BR-197 asks for. A record of a refused `replace` loses the JSON of its cause and gets a sentence. `auditMessage` still sees every text that holds a plugin's words; for `ReplaceRolledBack` it now gets the whole sentence.

**Snapshots.** They hold texts, not errors. A build that fails with an error of Bridger now shows its message instead of the tag. So does `rollback.message` of a `ReplaceRolledBack`: "not possible for plugin a now (pending: cleanup-failure)", where it said "Conflict".

**No configuration at all.** Now "no configuration was given", from a function, a `ConfigProvider` and an `undefined` given to `reconfigure`. A schema that accepts `undefined` still does. For a `ConfigProvider`, the provider is asked a second time, only after a failure, because the schema error does not tell "nothing" from "a text where an object belongs".

**The guard.** `errors.test.ts` finds every exported error class and makes 50 random values of each. Each message must hold every name in the fields. A new class needs no entry in it.

### The extra field

`ServiceUnavailable.provider?: { id, realm, state }`: the plugin that would provide the service, and why it does not. It is read in the same step that finds no provider, through the same `keyFor` that `resolve` uses, so the two cannot disagree about who provides what. A disabled plugin is named only if there is no other.

Not told: that another realm has the service. That would tell one tenant about another.

## Final signatures

```ts
class KeyMismatch { readonly _tag: "KeyMismatch"; readonly serviceId: string }
class ServiceUnavailable { readonly serviceId: string; readonly provider?: PluginId & { readonly state: "waiting" | "starting" | "stopping" | "failed" | "disabled" } }
type LeaseError = ServiceUnavailable | KeyMismatch
type UseError = LeaseError | LeaseRevoked | LeaseTimeout

host.use(key, run, options?)     // Effect<A, F | UseError, R>
host.useAll(keys, run, options?) // Effect<A, F | UseError, R>
host.lease(keys)                 // Effect<ServicesOf<K>, LeaseError, Scope>
optional.use(run, options?)      // Effect<Option<A>, E | KeyMismatch | LeaseRevoked | LeaseTimeout, R>
```

## Before and after

```ts
class Db extends Context.Service<Db, { readonly count: Effect.Effect<number> }>()("shop/Db") {}
class DbCopy extends Context.Service<DbCopy, { readonly count: Effect.Effect<string> }>()("shop/Db") {}

// `db` provides Db
const count: Effect.Effect<string, KeyMismatch | LeaseRevoked | LeaseTimeout> =
  host.use(DbCopy, (db) => db.count).pipe(Effect.catchTag("ServiceUnavailable", () => Effect.succeed("no database")))
```

Before: succeeds with the number `1`, typed as a string. Now: `KeyMismatch: shop/Db: the provider declares it under another key object of the same id; is a package bundled twice?` Compiled with `tsc --strict` and run against this branch.

## Measured

| | R4 | Messages | Field |
|---|---|---|---|
| Source lines added / removed | 45 / 23 | 106 / 48 | 28 / 9 |
| Tests added | 3 | 2 | 1 |
| Existing assertions changed | 5, all of types | 15 | 0 |

The 15, all of texts: `audit.test.ts` 6 (WouldDeadlock, not-parked, leases, cleanup-failure, and two of ReplaceRolledBack), `gate.test.ts` 3 (HostClosed, and the refused way back twice), `operations.test.ts` 4 (ReplaceRolledBack), `host.test.ts` 1 (ActivationFailed), `oversight.test.ts` 1 (Conflict). The configuration test of `host.test.ts` got two more cases.

### Mutations

Run against the test files named in the task that they concern, not the whole suite. All 19 were caught.

| Broken rule | Failing tests |
|---|---|
| R4: only the first key of an id is compared | 1 |
| R4: no check at a lease | 3 |
| R4: `Optional.use` turns it into `None` | 1 |
| R4: `isThere` says false | 2 |
| R4: `requires` is not checked | 1 |
| R4: `whenAvailable` swallows it | 1 |
| A new class without a message | 1 |
| A message without the realm / the operation / the provider | 2 / 1 / 1 |
| A record ignores the message | 5 |
| Nothing given: function / provider / always said | 1 / 1 / 1 |
| `rollback.message` is the tag | 3 |
| A disabled plugin is named before a better one | 1 |
| A plugin of another realm is named | 1 |
| A closing host grants leases | 1 |
| A closing host blames a plugin | 1 |

## What the sketch got wrong

- **"A tag in `admit` is enough."** `whenAvailable` caught every error of its lease as "the service has left". The trial would have swallowed the mismatch there, and nobody would have been told.
- **"One assertion breaks."** 15 do, once `ActivationFailed` and `ReplaceRolledBack` name their plugin and records use the message.
- **"waits, failed, or in another realm" as one field.** The first two fit. The third is a leak between tenants.

## Risks

- **An optional service can fail its plugin.** With the default "fail-plugin", a mismatched provider makes a running plugin `failed`, and it stays so until `retry`. That follows BEH-BR-134, but INV-BR-019 says an optional integration cannot leave a plugin `failed`. The two already disagreed for a failing `run`.
- **Texts are not an API**, but somebody will match on them. `Errors.ts` now says so at the top.
- **Records in a store** change their wording from one version to the next. `_tag` stays.

## Found on the way, not fixed

- **Interceptions match by id alone** (`isFor` in `Registration.ts`). One made with a copied key wraps a service of another type. Same problem, another path.
- `docs/guides/error-catalog.md` shows `DependencyCycle.path` with the first plugin repeated at the end. The host does not repeat it; the message does.
- The guide's example text of `ConfigInvalid`, "retries: expected number", is really "retries: Expected number".

## Specs to change

- **ADR-BR-011**, INV-BR-015: the check holds wherever a service is handed over, not only at activation
- **ADR-BR-008**: `KeyMismatch` also raised by `use`, `useAll`, `lease` and `OptionalService.use`; `provider` of `ServiceUnavailable`; every error has a message that names its identifiers
- **BEH-BR-013, 081 to 083**: the unions. **BEH-BR-084**: only if it is to list what a call fails with before the callback
- **BEH-BR-130, 131, 132, 134**: `isThere` stays true, `use` fails, `whenAvailable` counts a failed run. **INV-BR-019**: the sentence on `failed`
- **BEH-BR-103**: "no configuration was given". **BEH-BR-049**: `rollback.message` is a message, not a tag
- **BEH-BR-085**: nothing to change; the message for 0 leases follows it
- `references/kit/behaviors/07-error-catalog.md` and `docs/guides/error-catalog.md`: `KeyMismatch` is also a call error, `ServiceUnavailable.provider`. They promise causes and fixes, not exact texts, so no message contradicts them.

## Checks

On the three commits together: 1,542 tests, 37 type tests, `typecheck`, `lint`, `circular` and `spec:verify` pass.

**Not checked:** each commit alone with all checks (R4 alone ran the full suite with one mistake in a new test, since fixed), coverage, timing, `prototypes/`.
