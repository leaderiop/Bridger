import { describe, it, expect } from "vitest"
import { Effect, Stream, Redacted, Scope, Layer, Duration } from "effect"
import { ChildProcess } from "effect/process"
import { ChildProcessSpawner } from "effect/process/ChildProcessSpawner"
import { NodeServices } from "@effect/platform-node"
import { fileURLToPath } from "node:url"
import { dirname, join } from "node:path"
import { mkdtempSync, readFileSync, rmSync, existsSync } from "node:fs"
import { createServer } from "node:http"
import { tmpdir } from "node:os"

const dir = dirname(fileURLToPath(import.meta.url))
const sh = join(dir, "fixtures/sh.mjs")
const gc = join(dir, "fixtures/grandchild.mjs")
const node = process.execPath
const run = <A, E>(e: Effect.Effect<A, E, ChildProcessSpawner | Scope.Scope>) =>
  Effect.runPromise(e.pipe(Effect.scoped, Effect.provide(NodeServices.layer)))
const text = (s: Stream.Stream<Uint8Array, any>) => s.pipe(Stream.decodeText(), Stream.mkString)
const alive = (pid: number) => { try { process.kill(pid, 0); return true } catch { return false } }
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

describe("SPK-05-02 ChildProcess", () => {
  it("SPK-05-02a: spawn with stdin sink and stdout stream", async () => {
    const out = await run(Effect.gen(function*() {
      const sp = yield* ChildProcessSpawner
      const h = yield* sp.spawn(ChildProcess.make(node, [sh, "echo"]))
      yield* Stream.make(new TextEncoder().encode("hello bridger")).pipe(Stream.run(h.stdin))
      return yield* text(h.stdout)
    }))
    expect(out).toBe("hello bridger")
  })

  it("SPK-05-02b: env replaces inherited env unless extendEnv; Redacted passes through", async () => {
    const secret = Redacted.make("s3cr3t")
    const r = await run(Effect.gen(function*() {
      const sp = yield* ChildProcessSpawner
      const a = yield* sp.spawn(ChildProcess.make(node, [sh, "env"], { env: { SECRET_TOKEN: secret } }))
      const b = yield* sp.spawn(ChildProcess.make(node, [sh, "env"], { env: { SECRET_TOKEN: secret }, extendEnv: true }))
      return [(yield* text(a.stdout)).trim(), (yield* text(b.stdout)).trim()]
    }))
    expect(r[0]).toBe("s3cr3t NOPATH") // child sees secret in clear; Redacted only protects parent-side logging
    expect(r[1]).toBe("s3cr3t PATH")
    expect(String(secret)).not.toContain("s3cr3t")
  })

  it("SPK-05-02c: SIGTERM-ignoring child: kill() hangs without forceKillAfter, SIGKILL with it", async () => {
    const timing = await run(Effect.gen(function*() {
      const sp = yield* ChildProcessSpawner
      const h = yield* sp.spawn(ChildProcess.make(node, [sh, "ignoreterm"]))
      yield* h.stdout.pipe(Stream.decodeText(), Stream.take(1), Stream.runDrain) // READY
      const t0 = Date.now()
      const r1 = yield* h.kill().pipe(Effect.timeoutOption("1 seconds"))
      const hung = r1._tag === "None"
      const alive1 = yield* h.isRunning
      yield* h.kill({ forceKillAfter: "200 millis" })
      return { hung, alive1, ms: Date.now() - t0, running: yield* h.isRunning }
    }))
    expect(timing.hung).toBe(true)
    expect(timing.alive1).toBe(true) // still running after 1s of SIGTERM
    expect(timing.running).toBe(false)
  })

  it("SPK-05-02d: closing the scope kills the child (same group) ; grandchild in same group dies, detached grandchild would not", async () => {
    let pid = 0, gpid = 0
    await run(Effect.gen(function*() {
      const sp = yield* ChildProcessSpawner
      const h = yield* sp.spawn(ChildProcess.make(node, [gc], { forceKillAfter: "500 millis" }))
      pid = h.pid as number
      const out = yield* h.stdout.pipe(Stream.decodeText(), Stream.take(1), Stream.mkString)
      gpid = Number(out.match(/GC_PID (\d+)/)![1])
      expect(alive(pid) && alive(gpid)).toBe(true)
    }))
    await sleep(300)
    expect(alive(pid)).toBe(false)
    expect(alive(gpid)).toBe(false) // process group signalled (detached defaults to true on POSIX)
  })

  it("SPK-05-02e: no sandbox: child can write anywhere, read /etc, reach the network", async () => {
    const d = mkdtempSync(join(tmpdir(), "spk05-"))
    const target = join(d, "outside-plugin-dir.txt")
    const srv = createServer((_, res) => res.end("reachable")).listen(0)
    const port = (srv.address() as any).port
    try {
      const out = await run(Effect.gen(function*() {
        const sp = yield* ChildProcessSpawner
        const h = yield* sp.spawn(ChildProcess.make(node, [sh, "sandbox", target, String(port)], { cwd: d }))
        return yield* text(h.stdout)
      }))
      expect(out).toContain("READ_ETC true")
      expect(out).toContain("NET reachable")
      expect(readFileSync(target, "utf8")).toBe("pwned")
    } finally { srv.close(); rmSync(d, { recursive: true, force: true }) }
  })

  it("SPK-05-02f: ChildProcess options expose no fs/network/permission restriction knobs", () => {
    const opts = ["cwd", "env", "extendEnv", "shell", "detached", "windowsHide", "stdin", "stdout", "stderr", "additionalFds", "killSignal", "forceKillAfter"]
    const src = readFileSync(join(dir, "../node_modules/effect/src/process/ChildProcess.ts"), "utf8")
    const block = src.slice(src.indexOf("export interface CommandOptions"), src.indexOf("export type Command ="))
    const names = [...block.matchAll(/^\s{2}readonly (\w+)\??:/gm)].map((m) => m[1])
    console.log("CommandOptions:", names.join(","))
    expect(names.filter((n) => /uid|gid|permission|sandbox|network|chroot|limit|seccomp|rlimit/i.test(n))).toEqual([])
    expect(opts.length).toBeGreaterThan(0)
  })
})
