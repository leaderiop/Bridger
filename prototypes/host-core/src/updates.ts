// Updates at the next start (loader 10, BEH-LD-073–077, INV-LD-010; ADR-LD-009): a release is prepared beside the running one, switched before anything opens the
// data, and undone, data included, unless it confirms itself. Nothing is replaced while it runs. For an application on a person's computer.
import { spawn } from "node:child_process"
import { existsSync, mkdirSync, realpathSync } from "node:fs"
import { chmod, cp, lstat, mkdir, open, readdir, readFile, rename, rm } from "node:fs/promises"
import { dirname, join, relative, resolve, sep } from "node:path"
import { Cause, Effect, Exit, Semaphore } from "effect"
import { parseVersion } from "./contract.js"
import { StartRefused, UpdateRefused } from "./errors.js"
import { packageDigest, Statement, verifyStatement, type Package, type Revocations, type Signature, type SignaturePolicy } from "./loader.js"

const { DatabaseSync } = process.getBuiltinModule("node:sqlite")

export interface ReleaseManifest { readonly id: string; readonly version: string; readonly entry: string }
export interface Release { readonly digest: string; readonly version: string }
export interface UpdatesState {
  readonly current?: Release
  /** Ready to be switched to. `approved` is the person's agreement. */
  readonly candidate?: Release & { readonly approved: boolean }
  /** Set from the switch until `confirm`: the release is on trial with the real data, and nobody has worked in it yet. */
  readonly unconfirmed?: { readonly starts: number; readonly previous?: Release; readonly problem?: string }
  /** Releases that did not start here. They are never prepared again. */
  readonly failed: ReadonlyArray<Release & { readonly problem: string; readonly at: number }>
  /** The last release undone, told at every start until the running one confirms: a person must not miss it. */
  readonly undone?: Release & { readonly problem: string }
}
export interface Running extends Release { readonly dir: string; readonly entry: string; readonly data: string; readonly unconfirmed: boolean; readonly undone?: Release & { readonly problem: string }
  /** Why an approved release was not switched to at this start: the data could not be copied. It is tried again at the next one. */
  readonly postponed?: string }

export interface UpdatesOptions {
  /** A folder of the updater's own. `data` holds everything a release may change; neither may contain the other. */
  readonly root: string; readonly data: string
  readonly application: string
  /** The rule for the statement type "release". There is no default. */
  readonly policy: SignaturePolicy
  /** Starts the release apart, on a copy of the data; it fails when the release does not work, and dies when the trial itself could not be made. `startApart` is the usual one. */
  readonly trial: (release: { readonly dir: string; readonly entry: string }, dataCopy: string) => Effect.Effect<void, unknown>
  readonly now: () => number
  /** Starts allowed without a confirmation; default 2, so that one power cut or impatient person does not condemn a release. */
  readonly maxStarts?: number
}
export interface Prepare { readonly package: Package; readonly signatures: ReadonlyArray<Signature>; readonly revocations?: Revocations
  /** Writes a consistent copy of the live data into an empty folder (SQLite: `vacuum into`). The files of an open database are not one. */
  readonly snapshot: (to: string) => Effect.Effect<void, unknown> }

const refused = (reason: UpdateRefused["reason"], detail: string) => new UpdateRefused({ reason, detail })
/** How a disk says that it cannot hold a name, or two of them together. */
const NAMES = new Set(["ENAMETOOLONG", "EEXIST", "ENOTDIR", "EISDIR", "EINVAL"])
const readManifest = (p: Package): ReleaseManifest => {
  const m = JSON.parse(Buffer.from(p.manifest).toString("utf8")) as ReleaseManifest
  if (typeof m.id !== "string" || typeof m.version !== "string" || !parseVersion(m.version) || !p.files.has(m.entry)) throw new Error("the manifest needs an id, a version and an entry among the files")
  return m
}
const newer = (a: string, b: string) => { const x = parseVersion(a)!, y = parseVersion(b)!; return (x[0] - y[0] || x[1] - y[1] || x[2] - y[2]) > 0 }
const messageOf = (cause: Cause.Cause<unknown>) => { const e = Cause.squash(cause) as { message?: unknown } | undefined; return String(e?.message ?? e).slice(0, 500) }

/** Names reach the disk with their folder. Windows gives no handle on one, and needs none. */
const settleFolder = async (dir: string) => { const f = await open(dir, "r").catch((e) => { if (process.platform === "win32") return undefined; throw e }); if (f) try { await f.sync() } finally { await f.close() } }
/** Every file reaches the disk before the state that names it does. */
const settle = async (dir: string): Promise<void> => {
  const all = await readdir(dir, { withFileTypes: true })
  for (let i = 0; i < all.length; i += 32) await Promise.all(all.slice(i, i + 32).map(async (e) => {
    const p = join(dir, e.name)
    if (e.isDirectory()) await settle(p)
    else if (e.isFile()) { const f = await open(p, "r+").catch(() => open(p, "r")); try { await f.sync() } finally { await f.close() } }
  }))
  await settleFolder(dir)
}
/** Removes a folder of the updater's own, read-only folders copied from the data included. */
const remove = async (dir: string) => {
  const gone = () => rm(dir, { recursive: true, force: true, maxRetries: 3 })
  await gone().catch(async (e) => {
    if (e.code !== "EACCES" && e.code !== "EPERM") throw e
    const open = async (d: string): Promise<void> => { await chmod(d, 0o700); for (const x of await readdir(d, { withFileTypes: true })) if (x.isDirectory()) await open(join(d, x.name)) }
    await open(dir); await gone()
  })
}
/** Files, folders and links; a socket or a pipe is not data. */
const copy = async (from: string, to: string) => {
  await remove(to)
  await cp(from, to, { recursive: true, verbatimSymlinks: true, preserveTimestamps: true, filter: async (p) => { const s = await lstat(p); return s.isFile() || s.isDirectory() || s.isSymbolicLink() } })
  await settle(to)
}
/** The data may live on another disk than the updater's folder. Cut anywhere, the next start does it again. */
const move = async (from: string, to: string) => {
  await rename(from, to).catch(async (e) => { if (e.code !== "EXDEV") throw e; await copy(from, to); await remove(from) })
  await settleFolder(dirname(to)); await settleFolder(dirname(from))
}
const write = async (path: string, bytes: Uint8Array) => { await mkdir(dirname(path), { recursive: true }); const f = await open(path, "w"); try { await f.writeFile(bytes); await f.sync() } finally { await f.close() } }
const readFiles = async (dir: string): Promise<Map<string, Uint8Array>> => {
  const out = new Map<string, Uint8Array>()
  for (const e of await readdir(dir, { withFileTypes: true, recursive: true })) {
    if (e.isDirectory()) continue
    const p = join(e.parentPath, e.name)
    if (!e.isFile()) throw new Error(`${p} is not a file`)                                                                // a link never equals the file that was signed
    out.set(relative(dir, p).split(sep).join("/"), new Uint8Array(await readFile(p)))
  }
  return out
}
const readPackage = async (dir: string): Promise<Package> => ({ manifest: await readFile(join(dir, "manifest")), sbom: { format: await readFile(join(dir, "sbom-format"), "utf8"), bytes: await readFile(join(dir, "sbom")) }, files: await readFiles(join(dir, "files")) })
/** What is on the disk, or nothing when it is not byte for byte what was signed. */
const intact = async (dir: string, digest: string): Promise<Package | undefined> => { try { const p = await readPackage(dir); return packageDigest(p) === digest ? p : undefined } catch { return undefined } }

/** Copies of replaced data kept until the next switch. Only a release that never confirms and has no previous one makes more. */
const ASIDE = 4

/** Held for the life of the scope: a second copy of the application is refused, and the operating system frees the place when this one dies. */
export const openUpdates = (o: UpdatesOptions) => Effect.gen(function* () {
  // Real paths: a trial runs in another folder, and a data folder that is a link must not be copied as one.
  const real = (p: string) => existsSync(p) ? realpathSync(p) : resolve(p)
  const { root, data } = yield* Effect.sync(() => { mkdirSync(o.root, { recursive: true }); return { root: real(o.root), data: real(o.data) } })
  const holds = (a: string, b: string) => (b + sep).startsWith(a + sep)
  if (holds(root, data) || holds(data, root)) return yield* Effect.die(new Error("updates: the updater's folder and the data must be apart"))
  const at = (...p: ReadonlyArray<string>) => join(root, ...p), dirOf = (r: Release) => at("releases", r.digest.replace(":", "-"))
  yield* Effect.promise(() => mkdir(at("releases"), { recursive: true }))
  const db = yield* Effect.acquireRelease(Effect.try({
    try: () => {
      const d = new DatabaseSync(at("state.db"))
      try { d.exec("pragma locking_mode=exclusive; pragma synchronous=extra; pragma fullfsync=on; begin exclusive; create table if not exists state(one integer primary key check(one=1), body text); commit"); return d } catch (e) { d.close(); throw e }
    }, catch: (e) => e
  }).pipe(Effect.catch((e) => { const code = (e as { errcode?: number }).errcode; return code === 5 ? Effect.fail(new StartRefused({ reason: "already-running" })) : code === 11 || code === 26 ? Effect.fail(new StartRefused({ reason: "damaged" })) : Effect.die(e) })), (d) => Effect.sync(() => d.close()))
  const read = (): UpdatesState => { const r = db.prepare("select body from state").get() as { body: string } | undefined; return r ? JSON.parse(r.body) : { failed: [] } }
  const save = (s: UpdatesState) => { db.prepare("insert into state values(1,?) on conflict(one) do update set body=excluded.body").run(JSON.stringify(s)) }
  const backup = at("backup"), one = Semaphore.makeUnsafe(1), deciding = Semaphore.makeUnsafe(1), max = o.maxStarts ?? 2
  let running: Running | undefined, busy = false
  const without = <K extends keyof UpdatesState>(s: UpdatesState, ...keys: ReadonlyArray<K>) => { const c = { ...s }; for (const k of keys) delete c[k]; return c }

  /** The data as it was before the switch. What the release left is set aside, never erased. A cut at any line is repaired by the next start, which runs this again. */
  const restore = async () => {
    const whole = at("restoring")
    await copy(backup, whole).catch(async (e) => { await remove(whole).catch(() => undefined); console.error(`updates: the saved data could not be copied: ${e.message}`); throw new StartRefused({ reason: "disk" }) })      // nothing was moved yet
    if (existsSync(data)) {
      await mkdir(at("aside"), { recursive: true })
      const old = (await readdir(at("aside"))).map(Number).filter(Number.isFinite).sort((a, b) => a - b)
      await move(data, at("aside", String((old.at(-1) ?? 0) + 1)))
      for (const n of old.slice(0, -(ASIDE - 1))) await remove(at("aside", String(n))).catch(() => undefined)
    }
    await move(whole, data)
  }
  const sweep = async (s: UpdatesState) => {
    const keep = new Set([s.current, s.candidate, s.unconfirmed?.previous].filter((r) => r !== undefined).map((r) => dirOf(r)))
    for (const n of await readdir(at("releases"))) if (!keep.has(at("releases", n))) await rm(at("releases", n), { recursive: true, force: true })
  }

  const decide = async (): Promise<Running> => {
    let s = read(), postponed: string | undefined
    const whole = async (r: Release | undefined) => r !== undefined && (await intact(dirOf(r), r.digest)) !== undefined
    if (s.current && s.unconfirmed) {
      const { previous, starts, problem } = s.unconfirmed, bad = !(await whole(s.current))
      if (!existsSync(backup)) throw new StartRefused({ reason: "damaged" })                                // somebody removed it: a person decides, not this code
      // Both ways are checked before anything is touched: going back to a damaged release would leave nothing to start.
      const gaveUp = problem !== undefined || bad || starts >= max, back = previous !== undefined && gaveUp && await whole(previous)
      const { approved, ...next } = s.candidate ?? { approved: false, digest: "", version: "" }, corrected = !previous && approved && await whole(next)
      if (!back && !corrected && (bad || (previous && problem !== undefined))) throw new StartRefused({ reason: "damaged" })
      await restore()                                                                                     // nobody worked in it: each try begins from the same data
      if (back || corrected) {
        const undone = { ...s.current, problem: problem ?? (bad ? "damaged on disk" : `did not confirm in ${starts} starts`) }
        s = { ...without(s, "unconfirmed", "undone"), ...(gaveUp ? { undone, failed: [...s.failed, { ...undone, at: o.now() }] } : {}), ...(back ? { current: previous } : { current: next, unconfirmed: { starts: 1 } }) }
        if (corrected) s = without(s, "candidate")
      } else s = { ...s, unconfirmed: { ...(previous ? { previous } : {}), starts: starts + 1 } }
      save(s)
    } else {
      // An empty folder in its place would look like a person's work lost, and be saved as their data at the next switch.
      if (s.current && !existsSync(data)) throw new StartRefused({ reason: "data-missing" })
      await mkdir(data, { recursive: true })
      if (s.candidate?.approved || (s.candidate && !s.current)) {
        const { approved: _, ...next } = s.candidate
        if (await whole(next)) {
          const failed = await copy(data, backup).then(() => undefined, (e: Error) => e)
          if (failed && !s.current) throw failed
          if (failed) { postponed = failed.message.slice(0, 500); await remove(backup).catch(() => undefined) }                // a full disk or an unreadable file: the person keeps the release that works
          else { s = { ...without(s, "candidate", "undone"), current: next, unconfirmed: { starts: 1, ...(s.current ? { previous: s.current } : {}) } }; await settleFolder(root); save(s); await remove(at("aside")).catch(() => undefined) }
        } else { s = without(s, "candidate"); save(s) }                                                      // not condemned: it may be downloaded again
      }
    }
    if (!s.current) throw new StartRefused({ reason: "no-release" })
    const p = await intact(dirOf(s.current), s.current.digest)
    // Never the previous release here: people have worked since, and it cannot be trusted with data a later one wrote.
    if (!p) throw new StartRefused({ reason: "damaged" })
    await sweep(s).catch(() => undefined)                                                                  // a file somebody holds open must not prevent a start; the next one sweeps again
    const dir = join(dirOf(s.current), "files")
    return { ...s.current, dir, entry: join(dir, readManifest(p).entry), data, unconfirmed: s.unconfirmed !== undefined, ...(s.undone ? { undone: s.undone } : {}), ...(postponed !== undefined ? { postponed } : {}) }
  }
  /** Once per process, before anything opens the data. */
  const start: Effect.Effect<Running, StartRefused> = Effect.suspend(() => {
    if (busy) return Effect.die(new Error("updates: start runs once in a process"))
    busy = true
    return Effect.tryPromise({ try: decide, catch: (e) => e }).pipe(Effect.catch((e) => e instanceof StartRefused ? Effect.fail(e) : Effect.die(e)), Effect.tap((r) => Effect.sync(() => { running = r })), Effect.uninterruptible, deciding.withPermits(1), one.withPermits(1))        // a release being prepared, or withdrawn, is not decided on halfway
  })
  const ours = Effect.suspend(() => running ? Effect.succeed(read()) : Effect.die(new Error("updates: nothing was started")))
  /** The release works, at every start. Called before the first work of a person is accepted: from here on, nothing goes back by itself. */
  const confirm = Effect.map(ours, (s) => { if (s.unconfirmed ? s.unconfirmed.problem === undefined : s.undone) save(without(s, "unconfirmed", "undone")) })
  /** The release knows it cannot work: the next start goes back at once. Without effect once confirmed. */
  const fail = (problem: string) => Effect.map(ours, (s) => { if (s.unconfirmed) save({ ...s, unconfirmed: { ...s.unconfirmed, problem: problem.slice(0, 500) || "failed" } }) })

  const keep = async (r: Prepare): Promise<Release> => {
    let digest: string, m: ReleaseManifest
    try { digest = packageDigest(r.package); m = readManifest(r.package) } catch (e) { throw refused("malformed", (e as Error).message) }
    if (m.id !== o.application) throw refused("malformed", `a release of ${m.id}`)
    try {
      const v = verifyStatement({ statement: Statement.make({ statementType: "release", subject: { digest }, id: m.id, version: m.version }), signatures: r.signatures, policy: o.policy, now: o.now(), ...(r.revocations ? { revocations: r.revocations } : {}) })
      if (!v.satisfied) throw refused("signature", v.missing)
    } catch (e) { throw e instanceof UpdateRefused ? e : refused((e as { _tag?: string })._tag === "StatementRevoked" ? "revoked" : "signature", (e as Error).message) }
    const s = read(), before = s.failed.find((f) => f.digest === digest)
    if (before) throw refused("failed-before", before.problem)
    if (s.current && s.current.digest !== digest && s.unconfirmed?.previous?.digest !== digest && !newer(m.version, s.current.version)) throw refused("not-newer", `${m.version} after ${s.current.version}`)
    const dir = dirOf({ digest, version: m.version })
    if (!(await intact(dir, digest))) {
      const tmp = at("incoming"); await rm(tmp, { recursive: true, force: true })
      await write(join(tmp, "manifest"), r.package.manifest); await write(join(tmp, "sbom"), r.package.sbom.bytes); await write(join(tmp, "sbom-format"), new TextEncoder().encode(r.package.sbom.format))
      try { for (const [path, bytes] of r.package.files) await write(join(tmp, "files", ...path.split("/")), bytes) } catch (e) {
        await rm(tmp, { recursive: true, force: true })
        throw NAMES.has((e as { code?: string }).code ?? "") ? refused("malformed", "this disk cannot hold the names as they were signed") : e
      }
      // This disk may merge two names the signer kept apart ("A" and "a").
      if (!(await intact(tmp, digest))) { await rm(tmp, { recursive: true, force: true }); throw refused("malformed", "this disk cannot hold the files as they were signed") }
      await settle(tmp); await rm(dir, { recursive: true, force: true }); await rename(tmp, dir); await settleFolder(at("releases"))
    }
    return { digest, version: m.version }
  }
  /** Runs beside the application. On success the release is ready, and waits for `approve` and the next start. */
  const prepare = (r: Prepare): Effect.Effect<Release, UpdateRefused> => Effect.gen(function* () {
    const release = yield* Effect.tryPromise({ try: () => keep(r), catch: (e) => e }).pipe(Effect.uninterruptible, Effect.catch((e) => e instanceof UpdateRefused ? Effect.fail(e) : Effect.die(e)))
    const s = read()
    if ([s.current, s.candidate, s.unconfirmed?.previous].some((x) => x?.digest === release.digest)) return release       // repaired, or prepared already
    const trialData = at("trial"), dir = join(dirOf(release), "files")
    const tried = yield* Effect.exit(Effect.promise(async () => { await remove(trialData); await mkdir(trialData) }).pipe(
      Effect.andThen(r.snapshot(trialData)), Effect.catchCause((c) => Effect.die(new Error(`no copy of the data: ${messageOf(c)}`))),
      Effect.andThen(Effect.exit(o.trial({ dir, entry: join(dir, readManifest(r.package).entry) }, trialData).pipe(
        Effect.andThen(Effect.flatMap(Effect.promise(() => intact(dirOf(release), release.digest)), (p) => p ? Effect.void : Effect.fail(new Error("it changes its own files"))))))),
      Effect.ensuring(Effect.promise(() => remove(trialData).catch(() => undefined)))))                    // left behind by a process of the trial: the next one removes it first
    if (Exit.isFailure(tried)) return yield* Effect.failCause(tried.cause)                                  // our own trouble says nothing about the release
    if (Exit.isFailure(tried.value)) {
      if (!Cause.hasFails(tried.value.cause)) return yield* Effect.failCause(tried.value.cause as Cause.Cause<never>)      // cancelled, or the trial could not be made
      const problem = messageOf(tried.value.cause); const now = read(); save({ ...now, failed: [...now.failed, { ...release, problem, at: o.now() }] })
      return yield* Effect.fail(refused("trial", problem))
    }
    save({ ...read(), candidate: { ...release, approved: false } })
    return release
  }).pipe(one.withPermits(1))
  /** The person agrees to this release, and to no other that replaced it meanwhile. */
  const approve = (digest: string) => Effect.sync(() => { const s = read(); if (s.candidate?.digest !== digest) return false; save({ ...s, candidate: { ...s.candidate, approved: true } }); return true }).pipe(deciding.withPermits(1))
  /** A prepared release that was revoked, or that the person does not want. It is not condemned. */
  const withdraw = (digest: string) => Effect.sync(() => { const s = read(); if (s.candidate?.digest !== digest) return false; save(without(s, "candidate")); return true }).pipe(deciding.withPermits(1))
  return { start, confirm, fail, prepare, approve, withdraw, state: Effect.sync(read) }
})
export type Updates = Effect.Success<ReturnType<typeof openUpdates>>

/** The usual trial: the release's entry in a process of its own, with BRIDGER_TRIAL=1 and the copy's path. Code 0 in time is a success; what it started ends with it. */
export const startApart = (o: { readonly timeout: number; readonly command?: string }) => (release: { readonly dir: string; readonly entry: string }, dataCopy: string): Effect.Effect<void, Error> =>
  Effect.callback<void, Error>((resume) => {
    let said = "", over = false
    const windows = process.platform === "win32"
    // In the copy, not in the release's folder: a log written beside the program would change the signed files.
    const p = spawn(o.command ?? process.execPath, [release.entry, dataCopy], { cwd: dataCopy, stdio: ["ignore", "ignore", "pipe"], detached: !windows, windowsHide: true, env: { ...process.env, BRIDGER_TRIAL: "1" } })
    const ended = new Promise<void>((r) => { p.once("exit", () => r()); p.once("error", () => r()) })
    // shortcut: a process that left the trial's group on purpose survives; a container or a job object would hold it.
    const end = () => { if (p.pid === undefined) return; try { if (windows) spawn("taskkill", ["/pid", String(p.pid), "/T", "/F"], { stdio: "ignore", windowsHide: true }).once("error", () => p.kill()); else process.kill(-p.pid, "SIGKILL") } catch { /* nothing is left of it */ } }
    p.stderr.on("data", (b: Buffer) => { if (said.length < 2000) said += b.toString() })
    p.once("error", (e) => resume(Effect.die(new Error(`the trial could not be started: ${e.message}`))))
    const finish = (code: number | null, signal: string | null) => { if (over) return; over = true; end(); p.stderr.destroy()
      resume(code === 0 ? Effect.void : Effect.fail(new Error(`the trial ended with ${signal ?? `code ${code}`}: ${said.trim().split("\n").filter((l) => /Error|error/.test(l))[0] ?? said.slice(0, 200)}`))) }
    p.once("close", finish)
    p.once("exit", (code, signal) => setTimeout(() => finish(code, signal), 200))                          // its last words, unless something it left holds the pipe
    return Effect.promise(async () => { over = true; end(); p.stderr.destroy(); await Promise.race([ended, new Promise((r) => setTimeout(r, 2000).unref())]) })
  }).pipe(Effect.timeoutOrElse({ duration: o.timeout, orElse: () => Effect.fail(new Error(`the trial did not end in ${o.timeout} ms`)) }))
