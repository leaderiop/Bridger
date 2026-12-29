# Spike: serial answers, observers and realms on the event bus

**Verdict**

| Item | Verdict | Why |
|---|---|---|
| R2, `serial` | **Land**, in another shape than the sketch | The sketch closes the hole, but refuses every usual way to write a listener that says nothing |
| R15a, `observe` | **Land** | An observer cannot change an outcome any more, and `role` is gone |
| R15b, `Decision` | **Drop**: a recipe | 17 lines outside core, on `Event.parallel` as it is |
| REALM | **Land a part**: the payload states the realm. Drop `{ scope: "realm" }` | The bus cannot find the realm reliably: measured below |

Base: 8d5fc28. Commits, in order: cc18e7b (R2), bd9e583 (R15a), 0126263 (the recipe, a test only), 40dc7d5 (REALM).

They are stacked. No behaviour of one needs another, but `git merge-tree` shows text conflicts in `EventBus.ts`, `index.ts` and `bus.test.ts` when R15a or REALM is taken without those before it. The recipe applies alone.

## R2: an answer says that it is one

**Question.** Can a listener that only watches be kept from answering by accident?

**What was built.** A listener of `serial` answers with `Option.some(x)`. Nothing, `Option.none()` or anything else passes the question on.

```ts
type Answered<Answer> = Option.Option<Answer> | void
Event.serial<Payload, Answer = never, E = never>(id): EventKey<[payload: Payload], Answered<Answer>, E, "serial">
events.serial(key, payload): Effect<Option<Answer>, E>
```

Before, from the reproduction: compiles, and the refusal never runs.

```ts
const Rule = Event.serial<string, void, string>("t/rule")
events.on(Rule, (x) => Effect.sync(() => seen.push(x)))   // answers 1
events.on(Rule, () => Effect.fail("refused"))             // never asked
```

After:

```ts
const Rule = Event.serial<string, "ask-a-manager", "refused">("shop/rule")
yield* events.on(Rule, (x) => Effect.sync(() => { seen.push(x) }))     // without the braces: a compile error
yield* events.on(Rule, (x) => x === "" ? Effect.fail("refused" as const) : Effect.void)
yield* events.on(Rule, (x) => Effect.sync(() => mustAsk(x) ? Option.some("ask-a-manager" as const) : Option.none()))
```

**What the sketch got wrong.** Each shape was given to the compiler:

| A listener with nothing to say writes | `void` (today) | `undefined` (sketch) | `void \| undefined` | `Option \| void` (built) |
|---|---|---|---|---|
| `Effect.sync(() => seen.push(x))` | compiles, **answers** | refused | refused | refused |
| `Effect.sync(() => { seen.push(x) })` | ok | **refused** | ok | ok |
| `Effect.gen` without `return` | ok | **refused** | ok | ok |
| `Effect.void`, or a service that returns `Effect<void>` | ok | **refused** | ok, **may answer** | ok, cannot answer |

- Under the sketch only `Effect.as(…, undefined)` is left. That is the awkwardness its kill rule names.
- `void | undefined` is a type-only fix with a hole: `const note = (x): Effect<void> => Effect.sync(() => seen.push(x))` is legal TypeScript and returns a number at run time. The new test uses exactly that.
- `Answer` has a default, `never`: an event of rules that only pass or fail. `Event.serial("a/b")` without a payload infers as before.

**Cost.** Each listener that answers writes `Option.some`. `undefined` can now be an answer.

## R15a: `observe` is told, `around` decides

```ts
events.observe(event, (payload, exit: Exit<Result, E>) => Effect<unknown, unknown>, options?: ListenerOptions)
events.around(event, (payload, next) => Effect<Result, E>, options?: OrderOptions)   // no role
```

`AroundOptions` is no longer exported.

```ts
// before: turns a refusal into a success, though it "observes"
events.around(Posting, (next) => Effect.catch(next, () => Effect.succeed("posted anyway")), { role: "observe", priority: -1 })
// after
yield* events.observe(Posting, ({ id }, exit) => audit(id, Exit.isSuccess(exit) ? "posted" : "not posted"))
```

**Decisions**

- **The final outcome, not that at its place.** An observer inside a decider would report "posted" for what the decider then refuses. The order among observers only says who starts first.
- **Nobody waits for it.** An awaited observer that hangs holds up the dispatch, so it does change something. It therefore runs as a listener of `emit` does, through the same function: in a fiber of the host, with `maxInFlight` and `serialised`, dropped and reported under overload.
- **An interruption is an outcome.** The observer gets the interrupted exit, and the interruption does not wait for it.
- It may fail with anything, as under `emit`. The failure is reported as `listener-failed`.
- The repair "observer skipped next" is gone: there is nothing to repair.

**What the sketch got wrong.** `Effect<void>` as the listener's result would be stricter than `emit` for no reason. And one thing beside it: a listener that took the payload but not `next` did not compile, for a reason in the types only. It does now, for both.

**What is lost**

- An `around` that forgets `next` skips the work silently, most easily when the result is `void`. The old role caught that for observers.
- Whoever wraps an operation to time it, or maps the result, uses `around` and can change the outcome.
- An observer may be dropped, and is interrupted when the host closes. A record that must exist is written in `around`, before the dispatch returns.

## R15b: a decision is a recipe

`packages/core/test/decision.test.ts` has it, with a test: 17 lines with only exported names. The asker gets `{ allowed, refusals: [{ plugin, code }] }`. All rules are asked at once; one that fails refuses with "failed", one that is late with "timeout". One that is removed while it decides makes the ask die, so nothing is allowed by accident.

**What it gives up against ADR-BR-046**

- The plugin states its own name. Nothing checks it: `Plugin.Runtime` does not tell a plugin its id.
- Nobody can say who may refuse: whoever has the key can listen to it. The codes are plain strings here.
- The limit is per rule, not for the whole. With more rules than `concurrency` (64) they take turns, and one that cannot be interrupted holds up the ask.
- No breaker, no decision record, no enrich or advise phases.

An application that needs one of these needs the hook points of behaviour 31, not a small `Decision` in between.

## REALM: the payload says which realm

**Question.** Can the bus tell which realm a dispatch is for? Two sources were measured: the plugin whose code the fiber runs, and the realm that the bus object was handed to.

| The dispatch comes from | Meant for | The fiber says | The bus object says |
|---|---|---|---|
| application, `host.use(Events)` | default | nobody | default |
| application, `acme.use(Events)` | acme | **nobody** | acme |
| `acme.use(Pay)`, Pay provided in acme | acme | **nobody** | acme |
| `acme.use(Shared)`, Shared provided in default | acme | **nobody** | **default** |
| a plugin of acme calls Shared | acme | acme | **default** |
| the same, done later by a queue of Shared | acme | **default** | **default** |
| background of a plugin of globex | globex | globex | globex |
| a listener of globex, in a dispatch from acme | acme or globex: only the author knows | globex | globex |

Three wrong answers for each at least, and both are wrong for the queue. The wrong answer is silent: the rule of acme is not asked, and the payment passes. A realm carried by `use` through the fiber would repair rows 2 to 4, and still lose the queue. So the kill rule applies to `{ scope: "realm" }`.

**What was built** instead: the key reads the realm from the payload, so no dispatch can forget it.

```ts
interface EventOptions<Payload> { readonly realm?: (payload: Payload) => string }   // for all four constructors

// before: a rule installed in acme refuses payments of globex, or every rule filters for itself
const Pay = Event.parallel<{ readonly tenant: string; readonly amount: number }, void, string>("shop/pay")
// after
const Pay = Event.parallel<{ readonly tenant: string; readonly amount: number }, void, string>("shop/pay", { realm: ({ tenant }) => tenant })
yield* events.parallel(Pay, { tenant: "acme", amount: 7 })
```

- **Who hears:** the plugins of that realm, those of the "default" realm, and listeners of the application. The default realm serves all, as its services do. A dispatch for "default" is heard by no other realm.
- **All cases above, and nested ones,** have one answer, because nothing is worked out.
- **Both kinds of listener:** `on`, `around` and `observe` are filtered alike.
- **A realm that is not defined is a defect,** not a dispatch that nobody hears.
- **Two keys of one id, of which only one states a realm,** are refused, as two modes are.
- **Applications without tenants** see no change: without `realm` an event is for everybody, and there is one bus. This is no security boundary.

A plugin that is installed once per tenant does not know its realm either; it needs it in its configuration.

## Measured

| Commit | Source + / − | Test + / − |
|---|---|---|
| R2 | 15 / 8 | 43 / 15 |
| R15a | 38 / 36 | 82 / 40 |
| Recipe | 0 / 0 | 51 / 0 |
| REALM | 49 / 24 | 65 / 0 |

Last run, on all commits: `vitest run --maxWorkers=2` 1,544 tests pass (1,536 before); `typecheck`, `types` (223 assertions), `lint`, `circular`, `spec:verify` and `verify-events.sh` pass. The race test in `removal.test.ts`, which now has observers, also passes with 600 other seeds.

Each new test failed on the code before its commit: R2 with an answer of 1, observers with "posted anyway", realms with a refusal for globex.

### Assertions that changed, because the decision did

- `bus.test.ts`, 142 "serial stops at…": listeners answer with `Option`; the expected results are the same.
- `bus.test.ts`, 138: "`around` needs a role" is gone; a wrong mode with `observe` is new.
- `bus.test.ts`, 143 "waterfall runs its listeners…": the part about a skipped `next` is gone.
- `bus.test.ts`, 144: also asserts the context of an observer.
- `bus.tst.ts`: the type of `Event.serial<string>`; `around` without a role is now allowed, and `() => Effect.succeed(1)` with it.
- Elsewhere only setup changed: `Option.some` in listeners, and no `role`.

### Mutations

| Broken rule | Failing tests |
|---|---|
| R2: any value but `undefined` answers | 2 |
| R2: `Option.none()` answers | 1 |
| R2: the type lets a number through | 1 type assertion |
| R15a: the dispatch gives the exit as its result | 5 |
| R15a: the dispatcher waits for observers | 4 |
| R15a: a failure of an observer reaches the dispatcher | 4 |
| R15a: an observer counts as awaited | 2 |
| R15a: `observe` accepts the modes of `on` | 6 |
| R15a: an observer cannot be interrupted | 1 |
| REALM: the default realm hears only itself | 1 |
| REALM: the realm itself does not hear | 2 |
| REALM: the application hears nothing | 1 |
| REALM: an event without a realm is not for all | 2 |
| REALM: an undefined realm passes | 1 |
| REALM: two keys may disagree | 1 |

## Risks

- **REALM:** a tenant without a realm of its own makes the dispatch die. The function of the key must then name "default", and a key's module may not know that. Late work for a realm that has gone (behaviour 33) would die too.
- **REALM:** a wrong `tenant` in the payload asks the wrong rules. That is the caller's error, but no longer hidden in the bus.
- **R2:** a service that says `Effect<void>` and returns an `Option.some` at run time would still answer.
- **R15a:** an observer keeps the dispatcher's `HeldPlugins`, as `emit` does, though it may outlive the lease. It can then be refused with `WouldDeadlock` for nothing.

## Specs to change

- **Behaviour 16:** 137 (interface), 138 (`Answer`, `realm`, two keys), 139 (`observe`), 140 note 2 (who hears), 141 (reports and bounds hold for observers; "a skipped `next`" goes), 142 (what an answer is, note 2), 143 (roles go, `observe`), 144 (context of observers), and the table "Which mechanism".
- **Other behaviours:** 17 (realms and events), 27 (`OnEvent` must follow `realm`; `observe` beside `around`), 28 (264: registration by `observe`), 21 (injected listener faults), 31 (308 compares with `decide`), 33.
- **INV-BR-020:** "changes resolution only" gets this one exception, asked for by the key.
- **ADR-BR-020:** modes, observers and realm. **ADR-BR-019:** the same exception. **ADR-BR-046:** stands; its context could point to the recipe.
- `docs/SPEC.md` lines 790 and 916, the Cordis comparison, `spec-md-migration-map.md`, and `verify-events.sh`, which does not know `.observe(`.

## Not checked

- Coverage thresholds, and time or memory of a dispatch.
- The "before" examples come from the reproductions, which ran on the base; only the "after" ones were compiled here.
- `observe` for `parallel` and `serial`: not built, nobody asked.
