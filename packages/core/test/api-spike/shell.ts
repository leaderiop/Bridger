// A menu that plugins of several authors add to: public exports only.
import { ContributionRegistry, Plugin } from "@bridger/core"
import { Context, Effect, Layer, Stream } from "effect"

export interface MenuItem { readonly label: string; readonly run: Effect.Effect<string> }
export class Menu extends Context.Service<Menu, ContributionRegistry.Registry<MenuItem>>()("shell/Menu") {}
/** The plugin that owns the list and nothing else, so that it never has a reason to restart. */
export const menu = (options?: ContributionRegistry.RegistryOptions) =>
  Plugin.fromLayer({ id: "menu", requires: [], provides: [Menu], build: Layer.effect(Menu, ContributionRegistry.make<MenuItem>({ name: "menu", ...options })) })

/** Renders what there is, each time that it changes. */
export const shell = (screens: Array<ReadonlyArray<string>>) => Plugin.fromLayer({
  id: "shell", requires: [Menu], provides: [],
  build: Layer.effectDiscard(Effect.gen(function* () {
    const items = yield* Menu, { background } = yield* Plugin.Runtime
    yield* background("render", Stream.runForEach(items.changes, ({ entries }) => Effect.sync(() => { screens.push(entries.map((x) => x.value.label)) })))
  }))
})

export interface Seen { builds: number; isOpen: boolean }
export const unseen = (): Seen => ({ builds: 0, isOpen: false })
/** Adds one entry, which uses the plugin's own database when it runs, and takes `work` for it. */
export const contributor = (id: string, { priority, seen = unseen(), work = Effect.void }: { readonly priority?: number; readonly seen?: Seen; readonly work?: Effect.Effect<void> } = {}) => Plugin.fromLayer({
  id, requires: [Menu], provides: [],
  build: Layer.effectDiscard(Effect.gen(function* () {
    const items = yield* Menu
    seen.builds++
    yield* Effect.acquireRelease(Effect.sync(() => { seen.isOpen = true }), () => Effect.sync(() => { seen.isOpen = false }))
    yield* items.add(`${id}/open`, {
      label: id, run: Effect.andThen(work, Effect.suspend(() => seen.isOpen ? Effect.succeed(`${id} saved`) : Effect.die(new Error("the database is closed"))))
    }, priority === undefined ? {} : { priority })
  }))
})
