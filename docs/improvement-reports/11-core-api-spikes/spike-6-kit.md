# Spike api-kit: `definePlugin` (R10) and guides that run (R8)

**Verdict: land both.** One signature gives errors that plain `Plugin.define` cannot give, so the kill rule of R10 does not apply. The two starting guides now compile, run and print what they promise, with no hidden code.

Base: 8d5fc28. Commits: d3afd04 (R10), d049fb6 (R8). R8 needs R10.

# R10: `@bridger/kit`

## Question

Can one signature replace the prototype's four overloads, accept what `Plugin.define` accepts, and say in one line what is wrong?

## What was built

`packages/kit/src/definePlugin.ts`, 89 lines with comments; the prototype has 122. It has no `any`, no assertion and no lint exception. The one place that loses types is the implementation signature behind the public overload, where the fields are `unknown`.

```ts
definePlugin({
  id, requires?, optional?, config?, volatile?, meta?, health?, closeTimeout?,  // as Plugin.define; requires defaults to []
  provides?,                                                                    // a key, a record of keys, or absent
  make                                                                          // Effect, or ({ config, current, changes }) => Effect
}): Plugin.Plugin<Requires, Provides, E, C, Raw, Optionals>
```

Exports: `definePlugin`, `PluginSpec`, `MakeContext`.

The message works because `make` has the type `Checked<...>`: what `make` has to be when it fits, and a string literal when it does not. TypeScript then prints that literal. While the type of `make` is not known yet, the same type gives the parameters inside `make` their types.

## Before and after

Both compile.

```ts
// before
const limit = Plugin.define({
  id: "limit", requires: [Db], provides: [Limit],
  config: Schema.Struct({ max: Schema.Number }), volatile: ["max"],
  build: Layer.effect(Limit, Effect.gen(function* () {
    const { current } = yield* Plugin.Config<{ readonly max: number }>()
    yield* Db
    return { get: Effect.map(current, ({ max }) => max) }
  }))
})
// after
const limit = definePlugin({
  id: "limit", requires: [Db], provides: Limit,
  config: Schema.Struct({ max: Schema.Number }), volatile: ["max"],
  make: ({ current }) => Effect.as(Db, { get: Effect.map(current, ({ max }) => max) })
})
```

What goes away: the type of the configuration written twice, the key written twice, and the choice between `Layer.effect`, `effectContext` and `effectDiscard`.

## The errors, as the compiler prints them (TypeScript 5.9.3)

`...` stands for the printed type of `make`; the kit's error is always one line.

| Mistake | `Plugin.define` | `definePlugin` |
|---|---|---|
| missing `requires` | 6 lines; the first is about two `Layer` types, a later one says `Cache` is not assignable to `Db` | `... is not assignable to type '"mail: make uses app/Cache, which requires does not list"'` |
| service lacks a member | 2 lines; the second names the member | `'"mail: make does not return app/Mailer: sent is missing"'` |
| forgotten `provides` | **no error** | `'"mail: make returns a value, but the definition has no provides"'` |
| `volatile` misspelt | `Type '"retrys"' is not assignable to type '"host" \| "retries"'` | the same |
| method parameter without a type | no error, `Layer.effect` infers it | function form: no error. Effect form: `Parameter 'to' implicitly has an 'any' type` |

`errors.test.ts` pins 14 mistakes and one correct case against the real compiler.

## What the sketch got wrong

- **It missed a forgotten `provides`.** An `Effect` of anything is assignable to an `Effect<void>`. The value has to be compared by itself.
- **It took a key for a function.** A key is an Effect and also a class, so `make: Db` was called. `Effect.isEffect` has to be asked first.
- **It refused `health`** and a build that reads `Plugin.Config`.
- **`Omit` on a union of configurations** left only the common fields.
- Its errors were as long as those of core: up to 7 lines.

## Mutations

11 of 11 were caught: key called as a function, unnamed service accepted, value without `provides` accepted, volatile field kept in `config`, union collapsed, missing service given as `undefined`, no typing of parameters, any requirement accepted, `current` frozen, `provides` dropped, `Plugin.Config` not allowed.

# R8: guides that run

## Question

Can the guides be compiled against the packages, without code that the reader does not see?

## The problem, measured

The 11 blocks of the two pages, with their hidden preludes, compiled against `packages/`: 8 fail (one more only has an unused constant). They use `Bridger.Host.plan`, `Contract`, `HookPoint`, `Plugin.lazy`, `Event.make`, `@bridger/kit/testing`, and `awaitIdle` without a call. The promised `KitTypeError<...>` text never appeared anywhere.

## What was built

- `scripts/guides.test.ts` with `guideBlocks.ts` and `compile.ts`. A page is one program: each `ts product` block is a file, and its first line is its name. The test compiles the files, runs them and compares.
- `text output of main.ts` is compared with what the program prints, word for word. `text error without <text>` is compared with the compiler's error when `<text>` is taken out. A `*.test.ts` block runs as a test.
- A plain `ts` block in such a page fails, so nothing is unchecked by accident.
- `bridger-in-5-minutes.md` (4 files) and `plugin-author-guide.md` (5 files) are rewritten. `planned.md` lists the rest: 3 being built, 8 not begun.

Found by running it: a host logs every step at "Info", which the old page did not say. The programs now set the level, in plain sight.

## Mutations

5 of 5 were caught: `awaitIdle` without a call, another output, another error text, a wrong expectation in the guide's test, a block without a file name.

## The old gate

`doc-typecheck.sh` still passes. It does not see `ts product` blocks, and now compiles 4 blocks and 7 recipes instead of 15 and 7. Keep it while the cookbook and the partner guide describe the prototype. Move each page to `ts product` when its feature lands, and delete the script with the prototype.

# Wiring

- `tsconfig.base.json` has `paths` to the sources, and vitest reads them. No check needs a build first, and `lib` keeps the package names.
- `pnpm install --offline` alone could not resolve the new package, as pnpm had no cached metadata. I wrote the 9 lines of the lockfile by hand; `--offline` and `--frozen-lockfile` then accept it.
- `turbo.json`: tasks stay whole-repository. The kit sits on core, so splitting would save little. The guides are now an input of the tests.

# Checks

- `pnpm check`: 6 of 6 tasks pass (typecheck, types, lint, circular, coverage, spec:verify).
- Tests: 1,577 pass, 41 more than the 1,536 of main. Coverage is 99.87 % of lines and 98.12 % of branches; the kit has 100 %.
- Type tests: 43 tests, 207 assertions.
- `verify-spec.sh`, which runs `doc-typecheck.sh`: 0 failing steps.

No existing assertion changed.

# Risks

- **The messages depend on how TypeScript prints a string literal.** An upgrade may break `errors.test.ts`; that is its purpose.
- **The first line begins with the type of `make`**, which can be long. The message is at its end.
- **`config` hides volatile fields in its type only.** The value still has them.
- **The output of the author guide has one line from background work** (`mail is on`). Its place does not depend on time, but a change to the order of work in core can move it.
- If another spike renames `value` in `Plugin.Config`, one line of the kit changes.

# Specs to change

- **BEH-KT-001:** one signature instead of four forms; `make` also for no service (no `run`); no `build` form, `Plugin.define` is that; `make` with a function does type method parameters, against "the forms cannot change this".
- **BEH-KT-003:** the messages are string literals, not `KitTypeError`; the new wording; `use` and `useOptional` not built; `config` without volatile fields. Not built: errors for a key both required and provided (core refuses it at run time) and for an `id` that is no literal (core accepts it, so the kit does).
- **BEH-KT-005:** no message of its own for a union of lists.
- **INV-KT-001, appendix A of the kit, `traceability`:** the source exists now.
- **definitions-of-done.md, kit README, BEH-KT-028:** two checks of the guides, by page.

# Not checked

Other versions of TypeScript; the look of the errors in an editor; the published package (`peerDependencies` say `workspace:^`).
