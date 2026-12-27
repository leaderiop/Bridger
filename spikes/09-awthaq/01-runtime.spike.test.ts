// @ts-nocheck -- awthaq's .d.ts resolve their own effect@4.1.2 types: type-level dual copy (see RESULT.md SPK-09-02)
// SPK-09-01 .. 02: does awthaq run on the spikes' effect@4.2.1, and what is the dual-copy hazard.
import { roots } from "./effect-copies.ts"
import { describe, expect, it } from "vitest"
import * as Effect from "effect/Effect"
import * as Layer from "effect/Layer"
import * as Logger from "effect/Logger"
import * as HttpClient from "effect/http/HttpClient"
import * as HttpClientResponse from "effect/http/HttpClientResponse"
import { Api } from "../../../awthaq/packages/api/lib/index.js"
import { Users } from "../../../awthaq/packages/core/lib/index.js"
import { TestAuth } from "../../../awthaq/packages/test/lib/index.js"
import { makeAppLayer } from "../../../awthaq/examples/memory-server/app.ts"
import { readFileSync } from "node:fs"

const NoBreach = Layer.succeed(
  HttpClient.HttpClient,
  HttpClient.make((req) => Effect.succeed(HttpClientResponse.fromWeb(req, new Response("", { status: 200 })))),
)

describe("awthaq on effect 4.2.1", () => {
  it("SPK-09-01: memory-server composition (Password+Organization+Roles+qadi guard) boots and signs a user up", async () => {
    const layer = makeAppLayer(NoBreach).pipe(Layer.provideMerge(Logger.layer([Logger.consolePretty()])))
    await TestAuth.withApp(layer, { baseUrl: "http://localhost:3001" }, async (app: any) => {
      const ada = await app.agent()
      const r = await ada.request("POST", "/password/sign-up", { json: { email: "ada@example.com", password: "Zx9-quartz-Lantern-7431-orbit" } })
      expect(r.status).toBe(200)
      expect(ada.cookies.get(Api.SESSION_COOKIE_NAME)).toBeDefined()
      const found = await app.run(Users.Users.use((u: any) => u.findByEmail("ada@example.com")))
      expect(found._tag).toBe("Some")
    })
  })

  it("SPK-09-02: version pins, and ONE effect copy is loaded (dual-copy hazard mitigated by effect-copies.ts; SPIKE_DEDUPE=0 reproduces the 500)", () => {
    const ws = readFileSync(new URL("../../../awthaq/pnpm-workspace.yaml", import.meta.url), "utf8")
    expect(ws).toMatch(/effect: \^4\.1\.2/) // dev catalog floor (installed 4.1.2)
    expect(ws).toMatch(/effect: \^4\.1\.0/) // peer range: 4.2.1 satisfies it
    const loaded = [...roots]
    expect(loaded).toEqual(["Bridger/spikes/node_modules/effect"]) // awthaq's effect@4.1.2 and the one under @qadi/@effect/* all rewritten onto ours
  })
})
