# Planned: in the specification, not in the packages

The specification describes more than `packages/core` has, the only package so far.
This page lists what the guides once taught and you cannot use yet. "Prototype"
means that a version runs in `prototypes/host-core`, which is thrown away once
the real one exists. No line here is a promise of a date.

## Not begun in the packages

| What | Status |
| ---- | ------ |
| `handoff` on `restart` and `reconfigure`, and `cold` ([core 34](../../references/core/behaviors/34-state-handoff.md)) | Prototype only. A `replace` [hands the state on](./cookbook/06-keep-state.md); after any other stop a plugin starts empty. |
| `it.plugin`, `PluginTest` and the rest of `@bridger/kit/testing` ([kit 02](../../references/kit/behaviors/02-plugin-test.md)) | Prototype only. `TestHost` and `SteppedHost` are there, in `@bridger/core/testing`. |
| `bridger create`, `bridger dev`, `bridger inspect`, `bridger check` and the other commands ([kit 04](../../references/kit/behaviors/04-cli.md)) | Prototype only, and there without `pack`, `publish` and `countersign`. |
| The SDK for partners who do not use Effect ([partner SDK guide](./partner-sdk-guide.md), [kit 05](../../references/kit/behaviors/05-promise-sdk.md)) | Prototype only. The guide describes the prototype. |

Change log: 2027-01-02 — `handoff` on `replace` is in `packages/core`. 2027-01-01 — `host.plan`, and `expect` for `reconcile`, `Gate` and `Actor.narrow` are in `packages/core`. 2026-12-30 — `HookPoint` is no longer planned: [`Proposals.decide`](./cookbook/02-decision.md) takes a decision with several plugins. 2026-12-29 — `atomic` for `reconcile`, since then `onFailure: "undo"`, is in `packages/core`. 2026-12-29 — lazy plugins, manifests, `host.wake` and `HostLink` are in `packages/core`, so they are no longer listed.
