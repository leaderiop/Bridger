// An independent review of updates.ts (BEH-LD-073–077, INV-LD-010): each test states a rule somebody tried to break. Evidences no requirement.
import { execFileSync, spawnSync } from "node:child_process"
import { generateKeyPairSync, sign as edSign } from "node:crypto"
import * as fs from "node:fs"
import { createServer } from "node:net"
import { tmpdir } from "node:os"
import { join, relative } from "node:path"
import { Cause, Effect, Exit, Fiber, Scope } from "effect"
import * as fc from "fast-check"
import { afterEach, describe, expect, it } from "vitest"
import { packageDigest, Statement, type Package, type SignaturePolicy } from "../src/loader.js"
import { openUpdates, startApart, type Updates, type UpdatesOptions } from "../src/updates.js"

const keys = generateKeyPairSync("ed25519")
const policy: SignaturePolicy = { id: "release", signers: [{ id: "publisher", scheme: "ed25519", key: (keys.publicKey.export({ format: "der", type: "spki" }) as Buffer).subarray(-32).toString("base64"), roles: ["publisher"] }], require: { threshold: 1 } }
const utf8 = (s: string) => new TextEncoder().encode(s)
const pack = (version: string, body = "", more: Record<string, string> = {}): Package => ({ manifest: utf8(JSON.stringify({ id: "app", version, entry: "main.mjs" })), sbom: { format: "none", bytes: utf8("{}") }, files: new Map([["main.mjs", utf8(body)], ...Object.entries(more).map(([p, c]) => [p, utf8(c)] as const)]) })
const signed = (p: Package) => ({ package: p, signatures: [{ scheme: "ed25519", bytes: new Uint8Array(edSign(null, Statement.signingInput(Statement.make({ statementType: "release", subject: { digest: packageDigest(p) }, id: "app", version: JSON.parse(Buffer.from(p.manifest).toString()).version })), keys.privateKey)) }] })
const homes: string[] = []
const after: Array<() => void> = []
afterEach(() => { for (const f of after.splice(0).reverse()) try { f() } catch { /* */ }; for (const h of homes.splice(0)) { spawnSync("chmod", ["-R", "u+rwx", h]); fs.rmSync(h, { recursive: true, force: true, maxRetries: 5 }) } }, 60_000)
const computer = (over: Partial<UpdatesOptions> = {}, base = tmpdir()) => {
  const home = fs.realpathSync(fs.mkdtempSync(join(base, "hard4-"))); homes.push(home)
  const root = over.root ?? join(home, "updates"), data = over.data ?? join(home, "data")
  const options: UpdatesOptions = { root, data, application: "app", policy, now: () => 42, trial: () => Effect.void, ...over }
  const session = <A>(f: (u: Updates) => Effect.Effect<A, unknown>, o: Partial<UpdatesOptions> = {}) => Effect.runPromise(Effect.scoped(Effect.flatMap(openUpdates({ ...options, ...o }), f)))
  const prepare = (u: Updates, p: Package) => u.prepare({ ...signed(p), snapshot: () => Effect.void })
  const ready = (p: Package) => session((u) => Effect.flatMap(prepare(u, p), (r) => u.approve(r.digest)))
  const run = () => session((u) => Effect.tap(u.start, () => u.confirm))
  const installed = async () => { await ready(pack("1.0.0")); await run(); fs.writeFileSync(join(data, "work"), "precious") }
  return { home, root, data, options, session, prepare, ready, run, installed, work: () => fs.readFileSync(join(data, "work"), "utf8") }
}
/** What a caller sees: "ok", "Tag:reason", or "defect: ..." */
const seen = (x: Exit.Exit<unknown, unknown>): string => { if (Exit.isSuccess(x)) return "ok"; const e = Cause.squash(x.cause) as any; return Cause.hasFails(x.cause) && e?.reason ? `${e._tag}:${e.reason}` : `defect: ${e?.message ?? e}` }
const startSeen = (c: ReturnType<typeof computer>) => c.session((u) => Effect.map(Effect.exit(u.start), (x) => Exit.isSuccess(x) ? `ok ${x.value.version}` : seen(x)))

describe("defects", () => {
  it("D01 a data folder that is a symbolic link: the undo brings the data back", async () => {
    const c = computer(); fs.mkdirSync(join(c.home, "real")); fs.symlinkSync(join(c.home, "real"), c.data); await c.installed()
    await c.ready(pack("1.1.0")); await c.session((u) => u.start); fs.writeFileSync(join(c.data, "work"), "destroyed by 1.1.0")
    await c.session((u) => Effect.andThen(u.start, u.fail("no")))
    expect(await startSeen(c)).toBe("ok 1.0.0"); expect(c.work()).toBe("precious")
  })
  it("D02 a first release that never confirms can be replaced by an approved, newer one", async () => {
    const c = computer(); await c.ready(pack("1.0.0", "broken")); await c.session((u) => Effect.andThen(u.start, u.fail("does not open")))
    await c.ready(pack("1.0.1", "corrected")); const got: string[] = []
    for (let i = 0; i < 5; i++) got.push(await startSeen(c))
    expect(got).toContain("ok 1.0.1")
  })
  it("D03 a socket left in the data does not make the starts impossible", async () => {
    const c = computer(); await c.installed(); const s = createServer(); const cwd = process.cwd()
    await new Promise<void>((r) => { process.chdir(c.data); s.listen("sock", () => { process.chdir(cwd); r() }) }); after.push(() => s.close())
    expect(await startSeen(c)).toBe("ok 1.0.0"); await c.ready(pack("1.1.0"))
    expect([await startSeen(c), await startSeen(c)]).toEqual(["ok 1.1.0", "ok 1.1.0"])
  })
  it("D04 a read-only folder in the data does not make the starts impossible at the second update", async () => {
    const c = computer(); await c.installed(); fs.mkdirSync(join(c.data, "archive")); fs.writeFileSync(join(c.data, "archive", "2025"), "x"); fs.chmodSync(join(c.data, "archive"), 0o500)
    await c.ready(pack("1.1.0")); await c.run(); await c.ready(pack("1.2.0"))
    expect([await startSeen(c), await startSeen(c)]).toEqual(["ok 1.2.0", "ok 1.2.0"])
  })
  it("D05 an unreadable file in the data does not make the starts impossible", async () => {
    const c = computer(); await c.installed(); fs.writeFileSync(join(c.data, "secret"), "x"); fs.chmodSync(join(c.data, "secret"), 0o000); await c.ready(pack("1.1.0"))
    const got = [await startSeen(c), await startSeen(c)]; expect(got.filter((g) => !g.startsWith("ok"))).toEqual([])
  })
  it("D06 a person who removes one set-aside copy can still start", async () => {
    const d = computer({ maxStarts: 5 }); await d.installed(); await d.ready(pack("1.1.0")); for (let i = 0; i < 3; i++) await d.session((u) => u.start)
    fs.rmSync(join(d.root, "aside", "1"), { recursive: true }); const got = [await startSeen(d), await startSeen(d)]
    expect(got.filter((g) => !g.startsWith("ok"))).toEqual([])
  })
  it("D07 names this disk cannot hold are refused as malformed", async () => {
    const c = computer(); const f = (more: Record<string, string>) => c.session((u) => Effect.map(Effect.exit(c.prepare(u, pack("1.0.0", "", more))), seen))
    expect([await f({ ["n".repeat(300)]: "x" }), await f({ a: "1", "a/b": "2" })]).toEqual(["UpdateRefused:malformed", "UpdateRefused:malformed"])
  })
  it("D08 a relative root: a good release is not condemned by the usual trial", async () => {
    const abs = fs.realpathSync(fs.mkdtempSync(join(tmpdir(), "hard4-"))); homes.push(abs)
    const c = computer({ root: relative(process.cwd(), join(abs, "updates")), data: relative(process.cwd(), join(abs, "data")), trial: startApart({ timeout: 5000 }) })
    expect(await c.session((u) => Effect.map(Effect.exit(c.prepare(u, pack("1.0.0", "process.exit(0)"))), seen))).toBe("ok")
  })
  it("D09 a trial that writes in its own folder: prepare does not announce a release the start will drop", async () => {
    const c = computer({ trial: startApart({ timeout: 5000 }) }); await c.installed()
    await c.ready(pack("1.1.0", "import { writeFileSync } from 'node:fs'; writeFileSync('app.log', 'started')"))   // the trial's cwd is the release's folder
    expect(await startSeen(c)).toBe("ok 1.1.0")
  })
  it("D09b a release that changes its own files is refused, since every start would find it damaged", async () => {
    const c = computer({ trial: startApart({ timeout: 5000 }) }); await c.installed()
    expect(await c.session((u) => Effect.map(Effect.exit(c.prepare(u, pack("1.1.0", "import { writeFileSync } from 'node:fs'; writeFileSync(new URL('cache', import.meta.url), 'x')"))), seen))).toBe("UpdateRefused:trial")
  })
  it("D10 a trial that never ends and keeps writing files is condemned, and its copy removed", async () => {
    const c = computer({ trial: startApart({ timeout: 700 }) }); await c.session((u) => c.prepare(u, pack("0.9.0", ""))); const got: string[] = []
    const body = "import { spawn } from 'node:child_process'; const w = `const fs=require('fs');const t=Date.now();let i=0;while(Date.now()-t<6000){try{fs.mkdirSync(process.argv[1],{recursive:true});fs.writeFileSync(process.argv[1]+'/f'+(i++),'x')}catch{}}`; spawn(process.execPath, ['-e', w, process.argv[2]], { stdio: 'ignore' }); for(;;);"
    for (const v of ["1.1.0"]) got.push(await c.session((u) => Effect.map(Effect.exit(c.prepare(u, pack(v, body))), seen)))
    const failed = (await c.session((u) => u.state)).failed.map((f) => f.version); await new Promise((r) => setTimeout(r, 300))
    expect({ got, failed, left: fs.existsSync(join(c.root, "trial")) }).toEqual({ got: ["UpdateRefused:trial"], failed: ["1.1.0"], left: false })
  }, 20_000)
  it("D11 the processes a trial started end with it", async () => {
    const c = computer({ trial: startApart({ timeout: 700 }) }); const pidFile = join(c.home, "pid")
    await c.session((u) => Effect.exit(c.prepare(u, pack("1.0.0", `import { spawn } from "node:child_process"; import { writeFileSync } from "node:fs"; const p = spawn("sleep", ["20"], { stdio: "ignore" }); writeFileSync(${JSON.stringify(pidFile)}, String(p.pid)); for(;;);`))))
    const pid = Number(fs.readFileSync(pidFile, "utf8")); after.push(() => process.kill(pid, "SIGKILL")); let alive = true; try { process.kill(pid, 0) } catch { alive = false }
    expect(alive).toBe(false)
  })
  it("D12 a trial that could not be started says nothing about the release", async () => {
    const c = computer({ trial: startApart({ timeout: 700, command: "/no/such/runtime" }) }); await c.session((u) => Effect.exit(c.prepare(u, pack("1.0.0"))))
    expect((await c.session((u) => u.state)).failed).toEqual([])
  })
  it("D13 withdrawing during a start: a withdrawal that answered true is obeyed", async () => {
    const c = computer(); await c.installed(); await c.ready(pack("1.1.0"))
    const r = await c.session((u) => Effect.gen(function* () { const s = yield* u.state; const f = yield* Effect.forkChild(u.start); yield* Effect.sleep(0); const w = yield* u.withdraw(s.candidate!.digest); return { w, v: (yield* Fiber.join(f)).version } }))
    expect(r).toEqual(r.w ? { w: true, v: "1.0.0" } : { w: false, v: "1.1.0" })
  })
  it("D14 a start during a prepare does not remove the release being tried", async () => {
    const c = computer(); await c.installed(); let there: boolean | undefined
    const got = await c.session((u) => Effect.gen(function* () { const f = yield* Effect.forkChild(u.prepare({ ...signed(pack("1.1.0")), snapshot: () => Effect.sleep(300) })); yield* Effect.sleep(100); yield* u.start; const r = yield* Fiber.join(f); yield* u.approve(r.digest); there = fs.existsSync(join(c.root, "releases", r.digest.replace(":", "-"))); return r.version }))
    expect({ got, there, next: await startSeen(c) }).toEqual({ got: "1.1.0", there: true, next: "ok 1.1.0" })
  })
  it("D15 a signed empty file replaced by a link is damage", async () => {
    const c = computer(); const p = pack("1.0.0", "", { "plugin.mjs": "" }); await c.ready(p); await c.run(); const f = join(c.root, "releases", packageDigest(p).replace(":", "-"), "files", "plugin.mjs")
    fs.writeFileSync(join(c.home, "other.mjs"), "throw 1"); fs.rmSync(f); fs.symlinkSync(join(c.home, "other.mjs"), f); expect(await startSeen(c)).toBe("StartRefused:damaged")
  })
  it("D16 a damaged state.db is reported as StartRefused, not a defect", async () => {
    const c = computer(); await c.installed(); fs.writeFileSync(join(c.root, "state.db"), Buffer.alloc(8192, 7))
    const got = await Effect.runPromise(Effect.scoped(Effect.map(Effect.exit(openUpdates(c.options)), seen))); expect(got).toMatch(/^StartRefused/)
  })
  it("D17 a data folder that disappeared is not silently replaced by an empty one", async () => {
    const c = computer(); await c.installed(); fs.renameSync(c.data, c.data + ".gone"); expect(await startSeen(c)).not.toBe("ok 1.0.0")
  })
  it("D18 the root inside the data folder is refused at open or works", async () => {
    const h = computer(); const c = computer({ data: h.home, root: join(h.home, "updates") }); expect(await c.ready(pack("1.0.0")).then(() => startSeen(c), () => "refused")).toMatch(/^(ok 1.0.0|refused|StartRefused.*)$/)
  })
  it("D19 both releases of a switch are checked before the undo condemns and leaves nothing to start", async () => {
    const c = computer(); await c.installed(); const old = fs.readdirSync(join(c.root, "releases"))[0]!; await c.ready(pack("1.1.0")); await c.session((u) => u.start); await c.session((u) => u.start)
    fs.writeFileSync(join(c.root, "releases", old, "files", "main.mjs"), "damaged"); const got = [await startSeen(c), await startSeen(c)]; expect(got).toContain("ok 1.1.0")
  })
  it("D20 an undo whose previous release needed a repair is still told to the person", async () => {
    const c = computer(); await c.installed(); const old = fs.readdirSync(join(c.root, "releases"))[0]!; await c.ready(pack("1.1.0")); await c.session((u) => Effect.andThen(u.start, u.fail("no")))
    fs.writeFileSync(join(c.root, "releases", old, "files", "main.mjs"), "damaged"); expect(await startSeen(c)).toBe("StartRefused:damaged"); await c.session((u) => c.prepare(u, pack("1.0.0")))
    expect(await c.session((u) => u.start)).toMatchObject({ version: "1.0.0", undone: { version: "1.1.0" } })
    expect(await c.session((u) => Effect.tap(u.start, () => u.confirm))).toMatchObject({ undone: { version: "1.1.0" } }); expect(await c.session((u) => u.start)).not.toHaveProperty("undone")          // told until the running release confirms
  })
})

describe("defects, second round", () => {
  it("H05 a trial that never ends and writes in its copy, one process only, is condemned every time", async () => {
    const got: string[] = []
    for (let i = 0; i < 4; i++) { const c = computer({ trial: startApart({ timeout: 400 }) }); got.push(await c.session((u) => Effect.map(Effect.exit(c.prepare(u, pack("1.0.0", "import { writeFileSync } from 'node:fs'; for (let i = 0; ; i++) writeFileSync(process.argv[2] + '/f' + i, 'x')"))), seen))) }
    expect(got).toEqual(got.map(() => "UpdateRefused:trial"))
  }, 30_000)
  const image = (mb: number) => { const d = fs.realpathSync(fs.mkdtempSync(join(tmpdir(), "hard4img-"))), img = join(d, "i.dmg"), at = join(d, "m"); fs.mkdirSync(at); after.push(() => fs.rmSync(d, { recursive: true, force: true }))
    execFileSync("hdiutil", ["create", "-size", `${mb}m`, "-fs", "HFS+", "-volname", "hard4", img], { stdio: "ignore" }); execFileSync("hdiutil", ["attach", "-nobrowse", "-mountpoint", at, img], { stdio: "ignore" }); after.push(() => execFileSync("hdiutil", ["detach", "-force", at], { stdio: "ignore" })); return at }
  it.skipIf(process.platform !== "darwin")("D22 a disk too full for the copy: the confirmed release still starts", async () => {
    const at = image(30), c = computer({}, at); await c.installed(); fs.writeFileSync(join(c.data, "big"), Buffer.alloc(16e6, 1)); await c.ready(pack("1.1.0"))
    const got = [await startSeen(c), await startSeen(c)]; expect(got.filter((g) => !g.startsWith("ok"))).toEqual([])
  }, 60_000)
  it.skipIf(process.platform !== "darwin")("D23 a restore that lacks room does not pile up partial copies", async () => {
    const at = image(60), c = computer({}, at); await c.installed(); for (const n of [1, 2, 3, 4]) fs.writeFileSync(join(c.data, "big" + n), Buffer.alloc(3e6, n)); await c.ready(pack("1.1.0")); await c.session((u) => u.start)
    fs.writeFileSync(join(c.home, "ballast"), Buffer.alloc(fs.statfsSync(at).bavail * fs.statfsSync(at).bsize - 9e6, 1)); const got: string[] = []; for (let i = 0; i < 4; i++) got.push(await startSeen(c))
    const aside = (fs.existsSync(join(c.root, "aside")) ? fs.readdirSync(join(c.root, "aside")) : []).map((n) => [n, fs.readdirSync(join(c.root, "aside", n)).length]); fs.rmSync(join(c.home, "ballast")); const later = await startSeen(c)
    expect({ got, aside, later }).toEqual({ got: Array(4).fill("StartRefused:disk"), aside: [], later: "ok 1.1.0" })
  }, 60_000)
  it.skipIf(process.platform !== "darwin")("D29 the data on another disk than the updater's folder comes back after an undo", async () => {
    const c = computer({ data: join(image(30), "data") }); await c.installed(); await c.ready(pack("1.1.0")); await c.session((u) => u.start); fs.writeFileSync(join(c.data, "work"), "changed")
    await c.session((u) => Effect.andThen(u.start, u.fail("no"))); expect(await startSeen(c)).toBe("ok 1.0.0"); expect(c.work()).toBe("precious")
  }, 60_000)
  it("D24 a first installation that never confirms does not add one copy of the data per start without end", async () => {
    const c = computer(); await c.ready(pack("1.0.0")); for (let i = 0; i < 12; i++) await c.session((u) => u.start); expect(fs.readdirSync(join(c.root, "aside")).length).toBeLessThanOrEqual(4)
  })
  it("D25 a finished trial whose child stays does not keep the launcher's process alive", async () => {
    const c = computer(); fs.writeFileSync(join(c.home, "main.mjs"), "import { spawn } from 'node:child_process'; spawn('sleep', ['6'], { stdio: ['ignore', 'ignore', 'inherit'], detached: true }).unref()")
    const t = Date.now(), { spawn } = await import("node:child_process"); let err = ""
    fs.writeFileSync(join(c.home, "launch.mts"), `import { startApart } from ${JSON.stringify(join(process.cwd(), "src/updates.ts"))}; import { Effect } from "effect"; await Effect.runPromise(startApart({ timeout: 3000 })({ dir: ${JSON.stringify(c.home)}, entry: ${JSON.stringify(join(c.home, "main.mjs"))} }, ${JSON.stringify(c.home)})); console.error("trial done")`)
    const { buildSync } = await import("esbuild"); buildSync({ entryPoints: [join(c.home, "launch.mts")], outfile: join(c.home, "launch.mjs"), bundle: true, platform: "node", format: "esm", nodePaths: [join(process.cwd(), "node_modules")] })
    const code = await new Promise((r) => { const p = spawn(process.execPath, [join(c.home, "launch.mjs")], { cwd: process.cwd(), stdio: ["ignore", "ignore", "pipe"] }); p.stderr.on("data", (b) => { err += b }); p.on("exit", (x) => r(x)) })
    console.log("D25", code, Date.now() - t, err.slice(0, 300)); expect(err).toContain("trial done"); expect(Date.now() - t).toBeLessThan(5000)
  }, 20_000)
  it("D27 (only the times differ) modes, times, empty folders, links and odd names of the data come back after an undo", async () => {
    const c = computer(); await c.installed(); const d = (p: string) => join(c.data, p)
    fs.mkdirSync(d("empty")); fs.mkdirSync(d("private")); fs.chmodSync(d("private"), 0o700); fs.writeFileSync(d("run.sh"), "#!/bin/sh"); fs.chmodSync(d("run.sh"), 0o751); fs.writeFileSync(d("ro"), "x"); fs.chmodSync(d("ro"), 0o400); fs.writeFileSync(d("a\nb é 💾 -rf"), "odd"); fs.symlinkSync("work", d("rel")); fs.symlinkSync(d("work"), d("abs")); fs.symlinkSync("nowhere", d("dangling")); fs.symlinkSync("..", d("up")); fs.symlinkSync(c.home, d("out"))
    fs.utimesSync(d("work"), 1e9, 1e9); fs.chmodSync(c.data, 0o700);
    const look = () => ["", ...fs.readdirSync(c.data).sort()].map((n) => { const s = fs.lstatSync(d(n)); return [n, (s.mode & 0o7777).toString(8), s.isSymbolicLink() ? fs.readlinkSync(d(n)) : "", s.isFile() ? Math.round(s.mtimeMs / 1000) === 1e9 : "", s.isFile() ? s.size : 0] }); const before = look()
    await c.ready(pack("1.1.0")); await c.session((u) => u.start); await c.session((u) => Effect.andThen(u.start, u.fail("x"))); expect(await startSeen(c)).toBe("ok 1.0.0"); expect(look()).toEqual(before)
  }, 30_000)
})

describe("measures", () => {
  it.skip("D28 a sparse file stays sparse, and a copy shares blocks on APFS: not true of Node 26.13, and no longer claimed", async () => {
    const c = computer(); await c.installed(); fs.writeFileSync(join(c.data, "big"), ""); fs.truncateSync(join(c.data, "big"), 3e8); const b = () => fs.statSync(join(c.root, "backup", "big")).blocks
    const t0 = Date.now(); await c.ready(pack("1.1.0")); const t = Date.now(); await c.session((u) => u.start); console.log("M01 300 MB sparse: start ms", Date.now() - t, t - t0, "blocks data/backup", fs.statSync(join(c.data, "big")).blocks, b()); expect(b()).toBeLessThan(1000)
  }, 50_000)
  it("M02 many small data files", async () => {
    const c = computer(); await c.installed(); for (let i = 0; i < 1000; i++) fs.writeFileSync(join(c.data, "f" + i), "x"); const t0 = Date.now(); await startSeen(c); const t1 = Date.now(); await c.ready(pack("1.1.0")); const t = Date.now(); await c.session((u) => u.start); const t2 = Date.now(); await c.session((u) => u.start); console.log("M02 1000 files: plain", t1 - t0, "switch", t2 - t, "second unconfirmed start", Date.now() - t2)
  }, 50_000)
})
describe("held", () => {
  it("H01 random sessions against a model: no confirmed work lost, one whole release", async () => {
    const op = fc.oneof(fc.record({ k: fc.constant("prepare" as const), v: fc.integer({ min: 0, max: 12 }), good: fc.boolean() }), ...(["approve", "approve", "withdraw", "confirm", "confirm", "fail", "work", "hurt"] as const).map((k) => fc.constant({ k })))
    const plan = fc.array(fc.record({ pre: fc.array(op, { maxLength: 2 }), start: fc.boolean(), post: fc.array(op, { maxLength: 5 }) }), { minLength: 3, maxLength: 9 }); let steps = 0
    await fc.assert(fc.asyncProperty(plan, async (sessions) => {
      const c = computer({ trial: (r) => fs.readFileSync(r.entry, "utf8").includes("bad") ? Effect.fail(new Error("bad")) : Effect.void }); await c.installed(); fs.writeFileSync(join(c.data, "work"), "")
      type R = { v: number; digest: string }; const p0 = (v: number, good = true) => pack(`1.${v}.0`, good ? "" : "bad")
      const m = { cur: { v: 0, digest: packageDigest(p0(0)) } as R, cand: undefined as undefined | R & { ok: boolean; hurt?: boolean }, un: undefined as undefined | { starts: number; prev: R; bad?: boolean; confirmed?: boolean }, failed: new Set<string>(), data: "", backup: "", told: undefined as string | undefined }
      for (const s of sessions) await c.session((u) => Effect.gen(function* () {
        let started = false
        const act = (o: { k: string; v?: number; good?: boolean }) => Effect.gen(function* () {
          steps++
          if (o.k === "prepare") { const p = p0(o.v!, o.v === 0 ? true : o.good), digest = packageDigest(p), got = seen(yield* Effect.exit(c.prepare(u, p)))
            const want = m.failed.has(digest) ? "UpdateRefused:failed-before" : ![m.cur.digest, m.un?.prev.digest].includes(digest) && o.v! <= m.cur.v ? "UpdateRefused:not-newer" : !p.files.get("main.mjs")!.length ? "ok" : "UpdateRefused:trial"
            expect(got).toBe(want); if (want === "UpdateRefused:trial") m.failed.add(digest); else if (want === "ok" && ![m.cur.digest, m.un?.prev.digest].includes(digest)) m.cand = m.cand?.digest === digest ? { ...m.cand, hurt: false } : { v: o.v!, digest, ok: false } }
          else if (o.k === "approve") { const d = m.cand?.digest ?? "sha256:none"; expect(yield* u.approve(d)).toBe(!!m.cand); if (m.cand) m.cand.ok = true }
          else if (o.k === "withdraw") { const d = m.cand?.digest ?? "sha256:none"; expect(yield* u.withdraw(d)).toBe(!!m.cand); m.cand = undefined }
          else if (o.k === "hurt") { if (m.cand) { fs.writeFileSync(join(c.root, "releases", m.cand.digest.replace(":", "-"), "files", "x"), "x"); m.cand.hurt = true } }
          else if (!started) return
          else if (o.k === "confirm") { yield* u.confirm; if (!m.un) m.told = undefined; else if (!m.un.bad) m.un = undefined }
          else if (o.k === "fail") { yield* u.fail("f"); if (m.un) m.un.bad = true }
          else if (o.k === "work") { fs.appendFileSync(join(c.data, "work"), m.un ? "j" : "w"); m.data += m.un ? "j" : "w" }
        })
        for (const o of s.pre) yield* act(o)
        if (!s.start) return
        const r = yield* u.start; started = true; 
        if (m.un) { m.data = m.backup; if (m.un.bad || m.un.starts >= 2) { m.told = `1.${m.cur.v}.0`; m.failed.add(m.cur.digest); m.cur = m.un.prev; m.un = undefined } else m.un.starts++ }
        else if (m.cand?.ok) { if (!m.cand.hurt) { m.backup = m.data; m.un = { starts: 1, prev: m.cur }; m.cur = { v: m.cand.v, digest: m.cand.digest }; m.told = undefined } m.cand = undefined }
        expect({ v: r.version, un: r.unconfirmed, undone: r.undone?.version, work: c.work() }).toEqual({ v: `1.${m.cur.v}.0`, un: !!m.un, undone: m.told, work: m.data })
        for (const o of s.post) yield* act(o)
        expect(c.work()).toBe(m.data)
      }))
    }), { numRuns: 25, interruptAfterTimeLimit: 40_000 }); console.log("H01 steps", steps)
  }, 55_000)
  it("H02 an interrupted prepare leaves nothing that prevents another, and condemns nothing", async () => {
    const c = computer(); await c.installed()
    for (const ms of [0, 1, 3, 8, 20, 60]) await c.session((u) => Effect.gen(function* () { const f = yield* Effect.forkChild(c.prepare(u, pack("1.1.0"))); yield* Effect.sleep(ms); yield* Fiber.interrupt(f) }), { trial: () => Effect.never })
    expect((await c.session((u) => u.state)).failed).toEqual([]); expect(fs.existsSync(join(c.root, "trial"))).toBe(false); await c.ready(pack("1.1.0")); expect(await startSeen(c)).toBe("ok 1.1.0")
  }, 20_000)
  it("H03 calls out of order, twice, or after the end are refused and change nothing", async () => {
    const c = computer(); await c.installed(); const scope = Effect.runSync(Scope.make()), u = await Effect.runPromise(Effect.provideService(openUpdates(c.options), Scope.Scope, scope)), x = (e: Effect.Effect<unknown, unknown>) => Effect.runPromise(Effect.exit(e)).then(seen)
    expect(await x(u.confirm)).toMatch(/nothing was started/); expect(await x(u.start)).toBe("ok"); expect(await x(u.start)).toMatch(/runs once/); await Effect.runPromise(Scope.close(scope, Exit.void))
    for (const e of [u.confirm, u.fail("x"), u.approve("x"), c.prepare(u, pack("1.1.0"))]) expect(await x(e)).toMatch(/^defect/); expect(await startSeen(c)).toBe("ok 1.0.0"); expect(c.work()).toBe("precious")
  })
  it("H04 many files, a large release: the cost of a start", async () => {
    const c = computer(); const more: Record<string, string> = {}; for (let i = 0; i < 300; i++) more[`d${i % 50}/f${i}.js`] = "x".repeat(20_000); await c.ready(pack("1.0.0", "", more)); await c.run(); const t = Date.now(); expect(await startSeen(c)).toBe("ok 1.0.0"); console.log("H04 start of 6 MB in 300 files, ms", Date.now() - t)
  }, 50_000)
})
