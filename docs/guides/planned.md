# Planned: in the specification, not in the packages

The specification describes more than `packages/core` has, the only package so far.
This page lists what the guides once taught and you cannot use yet. "Prototype"
means that a version runs in `prototypes/host-core`, which is thrown away once
the real one exists. No line here is a promise of a date.

## Not begun in the packages

| What | Status |
| ---- | ------ |
| `HookPoint` ([core 31](../../references/core/behaviors/31-hook-points.md)) | Prototype only. For one decision by several plugins, collect their answers with `Event.parallel`: [`decision.test.ts`](../../packages/core/test/decision.test.ts) has a recipe. |
| `host.plan`, and `expect` for `reconcile` ([core 32](../../references/core/behaviors/32-generic-gate-and-plan.md)) | Prototype only. A list cannot be shown for approval before it is applied. |
| `handoff`, state that a replacement takes over ([core 34](../../references/core/behaviors/34-state-handoff.md)) | Prototype only. A replacement starts empty. |
| `it.plugin`, `PluginTest` and the rest of `@bridger/kit/testing` ([kit 02](../../references/kit/behaviors/02-plugin-test.md)) | Prototype only. `TestHost` itself is there, in `@bridger/core/testing`. |
| `bridger create`, `bridger dev`, `bridger inspect`, `bridger check` and the other commands ([kit 04](../../references/kit/behaviors/04-cli.md)) | Prototype only, and there without `pack`, `publish` and `countersign`. |
| The SDK for partners who do not use Effect ([partner SDK guide](./partner-sdk-guide.md), [kit 05](../../references/kit/behaviors/05-promise-sdk.md)) | Prototype only. The guide describes the prototype. |

The [cookbook](./cookbook/README.md) shows the prototype, too: its recipes come
from tests there.

Change log: 2026-12-29 — `atomic` for `reconcile` is in `packages/core`. 2026-12-29 — lazy plugins, manifests, `host.wake` and `HostLink` are in `packages/core`, so they are no longer listed.
