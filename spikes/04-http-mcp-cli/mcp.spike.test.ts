import { describe, it, expect } from "vitest"
import { Context, Effect, Layer, Schema } from "effect"
import { McpClient, McpProtocol, McpSchema, McpServer, McpTest, Tool, Toolkit } from "effect/ai"
import { FetchHttpClient } from "effect/http"
import { startServer } from "./helpers.ts"

class CurrentUser extends Context.Service<CurrentUser, { readonly id: string }>()("spike/CurrentUser") {}
class Unauthorized extends Schema.Error<Unauthorized>("Unauthorized")({
  ...McpSchema.McpErrorBase.fields,
  _tag: Schema.tag("Unauthorized"),
  code: Schema.tag(-32001)
}) {}

const Add = Tool.make("Add", { description: "add", parameters: Schema.Struct({ a: Schema.Number, b: Schema.Number }), success: Schema.Number })
const WhoAmI = Tool.make("WhoAmI", { success: Schema.String, dependencies: [CurrentUser] })
const Tools = Toolkit.make(Add, WhoAmI)
const Auth = McpServer.middleware<{ provides: CurrentUser }>()((effect, { headers }) => {
  const token = headers["authorization"]
  return token === undefined || !token.startsWith("tok-")
    ? Effect.fail(new Unauthorized({ message: "Missing credentials" }))
    : Effect.provideService(effect, CurrentUser, { id: token })
})
const ToolHandlers = Tools.toLayer({
  Add: ({ a, b }) => Effect.succeed(a + b),
  WhoAmI: () => Effect.map(Effect.service(CurrentUser), (u: any) => u.id)
})
const Registrations = Layer.mergeAll(
  McpServer.toolkit(Tools),
  McpServer.resource({ uri: "bridger://status", name: "status", content: Effect.succeed("ok") })
).pipe(Layer.provide(Auth.layer), Layer.provide(ToolHandlers))

const PlainKit = Toolkit.make(Add)
const Plain = Layer.mergeAll(
  McpServer.toolkit(PlainKit),
  McpServer.resource({ uri: "bridger://status", name: "status", content: Effect.succeed("ok") })
).pipe(Layer.provide(PlainKit.toLayer({ Add: ({ a, b }) => Effect.succeed(a + b) })))

describe("MCP", () => {
  it("SPK-04-08a: McpServer tools+resources and typed in-memory client (McpTest)", async () => {
    const out = await Effect.runPromise(Effect.gen(function*() {
      const c = yield* McpTest.makeClient(Plain, { protocols: [McpProtocol.v2025_11_25] })
      const tools = yield* c.listTools()
      const sum = yield* c.callTool({ name: "Add", arguments: { a: 2, b: 3 } })
      const res = yield* c.readResource({ uri: "bridger://status" })
      return { tools: tools.tools.map((t) => t.name), sum: JSON.stringify(sum.content), res: JSON.stringify(res.contents) }
    }).pipe(Effect.scoped) as Effect.Effect<any>)
    console.log("mcp memory", out)
    expect(out.tools).toEqual(["Add"])
    expect(out.sum).toContain("5")
    expect(out.res).toContain("ok")
  })

  const serve = () => startServer(
    McpServer.layerHttp({ name: "bridger", version: "0.0.1", path: "/mcp", protocols: [McpProtocol.v2025_11_25], registrations: Registrations }) as any)
  const withClient = <A>(url: string, headers: Record<string, string>, f: (c: McpClient.McpClient) => Effect.Effect<A, any, any>) =>
    Effect.gen(function*() { return yield* f(yield* McpClient.McpClient) }).pipe(
      Effect.provide(McpClient.layerHttp({ name: "spike", version: "0", url, protocol: McpProtocol.v2025_11_25, headers }).pipe(Layer.provide(FetchHttpClient.layer))),
      Effect.scoped)

  it("SPK-04-08b: over real HTTP: McpClient lists/calls tools; middleware reads Authorization header; no header => Unauthorized, valid => principal reaches the tool", async () => {
    const out = await Effect.runPromise(Effect.gen(function*() {
      const s = yield* serve()
      const good = yield* withClient(s.url + "/mcp", { authorization: "tok-bridger" }, (c) => Effect.gen(function*() {
        const tools = yield* c.listTools()
        const who = tools.find((t) => t.name === "WhoAmI")!
        const r = yield* c.callTool({ tool: who })
        return { names: tools.map((t) => t.name), r: JSON.stringify(r.content) }
      }))
      const bad = yield* withClient(s.url + "/mcp", {}, (c) => Effect.gen(function*() {
        const tools = yield* c.listTools()
        const who = tools.find((t) => t.name === "WhoAmI")!
        return yield* c.callTool({ tool: who })
      })).pipe(Effect.result)
      const noAuthList = yield* withClient(s.url + "/mcp", {}, (c) => c.listTools()).pipe(Effect.result)
      yield* s.close
      return { good, bad: bad._tag === "Failure" ? JSON.stringify(bad.failure) : "UNEXPECTED OK", noAuthList: noAuthList._tag }
    }) as Effect.Effect<any>)
    console.log("mcp http", out)
    expect(out.good.names).toContain("Add")
    expect(out.good.r).toContain("tok-bridger")
    expect(out.bad).toContain("Missing credentials")
    expect(out.bad).toContain("-32001")
    // listing is NOT protected unless the middleware wraps McpServer.visibility
    expect(out.noAuthList).toBe("Success")
  })

  it("SPK-04-08c: runtime tool registration works after start; no remove API exists (plugin unload cannot retract a tool)", async () => {
    const out = await Effect.runPromise(Effect.gen(function*() {
      const c = yield* McpTest.makeClient(Registrations, { protocols: [McpProtocol.v2025_11_25] })
      const before = (yield* c.listTools()).tools.map((t) => t.name)
      const Late = Tool.make("Late", { success: Schema.String })
      const LateKit = Toolkit.make(Late)
      yield* McpServer.registerToolkit(LateKit).pipe(
        Effect.provideService(McpServer.McpServer, c.server as any),
        Effect.provide(LateKit.toLayer({ Late: () => Effect.succeed("late!") })))
      const after = (yield* c.listTools()).tools.map((t) => t.name)
      const hasRemove = Object.keys(c.server).filter((k) => /remove|delete|unregister/i.test(k))
      return { before, after, hasRemove }
    }).pipe(Effect.scoped) as Effect.Effect<any>)
    console.log("mcp dynamic", out)
    expect(out.after).toContain("Late")
    expect(out.hasRemove).toEqual([])
  })
})
