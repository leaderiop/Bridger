// @vitest-environment happy-dom
// docs/EFFECT-UI-API.md: the Effect UI adapter against the ten shared scenarios of kit appendix C, and inside a real Effect UI component
// mounted on Effect UI's TestHost (no browser): the snapshot query follows the host, and a Command reaches a plugin through `use`.
import { Command, Component, UiSchema } from "@effect/ui"
import { Html } from "@effect/ui/html"
import { HtmlLocator, HtmlPlay } from "@effect/ui/html/testing"
import { TestHost } from "@effect/ui/testing"
import { Context, Effect, Exit, Layer, Option, Schema, Scope, Stream } from "effect"
import * as AsyncResult from "effect/reactivity/AsyncResult"
import { describe, expect, it } from "vitest"
import { makeClient, type Client } from "../src/adapter.js"
import { BridgerEffectUi, BridgerHost, HostSnapshots, type Snapshot } from "../src/effect-ui.js"
import type { Host } from "../src/host.js"
import { definePlugin } from "../src/kit.js"
import { scenarios } from "./adapter-conformance.js"
import { run } from "./p4fixtures.js"

class Greeter extends Context.Service<Greeter, { readonly greet: (n: string) => Effect.Effect<string> }>()("example/Greeter") {}
const greeter = definePlugin({ id: "example/greeter", provides: Greeter, make: Effect.succeed({ greet: (n: string) => Effect.succeed(`hello ${n}`) }) })
const boom = definePlugin({ id: "example/boom", provides: Greeter, make: Effect.fail("nope") as never })

/** A Client assembled only from what the adapter exports (the snapshot query, `use`, the selectors), the way an Effect UI app reads them. */
const viaEffectUi = (host: Pick<Host, "changes" | "use">): Effect.Effect<Client, never, Scope.Scope> => Effect.gen(function* () {
  const env = yield* Layer.build(BridgerEffectUi.provide(BridgerEffectUi.layerOver(host)))
  const { client } = Context.get(env, BridgerHost)
  const results = HostSnapshots.changes({}).pipe(Stream.map(AsyncResult.value), Stream.provideContext(env))
  let latest: Option.Option<Snapshot> = Option.none()
  yield* Effect.forkScoped(results.pipe(Stream.runForEach((s) => Effect.sync(() => { latest = s }))))
  yield* Effect.yieldNow
  return {
    snapshot: client.snapshot,
    changes: client.changes,
    pluginState: (id) => Effect.sync(() => BridgerEffectUi.pluginState(latest, id)),
    isAvailable: (id) => Effect.sync(() => BridgerEffectUi.isAvailable(latest, id)),
    use: (key, f) => BridgerEffectUi.use(key, f).pipe(Effect.provideContext(env)) as never,
    dispose: client.dispose
  }
})

describe("@bridger/effect-ui against the shared scenarios (kit appendix C)", () => {
  for (const s of scenarios) it(`${s.id}: ${s.title}`, () => run((host) => s.run({ host, make: viaEffectUi })))

  it("layer owns a host, registers the plugins and awaits them; an initial activation failure fails the layer", async () => {
    const states = await Effect.runPromise(Effect.scoped(Effect.gen(function* () {
      const env = yield* Layer.build(BridgerEffectUi.layer({ plugins: [greeter] }))
      return (yield* (Context.get(env, BridgerHost).host as Host).snapshot).plugins.map((p) => p.state)
    })))
    expect(states).toEqual(["active"])
    const exit = await Effect.runPromiseExit(Effect.scoped(Layer.build(BridgerEffectUi.layer({ plugins: [boom] }))))
    expect(Exit.isFailure(exit) && JSON.stringify(exit.cause)).toContain("ActivationFailed")
  })
  it("the selectors read an Option or an AsyncResult; before the first snapshot every plugin is uninstalled", () => {
    const s: Snapshot = { revision: 3, availableServiceIds: ["example/Greeter"], plugins: [{ id: "example/greeter", realm: "default", state: "active" }] }
    expect(BridgerEffectUi.pluginState(Option.some(s), "example/greeter")).toBe("active")
    expect(BridgerEffectUi.pluginState(AsyncResult.success(s), "example/greeter")).toBe("active")
    expect(BridgerEffectUi.pluginState(AsyncResult.initial(), "example/greeter")).toBe("uninstalled")
    expect(BridgerEffectUi.isAvailable(AsyncResult.success(s), "example/Greeter")).toBe(true)
    expect(BridgerEffectUi.isAvailable(AsyncResult.initial(), "example/Greeter")).toBe(false)
  })
})

// ------------------------------------------------------------------------------------------------ a real component
const PanelMessage = UiSchema.TaggedEnum({ ClickedGreet: {}, SucceededGreet: { text: Schema.String }, FailedGreet: { reason: Schema.String } })

/** The app's own Command: its body is a leased call through the adapter, its result is the Panel's message. */
class Greet extends Command.Service<Greet>()("example/Greet", { success: PanelMessage }) {
  static readonly layer = this.toLayer(Effect.map(Effect.service(BridgerHost), (bridger) => () =>
    BridgerEffectUi.use(Greeter, (g) => g.greet("ui")).pipe(
      Effect.provideService(BridgerHost, bridger),
      Effect.match({ onSuccess: (text) => PanelMessage.SucceededGreet({ text }), onFailure: (e) => PanelMessage.FailedGreet({ reason: (e as { _tag?: string })._tag ?? String(e) }) })
    )))
}

const Panel = Html.component({
  name: "Panel",
  model: Schema.Struct({ greeting: Schema.String }),
  message: PanelMessage,
  queries: { host: { query: HostSnapshots, args: () => ({}) } }
}).make({
  init: () => ({ greeting: "" }),
  update: ($, message) => PanelMessage.match(message, {
    ClickedGreet: () => $.evolve({}).run(Greet.make()),
    SucceededGreet: ({ text }) => $.evolve({ greeting: text }),
    FailedGreet: ({ reason }) => $.evolve({ greeting: `failed ${reason}` })
  }),
  view: (h, model) => h.div(
    h.p.attr("role", "status").attr("aria-label", "Greeter state").children(BridgerEffectUi.pluginState(h.queries.host, "example/greeter")),
    h.button.disabled(!BridgerEffectUi.isAvailable(h.queries.host, "example/Greeter")).on("click", PanelMessage.ClickedGreet()).children("Greet"),
    h.output.attr("aria-label", "Greeting").children(model.greeting)
  )
}).pipe(Component.provide(Greet.layer))

describe("@bridger/effect-ui inside an Effect UI component (TestHost, no browser)", () => {
  it("the view follows install and removal through the snapshot query; a Command reaches the plugin through use", async () => {
    const bridger = BridgerEffectUi.layer({ plugins: [greeter] })
    await Effect.runPromise(Effect.scoped(Effect.gen(function* () {
      const env = yield* Layer.build(BridgerEffectUi.provide(bridger).pipe(Layer.provideMerge(TestHost.layer())))
      const host = Context.get(env, BridgerHost).host as Host
      const play = yield* HtmlPlay.make(Panel, {}).pipe(Effect.provideContext(env))
      const status = HtmlLocator.role("status", { name: "Greeter state" })
      yield* play.expect(status).toHaveText("active")
      yield* play.click(HtmlLocator.role("button", { name: "Greet" }))
      yield* play.expect(HtmlLocator.role("status", { name: "Greeting" })).toHaveText("hello ui")
      yield* host.remove("example/greeter", { context: { actor: { id: "t", kind: "user" } } } as never).pipe(Effect.ignore)
      yield* host.awaitIdle
      yield* play.expect(status).toHaveText("uninstalled")
      yield* play.expect(HtmlLocator.role("button", { name: "Greet" })).toBeDisabled()
    })))
  })
})
void makeClient
