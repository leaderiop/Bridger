# Appendix — Cordis comparison

> **Document Control**
>
> | Property       | Value                                                        |
> | -------------- | ------------------------------------------------------------ |
> | Document ID    | BRIDGER-APP-02                                               |
> | Revision       | 0.8                                                          |
> | Effective Date | — (pending approval)                                         |
> | Status         | Draft                                                        |
> | Author         | Bridger Engineering                                          |
> | Reviewed by    | — (no independent reviewer yet; see PROC-03 §5)              |
> | Approved by    | — (pending; single maintainer, see PROC-03 §5)               |
> | Classification | Appendix — Informative                                       |
> | Change History | 0.8 (2026-12-31): `mount` of `Plugin.Runtime` (CCR-BR-172)<br>0.7 (2026-12-30): `requireActive` of a handle (CCR-BR-146)<br>0.6 (2026-12-29): `mixin` and `accessor`: a broker or an extensible service (CCR-BR-137)<br>0.5 (2026-12-29): Drain options, and the dispatch modes (CCR-BR-110, CCR-BR-111)<br>0.4 (2026-12-29): `Plugin.Optional` (CCR-BR-080)<br>0.3 (2026-11-10): Bridger's state list names `dormant` (audit round 2, Low) (CCR-BR-034)<br>0.2 (2026-10-03): No "lossless" claim about the audit sequence (consistency pass) (CCR-BR-013)<br>0.1 (2026-10-02): Initial draft, moved from `docs/SPEC.md` "Comparison with Cordis" (CCR-BR-001) |

---

This appendix is informative. It records how Bridger's feature set relates to
Cordis, the plugin framework of DeepSeek Harness, reviewed for parity in the
design phase. The normative decision is
[ADR-BR-010](../decisions/010-cordis-parity.md); the normative behaviours are
in `behaviors/`.

Sources: the DeepSeek Harness Cordis tutorial (`docs/cordis-tutorial`), API
reference (`docs/cordis-api`: context, service, fiber, registry, events) and
primer (`docs/cordis-primer.md`) in the `deepseek-ai/deepseek-harness`
repository, read on 2026-10-02.

Bridger's core is built on the same paradigm as Cordis (revertible effects for time, reactive coeffects for space — Shi, Zhang and Cui, *A Programming Paradigm for Spatiotemporal Composability*). This table maps Cordis's published features to Bridger and records what Effect changes.

| Cordis | Bridger | Note |
| --- | --- | --- |
| Plugin as function, object or `Service` class | `PluginDefinition` with a `Layer` `build`; service classes are `Context.Service` | One form with static types |
| Fiber states `PENDING → LOADING → ACTIVE → UNLOADING → DISPOSED`, `FAILED` | `waiting → starting → active → stopping`, `failed`, plus `disabled` and, for a lazy plugin, `dormant` before its code is loaded (27) | Same machine; removal ends in no state |
| `fiber.dispose / restart / update / await` | `PluginHandle.remove / restart`, `reconfigure`, `requireActive` | `requireActive` fails with the cause once the plugin will not run by itself |
| `ctx.effect(disposer)` | `Scope`, `Effect.acquireRelease`, `Layer` finalizers | LIFO, sequential, interruptible; async disposers do not race |
| Child plugins dispose with the parent | `Plugin.Runtime.mount`, `Plugin.group` | Prefixed IDs, scope-owned |
| `inject: [...]` and `ctx.inject(deps, cb)` | `requires`, `whenAvailable` | `requires` is typed through the Layer's `RIn` |
| `ctx.get` (optional) | `optional`, `Plugin.Optional` | Optional use is leased |
| Target and committed views | Provider identities captured per activation | Same rule |
| Guarded withdrawal | Dependents-first removal, leases, `drain` and `onDrainTimeout` | Adds a bounded drain, after which the removal is undone, parked or revokes the leases |
| `ctx.isolate`, `ctx.intercept` | Realms and `Interception` | Resolution only, not a security boundary |
| `ctx.on` / `emit` / `parallel` / `serial` / `bail` / `waterfall` | `Bridger.Events` with `on`, `around`, `observe`, `emit`, `parallel`, `check`, `ask`, `waterfall` | Typed keys with payload, result and error; `check` and `ask` split `serial`; an event may state its realm; no `bail` |
| Config schema, `.volatile()`, `!!js` | `Schema`, `volatile`, `ConfigProvider` and `Config.redacted` | Computed values come from Effect config |
| Loader entries, `id`, `disabled`, groups, patches | `reconcile`, `disabled`, `Plugin.group`, `Desired.overlay` | File format and fetching left to the app |
| HMR | `replace` and `restart`, driven by an adapter | No automatic private-state migration (same as Cordis) |
| `ctx.registry`, `fiber.getEffects()` | `snapshot`, `changes`, `inspect` | Names and counts only |
| Silent `PENDING` stalls | `plugin-stalled` event | |
| `ctx.timer / interval / debounce` | `Effect.sleep`, `Schedule`, `Effect.forkIn(scope)` | Native, scope-owned |
| `ctx.mixin`, `ctx.accessor`, `Service.invoke`, `ctx.extend` | Not adopted | Effect services are reached through keys; scoping is `Context`/`Scope`. To swap or extend a service: `Broker` or `Extensible` (19, BEH-BR-168) |
| Session log, profiles, bundles | Application layer | Out of core scope |

**Beyond Cordis, from Effect:** typed requirements and errors per service and per event; scoped leases with drain, undo, revocation and re-entrancy detection; a specified operation-race table; supervised background work, health checks and a runtime-failure path; atomic `Generation` publication; schema-checked, redacted configuration; a deterministic test host with fault injection; and tracing and interruption that follow the fiber.

## GxP features Cordis does not address

Cordis has no notion of attributing a lifecycle change to an actor, recording
it in a numbered, gap-detectable sequence, refusing it pending approval, or controlling time
and identifiers for reproducible verification. Bridger adds these as optional
ports ([behaviours 22–25](../behaviors/22-attributable-operations.md)); none of
them changes the parity mapping above.
