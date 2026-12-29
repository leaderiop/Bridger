# Spike: configuration in the Design API (R7, R3, R9)

**Verdict**

| Part | Verdict | Commit |
|---|---|---|
| R7 rename `value` to `initial` | drop: a name catches nothing | |
| R7 `value` without the volatile fields, checked by `define` | **land** | e536ee6 |
| R3a the source is checked before a `replace` stops anything | **land** | 5a4d20e |
| R3b `replace(plugin, { config } \| "source", options?)` | **land** | c5c202c |
| R9 unknown fields, and a config for a plugin without a schema, are `ConfigInvalid` | **land** | 0d3e146 |
| R9 a list written in place is typed entry by entry | **land** | 5d1b6e9 |
| R9 `overlay` returns `{ entries, unmatched }` | **land** | 3f5665c |
| R9 `Desired.entry(...)` | drop: not needed | |
| R9 `PluginHandle<Raw>.reconfigure` | drop: its type would lie | |

Base: 8d5fc28.

## Question

A plugin can answer with an old configuration, a `replace` can take a working plugin down, and a misspelt or mistyped configuration can pass unseen. Which of these can the types or the host catch, and in what shape?

## What was built

**R7.** The build names its volatile fields: `Plugin.Config<Settings, "rate">()`. `define` compares them with `volatile` in both directions, and `value` has the type of the configuration without them. So `value.rate` does not compile. What `value` holds at run time is unchanged (BEH-BR-100). A plugin without volatile fields is written as before.

**R3a.** A `replace` that leaves the configuration to the source now has it read and decoded for the new definition first, by the code that already did so for `config` and for `reconfigure(ref, "source")`. It does this only while the plugin has a run that the call would cost it: active, building, or stopping for an operation.

**R3b.** `replace` takes the same second argument as `reconfigure`. It can be left out only for a plugin whose type says that it has no schema.

**R9.** A value that a call brings is decoded with `onExcessProperty: "error"`. `reconcile` infers the configuration of each entry from its plugin. `overlay` gives back the changes that met no entry.

## Final signatures

```ts
Plugin.Config: <C, Volatile extends keyof C & string = never>() => Context.Key<Config<C, Volatile>, ConfigShape<C, Volatile>>
interface ConfigShape<C, Volatile extends string = never> {
  readonly value: Fixed<C, Volatile>     // C, or Omit<C, Volatile>, over each member of a union
  readonly current: Effect.Effect<C>
  readonly changes: Stream.Stream<C>
}

type ConfigFrom<Raw = unknown> = { readonly config: Raw } | "source"
replace: {
  (plugin: Plugin.Configured<never>, to?: "source", options?: ReplaceOptions): Replaced
  <Raw>(plugin: Plugin.Configured<Raw>, to: ConfigFrom<NoInfer<Raw>>, options?: ReplaceOptions): Replaced
}
interface ReplaceOptions extends RemoveOptions { readonly onFailure?: "stay-failed" | { readonly rollback: Plugin.Any } }
reconfigure: (ref: Ref, to: ConfigFrom, options?: OperationOptions) => …          // only the alias is new

interface DesiredPlugin<Raw = unknown> { readonly plugin: Plugin.Configured<Raw>; readonly config?: NoInfer<Raw>; … }
reconcile: <const Raws extends ReadonlyArray<unknown>>(desired: { readonly [I in keyof Raws]: DesiredPlugin<Raws[I]> }, options?) => …
Desired.overlay: (base, patches) => { readonly entries: ReadonlyArray<DesiredPlugin>; readonly unmatched: ReadonlyArray<DesiredChange> }
```

`ConfigInvalid.message` gains two texts: "pool.mxa: Unknown field" and "the plugin takes no configuration". Neither holds a value.

## Before and after

Before, all of this compiled, and each line hid a mistake:

```ts
Effect.map(Plugin.Config<Settings>(), (c) => ({ get: Effect.sync(() => c.value.rate) }))   // the rate of the start, for good
yield* host.replace(limiter("2"))                                                            // its own configuration is gone
yield* host.reconcile([{ plugin: limiter("3"), config: { zone: "eu", rat: 5 } }])           // `rat` is dropped
yield* host.reconcile(Desired.overlay(base, [{ id: "limitr", config: { rate: 5 } }]))        // the change is dropped
```

After (compiled in this worktree; the wrong forms were checked with `@ts-expect-error`):

```ts
const limiter = (version: string) => Plugin.define({
  id: "limiter", requires: [], provides: [Limit], config: Settings, volatile: ["rate"], meta: { version },
  build: Layer.effect(Limit, Effect.map(Plugin.Config<Settings, "rate">(), ({ current, value }) => ({
    get: Effect.map(current, ({ rate = 10 }) => `${value.zone} ${rate}`)       // `value.rate` does not compile
  })))
})
yield* host.replace(limiter("2"), { config: { zone: "eu", rate: 20 } }, { drain: "10 seconds" })
yield* host.replace(limiter("3"), "source")
const { entries, unmatched } = Desired.overlay([{ plugin: limiter("3"), config: { zone: "eu" } }], [{ id: "limitr", config: { rate: 5 } }])
if (unmatched.length > 0) yield* Effect.logWarning("no such plugin", unmatched.map(({ id }) => id))
yield* host.reconcile(entries)
```

## R3: the cases

| Case | What happens |
|---|---|
| Source missing, wrong or failing | `ConfigInvalid`, a `config-rejected` event, the old plugin runs on |
| Slow source | The call waits up to `buildTimeout`; the old plugin works meanwhile |
| Source changes after the check | The build reads it again (BEH-BR-099) and may fail; `onFailure: { rollback }` then brings the old one back |
| `onFailure: { rollback }`, source wrong from the start | `ConfigInvalid`; nothing stopped, so nothing is rolled back |
| Disabled, waiting, queued or failed plugin | The source is not read by the call; it is read at the next start, as before |
| Stopping because its provider leaves | Not read by the call; it is decided again when the stop is over |
| `reconcile` | The entry is in `rejected` with `ConfigInvalid`. An entry without `config` still means "the source" |
| `Plugin.Any` | The call must say `"source"` or `{ config }`, as there may be a schema |

Checking in every state looked simpler, but was wrong. A source may itself need a service of the host. With a list that replaces the database and a plugin configured from it, the second plugin waits for the database at that moment, so its source fails and the entry would be rejected. A test holds this.

**Does (b) still earn its argument after (a)?** Yes. (a) only catches a source that does not fit. Measured with an all-optional schema, a plugin installed with `{ days: 3650 }` and a source that holds `{}`: `replace` succeeds, the plugin is active, and it runs with the default of 30 days. Nothing reports that, and only the caller can know.

## Measured

| | Source lines + / − | Test lines + / − |
|---|---|---|
| R7 | 19 / 16 | 25 / 1 |
| R3a | 22 / 11 | 103 / 11 |
| R3b | 19 / 14 | 116 / 101 |
| R9 strict fields | 11 / 5 | 26 / 1 |
| R9 list types | 7 / 6 | 16 / 1 |
| R9 overlay | 8 / 6 | 10 / 5 |

- Tests: 1,536 before, 1,544 after, all pass (`vitest --maxWorkers=3`, also with coverage). Type tests: 40 pass.
- `typecheck`, `lint`, `circular` pass. `spec:verify`: 0 failures. It does not notice that the texts below are now out of date.
- R3b touched 99 calls in the tests. Nearly all hold their plugin as `Plugin.Any`, because the test helpers do. Real code that keeps the type of a plugin without a schema changes nothing.

### Changed assertions and fixtures

Assertions, because the decision changed:
- `config-change.test.ts`, "when it is decided…": a `replace` without a value now has the source read; it had nothing to read.
- `config-change.test.ts`, "an `undefined` that is given…": the line that said the same is gone.
- `reconcile.test.ts`, BEH-BR-153: the result of `overlay` is `entries`, and `unmatched` is asserted.
- `plugin.tst.ts`: `Config<C>()` with `volatile: ["port"]` no longer compiles; the case is split in two.
- `host.tst.ts`: the `replace` calls have their new arguments.

Fixtures, because the source did not fit the new definition and nobody had noticed:
- `operations.test.ts`: BEH-BR-049/051/053, 049/050, 065/072 and 067/088.
- `audit.test.ts`, BEH-BR-202: the plugin that is given `{ n: 1 }` now has a schema.

## Mutations

| Broken on purpose | Tests that fail |
|---|---|
| `value` keeps the volatile fields | 2 type assertions |
| `define` does not compare the volatile names | 3 type errors |
| The source is never checked | 3 |
| The source is checked in every state | 5 |
| …also while a stop of the host's own runs | 1 |
| `to` optional for every plugin | 2 type assertions |
| Unknown fields ignored in a call's value | 1 |
| Unknown fields refused in a source too | 1 |
| Config for a plugin without a schema ignored | 1 |
| The message of an unknown field left to Effect, which can quote the value | 1 |
| Entry type without `NoInfer`, or not taken from the plugin | 3 type assertions each |
| `overlay` drops a change silently | 1 |

## What the sketch got wrong

- **R7, `initial`.** The core can know the volatile names after all: `define` sees both `volatile` and what the build asks for. Once `value` holds only what cannot change, `value` is the right name.
- **R9, `Desired.entry`.** A mapped type over the list infers each `Raw`, so an array literal gets the full check, including misspelt fields. The builder would only help an entry built away from its list. The host catches that one now.
- **R9, a typed handle.** A handle follows a later `replace` (BEH-BR-024, 059), whose definition may have another `Raw`. It would then accept what the host refuses. It also breaks lists: `PluginHandle<X>` is not assignable to `PluginHandle<unknown>`, only to `PluginHandle<never>`.
- **`reconfigure(plugin, …)`, tried as a replacement.** It types well, but makes the same claim about a plugin that others may have replaced. Dropped for the same reason. `reconfigure` therefore still takes `unknown`; wrong types and unknown fields fail with `ConfigInvalid` before anything stops.
- **R9, unknown fields in the source.** They must stay allowed: during an upgrade a source holds the field of the next version while the old one still runs.

## Risks

- **A hole in R7.** If a volatile field is optional, `value` as a whole can still be passed to a function that takes the full configuration, with the old field inside. Also, a plugin whose `requires` is typed `Plugin.Keys` is not checked at all; that was so before.
- **`install` and new entries still decode late.** An unknown field there makes the plugin `failed` with `ConfigInvalid`; the call succeeds.
- **Stored lists with stale extra fields are refused now.** A schema that wants to accept more says so with an index signature.
- **Old calls `replace(p, { ...options, config })` still compile** and lose `options`: TypeScript does not report extra fields that come from a spread. One test had this, and failed.
- **The source is read once more** for each `replace` of a running plugin.
- **Seen, not changed:** the record of a `replace` that drops a plugin's own configuration does not say so, while that of `reconfigure(ref, "source")` does. BEH-BR-197 asks for it only when a call brings a value.
- **Seen, not changed:** the source is not checked for the definition named in `rollback`.

## Specs that landing would change

- ADR-BR-018: decision "Decode before build" (`Plugin.Config`), "Override" (`replace`), and unknown fields.
- BEH-BR-097 (type of `Plugin.Config`; a config without a schema; unknown fields), 098 (a source may hold more), 099 (`ReplaceOptions.config`), 100 (the type of `value`; the rules stay), 101 (`ConfigFrom`, unknown fields), 103 (the two texts).
- BEH-BR-049, 050 and 054 (`replace`: its signature, the check of the source and when it is made), 013 in behaviour 02 (host members).
- BEH-BR-153 (`DesiredPlugin<Raw>`, `overlay`, and "Settled here" 3, which says that the overlay has no channel to report a dropped change), 154, 157; ADR-BR-023 where it shows `overlay`.
- BEH-BR-188, step 4, in 22 (a `replace` from the source is checked too); 001 to 003 in 01 (`define` compares the volatile names).
- Signatures of `replace` in 34 and ADR-BR-004; `overlay` in federation 01; `Plugin.Config` in 05, 21 and kit 01.
- No invariant changes. INV-BR-013 (no values observable) is what the "Unknown field" text keeps.

## Not checked

- The kit facade (`definePlugin`), which does not exist here: it can take the volatile names from its own `volatile`, but that was not built.
- Each commit alone on main. The tests of 0d3e146 use the `replace` of c5c202c.
- Time to type-check a very long `reconcile` literal.
