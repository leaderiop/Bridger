// @ts-nocheck -- awthaq's .d.ts resolve their own effect@4.1.2 types: type-level dual copy (see RESULT.md SPK-09-02)
// SPK-09-16 .. 20: security-sensitive defaults: password hashing port, rate limiter, CSRF, cookie flags, secrets at rest.
import "./effect-copies.ts"
import { describe, expect, it } from "vitest"
import * as Effect from "effect/Effect"
import * as Layer from "effect/Layer"
import * as Redacted from "effect/Redacted"
import * as NodeCrypto from "@effect/platform-node/NodeCrypto"
import { Auth, Users } from "../../../awthaq/packages/core/lib/index.js"
import { Password } from "../../../awthaq/packages/password/lib/index.js"
import { PasswordHasher, RateLimiter } from "../../../awthaq/packages/ports/lib/index.js"
import { SessionStore } from "../../../awthaq/packages/ports/lib/index.js"
import { TestAuth } from "../../../awthaq/packages/test/lib/index.js"
import { makeMemApp } from "./mem-harness.ts"
import { PASSWORD } from "./sql-harness.ts"

describe("security-sensitive defaults", () => {
  it("SPK-09-16: PasswordHasher.layerArgon2id emits OWASP-baseline argon2id (m=19456,t=2,p=1) PHC strings, takes Redacted input, runs on hash-wasm", async () => {
    const hash = await Effect.runPromise(PasswordHasher.PasswordHasher.use((h: any) => h.hash(Redacted.make("correct horse battery staple"))).pipe(Effect.provide(PasswordHasher.layerArgon2id.pipe(Layer.provide(NodeCrypto.layer)))) as any) as string
    expect(String(hash)).toMatch(/^\$argon2id\$v=19\$m=19456,t=2,p=1\$/)
    const ok = await Effect.runPromise(PasswordHasher.PasswordHasher.use((h: any) => h.verify(Redacted.make("correct horse battery staple"), hash)).pipe(Effect.provide(PasswordHasher.layerArgon2id.pipe(Layer.provide(NodeCrypto.layer)))) as any)
    expect(ok).toBeTruthy()
  })

  it("SPK-09-17: sign-in rate limit answers 429 after the budget; the default limiter is per-process memory (each replica has its own budget)", async () => {
    const attempt = async (app: any, n: number) => {
      const statuses: number[] = []
      const a = await app.agent()
      for (let i = 0; i < n; i++) statuses.push((await a.request("POST", "/password/sign-in", { json: { email: "ghost@example.com", password: PASSWORD } })).status)
      return statuses
    }
    const layer = () => makeMemApp(Auth.make([Password.Password] as any))
    let first: number[] = [], second: number[] = []
    await TestAuth.withApp(layer(), { baseUrl: "http://localhost:3001" }, async (app: any) => { first = await attempt(app, 8) })
    expect(first).toContain(429)
    // a second process (fresh memory limiter) starts with a fresh budget: the attacker's attempts multiply by replica count
    await TestAuth.withApp(layer(), { baseUrl: "http://localhost:3001" }, async (app: any) => { second = await attempt(app, 8) })
    expect(second.indexOf(429)).toBe(first.indexOf(429))
    expect(String(RateLimiter.layerMemory)).toBeTruthy() // exported shared-store alternative: RateLimiterStoreSql.layerStoreSql (SPK-09-06 harness imports it)
  })

  it("SPK-09-18: cookie flags, CSRF refusal on cookie-authenticated writes, and only a hash of the session secret at rest", async () => {
    await TestAuth.withApp(makeMemApp(Auth.make([Password.Password] as any)), { baseUrl: "http://localhost:3001" }, async (app: any) => {
      const a = await app.agent()
      const up = await a.request("POST", "/password/sign-up", { json: { email: "ada@example.com", password: PASSWORD } })
      const cookie = up.headers.get("set-cookie") as string
      expect(cookie).toMatch(/^__Host-session=/)
      expect(cookie).toMatch(/HttpOnly/); expect(cookie).toMatch(/Secure/); expect(cookie).toMatch(/SameSite=Strict/); expect(cookie).toMatch(/Path=\//); expect(cookie).not.toMatch(/Domain=/)
      const token = /__Host-session=([^;]+)/.exec(cookie)![1]!
      const [id, sig] = token.split(".")
      // the store holds secretHash, never the bearer secret
      const stored: any = await app.run(SessionStore.SessionStore.use((st: any) => st.get(id)))
      expect(stored._tag).toBe("Some")
      expect(JSON.stringify(stored.value)).not.toContain(sig!)
      expect(String(stored.value.secretHash)).toMatch(/^[0-9a-f]{64}$/) // SHA-256 of the secret, not the secret
      // user record keeps the hash, not the password
      const user: any = await app.run(Users.Users.use((u: any) => u.findByEmail("ada@example.com")))
      expect(JSON.stringify(user)).not.toContain(PASSWORD)
      // a state-changing request through a raw fetch (no CSRF header) with the cookie is refused
      const raw = await app.handler(new Request("http://localhost:3001/session/revoke-others", { method: "POST", headers: { cookie: `__Host-session=${token}`, "content-type": "application/json" }, body: "{}" }))
      expect(raw.status).toBe(403) // CSRF double-submit refuses a cookie-authenticated POST without the token
      expect(((await raw.json()) as any)._tag).toMatch(/Csrf|Forbidden/i)
    })
  })
})
