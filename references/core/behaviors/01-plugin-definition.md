# 01 — Plugin Definition

> **Document Control**
>
> | Property       | Value                                                        |
> | -------------- | ------------------------------------------------------------ |
> | Document ID    | BRIDGER-BEH-01                                               |
> | Revision       | 0.33                                                         |
> | Effective Date | — (pending approval)                                         |
> | Status         | Draft                                                        |
> | Author         | Bridger Engineering                                          |
> | Reviewed by    | — (no independent reviewer yet; see PROC-03 §5)              |
> | Approved by    | — (pending; single maintainer, see PROC-03 §5)               |
> | Classification | Functional Specification                                     |
> | Change History | 0.33 (2026-12-31): BEH-BR-004: `make` and every other function may be made by `Effect.fnUntraced` or `Effect.fn` (CCR-BR-173)<br>0.32 (2026-12-31): BEH-BR-003: `listens` and `emits` of a definition (CCR-BR-172)<br>0.31 (2026-12-31): BEH-BR-001: `fromLayer` takes a function that gets the configuration; BEH-BR-004: a layer that closes under its plugin (CCR-BR-170)<br>0.30 (2026-12-30): BEH-BR-004: work of a method that returns nothing (CCR-BR-169)<br>0.29 (2026-12-30): BEH-BR-004: work that is only sometimes there, a list of it, a `Stream` and a `Promise` (CCR-BR-168)<br>0.28 (2026-12-30): `meta.tags` is gone; BEH-BR-004: a misspelt optional member (CCR-BR-159)<br>0.27 (2026-12-30): BEH-BR-001: `declares` in place of `manifest`; BEH-BR-002: what the compiler says (CCR-BR-157)<br>0.26 (2026-12-30): BEH-BR-001: `fromLayer` leaves out empty lists; BEH-BR-002: work that gives work (CCR-BR-156)<br>0.25 (2026-12-30): BEH-BR-001, 003: `health` left the definition (CCR-BR-155)<br>0.24 (2026-12-30): BEH-BR-003 (l): a field that nobody reads (CCR-BR-149)<br>0.23 (2026-12-30): BEH-BR-004: the messages give the reason (CCR-BR-147)<br>0.22 (2026-12-30): BEH-BR-002: services are for the build to get (CCR-BR-138)<br>0.21 (2026-12-29): BEH-BR-004: a `make` that always fails (CCR-BR-132)<br>0.20 (2026-12-29): BEH-BR-001, 002: two functions make a definition, `Plugin.define` and `Plugin.fromLayer`, which is the earlier `define`; BEH-BR-004: `define` takes a function `make`, as `definePlugin` of the kit did; `fromEffect` is withdrawn (CCR-BR-124)<br>0.19 (2026-12-29): BEH-BR-001 and 002: the volatile fields are part of a definition's type and of `Plugin.Config`; BEH-BR-003: the list of `Bridger.base` obeys the same rules; BEH-BR-006: the key object counts for the base and for interceptions too (CCR-BR-110, CCR-BR-113, CCR-BR-115)<br>Earlier revisions: [CHANGES.md](../CHANGES.md#bridger-beh-01) |

---

This file specifies what a plugin *is* before any host sees it: the
`PluginDefinition` record, the compile-time bond between its declared keys and
its `build` Layer, how a service key is identified and versioned, and what a
dynamically loaded plugin entry may do when it is imported. It converts the
SPEC.md sections "Plugin definition" (except the activation paragraph, which
[05 — Activation](./05-activation.md) converts), its "Key identity and
versioning" paragraph, and "Dynamic code loading". This file owns
BEH-BR-001–008 and uses all eight.

Source: `packages/core/src/Plugin.ts`, with `Plugin.group` (14), and `src/internal/definition.ts` for
the run-time rules of BEH-BR-003. Rule (i) and the fields `manifest` and
`handoff` are not implemented. Tests of `Plugin.define`: `packages/core/test/define.test.ts`,
`packages/core/test/define-errors.test.ts` and `packages/core/test/types/define.tst.ts`.

## BEH-BR-001: A plugin definition is an inert, declarative record

> **See:** [ADR-BR-002](../decisions/002-plugin-build-is-a-layer.md)
> **Satisfies:** [URS-BR-001](../urs.md#urs-br-001-install-plugins-at-runtime-without-ordering-providers)

```ts
// illustrative — not type-checked
type Keys = readonly (Context.Key<any, any> | ContractReference)[]
type ContractReference = Contract | ContractRequirement | ContractProvision   // 26 — Versioned Contracts, BEH-BR-227

type PluginDefinition<Requires extends Keys, Provides extends Keys, E, C = void, Raw = never, Optional extends Keys = readonly [], Volatile extends string = never> = {
  readonly id: string
  readonly requires: Requires                          // const tuple; the type-level source of truth
  readonly provides: Provides
  readonly config?: Schema.Codec<C, Raw>               // 11 — Configuration; Raw: the encoded form, which a caller gives
  readonly volatile?: readonly (Volatile & FieldOf<NoInfer<C>>)[]   // 11 — Configuration; FieldOf: the named top-level fields, none that an index signature covers
  readonly optional?: Optional                         // 15 — Optional and Reactive Dependencies
  readonly meta?: {
    readonly version?: string
    readonly digest?: string
    readonly description?: string
  }                                                    // 11 — Configuration (meta)
  readonly manifest?: PluginManifest                   // 27 — Manifest and Lazy Activation, BEH-BR-242
  readonly handoff?: Handoff<any, any, any>            // 34 — State Handoff, BEH-BR-345
  readonly closeTimeout?: Duration.Input | "forever"   // this plugin's own bound on closing its scope; overrides BridgerOptions.closeTimeout (06, BEH-BR-046)
  readonly build: Layer.Layer<
    IdentifiersOf<Provides>,
    E,
    IdentifiersOf<Requires> | Plugin.Runtime | Plugin.Config<NoInfer<C>, NoInfer<Volatile>>   // `config` alone fixes C, and `volatile` alone fixes Volatile
    | OptionalsOf<Optional>                          // Plugin.Optional<I> for each key of `optional` (15)
  >
}

type IdentifiersOf<K extends Keys> =                       // union of key identifiers
  K[number] extends infer X ? (X extends Context.Key<infer I, any> ? I : never) : never

declare const PluginTypeId: unique symbol
type Plugin<Requires extends Keys, Provides extends Keys, E, C, Raw = never, Optional extends Keys = readonly [], Volatile extends string = never> =
  PluginDefinition<Requires, Provides, E, C, Raw, Optional, Volatile> & { readonly [PluginTypeId]: typeof PluginTypeId }   // phantom brand

// from a Layer; `Plugin.define` writes the Layer itself (BEH-BR-004)
Plugin.fromLayer<const Requires extends Keys, const Provides extends Keys, E, C = void, Raw = never, const Optional extends Keys = readonly [], const Volatile extends string = never>(
  definition: Omit<PluginDefinition<Requires, Provides, E, C, Raw, Optional, Volatile>, "build">,
  layer: (context: MakeContext<C, Volatile>) => PluginDefinition<Requires, Provides, E, C, Raw, Optional, Volatile>["build"]   // `config`, `current`, `changes`, as `make` gets them
): Plugin<Requires, Provides, E, C, Raw, Optional, Volatile>

interface PluginAny {                       // exported as Plugin.Any
  readonly [PluginTypeId]: typeof PluginTypeId
  readonly id: string
  readonly requires: Keys
  readonly provides: Keys
  readonly optional?: Keys
  readonly config?: Schema.Codec<any, unknown>
  readonly volatile?: readonly string[]
  readonly meta?: PluginDefinition<any, any, any, any>["meta"]
  readonly manifest?: PluginManifest
  readonly handoff?: Handoff<any, any, any>
  readonly closeTimeout?: Duration.Input | "forever"
  readonly group?: true                     // made by Plugin.group (14)
  readonly build: Layer.Layer<never, unknown, any>   // Layer is contravariant in ROut: never is the top
}
// What install and replace take: the configuration that the call gives is then of this plugin's Raw. never: it has no schema, so none can be given;
// unknown: only Plugin.Any is known, and the value is checked when it is decoded.
interface PluginConfigured<Raw> extends PluginAny { readonly config?: Schema.Codec<unknown, Raw> }   // exported as Plugin.Configured
```

`install` also accepts a `LazyPluginDefinition`, registered from its manifest
before its code is loaded ([27 — Manifest and Lazy
Activation](./27-manifest-and-lazy-activation.md), BEH-BR-244).

```
REQUIREMENT: A plugin MUST be described by a `PluginDefinition` carrying
             `id`, `requires`, `provides` and `build`. The fields `config`,
             `volatile`, `optional`, `meta`, `closeTimeout`,
             `manifest` and `handoff` are optional and are specified in the behaviour files
             named beside them above.
```

```
REQUIREMENT: `Plugin.define` and `Plugin.fromLayer` are the two ways to make
             a definition. Both MUST infer `requires` and `optional` as
             `const` tuples, and `fromLayer` `provides` too. Neither may
             perform effects, allocate resources, run `build` or `make`, or
             register the definition anywhere.
```

```
REQUIREMENT: A definition MUST be inert data. Holding, passing or comparing a
             definition MUST NOT cause any of its services to be built; only
             a host activation builds it (05 — Activation).
```

```
REQUIREMENT: Core MUST export `Plugin.Any`, to which every value returned by
             `Plugin.define` or `Plugin.fromLayer` is assignable without a cast, whatever its type
             arguments, including a definition that provides nothing. The
             brand MUST be phantom: neither function may add a property for it
             at run time. An object literal not produced by one of them (or
             by a companion helper documented as returning `Plugin`) MUST NOT be assignable to `Plugin.Any`.
```

A definition is a value a loader can produce, a reconcile list can hold and a
test can construct, so it must be safe to create and discard freely. Because
`build` is an Effect `Layer` — a description of construction, not the
construction itself — a definition that is never installed costs nothing and
leaks nothing. Everything an Effect author knows about `Layer.effect`,
`Layer.provide`, `Layer.merge` and scoped acquisition applies to `build`
unchanged; Bridger adds the runtime wiring that `Layer.provide` does
statically.

`Plugin.Runtime` and `Plugin.Config` are `Context.Service`s the host supplies
to `build` as part of its input; their identifiers are fixed in
[02 — Host Construction](./02-host-construction.md).

**Settled here (`Plugin.Any`, CCR-BR-020).** Effect v4 declares
`Layer<in ROut, …>`; `PluginDefinition<any, any, any, any>` gives `build` a
type a provides-nothing layer cannot be assigned to (prototype evidence:
[kit appendix A](../../kit/README.md), §3). `Plugin.Any` uses the
contravariant top `never`, and the phantom brand prevents literals that
bypass `define`'s coverage check from being accepted
([ADR-KT-002](../../kit/decisions/002-plugin-any-is-the-contravariant-top.md)).
Heterogeneous lists — `install`, `replace`, group members, child installs and
`DesiredPlugin.plugin` — accept `Plugin.Any` (03, 14, 18), and every generic
overload — `Host.install`, `Host.replace` and `Plugin.Runtime.mount` — takes
the branded `Plugin<R, P, E, C>`, so that no install surface accepts a literal
that bypassed `define` (CCR-BR-022). This is a compatibility change: an
unbranded `PluginDefinition` literal is refused in every install position,
including group members and the generic overloads that accepted one before
CCR-BR-020. Re-checked in round 2 (CCR-BR-029, host-core prototype finding
G-P15): effect 4.0.0 declares `Layer<in ROut, out E, out RIn>`, and a
compile check confirms that `Layer<never, unknown, any>` accepts the build of
a definition that provides nothing and of one that provides keys. What fails
is `Layer<any, any, any>` (`any` is not assignable to `never`), which this
type does not use. A type that erases `build` altogether, as the prototype
does, also meets the requirement above; the declared type is kept because it
still rejects a `build` that is not a `Layer`.

```
REQUIREMENT: `requires` and `provides` of `Plugin.fromLayer` MAY be left out, and
             are then empty. It MUST give a definition of its own, with both lists,
             and leave what it was given as it is (CCR-BR-156).
```

```
REQUIREMENT: `Plugin.define` and `Plugin.fromLayer` MUST take, as `declares`, what only
             the author knows of the manifest (its `activation`, `contributions`
             and the like) and MUST make the `manifest` of the definition from that and
             from the definition itself. They MUST NOT take a manifest, as the two
             could disagree (CCR-BR-157).
```

```
REQUIREMENT: `Plugin.fromLayer` MUST take the layer from a function that gets what `make` of
             `Plugin.define` gets: the `config`, `current` and `changes` of this activation. That
             function MUST run once for each build, and an error that it throws MUST fail that build
             (CCR-BR-170).
```

## BEH-BR-002: The build Layer is bounded by the declared keys at compile time

> **See:** [ADR-BR-002](../decisions/002-plugin-build-is-a-layer.md)
> **Satisfies:** [URS-BR-003](../urs.md#urs-br-003-catch-undeclared-dependencies-at-compile-time)

```
REQUIREMENT: The type of `Plugin.fromLayer` MUST reject, as a compile error, a
             `build` whose input (`RIn`) exceeds
             `IdentifiersOf<Requires> | Plugin.Runtime |
             Plugin.Config<C, Volatile>`, and `Plugin.Optional<I>` for each
             key of `optional` (15, BEH-BR-130; CCR-BR-080). `C` is the
             decoded type of `config` and `Volatile` the names that
             `volatile` lists: a build that asks for the configuration with
             another type, or with more or fewer volatile fields, MUST NOT
             compile.
```

```
REQUIREMENT: The type of `Plugin.fromLayer` MUST reject, as a compile error, a
             `build` whose output (`ROut`) does not cover every identifier in
             `IdentifiersOf<Provides>`.
```

```
REQUIREMENT: `IdentifiersOf` MUST distribute over the members of the tuple,
             so that an empty tuple yields `never`. A plugin that provides
             nothing MUST type-check with a `build` of `Layer<never, …>`.
```

The non-distributive form `K[number] extends Context.Key<infer I, any> ? I :
never`, which SPEC.md used, yields `unknown` for an empty tuple: `K[number]`
is `never`, the check is not distributed, and `I` is inferred as `unknown`. A
plugin with `provides: []` would then have to build a layer providing
`unknown`. The prototype's compiler found this (prototype finding G10,
`prototypes/host-core`).

```
REQUIREMENT: The context of a plugin MUST be that of its `build`. A method of
             a service runs in the context of its caller, so an author MUST
             get in `build` what a method needs. Documentation MUST say so,
             and that `requires` does not give a service to a method.
```

This is the only type-level guarantee Bridger offers, and it is stated
narrowly so that nobody reads more into it. The constraint follows `RIn` and
`ROut` of the Layer: a plugin that yields a key in `build` without declaring
it fails to compile. A method that itself calls `yield* Mailer` is no `Effect`
without requirements, so it does not fit the type of its service, unless that
type admits the requirement. Then it is for the caller to provide, and a call
through `Host.use` fails with a defect, `Service not found`, whether or not
the plugin lists the key.

**Settled here (CCR-BR-138).** Until then an author had to list such a service in
`requires`. The plugin then started after its provider, and the call failed all
the same.

`Plugin.define` holds `make` to the same bounds, and says what is wrong in one
line (BEH-BR-004).

```
REQUIREMENT: A build, a health check and work for `background` or `start` that
             succeeds with an `Effect` MUST NOT compile, as nobody would run that.
             When a part of `make` has a type that is not known, the message of the
             compiler MUST say so in place of a guess (CCR-BR-156).
```

```
REQUIREMENT: Work for `start` that can fail MUST NOT compile without `onFailure`, and
             the message MUST say so. A plain key MUST NOT compile where a range
             with `sometimes` is required, and the message MUST name the key that
             the range gives. Where only the type of a member differs, the compiler
             MUST show its own comparison (CCR-BR-157).
```

## BEH-BR-003: Runtime key lists are required and must be well-formed

> **Invariant:** [INV-BR-012](../invariants.md#inv-br-012-a-definition-error-registers-nothing)
> **Satisfies:** [URS-BR-001](../urs.md#urs-br-001-install-plugins-at-runtime-without-ordering-providers)

```
REQUIREMENT: `requires` and `provides` MUST be present at runtime as lists of
             Context keys. The host MUST resolve plugins from these lists,
             never from the Layer's types, which do not exist at runtime.
```

```
REQUIREMENT: `install` (and `replace`, and `enable` where it re-checks) MUST
             reject a definition with `InvalidDefinition { id, reason }`
             when any of the following holds:
             (a) `id` is not a non-empty string, or has leading or trailing
                 whitespace;
             (b) an element of `requires`, `provides` or `optional` is not a
                 Context key with a string identifier;
             (c) one `ServiceId` appears twice within `requires`, within
                 `provides`, or within `optional`;
             (d) one `ServiceId` appears in both `requires` and `provides`;
             (e) one `ServiceId` appears in both `requires` and `optional`;
             (f) one `ServiceId` appears in both `provides` and `optional`;
             (g) `volatile` is declared without `config`, or names
                 something that is not a top-level field of the `config`
                 schema (11 — Configuration);
             (h) (withdrawn: a health check is asked for in the build, 10 —
                 Runtime Failure and Health, BEH-BR-092) (CCR-BR-155);
             (i) `handoff` breaks a rule of BEH-BR-345 (34 — State
                 Handoff);
             (j) a contract named in `requires`, `provides` or `optional`
                 is invalid or placed against the rules of 26 — Versioned
                 Contracts (BEH-BR-225, BEH-BR-226, BEH-BR-227);
             (k) `requires`, `provides` or `optional` lists a key that the
                 host itself gives to each activation: `Plugin.Runtime`,
                 `Plugin.Config` or a `Plugin.Optional`;
             (l) the definition, or its `meta`, has a field with a value
                 that is none of the fields of its kind. `reason` MUST name
                 the field and those that exist. Each function that makes a
                 definition MUST pass such a field on, so that the host
                 refuses it (CCR-BR-149).
```

The type erasure is the reason the lists exist at all: the resolver wires
plugins dynamically while the program runs, and it can only read values. The
Layer's types and the lists must agree, which BEH-BR-002 enforces at compile
time for the common case; the runtime checks catch what a type cannot, such as
a definition produced by an untyped loader. `reason` names which rule failed;
it carries identifiers only (see [ADR-BR-008](../decisions/008-error-taxonomy.md)).

The list of keys that `Bridger.base` takes obeys rules (b), (c), (j) and (k)
as well. No operation is there to refuse it, so a list that breaks one is a
defect of `Bridger.make` ([02 — Host Construction](./02-host-construction.md),
BEH-BR-011).

A rejected definition registers nothing — that rule belongs to `install` and
is specified in [03 — Installation](./03-installation.md).

**Settled here.** SPEC.md said `InvalidDefinition` covers "malformed `id`,
`requires` or `provides`, a plugin that requires a key it also provides, or a
key listed in both `requires` and `optional`", without defining "malformed".
This specification defines it as rules (a)–(c) and adds (f): a plugin that
lists a key it provides as optional would resolve against itself, which is the
same self-dependency rule (d) forbids for `requires`. Rule (g) is
the install-time check that [11 — Configuration](./11-configuration.md) settles,
listed here, with (i) and (j), so that the causes can be found from one
place; a definition's `manifest` and a lazy definition's `idle` add the
causes that 27 — Manifest and Lazy Activation states (BEH-BR-241,
BEH-BR-242, BEH-BR-244, BEH-BR-252). Rule (k)
(CCR-BR-082) is there because no plugin can provide such a key: with
`requires: [Plugin.Optional(Db)]`, where `optional: [Db]` was meant, the
plugin would be `waiting` for good, and nothing would say why. Rule (l) is
there because TypeScript looks for unknown fields only in an object that is
written in place: `require` for `requires`, or `closetimeout` for `closeTimeout`, in a
definition that a variable holds was passed over in silence (CCR-BR-149). The rules are
deliberately strict; relaxing one later is compatible, tightening one after
release would not be.

```
REQUIREMENT: A definition MAY have `listens` and `emits`: the keys of the events that it listens to, and
             that it dispatches. One that holds anything else, or one identifier twice, MUST be refused
             with `InvalidDefinition`. A manifest beside it MUST name the same events (CCR-BR-172).
```

## BEH-BR-004: Plugin.define writes the Layer of a plugin from a function

> **See:** [ADR-BR-002](../decisions/002-plugin-build-is-a-layer.md)
> **Satisfies:** [URS-BR-003](../urs.md#urs-br-003-catch-undeclared-dependencies-at-compile-time), [URS-BR-047](../urs.md)

```ts
// packages/core/src/Plugin.ts, shortened
Plugin.define(definition: {
  readonly id: string                                     // a literal, where the messages of the compiler are to name it
  readonly requires?: readonly Key[]                      // default []
  readonly provides?: { readonly [name: string]: Key }    // each service under a name of your choice; default none
  // every other field of a definition but `build` (BEH-BR-001)
}, make: (context: MakeContext) => Effect<{ readonly [name]: the service } | void, E, R>): Plugin<...>

interface MakeContext<C, V> {
  readonly config: Omit<C, V>                             // `Plugin.Config.value`: without the volatile fields V
  readonly current: Effect.Effect<C>                      // the latest configuration, all of it
  readonly changes: Stream.Stream<C>                      // the current value first, latest-wins
}
```

```
REQUIREMENT: `Plugin.define(definition, make)` MUST return what
             `Plugin.fromLayer` returns for the same fields: `requires` `[]`
             when it is omitted, `provides` the list of the keys of the
             record in its order, every other field unchanged and absent when
             the definition omits it, and a `build` that runs `make` once per
             activation and yields each service that it returns under its
             key. A plugin made this way MUST be activated, published and
             stopped by the same rules as any other `build`.
```

```
REQUIREMENT: `make` MUST be a function. It MUST receive `config`, `current`
             and `changes` of the `Plugin.Config` read inside the build.
             `config` MUST lack the fields that `volatile` lists, in the type
             and at run time, as `value` does (11, BEH-BR-102).
```

```
REQUIREMENT: `make` MUST be able to use the services of `requires`,
             `Plugin.Optional` of a key of `optional`, `Plugin.Runtime`,
             `Plugin.Config` with the decoded type and the volatile fields of
             the definition, and `Scope.Scope`, and nothing else. This MUST
             hold as well where the call stands inside another call or a
             list, whose expected type MUST NOT fill in what the definition
             leaves out.
```

```
REQUIREMENT: When `make` does not fit the definition, the compiler MUST
             report at the call of `Plugin.define` one line of the form
             "Argument of type … is not assignable to parameter of type
             '<message>'", where the message is a string literal type that
             begins with the literal plugin id and says what is wrong:
             - "<id>: make uses <service id>, which requires does not list";
             - "<id>: make uses <service id>, which is optional: get it with
               Plugin.Optional", when `optional` lists it;
             - "<id>: make uses Plugin.Optional(<service id>), which optional
               does not list";
             - "<id>: make uses a Plugin.Config of another type than config
               decodes to, or with other fields than volatile lists";
             - "<id>: make does not return <service id> as <name>", followed
               by ": <member> " and what is wrong when the service is there
               but does not fit (CCR-BR-147):
               "is missing", only for a member that is not optional;
               "takes other parameters";
               "uses <service id>, which a method does not have: get it in
               make";
               "can fail with <error tag>, which <service id> does not
               declare";
               and when none of these applies "returns another type",
               "succeeds with another type" or "has another type";
             - "<id>: make returns <name>, which provides does not name";
             - "<id>: make returns a value, but the definition has no
               provides";
             - "<id>: make is not a function that returns an Effect".
             Two mistakes of one kind, and two reasons for one member, give
             the union of the messages.
```

```
REQUIREMENT: A `make` whose Effect can never succeed MUST be accepted
             whatever `provides` names, as it returns nothing that could be
             wrong. What it uses MUST be checked as for any other
             (CCR-BR-132).
```

```
REQUIREMENT: A service that is missing from what `make` returns at run time
             all the same MUST be left out of the build, so that the host
             reports the activation with the failure code "NotProvided"
             (05, BEH-BR-035).
```

A plugin with one service names it as one with several does. A plugin that
provides nothing omits `provides`, and its `make` returns nothing: it registers
listeners, contributions, background work or children. When `provides` names a
contract (26), `make` returns the service shape of that contract.

```
REQUIREMENT: `make` MAY be what `Effect.fnUntraced` or `Effect.fn` gives for a
             generator. The compiler MUST then infer the types of `config`,
             `current` and `changes`, and of the parameters of the methods
             that `make` returns, also of one that such a call makes, as it
             does for an arrow. None of them MUST be `any`, and the messages
             above MUST be the same. The same holds for a listener (16), for
             what `use`, `useAll`, `open` and `whenAvailable` run, for a
             method that extends or implements one, and for one in what
             `wrap` returns, if `wrap` takes the service (CCR-BR-173).
```

**Settled here (CCR-BR-173).** `Effect.fnUntraced(function* …)` is how Effect writes a function that returns an
Effect, and Effect's own guide says to prefer it. Here it compiled before, but `config` could be `any` without a word: the
compiler looks into such a call before it has inferred `define`. **Rejected:** a plain `function*` as `make`, which would be a
second spelling that the tools of Effect do not know. **Known limits:** a parameter has to be given its type when `Effect.fn` or `Effect.fnUntraced`
gets more than the generator, when `wrap` does not take the service, and in a method that `Effect.fn` makes in `make`
when a generic call other than that of `config` stands in the definition itself, such as `Contract.at(…)` or
`range(…, { sometimes })`: give that a name first. The fix rests on how TypeScript 5.9 and 7.1 infer, which no document promises;
`packages/core/test/types/effect-fn.tst.ts` tells when that changes.

**Settled here (CCR-BR-124).** `make` is the second argument and not a field:
only then does the compiler know what `provides` is while it reads `make`, so the
parameters of the methods that `make` returns need no type annotation. It is always
a function, also where it reads no configuration, so that nothing is built twice from
one Effect value.

**Settled here (CCR-BR-124).** `provides` has two forms because it does two jobs.
For `define` it says under which name `make` returns each service, and the names
make the errors readable. A `Layer` yields its services by their keys, so a name
in `Plugin.fromLayer` would be read by nobody and checked by nothing; there it is
a list, as `requires` is. The definition that results has a list in both cases.

**Settled here.** `config` alone fixes `C`, and `volatile` alone the volatile
names, for both functions: a build that reads a configuration that the definition
does not declare is a compile error. A `volatile` name that is not a top-level field
of `config` has the compiler's own message, which lists the fields there are. A key
that is both required and provided, and an id that core refuses, are found at
`install` (BEH-BR-003): the types do not check them.

A `requires` or `provides` that depends on a run-time value, such as
`cond ? [Feature] : []`, is not supported by the type check: write one definition for
each shape, and choose where you install.

`Plugin.fromEffect` is withdrawn (CCR-BR-124): it was another name for
`Layer.effectContext`, and an author who prefers an Effect to a Layer now uses
`Plugin.define`.

```
REQUIREMENT: When what `make` returns for a service has a member that the service
             does not, and lacks an optional one of it, it MUST NOT compile, and the
             message MUST name both. The same MUST hold for an `Effect` that nobody runs
             in a group of members, one level deep (CCR-BR-159).
```

```
REQUIREMENT: The type of a service method that `make` returns, of `wrap` in an interception, of an
             extension, an implementation and a listener, and of the work given to `background`,
             `start` and `whenAvailable` MUST refuse a success that is, may be, or lists one level
             deep, an `Effect`, a `Stream` or a `Promise`, where the declared type has none. An
             `Exit`, an error and `any` MUST pass (CCR-BR-168).
```

Until then only a success that was always an `Effect` was refused. A wrapper with
`ok ? send(to) : undefined` told its caller that a mail was sent, and a `Promise` that failed ended the process,
whatever `onFailure` said.

```
REQUIREMENT: The same types MUST refuse an `Effect`, a `Stream` or a `Promise` from a method whose
             declared type returns nothing, also one level deep in a group of members: TypeScript lets
             a function that returns anything pass for one that returns `void` (CCR-BR-169).
```

A `make` that gives a scoped layer to one effect, as with `yield* Pool.pipe(Effect.provide(PoolLive))`, releases the layer as
soon as that effect has ended. The plugin then runs with a pool that is closed, and no type can tell. The documentation of
`Plugin.define` names it, with the form that holds: `Context.get(yield* Layer.build(PoolLive), Pool)` (CCR-BR-170).

## BEH-BR-005: A plugin's identity is its ID within a realm

> **See:** [ADR-BR-006](../decisions/006-one-instance-per-id-per-realm.md)
> **Satisfies:** [URS-BR-011](../urs.md#urs-br-011-run-the-same-plugin-once-per-tenant-or-database)

```
REQUIREMENT: A plugin ID MUST be stable within one host and realm. The pair
             (realm, `id`) MUST be the plugin's instance identity; `install`
             MUST NOT accept a separate instance key.
```

```
REQUIREMENT: A second installation of an ID already known in the same realm
             MUST fail with `DuplicatePlugin` (03 — Installation). The same
             definition MAY be installed into two different realms
             (17 — Realms and Interception).
```

With one provider per key per realm
([ADR-BR-003](../decisions/003-one-provider-per-key-per-realm.md)), a second
instance in the same resolution scope could not publish its services anyway.
Making the ID-within-realm the identity lets every operation, snapshot entry,
report, audit record and the errors that name a plugin other than the call's
own target name it unambiguously with two strings: the record `{ id, realm }`
(or `id` and `realm` side by side) in a structured field, and the canonical
key `JSON.stringify([realm, id])` only where one string is required, as in a
stored key ([17 — Realms and Interception](./17-realms-and-interception.md),
BEH-BR-147; CCR-BR-037).

## BEH-BR-006: Service keys are matched by ServiceId

> **Invariant:** [INV-BR-015](../invariants.md#inv-br-015-key-identity-is-checked-by-identifier-and-by-object)
> **See:** [ADR-BR-011](../decisions/011-serviceid-is-key-identity.md)

```ts
// illustrative — not type-checked
type ServiceId = string // the key's identifier: `key.key` of a Context.Service
```

```
REQUIREMENT: The host MUST match a required key to a provider by its
             `ServiceId`, the key's own string identifier (`key.key`). For
             a contract key the `ServiceId` ends in `@<major>`
             (26 — Versioned Contracts, BEH-BR-225).
```

```
REQUIREMENT: When a required key and the active provider's key share a
             `ServiceId` but are different key objects, the host MUST NOT
             assume their shapes agree; the activation MUST fail with
             `KeyMismatch` as specified in 05 — Activation — except between
             two contract references, which are compared by version and
             method names instead (26 — Versioned Contracts, BEH-BR-229).
             The provider's key is the one its definition lists or, for a
             base service, the one `Bridger.base` lists: both MUST be held
             to the same rule.
```

```
REQUIREMENT: The rule MUST hold wherever the host hands a service out: to a
             build, to `use`, `useAll` and `lease`, to an optional service
             (15) and to an interception, whose `wrap` is given the service
             too (17, BEH-BR-151).
```

```
REQUIREMENT: Snapshots, events, errors, inspection results and audit
             records MUST identify services by `ServiceId`, never by key
             object.
```

Matching by identifier is what lets keys work across separately bundled
plugins, where the same package can be loaded twice and produce two key
objects. Matching by identifier alone, though, would silently wire a consumer
to a service of whatever shape the other copy of the package defines. The
second check — same identifier, different object, fail — turns that silent
mismatch into a visible activation failure. Both checks together are the
invariant.

## BEH-BR-007: A changed service shape needs a new ServiceId

> **See:** [ADR-BR-011](../decisions/011-serviceid-is-key-identity.md), [ADR-BR-040](../decisions/040-versioned-contracts-in-core.md)
> **Risk:** [RSK-BR-010](../gxp/03-risk-assessment.md#rsk-br-010), [RSK-BR-025](../gxp/03-risk-assessment.md#rsk-br-025)

```
REQUIREMENT: Documentation MUST state that the core cannot detect a changed
             service shape under an unchanged `ServiceId`.
```

```
REQUIREMENT: An author who makes a breaking change to a service SHOULD give
             it a new identifier carrying the major version (for example
             `example/Audit@2`). For a contract, the major in the
             identifier is a rule, not a convention (26 — Versioned
             Contracts, BEH-BR-225).
```

```
REQUIREMENT: The core MUST NOT perform API-version checks on plain service
             keys. For contract keys, the core matches declared versions
             against declared ranges and compares method names
             (26 — Versioned Contracts, BEH-BR-228); it MUST NOT compare
             schemas or verify that an implementation follows its declared
             version.
```

The `KeyMismatch` check catches two *objects* with one identifier; it cannot
catch one identifier whose meaning changed between releases when only one copy
is loaded. Nothing at runtime carries the shape. The residual risk is
recorded as RSK-BR-010, and the mitigation is a naming convention plus the
manifest-level checks a distribution layer may add: core compares declared
contract versions and manifests
([26 — Versioned Contracts](./26-versioned-contracts.md),
[27 — Manifest and Lazy Activation](./27-manifest-and-lazy-activation.md)),
and signing, registries and loading are the loader companion's
([references/loader/](../../loader/README.md)). For plain keys the core
claims nothing beyond identifier and object identity.

## BEH-BR-008: A plugin entry has no import-time side effects

> **See:** [ADR-BR-027](../decisions/027-core-exclusions.md)
> **Satisfies:** [URS-BR-020](../urs.md#urs-br-020-load-plugin-definitions-dynamically-while-running)
> **Risk:** [RSK-BR-017](../gxp/03-risk-assessment.md#rsk-br-017)

```ts
// illustrative — not type-checked
const { plugin } = await import(pluginEntryUrl)
await Effect.runPromise(host.install(plugin))
```

```
REQUIREMENT: A host that is not closed MUST accept a `PluginDefinition` at
             any time, including one produced by a dynamic `import()` while
             the host is running.
```

```
REQUIREMENT: The core MUST NOT fetch, verify or sandbox plugin packages,
             and MUST NOT read or modify any module cache. These belong to
             an optional loader companion, `@bridger/loader`.
```

```
REQUIREMENT: A plugin entry module MUST have no import-time side effects;
             its runtime work MUST be performed in the scoped `build`. This
             is an author obligation that the core cannot enforce, and
             documentation MUST say so.
```

```
REQUIREMENT: Documentation MUST NOT claim that `remove` or `replace`
             reclaims imported code from the JavaScript runtime. They
             deactivate behaviour and release tracked resources only.
```

Work done at import time happens before any host exists to scope it: it runs
once per import, is never finalised, and survives every `remove`. Keeping all
runtime work in `build` is what makes a definition removable at all.

A lazy definition's code is obtained by the `load` Effect its creator
supplies ([27 — Manifest and Lazy
Activation](./27-manifest-and-lazy-activation.md), BEH-BR-246); the core runs
it and does not know where it gets its code. The loader companion
([references/loader/](../../loader/README.md)) is specified to fetch and
verify packages before evaluation.

The core performs no integrity check on loaded code. `meta.digest` is opaque
to it except where [11 — Configuration](./11-configuration.md), BEH-BR-104,
names an exception — `reconcile`'s comparison, a plan and its `expect`, the
manifest and lazy-load checks, and the `RefusalList` subject — each of which
compares the label as given; the core neither computes nor verifies it. Verifying what was loaded — signature, digest, provenance —
is the loader companion's and the consumer's responsibility (RSK-BR-017), and
nothing in this specification should be read as Bridger performing it.

---

_Previous: [Invariants](../invariants.md)_ · _Next: [02 — Host Construction](./02-host-construction.md)_
