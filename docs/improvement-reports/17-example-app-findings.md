# 17 What the example app found

[`examples/order-desk`](../../examples/order-desk/README.md), 2 January 2027, against `packages/core` at b1996958. The app uses the built package through its exports and never its source. Nothing in the core was changed for it.

**In short:** the core did all that the app needed, and no bug was found. One trap should be closed before companion packages depend on the API (1), and two small gaps in the package cost little to fill (2, 3).

## Recommendations

Findings 1 to 3 are fixed since: [report 18](18-realm-of-a-call/README.md), CCR-BR-223.

| | Finding | Recommendation |
|---|---|---|
| 1 | A shared plugin that calls a service of a shop silently gets the rules of no shop | **Fix** |
| 2 | A plugin that requires an extension point from another file cannot be exported with declarations | **Fix** |
| 3 | `Actor` has no schema | **Fix** |
| 4 | A failed upgrade loses the state, also when the old version comes back | **Decided again**, and built with CCR-BR-224 ([report 19](./19-state-on-the-way-back/README.md)) |
| 5 | What is handed on has to be a service that others can see | **Improved** with CCR-BR-225 |
| 6 | `Selector` was not needed | **Withdrawn** with CCR-BR-226 |
| 7 | `Realm.family` cannot bring a changed list to a member that runs | Leave, and say so in the guide |
| 8 | Each application writes its own way from a stored list to `DesiredPlugin` | Leave until a second application has written it |
| 9 | A stored plan does not outlive a restart of the host | Say so in the guide |
| 10 | A veto of a plugin that is turned off still counts | Say so in the cookbook |
| 11 | When the host closes, a shared front does not stop before the shops | Say so in the guide |
| 12 | Small things | see below |

## 1. The realm of a call is that of the caller

`desk/web` serves both shops, so it is in the "default" realm. It calls `orders.place` of the south through `realm.useAll`. Inside that method, `Proposals.decide` and the `Broker` were asked for "default": the rule of the shop was passed over, and the wrong carrier came. **Nothing failed and nothing was logged.** The first version of the app had this bug, and only a test showed it.

The same call, by who makes it:

| Who calls `acme.use(Where, …)` | `CurrentRealm` in the method |
|---|---|
| the application | `acme` |
| a plugin of "default" | `default` |

This is as specified (core 17, `CurrentRealm`): a method runs for the plugin that calls it. But the plugin has named the realm in the call, as the application has, and gets another answer.

**What the app does:** `asSelf` around `place`. The author of each service has to know that, and a service that forgets it works in every test that the application makes.

**Recommendation:** `use`, `useAll` and `lease` of a `RealmHandle` set the realm for a plugin too, as they do for the application. `CurrentPlugin` stays the plugin that calls. This needs a change record, as `CurrentRealm` is specified otherwise.

## 2. TS2742

```
error TS2742: The inferred type of 'minimum' cannot be named without a reference to '…/@bridger/core/lib/ContributionRegistry.js'
```

It comes with `declaration: true`, for an exported plugin whose `requires` has a point that is defined in another file. That is how any package of plugins is made. The package exports its modules only as namespaces (`export * as ContributionRegistry`), and the compiler finds no path to the type.

**What the app does:** it turns declarations off, which a package cannot do. There, a file that imports `ContributionRegistry` and uses a type of it compiles.

**Recommendation:** a path for each public module in `exports`, such as `@bridger/core/ContributionRegistry`, as `effect` has them. Tried on a copy of the package: with that one path the error is gone.

## 3. A schema for `Actor`

`ReconcilePlan` and `AuditRecord` are schemas, so that an application can store them. Whoever approves a plan has to be stored with it, and `Actor` is a type with two functions.

**What the app does:** `AuditRecord.fields.actor`.

**Recommendation:** make `Actor` a schema that also has `system`, `unattributed`, `narrow` and `isWithin`, as `PrincipalRef` already is one with more on it.

## 4. A failed upgrade loses the state

2.0.0 of the basket takes over the open baskets of 1.0.0 while customers fill them: 300 requests during the change, none failed and no item was lost. But when the new version does not start, the old one comes back empty. The host has the state at that moment, in the form that the old version has written, and drops it. That is as specified (core 34, BEH-BR-352).

For the operator, "undo" then says that everything is as it was, and every customer has lost their basket.

**Recommendation:** decide this again. To give the old version the export that it has made itself needs no conversion. Against it: the state lives in memory until the call ends, and what the new version has done to others meanwhile is not in it. Until then, rehearse: that finds a version that does not start without touching a shop.

## 5. The state has to be a service

`export` and `import` reach only what the plugin `provides`. So the basket provides a second service, `BasketState`, that nobody should use, and each shop has to list it in `isolate`, for each form of the state. A shop that forgets it is refused, which is good.

**Recommendation:** let `make` return the state beside the services, for the handoff alone.

## 6. `Selector` or `Broker`

The app has two carriers. Which one a parcel goes to depends on the shop and the destination, and another one takes over when the wanted one is gone. All of that is the `select` of a `Broker`, in two lines, and `orders` knows of one `Carrier`.

A `Selector` is for a caller that holds the registry, says for which site it asks, and wants the candidates. Nothing in the app does. A caller that chooses by something else can make it an argument of the method; for a registry without a contract there is `registry.use(id, …)`.

**Recommendation:** withdraw `Selector` and `NoImplementation` from core 31, BEH-BR-307. What the requirement says of one provider for each key stays. This is one application with one such service, so it is a reason and no proof.

One thing could be better in `select`: `args` is a list of `unknown`, though the contract has the types. The app decodes the parcel a second time.

## 7. Families and changed lists

`Realm.family` asks for the plugins of a key when it makes the realm, and not again before the realm is gone. An approved change could not reach a shop that is open. The app uses `realms.open` and `reconcile` in its place, which fits: the shops are few, and known. A family is for realms that come and go. The guide should say where the line is.

## 8. A list as data

`src/catalog.ts` turns id, version and configuration into what the host takes: about 20 lines, of which 6 are logic. Each application that keeps its lists will write that. It is little, and where the code comes from differs: here an array, elsewhere a loader.

## 9. Plans and restarts

A plan has the id of the host, which is another one in each run. So each approved change that waits while the process restarts is stale after it. That is safe, and surprising: an approval of Friday does not survive the deployment of Monday. **Built** with CCR-BR-228: `plan` with `from`, and `mismatchesAcrossRuns` ([report 21](./21-plans-across-a-restart/README.md)).

## 10. Turned off is not gone

After `disable` of `desk/minimum` every order is refused, as its manifest declares a veto (ADR-BR-050). For a `check` event it is the other way round: a rule that an operator has turned off no longer counts. Both are specified. The cookbook names the veto only for a plugin that runs and has not added its entry.

## 11. The close

The web server uses the shops through `Bridger.Host`, so the host does not know that it depends on them and stops all at the same time. A request that holds a plugin is answered, and a test shows it. One that comes while the shops already stop should get a 503 by the code; that was not tried. **Answered** with CCR-BR-229: it got one, and the desk now takes its front away first ([report 22](./22-shared-plugins-at-shutdown/README.md)).

## 12. Small things

- A rule answers `{ _tag: "Refuse" }` and the caller reads `_tag: "Refused"`. The compiler found it.
- `reconcile` with `"fail"` at the start ends the program when one shop does not get up. An application with tenants wants to go on and show it: one `catchTag`, worth a line in the guide.

## What went well

- **The compiler** found each error that an answer to a customer or an operator had left out, and a method of the wrong type, by its name.
- **`plan`, `expect` and `"undo"`** together made the whole flow of a change one plugin of about 50 lines. Two operators who apply at the same time, a plugin that somebody else has changed, and a caller who hangs up needed no code but one semaphore and one `uninterruptible`.
- **`Realm.ephemeral`** is a rehearsal as it is. That the configuration source is told the realm is what keeps it from the data of the shop.
- **`waitFor`** is why customers see a slow answer and no error while a plugin is replaced.
