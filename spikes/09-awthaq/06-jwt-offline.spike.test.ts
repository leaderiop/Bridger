// @ts-nocheck -- awthaq's .d.ts resolve their own effect@4.1.2 types: type-level dual copy (see RESULT.md SPK-09-02)
// SPK-09-10 .. 14: offline verification of awthaq JWTs on a hub/terminal; JWKS caching, key rotation, revocation latency.
import "./effect-copies.ts"
import { describe, expect, it } from "vitest"
import * as Duration from "effect/Duration"
import * as Effect from "effect/Effect"
import * as Exit from "effect/Exit"
import * as Layer from "effect/Layer"
import * as HttpClient from "effect/http/HttpClient"
import * as HttpClientError from "effect/http/HttpClientError"
import * as HttpClientResponse from "effect/http/HttpClientResponse"
import * as NodeCrypto from "@effect/platform-node/NodeCrypto"
import { Auth, Sessions } from "../../../awthaq/packages/core/lib/index.js"
import { Password } from "../../../awthaq/packages/password/lib/index.js"
import { Jwt, JwtConfig, JwtCodec, KeyRing, Verify } from "../../../awthaq/packages/jwt/lib/index.js"
import { TestAuth } from "../../../awthaq/packages/test/lib/index.js"
import { makeMemApp } from "./mem-harness.ts"
import { PASSWORD } from "./sql-harness.ts"

const ISS = "https://auth.bridger.test"
const layer = () => makeMemApp(Auth.make([Password.Password, Jwt.Jwt] as any), JwtConfig.config({ issuer: ISS }))
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

/** A stand-in for the cloud's /jwt/jwks that can be switched offline, and counts fetches. */
const flakyCloud = (jwks: { current: string }) => {
  const state = { online: true, fetches: 0 }
  const client = Layer.succeed(
    HttpClient.HttpClient,
    HttpClient.make((req) => {
      state.fetches++
      if (!state.online) return Effect.fail(new HttpClientError.HttpClientError({ reason: new HttpClientError.TransportError({ request: req }) }))
      return Effect.succeed(HttpClientResponse.fromWeb(req, new Response(jwks.current, { status: 200, headers: { "content-type": "application/json" } })))
    }),
  )
  return { state, client }
}

describe("jwt plugin: offline verification", () => {
  it("SPK-09-10: pinned keys verify offline with no HTTP at all; the lite verifier survives cloud loss only for cacheTtl (no stale-if-error)", async () => {
    await TestAuth.withApp(layer(), { baseUrl: "http://localhost:3001" }, async (app: any) => {
      const ada = await app.agent()
      await ada.request("POST", "/password/sign-up", { json: { email: "ada@example.com", password: PASSWORD } })
      const token = (await (await ada.request("POST", "/jwt/token", { json: {} })).json()).token as string
      const jwksText = await (await app.request("GET", "/jwt/jwks")).text()
      const jwks = JSON.parse(jwksText)

      // (a) hub with the issuer's public key pinned at provisioning time: no network, no awthaq runtime
      const keys = jwks.keys.map((k: any) => ({ kid: k.kid, alg: k.alg, publicKeyJwk: k }))
      const claims = await Effect.runPromise(JwtCodec.verify({ token, keys, algorithms: ["EdDSA"], issuer: ISS, audience: ISS, expectedTyp: "at+jwt" }))
      expect(claims["iss"]).toBe(ISS)
      expect(Object.keys(claims)).toEqual(expect.arrayContaining(["sub", "sid", "amr", "exp", "jti"]))
      expect(Object.keys(claims)).not.toContain("tenantId") // no tenant/company claim by default (JwtConfig.definePayload can add)
      // tampered token is refused offline too
      const bad = token.slice(0, -4) + (token.endsWith("AAAA") ? "BBBB" : "AAAA")
      expect(Exit.isFailure(await Effect.runPromiseExit(JwtCodec.verify({ token: bad, keys, algorithms: ["EdDSA"], issuer: ISS, audience: ISS, expectedTyp: "at+jwt" })))).toBe(true)

      // (b) lite verifier against a JWKS URL that goes dark
      const cloud = flakyCloud({ current: jwksText })
      const program = Effect.gen(function* () {
        const v = yield* Verify.makeVerifier({ jwksUrl: `${ISS}/jwt/jwks`, issuer: ISS, audience: ISS, algorithms: ["EdDSA"], cacheTtl: Duration.millis(150), minRefetchInterval: Duration.millis(10) })
        const first = yield* Effect.exit(v.verify(token))
        cloud.state.online = false
        const duringTtl = yield* Effect.exit(v.verify(token))
        yield* Effect.promise(() => sleep(250))
        const afterTtl = yield* Effect.exit(v.verify(token))
        return { first, duringTtl, afterTtl }
      }).pipe(Effect.provide(cloud.client))
      const r = await Effect.runPromise(program)
      expect(Exit.isSuccess(r.first)).toBe(true)
      expect(Exit.isSuccess(r.duringTtl)).toBe(true) // cached key set carries the offline window
      expect(Exit.isFailure(r.afterTtl)).toBe(true) // characterization: TTL expiry + dead cloud = hard refuse, no stale-if-error
      expect(JSON.stringify((r.afterTtl as any).cause)).toContain("jwks fetch failed")
    })
  })

  it("SPK-09-11: rotation: old tokens keep verifying through the grace period; an offline verifier cannot learn a NEW kid", async () => {
    await TestAuth.withApp(layer(), { baseUrl: "http://localhost:3001" }, async (app: any) => {
      const ada = await app.agent()
      await ada.request("POST", "/password/sign-up", { json: { email: "ada@example.com", password: PASSWORD } })
      const mint = async () => (await (await ada.request("POST", "/jwt/token", { json: {} })).json()).token as string
      const jwksNow = async () => (await app.request("GET", "/jwt/jwks")).text()
      const t1 = await mint()
      const jwks1 = await jwksNow()
      await app.run(KeyRing.rotateNow().pipe(Effect.provide(NodeCrypto.layer))) // SecureRandom is a host port, not in the app output
      const t2 = await mint()
      const jwks2 = await jwksNow()
      const kid = (t: string) => JSON.parse(Buffer.from(t.split(".")[0]!, "base64url").toString()).kid
      expect(kid(t1)).not.toBe(kid(t2))
      expect(JSON.parse(jwks2).keys.map((k: any) => k.kid)).toEqual(expect.arrayContaining([kid(t1), kid(t2)])) // grace: both published

      const cloud = flakyCloud({ current: jwks1 })
      const r = await Effect.runPromise(Effect.gen(function* () {
        const v = yield* Verify.makeVerifier({ jwksUrl: `${ISS}/jwt/jwks`, issuer: ISS, audience: ISS, algorithms: ["EdDSA"], cacheTtl: Duration.minutes(10), minRefetchInterval: Duration.millis(10) })
        yield* v.verify(t1) // warm the cache with the PRE-rotation JWKS
        cloud.state.online = false
        const oldOffline = yield* Effect.exit(v.verify(t1))
        const newOffline = yield* Effect.exit(v.verify(t2)) // unknown kid, cloud unreachable
        return { oldOffline, newOffline }
      }).pipe(Effect.provide(cloud.client)))
      expect(Exit.isSuccess(r.oldOffline)).toBe(true)
      expect(Exit.isFailure(r.newOffline)).toBe(true) // terminal cannot accept tokens signed after rotation until it has refetched JWKS online
    })
  })

  it("SPK-09-12: revocation latency: a revoked session's JWT still passes the offline verifier until exp; verifyLive (online) refuses it", async () => {
    await TestAuth.withApp(layer(), { baseUrl: "http://localhost:3001" }, async (app: any) => {
      const ada = await app.agent()
      await ada.request("POST", "/password/sign-up", { json: { email: "ada@example.com", password: PASSWORD } })
      const token = (await (await ada.request("POST", "/jwt/token", { json: {} })).json()).token as string
      const claims = JSON.parse(Buffer.from(token.split(".")[1]!, "base64url").toString())
      const ttlSeconds = claims.exp - claims.iat
      expect(ttlSeconds).toBe(900) // default ttl 15 min = the kill-switch latency for stateless verification

      await app.run(Sessions.Sessions.use((s: any) => s.revoke(claims.sid, "admin")))
      const stateless: any = await app.run(Jwt.Jwt.use((j: any) => Effect.exit(j.verify(token))))
      expect(Exit.isSuccess(stateless)).toBe(true) // still valid after revocation
      const live: any = await app.run(Jwt.Jwt.use((j: any) => Effect.exit(j.verifyLive(token))))
      expect(Exit.isFailure(live)).toBe(true) // needs Sessions: online only
    })
  })
})
void HttpClientError
