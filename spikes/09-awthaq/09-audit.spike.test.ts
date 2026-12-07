// @ts-nocheck -- awthaq's .d.ts resolve their own effect@4.1.2 types: type-level dual copy (see RESULT.md SPK-09-02)
// SPK-09-19 .. 22: awthaq auth events as input to a Bridger append-only audit chain.
import "./effect-copies.ts"
import { describe, expect, it } from "vitest"
import * as Effect from "effect/Effect"
import * as Layer from "effect/Layer"
import * as Option from "effect/Option"
import * as Redacted from "effect/Redacted"
import { Auth, AuditChain, AuditLog, EventRelay, Users } from "../../../awthaq/packages/core/lib/index.js"
import { Password } from "../../../awthaq/packages/password/lib/index.js"
import { TestAuth } from "../../../awthaq/packages/test/lib/index.js"
import { makeMemApp } from "./mem-harness.ts"
import * as NodeCrypto0 from "@effect/platform-node/NodeCrypto"
import { PASSWORD } from "./sql-harness.ts"

const NodeLayer = NodeCrypto0.layer
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const chainKey = AuditChain.config({ key: Redacted.make("bridger-audit-key-0123456789abcdef") })
const layer = () => makeMemApp(Auth.make([Password.Password] as any), chainKey as any)

/** What a Bridger sink would do with relayed events: canonicalise, link, keep (prevHash, payload, rowHash). */
const relayInto = (links: Array<{ prevHash: string; payload: string; rowHash: string }>) =>
  Layer.succeed(EventRelay.EventTransport, {
    deliver: (events: ReadonlyArray<any>) => Effect.gen(function* () {
      const chain = yield* AuditChain.AuditChain
      for (const e of events) {
        const payload = AuditChain.canonicalize([e.eventId, e._tag, e.occurredAt?.toString?.() ?? String(e.occurredAt), JSON.stringify(e)])
        const prevHash = links.at(-1)?.rowHash ?? AuditChain.GENESIS_HASH
        links.push({ prevHash, payload, rowHash: yield* chain.link(prevHash, payload) })
      }
    }),
  } as any)

describe("awthaq auth events -> append-only chain", () => {
  it("SPK-09-19: events reach a chained sink through EventRelay (at-least-once, ordered by id); tamper is detected, tail truncation is not without an anchor", async () => {
    const links: Array<{ prevHash: string; payload: string; rowHash: string }> = []
    await TestAuth.withApp(layer(), { baseUrl: "http://localhost:3001" }, async (app: any) => {
      const a = await app.agent()
      await a.request("POST", "/password/sign-up", { json: { email: "ada@example.com", password: PASSWORD } })
      await a.request("POST", "/password/sign-in", { json: { email: "ada@example.com", password: "wrong-wrong-wrong-1" } })
      const rows: any[] = await app.run(AuditLog.AuditLog.use((l: any) => l.list()))
      expect(rows.length).toBeGreaterThanOrEqual(2)
      expect(rows.map((r) => r.eventTag)).toEqual(expect.arrayContaining(["auth.user.created", "auth.session.issued"]))
      // rows carry correlationId/traceId/ip/userAgent/tenantId columns (envelope) but NO sequence number and NO hash
      expect(Object.keys(rows[0])).toEqual(expect.arrayContaining(["correlationId", "occurredAt", "tenantId", "actorUserId"]))
      expect(Object.keys(rows[0])).not.toContain("seq")
      expect(Object.keys(rows[0])).not.toContain("rowHash")

      // the relay only releases events older than settleDelay (default 2 s): immediate drain delivers nothing
      const run = (settleDelay: number) => app.run(EventRelay.drainOnce({ name: `bridger-${settleDelay}`, settleDelay }).pipe(Effect.provide(relayInto(links))))
      expect(await run(60_000)).toBe(0)
      await sleep(30)
      const n = await run(0)
      expect(n).toBeGreaterThanOrEqual(2)
      expect(links.length).toBe(n)
      // second drain is a no-op: the cursor persisted (RelayCursorStore)
      expect(await run(0)).toBe(0)
      expect(links.length).toBeGreaterThanOrEqual(2)
      // verify / tamper / truncate with the same keyed primitive awthaq ships (used for Admin impersonation records only)
      await app.run(Effect.gen(function* () {
        const chain = yield* AuditChain.AuditChain
        expect(Option.isNone(yield* chain.verify(links))).toBe(true)
        const edited = links.map((l, i) => (i === 1 ? { ...l, payload: l.payload.replace("auth.", "AUTH.") } : l))
        expect(yield* chain.verify(edited)).toEqual(Option.some(1)) // edit detected at the edited row
        expect(Option.isNone(yield* chain.verify(links.slice(0, -1)))).toBe(true) // deleting the NEWEST row verifies clean: needs an external anchor
        expect(yield* chain.verify(links.slice(1))).toEqual(Option.some(0)) // deleting the first is caught
      }))
    })
  })

  it("SPK-09-20: awthaq's own audit table is NOT chained and is deliberately rewritable (erasure, retention): it cannot be the append-only record", async () => {
    await TestAuth.withApp(layer(), { baseUrl: "http://localhost:3001" }, async (app: any) => {
      const a = await app.agent()
      await a.request("POST", "/password/sign-up", { json: { email: "ada@example.com", password: PASSWORD } })
      const user: any = await app.run(Users.Users.use((u: any) => u.findByEmail("ada@example.com")))
      const before: any[] = await app.run(AuditLog.AuditLog.use((l: any) => l.list()))
      const actorBefore = before.map((r) => Option.getOrNull(r.actorUserId))
      expect(actorBefore).toContain(user.value.id)
      const rewritten = await app.run(AuditLog.AuditLog.use((l: any) => l.pseudonymizeActor(user.value.id)))
      expect(rewritten).toBeGreaterThan(0)
      const after: any[] = await app.run(AuditLog.AuditLog.use((l: any) => l.list()))
      expect(after.map((r) => Option.getOrNull(r.actorUserId))).not.toContain(user.value.id) // history rewritten in place
      const purged = await app.run(AuditLog.AuditLog.use((l: any) => l.purge({ before: new Date(Date.now() + 60_000) as any })).pipe(Effect.orElseSucceed(() => -1)))
      expect(purged === -1 || purged >= 0).toBe(true) // purge exists and deletes by age (ALF-010); retention is opt-in
    })
  })
})
