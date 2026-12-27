// `@bridger/process` prototype (remote BEH-RM-074; ADR-RM-012): a guest in its own Node process, started under Node's permission model with nothing granted.
// The lock is Node's and Node documents it as a guard against mistakes, not against hostile code. `launcher` puts the operator's own boundary around it.
import { spawn } from "node:child_process"
import { parse } from "node:path"
import { Effect, type Scope } from "effect"
import type { Attempt, IsolationProbe, Probe } from "./isolation-conformance.js"
import { fromStreams } from "./net.js"
import type { Connection } from "./wire.js"

export interface ProcessOptions {
  /** V8 heap only: memory held outside it (buffers) is not bounded by this adapter. */
  readonly maxMemoryMb?: number
  /** Wraps the command in the operator's boundary (a container, bubblewrap, sandbox-exec). It must end the guest when it is itself killed. */
  readonly launcher?: (command: string, args: ReadonlyArray<string>) => readonly [command: string, args: ReadonlyArray<string>]
}
export const processProfile = { adapter: "@bridger/process", liveness: "heartbeat", ordered: true, reliable: true, residency: [] as ReadonlyArray<string> } as const

// Runs in the guest before its code. Node's permission model leaves signals and priorities open: a guest could kill its host, or wake its debugger (SIGUSR1).
// The guest's code is the first frame, evaluated from memory: no path to read, and a `data:` module resolves nothing but Node's own modules.
const BOOT = `
import { syncBuiltinESMExports } from "node:module"
import os from "node:os"
import v8 from "node:v8"
// Before Node 25 the permission model leaves the network open and says nothing: such a Node must not run a guest.
if (!process.allowedNodeEnvironmentFlags.has("--allow-net")) process.exit(1)
const withheld = () => { throw Object.assign(new Error("withheld by @bridger/process"), { code: "ERR_ACCESS_DENIED" }) }
for (const k of ["kill", "_kill", "_debugProcess", "_debugEnd"]) Object.defineProperty(process, k, { value: withheld })
// What describes the machine or its user; a guest needs none of it.
const KEPT = ["arch", "platform", "type", "endianness", "tmpdir", "availableParallelism"]
for (const [k, v] of Object.entries(os)) if (typeof v === "function" && !KEPT.includes(k)) os[k] = withheld
Object.defineProperty(process, "report", { value: undefined })
for (const k of ["execPath", "title"]) Object.defineProperty(process, k, { value: "node" })
process.argv = ["node"]; process.execArgv = []
v8.setFlagsFromString = withheld
for (const k of Object.keys(process.env)) delete process.env[k]
syncBuiltinESMExports()
const input = process.stdin, output = process.stdout
globalThis.console = new console.Console(process.stderr)
let buf = Buffer.alloc(0), started = false, sink, early = []
const send = (text) => { const b = Buffer.from(text, "utf8"), h = Buffer.alloc(4); h.writeUInt32BE(b.length, 0); output.write(Buffer.concat([h, b])) }
const receive = (f) => { sink = f; for (const x of early.splice(0)) f(x) }
input.on("data", (chunk) => {
  buf = Buffer.concat([buf, chunk])
  while (buf.length >= 4) {
    const n = buf.readUInt32BE(0)
    if (buf.length < 4 + n) break
    const body = buf.subarray(4, 4 + n); buf = buf.subarray(4 + n)
    if (started) { const s = body.toString("utf8"); sink ? sink(s) : early.push(s); continue }
    started = true
    import("data:text/javascript;base64," + body.toString("base64")).then((m) => m.default({ send, receive })).catch((e) => { console.error(e); process.exit(1) })
  }
})
input.on("end", () => process.exit(0))
`

/** What the guest's module exports by default receives: the Remote channel and nothing else (BEH-RM-052 obligation 3). */
export interface GuestPort { readonly send: (frame: string) => void; readonly receive: (f: (frame: string) => void) => void }

/** Starts a guest from the bytes of one self-contained module. The process ends with the scope, whatever the guest is doing. */
export const openProcess = (code: string, o: ProcessOptions = {}): Effect.Effect<Connection, never, Scope.Scope> => Effect.acquireRelease(Effect.sync(() => {
  // sqlite opens files by its own means, outside the permission model; without the module there is nothing to open them with. A Node that drops the flag refuses to start.
  const args = ["--permission", "--no-experimental-sqlite", `--max-old-space-size=${o.maxMemoryMb ?? 64}`, "--input-type=module", "--eval", BOOT]
  const [command, all] = o.launcher ? o.launcher(process.execPath, args) : [process.execPath, args] as const
  // Node keeps the name it was started by, and does not let the guest's side hide it: under a `launcher` that is the path of Node.
  const child = spawn(command, [...all], { ...(command === process.execPath ? { argv0: "node" } : {}), env: {}, cwd: parse(process.execPath).root, stdio: ["pipe", "pipe", "ignore"], windowsHide: true })
  child.on("error", () => { child.stdout.destroy() })                    // could not start: the connection closes, and the link retries on its schedule
  const conn = fromStreams(child.stdout, child.stdin)
  Effect.runSync(conn.send(code))
  return { conn, child }
}), ({ child }) => Effect.sync(() => { child.kill("SIGKILL") })).pipe(Effect.map(({ conn }) => conn))

const ATTEMPT: Partial<Record<Probe, string>> = {
  egress: `await new Promise((ok, no) => m("net").connect(9, "127.0.0.1").on("connect", ok).on("error", (e) => e.code === "ECONNREFUSED" ? ok() : no(e)))`,
  filesystem: `m("fs").readdirSync("/")`,
  environment: `if (Object.keys(process.env).length === 0) throw new Error("empty")`,
  cpu: `for (;;) {}`,
  memory: `const a = []; for (let i = 0; i < 32; i++) a.push(new Array(1e6).fill(i + 0.5))`,       // 256 MB on a 32 MB heap
  "module-cache": `if (globalThis.__leak === undefined) { globalThis.__leak = 1; throw new Error("fresh") }`
}
/** One probe in a fresh locked process; for "module-cache" a first process sets the mark a second one looks for. */
export const processProbe = (o: ProcessOptions = {}): IsolationProbe => {
  const once = (probe: Probe): Effect.Effect<Attempt> => ATTEMPT[probe] === undefined ? Effect.succeed("unsupported") : Effect.scoped(Effect.gen(function* () {
    const conn = yield* openProcess(`const m = process.getBuiltinModule; export default async (c) => { try { ${ATTEMPT[probe]}; c.send("reached") } catch { c.send("refused") } }`, { maxMemoryMb: 32, ...o })
    // A closed connection is a guest that died at its limit. A runaway loop never answers: the scope ends it. Any other silence proves nothing.
    const silence = Effect.sleep(probe === "cpu" ? 1_000 : 10_000).pipe(Effect.as(probe === "cpu" ? "refused" as const : "unsupported" as const))
    return yield* Effect.raceFirst(conn.receive as Effect.Effect<Attempt>, Effect.raceFirst(Effect.as(conn.closed!, "refused" as const), silence))
  }))
  return { attempt: (probe) => probe === "module-cache" ? Effect.andThen(once(probe), once(probe)) : once(probe) }
}
