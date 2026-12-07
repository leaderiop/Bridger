import { describe, it, expect } from "vitest"
import { Effect, Option, Stream, Path, FileSystem } from "effect"
import { NodeServices } from "@effect/platform-node"
import * as nfs from "node:fs"
import { join, dirname } from "node:path"
import { fileURLToPath } from "node:url"
import { tmpdir } from "node:os"

const here = dirname(fileURLToPath(import.meta.url))
const run = <A, E>(e: Effect.Effect<A, E, FileSystem.FileSystem | Path.Path | import("effect").Scope.Scope>) =>
  Effect.runPromise(e.pipe(Effect.scoped, Effect.provide(NodeServices.layer)))

describe("SPK-05-03 FileSystem", () => {
  it("SPK-05-03a: atomic write (temp + fsync + rename): crash leaves old file + stray temp", async () => {
    const out = await run(Effect.gen(function*() {
      const fs = yield* FileSystem.FileSystem
      const d = yield* fs.makeTempDirectoryScoped({ prefix: "spk05-atomic-" })
      const target = join(d, "manifest.json")
      yield* fs.writeFileString(target, "OLD")
      const atomic = (content: string, crashBeforeRename = false) => Effect.gen(function*() {
        const tmp = `${target}.${process.pid}.tmp`
        yield* fs.writeFileString(tmp, content)
        const f = yield* fs.open(tmp, { flag: "r+" })
        yield* f.sync
        if (crashBeforeRename) return yield* Effect.die("simulated crash")
        yield* fs.rename(tmp, target)
      }).pipe(Effect.scoped)
      yield* atomic("NEW-BUT-CRASHED", true).pipe(Effect.exit)
      const afterCrash = yield* fs.readFileString(target)
      const stray = (yield* fs.readDirectory(d)).filter((n) => n.endsWith(".tmp"))
      yield* atomic("NEW")
      return { afterCrash, stray, final: yield* fs.readFileString(target), remaining: yield* fs.readDirectory(d) }
    }))
    expect(out.afterCrash).toBe("OLD")
    expect(out.stray.length).toBe(1) // Bridger must sweep *.tmp at startup
    expect(out.final).toBe("NEW")
    expect(out.remaining.some((n) => n.endsWith(".tmp"))).toBe(false)
  })

  it("SPK-05-03b: FileSystem has no atomic-write helper", () => {
    const src = nfs.readFileSync(join(here, "../node_modules/effect/src/FileSystem.ts"), "utf8")
    expect(/atomic/i.test(src)).toBe(false)
  })

  it("SPK-05-03c: makeTempDirectoryScoped removes dir with contents on scope close, also on failure", async () => {
    let d = ""
    await Effect.runPromise(Effect.gen(function*() {
      const fs = yield* FileSystem.FileSystem
      d = yield* fs.makeTempDirectoryScoped({ prefix: "spk05-scoped-" })
      yield* fs.makeDirectory(join(d, "sub/deep"), { recursive: true })
      yield* fs.writeFileString(join(d, "sub/deep/b.txt"), "y")
      return yield* Effect.fail("bad")
    }).pipe(Effect.scoped, Effect.exit, Effect.provide(NodeServices.layer)))
    expect(nfs.existsSync(d)).toBe(false)
  })

  it("SPK-05-03d: watch events for write x3, rename, remove (characterize ordering/coalescing)", async () => {
    const log: string[] = []
    await run(Effect.gen(function*() {
      const fs = yield* FileSystem.FileSystem
      const d = yield* fs.makeTempDirectoryScoped({ prefix: "spk05-watch-" })
      let open!: () => void; const ready = new Promise<void>((r) => { open = r })
      yield* fs.watch(d, { onReady: () => open() }).pipe(
        Stream.runForEach((e) => Effect.sync(() => { log.push(`${e._tag}:${e.path.split("/").pop()}`) })),
        Effect.forkScoped
      )
      yield* Effect.promise(() => ready)
      const f = join(d, "p.tgz")
      yield* fs.writeFileString(f, "1"); yield* fs.writeFileString(f, "22"); yield* fs.writeFileString(f, "333")
      yield* fs.rename(f, join(d, "q.tgz")); yield* fs.remove(join(d, "q.tgz"))
      yield* Effect.sleep("600 millis")
    }))
    console.log("watch events:", log.join(" "))
    // macOS: 5 operations collapse into 3 events, the creates and writes surface only as an Update on the
    // directory, and the rename target q.tgz never shows a Create. Event stream is lossy: re-scan, never trust it.
    expect(log.length).toBeLessThan(5)
    expect(log.some((l) => l.startsWith("Create:q.tgz"))).toBe(false)
    expect(log.some((l) => l.startsWith("Remove"))).toBe(true)
  })
})

describe("SPK-05-03 Path.resolveWithin", () => {
  const P = Effect.runSync(Path.Path.pipe(Effect.provide(NodeServices.layer)))
  it("SPK-05-03e: lexical traversal cases", () => {
    const r = (i: string) => P.resolveWithin("/srv/plugins/acme", i)
    expect(Option.isNone(r("../other"))).toBe(true)
    expect(Option.isNone(r("a/../../x"))).toBe(true)
    expect(Option.isNone(r("/etc/passwd"))).toBe(true)
    expect(Option.isNone(r("../acme-evil/x"))).toBe(true)
    expect(Option.getOrNull(r("a/../b"))).toBe("/srv/plugins/acme/b")
    expect(Option.getOrNull(r("."))).toBe("/srv/plugins/acme")
  })
  it("SPK-05-03f: a symlink inside root pointing outside bypasses the lexical check", () => {
    const root = nfs.mkdtempSync(join(tmpdir(), "spk05-sym-"))
    const outside = nfs.mkdtempSync(join(tmpdir(), "spk05-outside-"))
    try {
      nfs.symlinkSync(outside, join(root, "link"))
      const p = Option.getOrThrow(P.resolveWithin(root, "link/evil.txt"))
      expect(p.startsWith(root)).toBe(true) // lexically within
      nfs.writeFileSync(p, "escaped")
      expect(nfs.readFileSync(join(outside, "evil.txt"), "utf8")).toBe("escaped") // landed outside
      expect(nfs.realpathSync(join(root, "link")).startsWith(nfs.realpathSync(root))).toBe(false) // realpath re-check catches it
    } finally { nfs.rmSync(root, { recursive: true, force: true }); nfs.rmSync(outside, { recursive: true, force: true }) }
  })
})
