# Round 19: state on the way back, state that is no service, and `Selector`

On main at `8bbe4e0c`, 2027-01-02. The rules were fixed first: [rules.md](./rules.md). All three are done, with CCR-BR-224, 225 and 226.

| # | Question | Verdict |
| --- | --- | --- |
| 1 | Can the old version get its state back when the new one fails? | **KEEP**: until another run has gone up, and no longer than the call |
| 2 | Can a plugin hand state on without a service for it? | **KEEP**: `make` returns the steps of the handoff |
| 3 | Is `Selector` needed? | **Withdraw** it |

## 1. The state of a version that comes back

On main the state is gone in each of these, whether `rollback` or a list with "undo" brings the old version back:

| The new version | main | now |
| --- | --- | --- |
| does not build | lost | back |
| does not build, and has no handoff | never exported | back |
| fails in its `import` | lost | back |
| lacks a service | lost | back |
| went up, and then broke another plugin or another entry of the list failed | it hands on what it has, if the old one reads that | the same |
| went up without the state, as it does not read that version | lost | the same: it has served since |
| was asked for with `cold` | left behind | the same |

**The model** ([HandoffBack.tla](./HandoffBack.tla), run by [check.sh](./check.sh)) is `formal/Handoff.tla` with the rest of the call that named a `rollback`. An undo that is refused, overtaken by another call, or meets a closing host is in it.

| Variant | TLC |
| --- | --- |
| main | safe, but fails `ComesBack`: the baskets are lost |
| kept until the call ends, whatever happened | fails `Newest` and `OneOwner`: customers used the new version, and then get a state from before that |
| **kept while no other run has gone up** | holds: 297,030 states with two calls, and 984,010 with three (without the liveness property `LetGo`, which was checked with two) |

Four of the five broken variants are refuted: held after the call, held again beside the run that has it, kept in spite of `cold`, and dropped because the new version has no handoff.

The fifth is not refuted. It gives the state to a third version that overtakes the way back. That is safe, so to refuse it is a choice: BEH-BR-351 makes it already for a build that waits. The prototype keeps to that, and a test fixes it.

The model also found a case that I had not thought of: a new version *without* a handoff. Main asks only whether the new one can take the state, so nothing is exported, and nothing can come back.

**The code of the spike:** one more field on the registration, `wayBack`, and `mayStillTake` still answers alone who can get the state. No test of the core changed its expectations. The example keeps its open baskets. With main's sources eight of the new tests fail, and each of six removed guards fails at least one.

**DROP clause, on a failed `import`:** the host keeps encoded JSON and decodes it again, so an import that stopped halfway cannot have changed it. Only an import that writes *outside* the plugin could spoil something for the old version. Its author can avoid that, and the documentation should say so.

**What it costs:** the JSON stays in memory until the call ends. For a list that includes the time in which it waits for the others.

**What it does not do:** nothing comes back for a later `replace` by an operator, for an old version that is lazy, or after the process has ended.

## 2. State that is no service

Steps could use only services that the plugin provides, so the state had to be one, in each version, and each realm had to isolate it. Now `define` takes the form, and `make` returns the steps:

```ts
Plugin.define({ id: "desk/basket", provides: { basket: Basket }, handoff: { version: "1", schema: Baskets } }, Effect.fnUntraced(function* () {
  const state = yield* Ref.make<Baskets>(new Map())
  return { basket: { … }, handoff: { export: Ref.get(state), import: (baskets) => Ref.set(state, baskets) } }
}))
```

- The example loses both `BasketState` classes and their two entries in `isolate`.
- The compiler names what is missing: `without: make does not return the steps of its handoff as handoff`, `… import is missing`, `noForm: make returns handoff, which provides does not name`. For a state of another type it shows the difference itself.
- Parameters are inferred, also with a `Schema.Struct` written in place.

It is one form for each way to define a plugin: `define` no longer takes `Plugin.handoff(…)`, and `fromLayer` goes on as it is, because a layer has nothing but services. That breaks definitions that use the old form with `define`; the cookbook has one.

Nothing here runs at the same time as anything else, so there was nothing for TLC to answer.

**Open for the build:** a plugin written without types that gives a form and returns no steps loses its state, or fails in the import. It should be refused like a service that is not provided. A service named `handoff` in `provides` has to be refused as well.

## 3. `Selector`

The use that the specification gives, a wholesaler for each branch, was written twice without it: with a registry, `registry.view` and `registry.use`, in two lines, and with a `Broker`. The `range` of a selector is `registry.within(range)`. All three exist.

Rule 3 asked whether another document requires it. Core 26 (BEH-BR-233) has one MUST about its `range`, which goes with it. Federation 03 advises it in a note, and there `within` and `use` do the same. The error catalog lists `NoImplementation`. So it is a change to the specification alone: core 19, 26, 31, 21, the overview, glossary, ADR-BR-003, 008, 046, 052, 057, federation 03, kit 07 and the error catalog. What BEH-BR-307 says of one provider for each key stays. Nothing for TLC here either.

## What to build

1. **State on the way back.** It reverses a clause of BEH-BR-352 and changes ADR-BR-049 and INV-BR-045: a state goes to one run that *goes up*, and each attempt has its own record, so a failed import followed by the way back leaves two. `formal/Handoff.tla` gets the rest of the call. `wayBack` and `fallback` of a registration say nearly the same, and should become one.
2. **State that is no service.** BEH-BR-345 and the cookbook.
3. **Withdraw `Selector`.**

## Built, and what the build added

**1, with CCR-BR-224.** `fallback` and the spike's `wayBack` are one field now, which says whether the call itself brings the definition back or a list does. A run that reports itself broken *after* its import had succeeded still lost the state in the spike; now that counts as a build that failed. The random histories of the handoff tests name a `rollback` too. `formal/Handoff.tla` has the rest of the call, in place of the separate model here.

**2, with CCR-BR-225.** Both open cases are refused when the plugin starts: a `make` without types that returns no steps, or not both, and a service under the name `handoff` beside a handoff. Where the steps are kept is inside the package, and not part of `Plugin` as in the spike.

**3, with CCR-BR-226.** `Selector` and `NoImplementation` are out of the specification. BEH-BR-307 keeps that a contract with several implementations has one provider, a registry, that no other implementation is tried when one fails, and that none restarts a plugin. `packages/core/test/one-of-several.test.ts` shows both ways to choose, and checks these.
