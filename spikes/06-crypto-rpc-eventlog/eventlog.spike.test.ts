import { describe, it, expect } from "vitest"
import { Context, Effect, Layer, Ref, Schema, Exit } from "effect"
import * as EventGroup from "effect/eventlog/EventGroup"
import * as EventJournal from "effect/eventlog/EventJournal"
import * as EventLog from "effect/eventlog/EventLog"
import * as EventLogEncryption from "effect/eventlog/EventLogEncryption"
import * as SqlEventJournal from "effect/eventlog/SqlEventJournal"
import * as SqliteClient from "@effect/sql-sqlite-node/SqliteClient"

const enc = (s: string) => new TextEncoder().encode(s)
const dec = (u: Uint8Array) => new TextDecoder().decode(u)
const memJournal = EventJournal.layerMemory
const sqlJournal = SqlEventJournal.layer().pipe(Layer.provide(SqliteClient.layer({ filename: ":memory:" })))

const J = EventJournal.EventJournal
const put = (j: EventJournal.EventJournal["Service"], event: string, pk: string, text: string) =>
  j.write({ event, primaryKey: pk, payload: enc(text), effect: (e) => Effect.succeed(e) })

// One-directional pump from journal `from` (which knows `target` as a remote) into journal `to` (which knows `source`).
// Bridger-like: the "server" sequence is a counter owned by the pump.
const makeLink = () => {
  const remoteA = EventJournal.makeRemoteIdUnsafe() // how B names A
  const remoteB = EventJournal.makeRemoteIdUnsafe() // how A names B
  let seq = 0
  const log: Array<{ entryId: string; conflicts: number }> = []
  const push = (from: EventJournal.EventJournal["Service"], fromRemote: EventJournal.RemoteId, to: EventJournal.EventJournal["Service"], toRemote: EventJournal.RemoteId, ackFirst?: number) =>
    from.withRemoteUncommited(fromRemote, (entries) => Effect.gen(function* () {
      const remoteEntries = entries.map((entry) => new EventJournal.RemoteEntry({ remoteSequence: seq++, entry }, { disableChecks: true }))
      const res = yield* to.writeFromRemote({
        remoteId: toRemote, entries: remoteEntries,
        effect: (batch) => Effect.sync(() => { for (const b of batch) log.push({ entryId: b.entry.idString, conflicts: b.conflicts.length }) })
      })
      yield* from.writeRemoteAcks({ remoteId: fromRemote, acks: remoteEntries.map((r) => ({ entryId: r.entry.id, sequence: r.remoteSequence })), firstSequence: ackFirst })
      return { sent: remoteEntries.length, dup: res.duplicateEntries.length }
    }))
  return { remoteA, remoteB, push, log }
}

for (const [name, layer] of [["memory", memJournal], ["sqlite", sqlJournal]] as const) {
  describe(`SPK-06 eventlog journal (${name})`, () => {
    const run = <A>(e: Effect.Effect<A, any, any>) => Effect.runPromise(Effect.scoped(e.pipe(Effect.provide(layer))) as Effect.Effect<A>)

    it(`SPK-06-16[${name}]: two journals sync; no echo back; redelivery is idempotent; ack cursor advances only across contiguous sequences`, async () => {
      const r = await run(Effect.gen(function* () {
        const a = yield* J, link = makeLink()
        // b is a second journal instance: for sqlite reuse the same layer via fresh scope
        const b = yield* Effect.map(Layer.build(Layer.fresh(layer)), (c) => Context.get(c, J))
        yield* put(a, "Created", "k1", "a1"); yield* put(a, "Created", "k2", "a2")
        const first = yield* link.push(a, link.remoteB, b, link.remoteA)
        const bEntries = (yield* b.entries).map((e) => dec(e.payload))
        const nextA = yield* a.nextRemoteSequence(link.remoteB)
        const echo = yield* link.push(b, link.remoteA, a, link.remoteB) // B -> A: nothing, imported entries are not echoed
        const emptyPush = yield* link.push(a, link.remoteB, b, link.remoteA)
        // redelivery of the same entries to B: duplicates reported, not re-applied
        const aEntries = yield* a.entries
        const redeliver = yield* b.writeFromRemote({
          remoteId: link.remoteA, entries: aEntries.map((entry, i) => new EventJournal.RemoteEntry({ remoteSequence: 100 + i, entry }, { disableChecks: true })),
          effect: () => Effect.void
        })
        // ack with a gap does not advance: acks 5,6 when cursor is 2 and firstSequence undefined
        yield* a.writeRemoteAcks({ remoteId: link.remoteB, acks: [{ entryId: aEntries[0]!.id, sequence: 5 }] })
        const nextAfterGap = yield* a.nextRemoteSequence(link.remoteB)
        return { first, bEntries, nextA, echo: Option_isNone(echo), emptyPush: Option_isNone(emptyPush), dups: redeliver.duplicateEntries.length, bCount: (yield* b.entries).length, nextAfterGap }
      }))
      expect(r.first).toMatchObject({ _tag: "Some", value: { sent: 2, dup: 0 } })
      expect(r.bEntries).toEqual(["a1", "a2"])
      expect(r.nextA).toBe(2)
      expect(r.echo).toBe(true)
      expect(r.emptyPush).toBe(true)
      expect(r.dups).toBe(2)
      expect(r.bCount).toBe(2)
      expect(r.nextAfterGap).toBe(2)
    })

    it(`SPK-06-17[${name}]: concurrent writes to the same (event, primaryKey): journal keeps both; handler receives conflicts; LWW is by uuidv7 id, so a fast clock wins`, async () => {
      const r = await run(Effect.gen(function* () {
        const a = yield* J, b = yield* Effect.map(Layer.build(Layer.fresh(layer)), (c) => Context.get(c, J)), link = makeLink()
        yield* put(a, "SetName", "user1", "from-A")
        yield* Effect.sleep("5 millis")
        yield* put(b, "SetName", "user1", "from-B-later")
        yield* link.push(a, link.remoteB, b, link.remoteA)
        yield* link.push(b, link.remoteA, a, link.remoteB)
        const winnerOf = (es: ReadonlyArray<EventJournal.Entry>) => dec(es.filter((e) => e.primaryKey === "user1").sort(EventJournal.Entry.Order).at(-1)!.payload)
        const aWin = winnerOf(yield* a.entries), bWin = winnerOf(yield* b.entries)
        const conflictsSeen = link.log.map((l) => l.conflicts)
        // Clock skew: C writes "from-C-skewed" *earlier in real time* but with a clock 1h ahead; it beats all later honest writes.
        const c = yield* Effect.map(Layer.build(Layer.fresh(layer)), (c) => Context.get(c, J))
        yield* c.write({ event: "SetName", primaryKey: "user1", payload: enc("from-C-skewed"), effect: () => Effect.void })
        const skewedId = EventJournal.makeEntryIdUnsafe({ msecs: Date.now() + 3_600_000 })
        // The journal assigns ids itself (no injection point on write): emulate a skewed peer by importing an entry with a future id.
        const link2 = makeLink()
        yield* put(a, "SetName", "user1", "from-A-honest-latest")
        yield* a.writeFromRemote({ remoteId: link2.remoteA, entries: [new EventJournal.RemoteEntry({ remoteSequence: 0, entry: new EventJournal.Entry({ id: skewedId, event: "SetName", primaryKey: "user1", payload: enc("from-C-skewed") }, { disableChecks: true }) }, { disableChecks: true })], effect: () => Effect.void })
        const finalWinner = winnerOf(yield* a.entries)
        return { aWin, bWin, conflictsSeen, finalWinner }
      }))
      expect(r.aWin).toBe("from-B-later"); expect(r.bWin).toBe("from-B-later") // converges: deterministic by id
      expect(r.conflictsSeen.some((n) => n > 0)).toBe(true) // conflicts are surfaced to the effect, resolution is the handler's job
      expect(r.finalWinner).toBe("from-C-skewed") // skewed clock beats later honest write: no HLC, no causality
    })

    it(`SPK-06-18[${name}]: late-arriving entry is inserted by id BEFORE already-present entries: journal order is not per-origin contiguous arrival order`, async () => {
      const r = await run(Effect.gen(function* () {
        const a = yield* J, link = makeLink()
        yield* put(a, "E", "x", "newer")
        const older = new EventJournal.Entry({ id: EventJournal.makeEntryIdUnsafe({ msecs: Date.now() - 60_000 }), event: "E", primaryKey: "y", payload: enc("older-arrives-late") }, { disableChecks: true })
        yield* a.writeFromRemote({ remoteId: link.remoteA, entries: [new EventJournal.RemoteEntry({ remoteSequence: 0, entry: older }, { disableChecks: true })], effect: () => Effect.void })
        return (yield* a.entries).map((e) => dec(e.payload))
      }))
      // Consumers that keep a cursor on "position in journal" (an inbox watermark) would miss the late entry.
      expect(r).toEqual(["older-arrives-late", "newer"])
    })
  })
}
const Option_isNone = (o: any) => o._tag === "None"

describe("SPK-06 eventlog runtime", () => {
  const UserGroup = EventGroup.empty.add({ tag: "NameSet", primaryKey: (p: { id: string; name: string }) => p.id, payload: Schema.Struct({ id: Schema.String, name: Schema.String }), error: Schema.String })
  const schema = EventLog.schema(UserGroup)
  const mk = (handled: Ref.Ref<string[]>, fail: boolean) =>
    EventLog.layer(schema, EventLog.group(UserGroup, (h) => h.handle("NameSet", ({ payload }) => fail ? Effect.fail("rejected") : Ref.update(handled, (xs) => [...xs, payload.name]))).pipe(Layer.provide(EventLog.layerRegistry))).pipe(
      Layer.provide(EventJournal.layerMemory),
      Layer.provide(Layer.effect(EventLog.Identity, EventLog.makeIdentity).pipe(Layer.provide(EventLogEncryption.layerSubtle))))

  it("SPK-06-19: EventLog.write runs the typed handler first and commits the entry only if it succeeds (ack-after-handler, not an outbox)", async () => {
    const r = await Effect.runPromise(Effect.gen(function* () {
      const handled = yield* Ref.make<string[]>([])
      const ok = yield* Effect.gen(function* () {
        const log = yield* EventLog.EventLog
        yield* log.write({ schema, event: "NameSet", payload: { id: "1", name: "n" } })
        return (yield* log.entries).length
      }).pipe(Effect.provide(mk(handled, false)))
      const bad = yield* Effect.gen(function* () {
        const log = yield* EventLog.EventLog
        const x = yield* Effect.exit(log.write({ schema, event: "NameSet", payload: { id: "1", name: "n" } }))
        return { failed: Exit.isFailure(x), committed: (yield* log.entries).length }
      }).pipe(Effect.provide(mk(handled, true)))
      return { ok, bad, handled: yield* Ref.get(handled) }
    }) as Effect.Effect<any>)
    expect(r.ok).toBe(1); expect(r.bad).toEqual({ failed: true, committed: 0 }); expect(r.handled).toEqual(["n"])
  })

  it("SPK-06-20: encryption: batch AES-256-GCM, key derived from identity root secret, AAD = storeId + entry ids; server sees entry ids (uuidv7 => write time) + IV; wrong identity / wrong store = defect", async () => {
    const r = await Effect.runPromise(Effect.gen(function* () {
      const e = yield* EventLogEncryption.EventLogEncryption
      const id1 = yield* e.generateIdentity, id2 = yield* e.generateIdentity
      const entry = new EventJournal.Entry({ id: EventJournal.makeEntryIdUnsafe(), event: "PersonUpdated", primaryKey: "subject-9", payload: enc("pii") }, { disableChecks: true })
      const [b1] = yield* e.encrypt(id1, "store-A", [entry])
      const [b2] = yield* e.encrypt(id1, "store-A", [entry])
      const asText = Buffer.from(b1!.encryptedBatch).toString("utf8")
      const rb = { ...b1!, sequence: 0 }
      const ok = yield* e.decrypt(id1, "store-A", [rb])
      const wrongId = yield* Effect.exit(e.decrypt(id2, "store-A", [rb]))
      const wrongStore = yield* Effect.exit(e.decrypt(id1, "store-B", [rb]))
      const t = b1!.encryptedBatch.slice(); t[3]! ^= 1
      const tam = yield* Effect.exit(e.decrypt(id1, "store-A", [{ ...rb, encryptedBatch: t }]))
      const isDie = (x: Exit.Exit<unknown, unknown>) => Exit.isFailure(x) && (x.cause as any).reasons[0]._tag === "Die"
      return { distinctIv: Buffer.from(b1!.iv).toString("hex") !== Buffer.from(b2!.iv).toString("hex"), leaks: asText.includes("PersonUpdated") || asText.includes("subject-9"), ev: ok[0]!.entry.event, wrongId: isDie(wrongId), wrongStore: isDie(wrongStore), tam: isDie(tam), identityKeys: Object.keys(id1), idLeaksTime: entry.createdAtMillis > 0 }
    }).pipe(Effect.provide(EventLogEncryption.layerSubtle)) as Effect.Effect<any>)
    expect(r.distinctIv).toBe(true); expect(r.leaks).toBe(false); expect(r.ev).toBe("PersonUpdated")
    expect(r.wrongId && r.wrongStore && r.tam).toBe(true) // failures are defects (die), not typed errors
    expect(r.idLeaksTime).toBe(true)
    expect(r.identityKeys.sort()).toEqual(["privateKey", "publicKey"]) // one root secret per identity: no per-subject keys, no rotation, no shredding
  })
})
