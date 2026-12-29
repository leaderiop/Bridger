# Planned: in the specification, not in the packages

The specification describes more than `packages/core` and `packages/kit` have.
This page lists what the guides once taught and you cannot use yet. "Prototype"
means that a version runs in `prototypes/host-core`, which is thrown away once
the real one exists. No line here is a promise of a date.

## In an open pull request

| What | Status |
| ---- | ------ |
| `TestHost`, a host for tests, with steps and faults ([core 21](../../references/core/behaviors/21-testing-host.md)) | Being built in pull request #90; it can still change. |
| `ContributionRegistry`, an extension point that plugins add to ([core 19](../../references/core/behaviors/19-contribution-registry.md)) | Being built in pull request #91; it can still change. |
| `Contract`, a service with a version and a range that a consumer accepts ([core 26](../../references/core/behaviors/26-versioned-contracts.md)) | Being built on a branch; it can still change. Until then a key says nothing of versions. |

## Not begun in the packages

| What | Status |
| ---- | ------ |
| `Plugin.lazy`, manifests, `host.wake` and the state `dormant` ([core 27](../../references/core/behaviors/27-manifest-and-lazy-activation.md)) | Prototype only. A host loads nothing: import a plugin before you install it. |
| `HookPoint` ([core 31](../../references/core/behaviors/31-hook-points.md)) and `HostLink` | Prototype only. For one decision by several plugins there is `Event.waterfall` with `events.around`, without policies or roles that can veto. |
| `host.plan`, and `atomic` for `reconcile` ([core 32](../../references/core/behaviors/32-generic-gate-and-plan.md)) | Prototype only. `reconcile` applies entry by entry and undoes nothing. |
| `handoff`, state that a replacement takes over ([core 34](../../references/core/behaviors/34-state-handoff.md)) | Prototype only. A replacement starts empty. |
| `ctx.use` and `ctx.useOptional` in `make` ([kit 01](../../references/kit/behaviors/01-plugin-facade.md)) | Prototype only. Get services in `make` with `yield* Key`, and optional ones with `Plugin.Optional`. |
| `it.plugin`, `PluginTest` and the rest of `@bridger/kit/testing` ([kit 02](../../references/kit/behaviors/02-plugin-test.md)) | Prototype only; it waits for `TestHost`. |
| `bridger create`, `bridger dev`, `bridger inspect`, `bridger check` and the other commands ([kit 04](../../references/kit/behaviors/04-cli.md)) | Prototype only, and there without `pack`, `publish` and `countersign`. |
| The SDK for partners who do not use Effect ([partner SDK guide](./partner-sdk-guide.md), [kit 05](../../references/kit/behaviors/05-promise-sdk.md)) | Prototype only. The guide describes the prototype. |

The [cookbook](./cookbook/README.md) shows the prototype, too: its recipes come
from tests there.
