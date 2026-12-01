// @vitest-environment happy-dom
// docs/EFFECT-UI-PLUGINS.md §5 on a real host and Effect UI's TestHost: a slot renders registry entries, each contributed
// component holds its owner and its entry, and a removal runs the closing handshake (closing prop, Closed event) before the
// holds are released. Prototype of the boundary only: the slot here is a test component, not the proposed `Slot` API.
import { Command, Component, Query, UiSchema } from "@effect/ui"
import { Html } from "@effect/ui/html"
import { HtmlLocator, HtmlPlay } from "@effect/ui/html/testing"
import { TestHost } from "@effect/ui/testing"
import { Context, Deferred, Effect, Exit, Fiber, Layer, Option, Schema, Stream } from "effect"
import * as AsyncResult from "effect/reactivity/AsyncResult"
import { describe, expect, it } from "vitest"
import { BoundaryCalls, BoundaryHold } from "../src/effect-ui-boundary.js"
import { BridgerEffectUi, BridgerHost, HostSnapshots } from "../src/effect-ui.js"
import type { Host } from "../src/host.js"
import type { AnyPlugin } from "../src/plugin.js"
import * as Registry from "../src/registry.js"

const ctx = { context: { actor: { id: "t", kind: "user" as const }, reason: "test" } }
class Notes extends Context.Service<Notes, { readonly save: (text: string) => Effect.Effect<void> }>()("example/Notes") {}
const savedAfter = (ms: number, text: string, n: Notes["Service"]) => Effect.sleep(ms).pipe(Effect.andThen(n.save(text)))

// The registry holds data; the slot resolves `kind` to a component (a prototype shortcut, see §9 of the design).
const Entry = Schema.Struct({ id: Schema.String, kind: Schema.String, ownerId: Schema.String })
type Entry = typeof Entry.Type
class Panels extends Context.Service<Panels, Registry.Registry<Omit<Entry, "id">>>()("example/Panels") {}
class PanelEntries extends Query.StreamService<PanelEntries>()("example/PanelEntries", { success: Schema.Array(Entry) }) {
  static readonly layer = this.toLayer(Effect.map(Effect.service(Panels), (panels) => () =>
    panels.changes.pipe(Stream.map((v) => v.entries.map((e) => ({ id: e.id, ...e.value }))))))
}

/** A plugin that provides Notes and contributes one panel; `log` records its service calls and its close. */
const notesPlugin = (log: Array<string>, host: () => Host, kind = "draft"): AnyPlugin => ({
  id: "notes", requires: [Panels], provides: [Notes],
  build: Layer.effect(Notes, Effect.gen(function* () {
    yield* (yield* Panels).add(`notes/${kind}`, { kind, ownerId: "notes" })
    yield* Effect.addFinalizer(() => Effect.sync(() => { log.push("notes closed") }))
    return { save: (text: string) => Effect.flatMap(host().snapshot, (s) => Effect.sync(() => {
      log.push(`saved ${text} while ${s.plugins.find((p) => p.id === "notes")?.state}`)
    })) }
  })) as unknown as AnyPlugin["build"]
})
const badgePlugin = (log: Array<string>): AnyPlugin => ({
  id: "badges", requires: [Panels], provides: [],
  build: Layer.effectDiscard(Effect.gen(function* () {
    yield* (yield* Panels).add("badges/plain", { kind: "plain", ownerId: "badges" })
    yield* Effect.addFinalizer(() => Effect.sync(() => { log.push("badges closed") }))
  })) as unknown as AnyPlugin["build"]
})

// ------------------------------------------------------------------------------------------------ contributed components
const ContributedProps = Schema.Struct({ id: Schema.String, closing: Schema.Boolean })
type ContributedProps = typeof ContributedProps.Type

const DraftMessage = UiSchema.TaggedEnum({ RequestedClose: {}, SucceededSaveDraft: {}, FailedSaveDraft: { reason: Schema.String } })
/** The draft's closing work: a call to its owner's service through the boundary's call set. */
class SaveDraft extends Command.Service<SaveDraft>()("example/SaveDraft", { success: DraftMessage }) {
  static readonly layer = this.toLayer(Effect.map(Effect.service(BoundaryCalls), (calls) => () =>
    calls.use(Notes, (n) => n.save("draft")).pipe(Effect.match({
      onSuccess: () => DraftMessage.SucceededSaveDraft(),
      onFailure: (e) => DraftMessage.FailedSaveDraft({ reason: (e as { _tag?: string })._tag ?? String(e) })
    }))))
}

/** The test's holds: the slot's host and registry, the keys each kind may call while closing. */
let target: { host: Host; panels: Registry.Registry<unknown>; drainLimit?: number } | undefined
const hold = (keys: ReadonlyArray<Context.Key<any, any>>) => BoundaryHold.provide((props: ContributedProps) => ({
  host: target!.host, registry: target!.panels, id: props.id, keys, ...(target!.drainLimit ? { drainLimit: target!.drainLimit } : {})
}))

const DraftEditor = Html.component({ name: "DraftEditor", props: ContributedProps, model: Schema.Null, message: DraftMessage, events: BoundaryHold.ClosingEvents })
  .make({
    init: () => null,
    update: ($, message) => DraftMessage.match(message, {
      RequestedClose: () => $.run(SaveDraft.make()),
      SucceededSaveDraft: () => $.emit(BoundaryHold.ClosingEvents.Closed()),
      FailedSaveDraft: () => $.emit(BoundaryHold.ClosingEvents.Closed())
    }),
    view: (h) => h.p.attr("aria-label", h.props.id).children(h.props.closing ? "closing" : "draft"),
    subscriptions: ({ props }) => [BoundaryHold.closing(props.closing, DraftMessage.RequestedClose())]
  }).pipe(Component.provide(SaveDraft.layer), hold([Notes]))

const BadgeMessage = UiSchema.TaggedEnum({ RequestedClose: {} })
/** No closing work: emits Closed from the update that sees the request. */
const Badge = Html.component({ name: "Badge", props: ContributedProps, model: Schema.Null, message: BadgeMessage, events: BoundaryHold.ClosingEvents })
  .make({
    init: () => null,
    update: ($) => $.emit(BoundaryHold.ClosingEvents.Closed()),
    view: (h) => h.p.attr("aria-label", h.props.id).children("badge"),
    subscriptions: ({ props }) => [BoundaryHold.closing(props.closing, BadgeMessage.RequestedClose())]
  }).pipe(hold([]))

const FlushMessage = UiSchema.TaggedEnum({ RequestedClose: {} })
/** Starts a slow closing call and emits Closed at once: the call outlives the component, in the boundary's call set. */
class Flush extends Command.Service<Flush>()("example/Flush", {}) {
  static readonly layer = this.toLayer(Effect.map(Effect.service(BoundaryCalls), (calls) => () =>
    calls.use(Notes, (n) => savedAfter(10, "flush", n)).pipe(Effect.ignore)))
}
const Flusher = Html.component({ name: "Flusher", props: ContributedProps, model: Schema.Null, message: FlushMessage, events: BoundaryHold.ClosingEvents })
  .make({
    init: () => null,
    update: ($) => $.run(Flush.make()).emit(BoundaryHold.ClosingEvents.Closed()),
    view: (h) => h.p.attr("aria-label", h.props.id).children("flusher"),
    subscriptions: ({ props }) => [BoundaryHold.closing(props.closing, FlushMessage.RequestedClose())]
  }).pipe(Component.provide(Flush.layer), hold([Notes]))

/** Never emits Closed: the drain limit is what ends its hold. */
const Stuck = Html.component({ name: "Stuck", props: ContributedProps, model: Schema.Null, message: Schema.Never, events: BoundaryHold.ClosingEvents })
  .make({ init: () => null, update: ($) => $.model, view: (h) => h.p.attr("aria-label", h.props.id).children("stuck") }).pipe(hold([Notes]))

// ------------------------------------------------------------------------------------------------ the slot
const SlotMessage = UiSchema.TaggedEnum({ ChangedPanels: { entries: Schema.Array(Entry) }, ClosedPanel: { id: Schema.String } })
/** Keeps every entry it rendered until that entry's component emits Closed; mounts an entry only while its owner is active. */
const PanelSlot = Html.component({
  name: "PanelSlot",
  model: Schema.Struct({ mounted: Schema.Array(Entry) }),
  message: SlotMessage,
  queries: {
    host: { query: HostSnapshots, args: () => ({}) },
    panels: { query: PanelEntries, args: () => ({}), onChange: (r: AsyncResult.AsyncResult<ReadonlyArray<Entry>, never>) =>
      Option.match(AsyncResult.value(r), { onNone: () => undefined, onSome: (entries) => SlotMessage.ChangedPanels({ entries }) }) }
  }
}).make({
  init: () => ({ mounted: [] }),
  update: ($, message) => SlotMessage.match(message, {
    ChangedPanels: ({ entries }) => $.evolve({ mounted: (m) => [...m, ...entries.filter((e) => !m.some((x) => x.id === e.id) && active($.queries.host, e))] }),
    ClosedPanel: ({ id }) => $.evolve({ mounted: (m) => m.filter((e) => e.id !== id) })
  }),
  view: (h, model) => {
    const live = Option.getOrElse(AsyncResult.value(h.queries.panels), () => [] as ReadonlyArray<Entry>)
    const shown = [...model.mounted, ...live.filter((e) => !model.mounted.some((m) => m.id === e.id) && active(h.queries.host, e))]
    return h.div(...shown.map((e) => {
      const props = { id: e.id, closing: !live.some((l) => l.id === e.id) || !active(h.queries.host, e) }
      const onEmit = { Closed: () => SlotMessage.ClosedPanel({ id: e.id }) }
      return e.kind === "draft" ? DraftEditor(h, { key: e.id, props, onEmit })
        : e.kind === "plain" ? Badge(h, { key: e.id, props, onEmit })
        : e.kind === "flush" ? Flusher(h, { key: e.id, props, onEmit })
        : Stuck(h, { key: e.id, props, onEmit })
    }))
  }
})
const active = (host: Parameters<typeof BridgerEffectUi.pluginState>[0], e: Entry) => BridgerEffectUi.pluginState(host, e.ownerId) === "active"

// ------------------------------------------------------------------------------------------------ harness
const setup = (plugins: (log: Array<string>, host: () => Host) => ReadonlyArray<AnyPlugin>, opts: { drainLimit?: number } = {}) => Effect.gen(function* () {
  const log: Array<string> = []
  const panels = yield* Registry.make<Omit<Entry, "id">>({ name: "panels", drainTimeout: 2_000 })
  let host: Host | undefined
  const bridger = BridgerEffectUi.layer({ plugins: plugins(log, () => host!), host: { base: [[Panels, panels]] } })
  const env = yield* Layer.build(BridgerEffectUi.provide(bridger).pipe(Layer.provideMerge(PanelEntries.layer.pipe(Layer.provide(Layer.succeed(Panels, panels)))), Layer.provideMerge(TestHost.layer())))
  host = Context.get(env, BridgerHost).host as Host
  target = { host, panels: panels as Registry.Registry<unknown>, ...opts }
  const play = yield* HtmlPlay.make(PanelSlot, {}).pipe(Effect.provideContext(env))
  /** Settles the UI until `fiber` ends: the UI only runs on settles, while the host waits for the boundary. */
  const until = <A, E>(fiber: Fiber.Fiber<A, E>) => Effect.gen(function* () {
    for (let i = 0; i < 200 && fiber.pollUnsafe() === undefined; i++) { yield* TestHost.settle; yield* Effect.sleep(1) }
    return yield* Fiber.await(fiber)
  }).pipe(Effect.provideContext(env))
  return { log, host, play, until, panels }
})

describe("PluginBoundary on Effect UI (EFFECT-UI-PLUGINS §5)", () => {
  it("removal: closing prop, closing call on the owner lease while the owner is stopping, Closed, then the holds release", () =>
    Effect.runPromise(Effect.scoped(Effect.gen(function* () {
      const { log, host, play, until } = yield* setup((log, host) => [notesPlugin(log, host)])
      yield* play.expect(HtmlLocator.role("paragraph", { name: "notes/draft" })).toHaveText("draft")
      const removal = yield* Effect.forkChild(host.remove("notes", ctx))
      const exit = yield* until(removal)
      expect(Exit.isSuccess(exit)).toBe(true)
      expect(log).toEqual(["saved draft while stopping", "notes closed"])   // the call ran on the lease, before the owner closed
      yield* play.expect(HtmlLocator.role("paragraph", { name: "notes/draft" })).toHaveCount(0)
    })))
  )

  it("a call still running when the component unmounts finishes on the owner lease before the holds release", () =>
    Effect.runPromise(Effect.scoped(Effect.gen(function* () {
      const { log, host, play, until } = yield* setup((log, host) => [notesPlugin(log, host, "flush")])
      yield* play.expect(HtmlLocator.role("paragraph", { name: "notes/flush" })).toHaveText("flusher")
      const exit = yield* until(yield* Effect.forkChild(host.remove("notes", ctx)))
      expect(Exit.isSuccess(exit)).toBe(true)
      expect(log).toEqual(["saved flush while stopping", "notes closed"])
    })))
  )

  it("a plugin that provides no key: the registry hold alone keeps its entry until the component emits Closed", () =>
    Effect.runPromise(Effect.scoped(Effect.gen(function* () {
      const { log, host, play, until } = yield* setup((log) => [badgePlugin(log)])
      yield* play.expect(HtmlLocator.role("paragraph", { name: "badges/plain" })).toHaveText("badge")
      const exit = yield* until(yield* Effect.forkChild(host.remove("badges", ctx)))
      expect(Exit.isSuccess(exit)).toBe(true)
      expect(log).toEqual(["badges closed"])
      yield* play.expect(HtmlLocator.role("paragraph", { name: "badges/plain" })).toHaveCount(0)
    })))
  )

  it("a component that never emits Closed: without force the removal fails with DrainTimeout; with force the lease is revoked", () =>
    Effect.runPromise(Effect.scoped(Effect.gen(function* () {
      const { log, host, play, until } = yield* setup((log, host) => [notesPlugin(log, host, "stuck")])
      yield* play.expect(HtmlLocator.role("paragraph", { name: "notes/stuck" })).toHaveText("stuck")
      const timedOut = yield* until(yield* Effect.forkChild(host.remove("notes", { ...ctx, drain: 50 })))
      expect(Exit.isFailure(timedOut) && JSON.stringify(timedOut.cause)).toContain("DrainTimeout")
      expect(log).toEqual([])                                               // still stopping, nothing closed
      const forced = yield* until(yield* Effect.forkChild(host.remove("notes", { ...ctx, drain: 50, force: true })))
      expect(Exit.isSuccess(forced)).toBe(true)
      expect(log).toEqual(["notes closed"])
    })))
  )

  it("shutdown: the UI unmounts before the host closes, so its holds never delay the host's drain", () =>
    Effect.runPromise(Effect.gen(function* () {
      const log = yield* Effect.scoped(Effect.gen(function* () {
        const { log, play } = yield* setup((log, host) => [notesPlugin(log, host)])
        yield* play.expect(HtmlLocator.role("paragraph", { name: "notes/draft" })).toHaveText("draft")
        return log
      }))
      expect(log).toEqual(["notes closed"])                                 // closing work does not run on shutdown: unmount interrupts it
    })), 10_000)

  it("a Command whose call holds a lease delays the removal until the call ends", () =>
    Effect.runPromise(Effect.scoped(Effect.gen(function* () {
      const gate = yield* Deferred.make<void>()
      const log: Array<string> = []
      const slow: AnyPlugin = {
        id: "slow", requires: [], provides: [Notes],
        build: Layer.effect(Notes, Effect.gen(function* () {
          yield* Effect.addFinalizer(() => Effect.sync(() => { log.push("slow closed") }))
          return { save: () => Deferred.await(gate).pipe(Effect.andThen(Effect.sync(() => { log.push("call ended") }))) }
        })) as unknown as AnyPlugin["build"]
      }
      const env = yield* Layer.build(BridgerEffectUi.provide(BridgerEffectUi.layer({ plugins: [slow] })))
      const host = Context.get(env, BridgerHost).host as Host
      const call = yield* Effect.forkChild(BridgerEffectUi.use(Notes, (n) => n.save("x")).pipe(Effect.provideContext(env)))
      yield* Effect.sleep(5)
      const removal = yield* Effect.forkChild(host.remove("slow", ctx))
      yield* Effect.sleep(20)
      expect(removal.pollUnsafe()).toBeUndefined()
      yield* Deferred.succeed(gate, undefined)
      yield* Fiber.join(call)
      yield* Fiber.join(removal)
      expect(log).toEqual(["call ended", "slow closed"])
    })))
  )
})
