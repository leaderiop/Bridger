// Updates at the next start (loader 10, BEH-LD-073–077, INV-LD-010): real files, real SQLite data, releases started in real processes, and a power cut at every disk operation.
import { generateKeyPairSync, sign as edSign } from "node:crypto"
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { Effect, Exit, Scope } from "effect"
import { afterEach, describe, expect, it, vi } from "vitest"
import { packageDigest, Statement, type Package, type Signature, type SignaturePolicy } from "../src/loader.js"
import { openUpdates, startApart, type UpdatesOptions } from "../src/updates.js"
import { errorOf } from "./p7fixtures.js"

// Each operation that changes the disk counts; the one numbered `cut` and all after it fail, as when the power goes.
const power = vi.hoisted(() => ({ ops: 0, cut: Infinity }))
vi.mock("node:fs/promises", async (original) => {
  const real = await original<typeof import("node:fs/promises")>()
  const counted = <F extends (...a: any) => any>(f: F, changes: (...a: any) => boolean = () => true): F => ((...a: any) => { if (changes(...a) && ++power.ops >= power.cut) return Promise.reject(new Error("power cut")); return f(...a) }) as F
  const cp: typeof real.cp = (from, to, o) => { if (power.ops + 1 === power.cut) { mkdirSync(String(to), { recursive: true }); writeFileSync(join(String(to), "orders.db"), "half") } return counted(real.cp)(from, to, o) }   // half a copy stays behind
  return { ...real, cp, rename: counted(real.rename), rm: counted(real.rm), mkdir: counted(real.mkdir), open: counted(real.open) }
})
const { DatabaseSync } = process.getBuiltinModule("node:sqlite")

const dirs: string[] = []
afterEach(() => { power.cut = Infinity; for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }) })
const keys = generateKeyPairSync("ed25519"), other = generateKeyPairSync("ed25519")
const raw = (k: typeof keys) => (k.publicKey.export({ format: "der", type: "spki" }) as Buffer).subarray(-32).toString("base64")
const policy: SignaturePolicy = { id: "release", signers: [{ id: "publisher", scheme: "ed25519", key: raw(keys), roles: ["publisher"] }], require: { threshold: 1 } }
const utf8 = (s: string) => new TextEncoder().encode(s)

/** An application in one file: it opens its orders, adds the column its version needs, and says so. */
const program = (version: string, body = "") => `
import { DatabaseSync } from "node:sqlite"
export const boot = (data) => {
  const db = new DatabaseSync(data + "/orders.db"); db.exec("create table if not exists orders(n int); create table if not exists applied(v text unique)")
  db.exec("begin; insert or ignore into applied values('${version}'); commit"); ${body}
  const seen = db.prepare("select group_concat(v) v from applied").get().v; db.close(); return seen
}
if (process.env.BRIDGER_TRIAL === "1") boot(process.argv[2])
`
const pack = (version: string, body = "", more: ReadonlyArray<readonly [string, string]> = [], id = "batylo"): Package => ({ manifest: utf8(JSON.stringify({ id, version, entry: "main.mjs" })), sbom: { format: "none", bytes: utf8("{}") }, files: new Map([["main.mjs", utf8(program(version, body))], ...more.map(([p, c]) => [p, utf8(c)] as const)]) })
const signed = (p: Package, k = keys, statementType = "release"): { package: Package; signatures: Signature[] } => {
  const m = JSON.parse(Buffer.from(p.manifest).toString()) as { id: string; version: string }
  return { package: p, signatures: [{ scheme: "ed25519", bytes: edSign(null, Statement.signingInput(Statement.make({ statementType, subject: { digest: packageDigest(p) }, id: m.id, version: m.version })), k.privateKey) }] }
}
const computer = () => {
  const home = mkdtempSync(join(tmpdir(), "bridger-upd-")); dirs.push(home)
  const root = join(home, "updates"), data = join(home, "data"), trials: string[] = []
  const snapshot = (to: string) => Effect.sync(() => { if (!existsSync(join(data, "orders.db"))) return; const d = new DatabaseSync(join(data, "orders.db")); try { d.exec(`vacuum into '${join(to, "orders.db")}'`) } finally { d.close() } })
  const options: UpdatesOptions = { root, data, application: "batylo", policy, now: () => 42, trial: (r) => Effect.sync(() => { trials.push(r.entry) }) }
  /** One run of the application: from launch to the end of the process. */
  const session = async <A>(f: (u: Effect.Success<ReturnType<typeof openUpdates>>) => Effect.Effect<A, unknown>, over: Partial<UpdatesOptions> = {}) =>
    Effect.runPromise(Effect.scoped(Effect.flatMap(openUpdates({ ...options, ...over }), f)))
  const prepare = (u: Effect.Success<ReturnType<typeof openUpdates>>, p: Package) => u.prepare({ ...signed(p), snapshot })
  const orders = () => { const d = new DatabaseSync(join(data, "orders.db")); try { return { n: (d.prepare("select count(*) c from orders").get() as { c: number }).c, applied: (d.prepare("select group_concat(v) v from applied").get() as { v: string }).v } } finally { d.close() } }
  const work = () => { const d = new DatabaseSync(join(data, "orders.db")); d.exec("insert into orders values(1)"); d.close() }
  /** Runs the real entry, as the launcher does. */
  const boot = (r: { entry: string; data: string }) => Effect.promise(async () => ((await import(/* @vite-ignore */ `${r.entry}?${Math.random()}`)) as { boot: (d: string) => string }).boot(r.data))
  /** 1.0.0 installed and confirmed, one order in it. */
  const installed = async () => { await session((u) => prepare(u, pack("1.0.0"))); await session((u) => u.start.pipe(Effect.tap(boot), Effect.andThen(u.confirm))); work() }
  return { root, data, trials, options, session, prepare, snapshot, orders, work, boot, installed }
}
const reasonOf = (x: Exit.Exit<unknown, unknown>) => { const e = errorOf(x) as { _tag: string; reason: string }; return `${e._tag}:${e.reason}` }

describe("a release is prepared beside the running one (BEH-LD-073, 074)", () => {
  it("installs, updates at the next start only once a person agreed, and keeps the work", async () => {
    const c = computer(); await c.installed()
    const next = await c.session((u) => Effect.gen(function* () {
      expect((yield* u.start).version).toBe("1.0.0"); const r = yield* c.prepare(u, pack("1.1.0")); expect(yield* u.approve("sha256:other")).toBe(false); return r
    }))
    expect(await c.session((u) => u.start)).toMatchObject({ version: "1.0.0", unconfirmed: false })
    await c.session((u) => u.approve(next.digest))
    const run = await c.session((u) => u.start.pipe(Effect.tap(c.boot), Effect.tap(() => u.confirm))); expect(run).toMatchObject({ version: "1.1.0", unconfirmed: true }); expect(run).not.toHaveProperty("undone")
    expect(c.orders()).toEqual({ n: 1, applied: "1.0.0,1.1.0" }); expect(await c.session((u) => u.start)).toMatchObject({ version: "1.1.0", unconfirmed: false })
  })
  it("refuses what is not signed for this, revoked, older, of another application, or impossible to keep as signed", async () => {
    const c = computer(); await c.installed(); const p = pack("1.1.0"), s = signed(p), tryIt = (r: object) => c.session((u) => Effect.exit(u.prepare({ ...s, snapshot: c.snapshot, ...r }))).then(reasonOf)
    expect(await tryIt({ signatures: [] })).toBe("UpdateRefused:signature"); expect(await tryIt(signed(p, other))).toBe("UpdateRefused:signature"); expect(await tryIt(signed(p, keys, "package"))).toBe("UpdateRefused:signature")
    expect(await tryIt({ package: pack("1.1.0", "/* changed */") })).toBe("UpdateRefused:signature"); expect(await tryIt({ revocations: { digests: [packageDigest(p)] } })).toBe("UpdateRefused:revoked")
    expect(await tryIt(signed(pack("0.9.0")))).toBe("UpdateRefused:not-newer"); expect(await tryIt(signed(pack("1.0.0", "/* same number */")))).toBe("UpdateRefused:not-newer"); expect(await tryIt(signed(pack("2.0.0", "", [], "other")))).toBe("UpdateRefused:malformed")
    expect(await tryIt({ package: { ...p, files: new Map([["../out", utf8("x")]]) } })).toBe("UpdateRefused:malformed"); expect(await tryIt({ package: { ...p, manifest: utf8('{"id":"batylo","version":"1.1.0","entry":"none"}') } })).toBe("UpdateRefused:malformed")
    if (existsSync(join(c.root, "RELEASES"))) expect(await tryIt(signed(pack("1.1.0", "", [["A", "1"], ["a", "2"]])))).toBe("UpdateRefused:malformed")   // where the disk merges the two names
    expect(c.trials).toHaveLength(1); expect(await c.session((u) => u.state)).toMatchObject({ failed: [] }); expect(readdirSync(join(c.root, "releases"))).toHaveLength(1)
  })
  it("a trial in a real process, on a copy: a crash or a hang condemns the release, and the real data is not touched", async () => {
    const c = computer(); await c.installed()
    // Only the hang has to run out of time: the others get enough for a process that starts slowly.
    const real = { trial: startApart({ timeout: 5000 }) }, impatient = { trial: startApart({ timeout: 1500 }) }
    const crash = pack("1.1.0", "db.exec('delete from orders'); throw new Error('no such column')"), hang = pack("1.2.0", "for (;;) ;")
    expect(reasonOf(await c.session((u) => Effect.exit(c.prepare(u, crash)), real))).toBe("UpdateRefused:trial"); expect(reasonOf(await c.session((u) => Effect.exit(c.prepare(u, hang)), impatient))).toBe("UpdateRefused:trial")
    const { failed, candidate } = await c.session((u) => u.state); expect(candidate).toBeUndefined(); expect(failed.map((f) => [f.version, f.problem])).toEqual([["1.1.0", expect.stringContaining("no such column")], ["1.2.0", expect.stringContaining("1500 ms")]])
    expect(reasonOf(await c.session((u) => Effect.exit(c.prepare(u, crash)), real))).toBe("UpdateRefused:failed-before"); expect(c.orders()).toEqual({ n: 1, applied: "1.0.0" })
    expect((await c.session((u) => c.prepare(u, pack("1.3.0")), real)).version).toBe("1.3.0"); expect(c.orders().applied).toBe("1.0.0"); expect(existsSync(join(c.root, "trial"))).toBe(false)
  }, 30_000)
  it("a copy of the data that fails says nothing against the release", async () => {
    const c = computer(); await c.installed(); expect(await c.session((u) => Effect.exit(u.prepare({ ...signed(pack("1.1.0")), snapshot: () => Effect.fail(new Error("disk full")) }).pipe(Effect.catchDefect((e) => Effect.fail(e))))).then((x) => String(errorOf(x)))).toContain("no copy of the data: disk full")
    expect(await c.session((u) => u.state)).toMatchObject({ failed: [] }); expect((await c.session((u) => c.prepare(u, pack("1.1.0")))).version).toBe("1.1.0")
  })
})

describe("the start decides (BEH-LD-075, 076)", () => {
  const updated = async (body = "") => { const c = computer(); await c.installed(); const r = await c.session((u) => Effect.gen(function* () { const x = yield* c.prepare(u, pack("1.1.0", body)); yield* u.approve(x.digest); return x })); return { ...c, r } }
  it("a release that never confirms gets a second start, each from the same data, then the old one returns with its data", async () => {
    const c = await updated("db.exec('delete from orders')")
    for (const _ of [1, 2]) { await c.session((u) => u.start.pipe(Effect.tap(c.boot), Effect.tap((r) => Effect.sync(() => expect(r).toMatchObject({ version: "1.1.0", unconfirmed: true }))))); expect(c.orders().n).toBe(0) }
    expect(await c.session((u) => u.start)).toMatchObject({ version: "1.0.0", unconfirmed: false, undone: { version: "1.1.0", problem: "did not confirm in 2 starts" } }); expect(c.orders()).toEqual({ n: 1, applied: "1.0.0" })
    expect(readdirSync(join(c.root, "aside"))).toHaveLength(2); expect(reasonOf(await c.session((u) => Effect.exit(c.prepare(u, pack("1.1.0", "db.exec('delete from orders')")))))).toBe("UpdateRefused:failed-before")
    await c.session((u) => u.start.pipe(Effect.andThen(u.confirm))); expect(await c.session((u) => u.start)).not.toHaveProperty("undone")
  })
  it("a prepared release can be withdrawn, and a missing copy of the data stops the start instead of guessing", async () => {
    const c = await updated(); expect(await c.session((u) => u.withdraw("sha256:other"))).toBe(false); expect(await c.session((u) => u.withdraw(c.r.digest))).toBe(true); expect(await c.session((u) => u.start)).toMatchObject({ version: "1.0.0" })
    const d = await updated(); await d.session((u) => u.start.pipe(Effect.tap(d.boot))); rmSync(join(d.root, "backup"), { recursive: true }); expect(reasonOf(await d.session((u) => Effect.exit(u.start)))).toBe("StartRefused:damaged"); expect(d.orders().n).toBe(1)
  })
  it("two downloads at once are kept one after the other, and the last prepared is the candidate", async () => {
    const c = computer(); await c.installed(); await c.session((u) => Effect.all([c.prepare(u, pack("1.1.0")), c.prepare(u, pack("1.2.0"))], { concurrency: 2 })); expect(await c.session((u) => u.state)).toMatchObject({ candidate: { version: "1.2.0", approved: false }, failed: [] })
  })
  it("a second start may succeed: one power cut does not condemn a release", async () => {
    const c = await updated(); await c.session((u) => u.start); expect(await c.session((u) => u.start.pipe(Effect.tap(c.boot), Effect.tap(() => u.confirm)))).toMatchObject({ version: "1.1.0" }); expect(c.orders()).toEqual({ n: 1, applied: "1.0.0,1.1.0" })
  })
  it("a release that says it failed is undone at the next start; a confirmation after that changes nothing", async () => {
    const c = await updated(); await c.session((u) => u.start.pipe(Effect.andThen(u.fail("the plans do not open")), Effect.andThen(u.confirm)))
    expect(await c.session((u) => u.start)).toMatchObject({ version: "1.0.0", undone: { problem: "the plans do not open" } })
  })
  it("once confirmed, nothing goes back by itself: work done since stays", async () => {
    const c = await updated(); await c.session((u) => u.start.pipe(Effect.tap(c.boot), Effect.andThen(u.confirm))); c.work()
    await c.session((u) => u.start.pipe(Effect.andThen(u.fail("late")))); for (let i = 0; i < 4; i++) expect(await c.session((u) => u.start)).toMatchObject({ version: "1.1.0", unconfirmed: false })
    expect(c.orders().n).toBe(2)
    writeFileSync(join(c.root, "releases", c.r.digest.replace(":", "-"), "files", "main.mjs"), "damaged"); expect(reasonOf(await c.session((u) => Effect.exit(u.start)))).toBe("StartRefused:damaged"); expect(c.orders().n).toBe(2)
    await c.session((u) => c.prepare(u, pack("1.1.0"))); expect(await c.session((u) => u.start)).toMatchObject({ version: "1.1.0" })            // the same release, downloaded again, repairs it
  })
  it("a release damaged on the disk is not switched to; damaged while unconfirmed, it is undone", async () => {
    const hurt = (c: { root: string; r: { digest: string } }) => writeFileSync(join(c.root, "releases", c.r.digest.replace(":", "-"), "files", "extra.mjs"), "x")
    const a = await updated(); hurt(a); expect(await a.session((u) => u.start)).toMatchObject({ version: "1.0.0", unconfirmed: false }); expect(await a.session((u) => u.state)).toMatchObject({ failed: [] }); await a.session((u) => a.prepare(u, pack("1.1.0")))
    const b = await updated(); await b.session((u) => u.start); hurt(b); expect(await b.session((u) => u.start)).toMatchObject({ version: "1.0.0", undone: { problem: "damaged on disk" } })
  })
  it("two copies of the application: the second is refused while the first runs", async () => {
    const c = computer(); expect(reasonOf(await c.session((u) => Effect.exit(u.start)))).toBe("StartRefused:no-release"); await c.installed()
    await c.session(() => Effect.gen(function* () { const s = yield* Scope.make(); expect(reasonOf(yield* Effect.exit(Effect.provideService(openUpdates(c.options), Scope.Scope, s)))).toBe("StartRefused:already-running") }))
    expect(await c.session((u) => u.start)).toMatchObject({ version: "1.0.0" })
  })
  it("a first installation that does not confirm has nothing to return to, and is tried again", async () => {
    const c = computer(); await c.session((u) => c.prepare(u, pack("1.0.0"))); for (let i = 0; i < 4; i++) expect(await c.session((u) => u.start)).toMatchObject({ version: "1.0.0", unconfirmed: true })
  })
  it("old releases are removed, and only those", async () => {
    const c = await updated(), old = join(c.root, "releases", readdirSync(join(c.root, "releases")).find((n) => n !== c.r.digest.replace(":", "-"))!, "files"); await c.session((u) => u.start.pipe(Effect.tap(c.boot), Effect.andThen(u.confirm)))
    chmodSync(old, 0o500); const held = await c.session((u) => u.start).finally(() => chmodSync(old, 0o700)); expect(held).toMatchObject({ version: "1.1.0" })      // one that cannot be removed now does not prevent a start
    await c.session((u) => u.start)
    expect(readdirSync(join(c.root, "releases"))).toEqual([c.r.digest.replace(":", "-")])
  })
})

describe("the power goes at any moment (INV-LD-010)", () => {
  /** Cuts operation 1, 2, 3… of `during`, until it runs uncut; after each cut, the application is started again and must be whole. */
  const everywhere = async (setup: () => Promise<ReturnType<typeof computer>>, during: (c: ReturnType<typeof computer>) => Promise<unknown>, whole: (c: ReturnType<typeof computer>) => Promise<void>) => {
    let cuts = 0
    for (let n = 1; ; n++) {
      const c = await setup(); power.ops = 0; power.cut = n
      const done = await during(c).then(() => true, () => false); power.cut = Infinity
      await whole(c); rmSync(c.root, { recursive: true, force: true }); if (done && power.ops < n) return cuts
      cuts++
    }
  }
  const ready = async (body = "") => { const c = computer(); await c.installed(); await c.session((u) => Effect.gen(function* () { const x = yield* c.prepare(u, pack("1.1.0", body)); yield* u.approve(x.digest) })); return c }
  const usable = async (c: ReturnType<typeof computer>) => { const r = await c.session((u) => u.start.pipe(Effect.tap(c.boot), Effect.tap(() => u.confirm))); expect(c.orders().n).toBe(1); expect(c.orders().applied).toBe(r.version === "1.0.0" ? "1.0.0" : "1.0.0,1.1.0"); return r }

  it("while preparing: the running release and the data are untouched, and preparing again works", async () => {
    const cuts = await everywhere(async () => { const c = computer(); await c.installed(); return c }, (c) => c.session((u) => c.prepare(u, pack("1.1.0"))), async (c) => { expect((await usable(c)).version).toBe("1.0.0"); await c.session((u) => c.prepare(u, pack("1.1.0"))) })
    expect(cuts).toBeGreaterThan(8)
  }, 30_000)
  it("while switching: the next start has one whole release and all the work", async () => {
    const cuts = await everywhere(() => ready(), (c) => c.session((u) => u.start), async (c) => { expect((await usable(c)).version).toBe("1.1.0") })
    expect(cuts).toBeGreaterThan(4)
  }, 30_000)
  it("while going back, again and again: the old release returns with its data", async () => {
    const broken = "db.exec('delete from orders')", setup = async () => { const c = await ready(broken); for (const _ of [1, 2]) await c.session((u) => u.start.pipe(Effect.tap(c.boot))); return c }
    const cuts = await everywhere(setup, async (c) => { await c.session((u) => u.start).catch(() => undefined); power.ops = 0; await c.session((u) => u.start) }, async (c) => { expect((await usable(c)).version).toBe("1.0.0"); expect(existsSync(c.data)).toBe(true) })
    expect(cuts).toBeGreaterThan(4)
  }, 30_000)
})
