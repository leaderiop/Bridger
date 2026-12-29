# Spike: a list for each realm, and what became of it (R1, R12)

**Verdict: land R1, but as "a list belongs to one realm", not as the sketch. Land R12 (a) and (c). Drop R12 (b), `host.plugin(ref)`.** The renaming of `pruneDrain` and `pruneForce` is a small extra commit that can be left out.

Base: 8d5fc28. Four commits, each on top of the one before.

## Question

1. `host.reconcile(listForAcme)` and then `host.reconcile(listForGlobex)` removes acme's plugins. In what shape can that not happen?
2. After `reconcile` or `replace`, how does a caller learn whether it came up, and why not?

## R1: designs compared

| | A. The sketch: add `RealmHandle.reconcile`, keep `host.reconcile` | B. `host.reconcile` prunes only realms that the list names | **C. `reconcile` is an operation of a realm (built)** |
|---|---|---|---|
| Acme, then Globex | Safe by handle; `host.reconcile` still removes acme's | Safe | Safe; the unsafe call does not compile |
| `host.reconcile(appPlugins)` beside tenant lists by handle | Removes every tenant's plugins, unless ownership gets a second kind | Safe | Safe |
| The last plugin of a realm leaves the list | Removed | **Stays for ever**: the result depends on history (against ADR-023, INV-021) | Removed |
| One plugin through both ways | Needs a rule | Same list | Cannot happen; `host.realm("default")` and the host are one list |
| New rules to learn | Two kinds of ownership | "Named" realms | None: as `install`, `replace` and all others |

A and B were compared by reasoning, not built. "Refuse a mix" does not help: both lists of the problem name a single realm.

C also fits what was decided before. Since CCR-BR-086 the handle is the one way to name a realm, and the entries of a list were the last exception. Behaviour 33 (families), the only planned caller with realms, already uses one list for each realm and says "realm field ignored".

### How it answers the cases

- **Realm and scope:** a list speaks for one scope in one realm. "default" in acme and "default" in globex are different.
- **No tenants:** nothing changes. The host's own `reconcile` is about the "default" realm.
- **An entry of another realm:** does not compile (`realm?: never`, as for `id`), so that a row with a `realm` is not installed in the default realm without a word. Only the compiler checks this.
- **Children:** belong to nobody's list, also in another realm. They go with their parent.
- **Unknown realm:** `UnknownRealm` for the whole call, not for each entry.
- **Queue:** one for each realm, not one for the host. A gate can wait for a person and a drain for a lease; acme's no longer holds up globex. The existing checks at each change still guard two realms that meet on one service.
- **A realm that no list names any more:** the application goes through `snapshot.realms` and hands each its list, also `[]`. A test does this.

### What C costs

- No single call for several realms: no single parent record, and the planned `atomic` and `plan` would cover one realm.
- A provider that serves all realms and moves from one realm to another needs a second round, if the list that wants it comes first: the first round rejects it with `DuplicateProvider`. Only with `provideNonIsolated: "allow"`. The property test runs each list twice for this.
- The audit record of the list itself still does not say which realm or scope it was for. Those of its changes do. Before this it did not say so either, but now it matters more.

### `pruneDrain` and `pruneForce`

Plain `drain` and `force` would be wrong: they would seem to count for the restarts of the list too. But `prune: false` with `pruneForce: true` means nothing. `prune: true | false | { drain, force }` cannot say that. What a drain timeout does is unchanged.

## R12

**(a) `awaitSettled`: land.** What "settled" means:

| The plugin | Settled? |
|---|---|
| active, failed, disabled | yes |
| starting, or stopping under a limit | no |
| parked | yes: it waits for a person |
| waiting, and every service it misses is on its way | no: it may still come up |
| waiting, and one of them has no provider, or one that failed, is off or parked | yes |
| removed meanwhile, or never there | yes, as "uninstalled" |
| a group | with its members, which are in the answer |

BEH-BR-040 says "it MUST NOT wait for any other plugin". Read literally, a plugin whose provider still starts would be reported as `waiting`, which is not an answer to "did it come up?". So it waits for the providers it needs, and for no others.

The answer is the snapshot entry of each plugin, so `failure` and `missingServiceIds` are there. The specified `{ ref, state, activation }` would have needed a second read.

It is refused with `WouldDeadlock` when what it waits for needs the caller, by the check that `awaitActive` uses, at the call and after every change. Every wait ends: builds and stops have their limits, plugins cannot wait in a circle, and a closing host fails it with `HostClosed`.

**(b) `host.plugin(ref)`: drop, by the kill rule.** `awaitSettled([ref])` and `inspect(ref)` answer by name; `restart` and `remove` take a name. Two things are left: to remove "this installation and no later one", which nobody has asked for, and to wait without end for a plugin whose provider is not installed, which `host.changes` can do.

**(c) `inspect`: land.** An inspection is now the plugin's entry in the snapshot plus what it holds, one variant for each state. `failure` exists only with `failed`. Nothing is shown that a snapshot does not show already.

## Final signatures

```ts
interface RealmOperations<Ref, E> { // Host: <PluginRef, never>; RealmHandle: <string, UnknownRealm>
  readonly reconcile: (desired: ReadonlyArray<DesiredPlugin>, options?: ReconcileOptions & OperationOptions) =>
    Effect<ReconcileReport, ReconcileError | E>
  readonly awaitSettled: (target: ReadonlyArray<Ref> | { readonly scope: string }, options?: { readonly timeout?: Duration.Input }) =>
    Effect<ReadonlyArray<SettledPlugin>, SettleTimeout | WouldDeadlock | HostClosed | E>
}
interface ReconcileOptions {
  readonly scope?: string
  readonly prune?: boolean | Pick<RemoveOptions, "drain" | "force">
}
type SettledPlugin = PluginSnapshot | PluginId & { readonly state: "uninstalled" }
class SettleTimeout { readonly ids: ReadonlyArray<PluginId> }
```

`DesiredPlugin` and `DesiredChange` lose `realm`; `Desired.overlay` goes by id. `EntryError` loses `UnknownRealm`.

## Before and after

```ts
// before: the second call removes what the first installed
yield* host.reconcile([{ plugin: ledger, realm: "acme" }])
yield* host.reconcile([{ plugin: ledger, realm: "globex" }])

// after
const apply = (host: Host, rows: ReadonlyArray<Row>) => Effect.gen(function* () {
  const { realms } = yield* host.snapshot, notUp: Array<string> = []
  for (const { id } of realms) {
    const realm = yield* host.realm(id)
    const list: ReadonlyArray<DesiredPlugin> = rows.filter((row) => row.tenant === id).map(({ config, plugin }) => ({ plugin, config }))
    yield* realm.reconcile(list, { prune: { drain: "10 seconds" } })
    for (const p of yield* realm.awaitSettled({ scope: "default" }, { timeout: "1 minute" })) {
      if (p.state === "failed") notUp.push(`${id}/${p.id}: ${p.failure.message}`)
      if (p.state === "waiting") notUp.push(`${id}/${p.id}: needs ${p.missingServiceIds.join()}`)
    }
  }
  return notUp
})
```

Compiled and run: `[ 'globex/w: needs test/C', 'globex/bad: disk on fire' ]`, and acme's plugin stays active.

## Measured

| Commit | Source lines added / removed | Test lines added / removed |
|---|---|---|
| 7755a5d A list for each realm | 76 / 61 | 92 / 29 |
| c9ee6f5 `prune` | 6 / 10 | 5 / 3 |
| 3e27dbd `awaitSettled` | 70 / 9 | 143 / 1 |
| 29fa697 `inspect` | 8 / 10 | 16 / 2 |

Tests: 1,536 before (the number of the brief, not run again), 1,550 after. Type tests: 37 before, 38 after.

Time until a chain of plugins is up, one run on a busy machine:

| Plugins in the chain | `awaitIdle` | `awaitSettled` |
|---|---|---|
| 100 | 123 ms | 215 ms |
| 300 | 1,306 ms | 3,525 ms |

A chain is the worst case. The first version took more than 60 seconds for 300, because it looked for a deadlock anew for each plugin. No test guards this.

### Existing assertions that changed

| Test | Change |
|---|---|
| `reconcile`: an entry that is there twice or cannot be | The two entries for an unknown realm are gone |
| `reconcile`: a provider moves in one go | Two lists instead of one; the order of the records follows |
| `reconcile`: overlay | The entry of another realm is gone |
| `steps`: the order within a realm | Rewritten: a list is of one realm |
| `steps`: an entry that cannot be | The entry for an unknown realm is gone |
| `confluence`: whatever lists came before | One list for each realm, each run twice |
| `host`: BEH-BR-118 `inspect` | Three more fields: `activation`, `providerIds`, `health` |

Three calls changed `pruneDrain` and `pruneForce` to `prune`; what they assert did not change.

### Mutations

| Broken rule | Failing tests |
|---|---|
| Ownership by scope alone | 5 |
| One queue for all realms | 1 |
| No queue | 5 |
| Not asked again at each action whose the plugin is | 2 |
| Installed into the default realm | 3 |
| The list is read when it runs, not at the call | 1 |
| Overlay ignores the id | 1 |
| `prune: false` removes | 3 |
| The limits of `prune` are dropped | 2 |
| A waiting plugin has always settled | 5 |
| One provider on its way is enough | 1 |
| A parked stop counts as moving | 1 |
| What a `replace` will bring does not count | 1 |
| The members of a group are left out | 1 |
| No refusal | 1 |
| A build keeps its place while it waits | 1 (0 at first: the test was too weak and was changed) |
| A closing host is not noticed | 1 |
| A scope of any realm | 1 |
| `inspect` without the reason | 1 |

For the mutations only the test files next to the change ran, not the whole suite.

## What the sketch got wrong

- **R1:** to add a method to the handle does not remove the trap, and makes a new one: the application's own list would prune the tenants' plugins.
- **R12 (a):** the specified answer has no reasons, and the specified rule would not wait for a provider that starts.
- **R12:** (b) is not needed once (a) gives the whole entry.

## Risks and limits

- **`replace` with a rollback:** while a gate still decides about the rollback, `awaitSettled` and `awaitIdle` both say `failed`. The caller of that `replace` gets the right answer. To wait here would need a signal for a rollback that is refused.
- **A cleanup that runs again** counts as settled, `failed`, as for `awaitIdle`.
- **Two realms at once:** their lists can now interleave. No test races two lists over one service; the checks at each change are those of any two operations.
- **A provider that restarts without end** keeps those that need it unsettled. Use `timeout`.
- **A mistyped id** gives "uninstalled", not an error.

## Specs that landing would change

- Behaviour 18: BEH-BR-153, 154, 155, 156 (queue for each realm), 157 and 159 (two rounds). Behaviour 17: handles, and "Data still names realms by id". Behaviour 05: BEH-BR-040. Behaviour 13: BEH-BR-118. Behaviour 32: `plan`, `expect`, `atomic` and undo by realm, and `prune`. Behaviour 33: BEH-BR-331, 333, 336. Behaviour 21: the checks on prune options. Behaviours 09 and 12 where they name `awaitSettled`.
- INV-BR-021, INV-BR-016. ADR-BR-008, 016, 019, 023, 048, 051.
- `docs/SPEC.md`, `docs/guides/error-catalog.md`, kit 07, federation 01; agent 04 names `DesiredPlugin` with realms.

## Checks

On the last commit: 1,550 tests, `typecheck`, `types` (38), `lint` and `circular` pass; `spec:verify` reports 0 failures. Both problems were first seen to fail on 8d5fc28.

**Not checked:** designs A and B in code, `prototypes/host-core`, coverage, and each commit alone (only the last was run in full).
