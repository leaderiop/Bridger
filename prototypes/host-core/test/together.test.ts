// The four changes in one small application (CCR-BR-042, CCR-RM-013, CCR-CM-012, CCR-LD-013). Evidences no requirement.
// A desk works offline and is updated twice, once badly; the office decides each order once with what two plugins propose, one of them a supplier's in a
// locked process that keeps dying; the order then leaves through the host. Real files, real SQLite, real processes, real loopback HTTP.
import { generateKeyPairSync, sign } from "node:crypto"
import { existsSync, mkdtempSync, rmSync } from "node:fs"
import { createServer } from "node:http"
import { tmpdir } from "node:os"
import { join } from "node:path"
import type { DatabaseSync } from "node:sqlite"
import { fileURLToPath } from "node:url"
import { build } from "esbuild"
import { Context, Effect, Exit, Layer, Redacted, Schema, Semaphore } from "effect"
import { afterEach, expect, it } from "vitest"
import { Contract } from "../src/contract.js"
import type { Actor } from "../src/gxp.js"
import { packageDigest, Statement, type Package } from "../src/loader.js"
import { makeOutbound, outboundCallbacks } from "../src/outbound.js"
import { define, type AnyPlugin } from "../src/plugin.js"
import { openProcess } from "../src/process-adapter.js"
import { Proposals } from "../src/proposals.js"
import * as Registry from "../src/registry.js"
import { remoteProxy } from "../src/remoteproxy.js"
import { makeAuthority, makeOutbox, type AuthorityRecord, type DispatchFailure, type OutboxEntry, type RequestSpec } from "../src/requests.js"
import { openUpdates, startApart, type Updates } from "../src/updates.js"
import { idle, stateOf, withHost } from "./fixtures.js"

const { DatabaseSync: Database } = process.getBuiltinModule("node:sqlite")
const cleanups: Array<() => void> = []
afterEach(() => { for (const f of cleanups.splice(0).reverse()) f() })
const folder = () => { const d = mkdtempSync(join(tmpdir(), "bridger-together-")); cleanups.push(() => rmSync(d, { recursive: true, force: true })); return d }

const stored = <R extends { requestId: string; revision: number }>(db: DatabaseSync) => {
  db.exec("create table if not exists request(seq integer primary key autoincrement, id text unique, rev int, body text)")
  const one = Semaphore.makeUnsafe(1), read = (r: unknown) => r === undefined ? undefined : JSON.parse((r as { body: string }).body) as R
  return {
    transaction: <A, E>(f: (tx: DatabaseSync) => Effect.Effect<A, E>) => one.withPermits(1)(Effect.uninterruptibleMask((restore) => Effect.gen(function* () {
      db.exec("begin immediate"); const x = yield* Effect.exit(restore(f(db))); db.exec(Exit.isSuccess(x) ? "commit" : "rollback"); return yield* x }))),
    get: (tx: DatabaseSync, id: string) => Effect.sync(() => read(tx.prepare("select body from request where id=?").get(id))),
    save: (tx: DatabaseSync, r: R, expected: number) => Effect.sync(() => (expected === 0
      ? tx.prepare("insert into request(id,rev,body) values(?,?,?) on conflict do nothing").run(r.requestId, r.revision, JSON.stringify(r))
      : tx.prepare("update request set rev=?, body=? where id=? and rev=?").run(r.revision, JSON.stringify(r), r.requestId, expected)).changes === 1),
    list: (tx: DatabaseSync) => Effect.sync(() => tx.prepare("select body from request order by seq").all().map((x) => read(x)!))
  }
}

const Order = Schema.Struct({ id: Schema.String, item: Schema.String, boxes: Schema.Int })
const Line = Schema.Struct({ article: Schema.String, cents: Schema.Int })
interface ReviewShape { readonly review: (o: typeof Order.Type) => Effect.Effect<ReadonlyArray<typeof Line.Type>, unknown> }
class ReviewKey extends Context.Service<ReviewKey, ReviewShape>()("example/Review@1") {}
const Review = Contract.proposal(ReviewKey, { version: "1.0.0", methods: { review: Contract.method({ payload: Order, success: Schema.Array(Line), error: Schema.Unknown }) } })
class Reviews extends Context.Service<Reviews, Registry.Registry<ReviewShape>>()("example/Reviews") {}
interface SupplierShape { readonly quote: (o: unknown) => Effect.Effect<number, unknown>; readonly order: (o: unknown) => Effect.Effect<number, unknown> }
class SupplierKey extends Context.Service<SupplierKey, SupplierShape>()("example/Supplier@1") {}
const Supplier = Contract.makeUnchecked(SupplierKey as never, { version: "1.0.0", methods: { quote: Contract.method({ payload: Schema.Unknown, success: Schema.Int }), order: Contract.method({ payload: Schema.Unknown, success: Schema.Int }) } } as never) as any

const v1: RequestSpec = { command: "order", version: 1, input: Schema.Struct({ item: Schema.String, qty: Schema.Int }) }
const v2: RequestSpec = { command: "order", version: 2, input: Schema.Struct({ item: Schema.String, boxes: Schema.Int }), upcast: { 1: (o: { item: string; qty: number }) => ({ item: o.item, boxes: o.qty }) } }
const ada: Actor = { id: "ada", kind: "user" }

/** A desk's release: opens the data, adds what its version needs. The bad one works on its trial and ruins the real data. */
const release = (version: string, bad = false): Package => ({ manifest: Buffer.from(JSON.stringify({ id: "desk", version, entry: "main.mjs" })), sbom: { format: "none", bytes: Buffer.from("{}") }, files: new Map([["main.mjs", Buffer.from(`
import { DatabaseSync } from "node:sqlite"
export const boot = (data) => { const db = new DatabaseSync(data + "/desk.db"); db.exec("create table if not exists applied(v text unique); insert or ignore into applied values('${version}')")
  if (${bad} && process.env.BRIDGER_TRIAL !== "1") { db.exec("drop table request"); db.close(); throw new Error("ruined") } db.close() }
if (process.env.BRIDGER_TRIAL === "1") boot(process.argv[2])`)]]) })

it("orders made offline across a failed and a good update are each decided once, reviewed by a dying supplier plugin, and placed once", async () => {
  const guest = (await build({ entryPoints: [fileURLToPath(new URL("./together-guest.ts", import.meta.url))], bundle: true, write: false, format: "esm", platform: "node", minify: true })).outputFiles[0]!.text
  const placed: Array<string> = [], server = createServer((req, res) => { req.resume().on("end", () => {
    const id = String(req.headers["idempotency-key"]); if (req.headers.authorization !== "Bearer key") return void res.writeHead(401).end()
    if (!placed.includes(id)) placed.push(id); if (placed.length % 5 === 0 && Math.random() < 0.5) return void req.socket.destroy(); res.end("{}") }) })          // recorded, and the answer lost
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r)); cleanups.push(() => { server.closeAllConnections(); server.close() })
  const origin = `http://127.0.0.1:${(server.address() as { port: number }).port}`

  // The desk, offline.
  const home = folder(), data = join(home, "data"), file = join(data, "desk.db"), keys = generateKeyPairSync("ed25519")
  let ids = 0, network: (raw: unknown) => Effect.Effect<unknown, unknown> = () => Effect.fail("offline")
  const inDesk = async <A>(f: (d: ReturnType<typeof makeOutbox<DatabaseSync>>) => Effect.Effect<A, unknown>) => { const db = new Database(file); try { return await Effect.runPromise(f(makeOutbox({ generation: () => Effect.succeed("g1"), store: stored<OutboxEntry>(db), send: (e) => network(e), newId: () => `r${++ids}`, now: () => 1, timeout: 5000 }))) } finally { db.close() } }
  const life = <A>(f: (u: Updates) => Effect.Effect<A, unknown>) => Effect.runPromise(Effect.scoped(Effect.flatMap(openUpdates({ root: join(home, "updates"), data, application: "desk", now: () => 1, trial: startApart({ timeout: 5000 }),
    policy: { id: "release", signers: [{ id: "p", scheme: "ed25519", key: (keys.publicKey.export({ format: "der", type: "spki" }) as Buffer).subarray(-32).toString("base64"), roles: ["publisher"] }], require: { threshold: 1 } } }), f)))
  const ready = (u: Updates, p: Package, version: string) => u.prepare({ package: p, snapshot: (to) => Effect.sync(() => { if (!existsSync(file)) return; const d = new Database(file); d.exec(`vacuum into '${join(to, "desk.db")}'`); d.close() }),
    signatures: [{ scheme: "ed25519", bytes: sign(null, Statement.signingInput(Statement.make({ statementType: "release", subject: { digest: packageDigest(p) }, id: "desk", version })), keys.privateKey) }] }).pipe(Effect.flatMap((r) => u.approve(r.digest)))
  const launch = () => life((u) => Effect.gen(function* () { const r = yield* u.start; const ok = yield* Effect.exit(Effect.promise(async () => ((await import(/* @vite-ignore */ `${r.entry}?${Math.random()}`)) as { boot: (d: string) => void }).boot(r.data))); yield* Exit.isSuccess(ok) ? u.confirm : u.fail("ruined"); return r }))
  await life((u) => ready(u, release("1.0.0"), "1.0.0")); await launch()
  for (let i = 0; i < 12; i++) await inDesk((d) => d.submit(v1, { item: "tile", qty: 1 + i }, { actorId: "ada" }))
  await life((u) => u.start.pipe(Effect.andThen(ready(u, release("1.1.0", true), "1.1.0"))))
  expect(await launch()).toMatchObject({ version: "1.1.0", unconfirmed: true }); expect(await launch()).toMatchObject({ version: "1.0.0", undone: { version: "1.1.0", problem: "ruined" } })
  expect(await inDesk((d) => d.entries("ada"))).toHaveLength(12)                                          // the ruined release took nothing with it
  await life((u) => u.start.pipe(Effect.andThen(ready(u, release("1.2.0"), "1.2.0")))); expect(await launch()).toMatchObject({ version: "1.2.0" })
  for (let i = 0; i < 12; i++) await inDesk((d) => d.submit(v2, { item: "tile", boxes: 1 + i }, { actorId: "ada", after: i === 0 ? ["r12"] : [] }))

  // The office.
  await withHost((host) => Effect.scoped(Effect.gen(function* () {
    const reviews = yield* Registry.make<ReviewShape>({ name: "reviews", contract: Review }), db = new Database(join(home, "office.db")); let retried = 0, ends = 0
    db.exec("create table orders(number int unique, id text unique, cents int, sent int default 0)")
    const outbound = makeOutbound({ timeout: 2000, rules: [{ origin, methods: ["POST"], paths: ["/orders/"], headers: ["idempotency-key"], credentials: { authorization: Redacted.make("Bearer key") } }] })
    yield* host.install(define({ id: "reviews", requires: [] as const, provides: [Reviews] as const, build: Layer.succeed(Reviews, reviews) }) as unknown as AnyPlugin)
    yield* host.install(remoteProxy({ id: "supplier", contract: Supplier, accepts: "^1.0", dial: openProcess(guest), heartbeat: { every: 200, missed: 5 }, backoff: 20, callbacks: outboundCallbacks(outbound), onEnd: () => { ends++ } }))
    const part = (id: string, requires: ReadonlyArray<unknown>, review: (s: SupplierShape) => ReviewShape["review"]) => define({ id, requires: [Reviews, ...requires] as never, provides: [] as const,
      build: Layer.effectDiscard(Effect.gen(function* () { const s = requires.length ? (yield* Supplier.contractKey) as SupplierShape : undefined!; yield* (yield* Reviews).add(id, { review: review(s) }, { implements: "1.0.0" }) })) as never }) as unknown as AnyPlugin
    yield* host.install(part("delivery", [], () => () => Effect.succeed([{ article: "delivery", cents: 5000 }])))
    yield* host.install(part("price", [Supplier], (s) => (o) => Effect.map(s.quote({ boxes: o.boxes, dieEvery: 4 }), (cents) => [{ article: o.item, cents }])))

    const authority = makeAuthority<DatabaseSync>({ generation: () => Effect.succeed({ id: "g1", restoring: false }), store: stored<AuthorityRecord>(db), now: () => 1, spec: (c) => c === "order" ? v2 : undefined, dispatch: (c) => Effect.gen(function* () {
      const got = yield* Proposals.collect(reviews, "review", { id: c.requestId, ...(c.input as { item: string; boxes: number }) }, { timeout: 3000, required: ["price", "delivery"] })
        .pipe(Effect.mapError((e): DispatchFailure => { retried++; return { _tag: "HandlerError", error: { _tag: e._tag }, retryable: true } }))
      const n = (c.tx.prepare("select coalesce(max(number),0)+1 n from orders").get() as { n: number }).n
      c.tx.prepare("insert into orders(number,id,cents) values(?,?,?)").run(n, c.requestId, got.proposals.flatMap((p) => p.value).reduce((s, l) => s + l.cents, 0)); return { number: n } }) })
    let turn = 0
    network = (raw) => Effect.gen(function* () { const t = ++turn; if (t % 7 === 0) return yield* Effect.fail("lost"); const a = yield* authority.receive(raw, ada); if (t % 5 === 0) return yield* Effect.fail("answer lost"); return a })

    const until = (what: string, f: Effect.Effect<boolean, unknown>) => Effect.gen(function* () { for (let i = 0; i < 200; i++) { yield* idle(host); if (yield* f) return; yield* Effect.sleep(20) } throw new Error(`never: ${what}`) })
    const up = Effect.map(stateOf(host, "price"), (s) => s === "active")
    yield* until("the supplier is there", up)
    yield* until("every request is decided", Effect.gen(function* () { yield* Effect.promise(() => inDesk((d) => d.flush("ada"))); return (yield* Effect.promise(() => inDesk((d) => d.entries("ada")))).every((e) => e.state === "accepted") }))
    const orders = db.prepare("select * from orders order by number").all() as Array<{ number: number; id: string; cents: number }>
    expect(orders.map((o) => o.number)).toEqual(Array.from({ length: 24 }, (_, i) => i + 1))
    expect(new Set(orders.map((o) => o.id)).size).toBe(24)
    for (const o of orders) { const k = Number(o.id.slice(1)); expect(o.cents).toBe(5000 + 700 * (k > 12 ? k - 12 : k)) }          // whole: never one plugin without the other
    expect(retried).toBeGreaterThan(0); expect(ends).toBeGreaterThan(0)

    // Placed after the decision, by the plugin that has no network, until the supplier has each one.
    yield* until("every order is placed", Effect.gen(function* () {
      for (const { id } of db.prepare("select id from orders where sent=0").all() as Array<{ id: string }>) {
        const x = yield* Effect.exit(host.use(Supplier, (s: SupplierShape) => s.order({ id, url: `${origin}/orders/${id}` })) as Effect.Effect<number, unknown>)
        if (Exit.isSuccess(x) && x.value === 200) db.prepare("update orders set sent=1 where id=?").run(id)
      }
      return (db.prepare("select count(*) c from orders where sent=0").get() as { c: number }).c === 0 }))
    expect([...placed].sort()).toEqual(orders.map((o) => o.id).sort())
    db.close()
  })) as never)
}, 60_000)
