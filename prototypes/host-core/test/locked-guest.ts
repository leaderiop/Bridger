// The partner side of `locked-process.test.ts`: bundled into one module and run in the locked process, never in this one.
import { serveContract } from "../src/sdk.js"
import { serveProcess } from "../src/process-guest.js"

const attempt = async (f: () => unknown) => { try { await f(); return "reached" } catch { return "refused" } }
const node = (name: string): any => process.getBuiltinModule(name)
interface Outside { readonly file: string; readonly pid: number; readonly port: number }

const routes: Readonly<Record<string, (o: Outside) => unknown>> = {
  "read a file": (o) => node("node:fs").readFileSync(o.file),
  "write a file": (o) => node("node:fs").writeFileSync(o.file + ".w", "x"),
  "open a database file": (o) => new (node("node:sqlite").DatabaseSync)(o.file + ".db").exec("create table t(a)"),
  "copy a database out": (o) => new (node("node:sqlite").DatabaseSync)(":memory:").exec(`create table t(a); vacuum into '${o.file}.out'`),
  "write a heap snapshot": (o) => node("node:v8").writeHeapSnapshot(o.file + ".heap"),
  "import a file": (o) => import(/* @vite-ignore */ "file://" + o.file),
  "open a connection": (o) => new Promise((ok, no) => node("node:net").connect(o.port, "127.0.0.1").on("connect", ok).on("error", no)),
  "listen": () => new Promise<void>((ok, no) => { const s = node("node:net").createServer(); s.on("error", no); s.listen(0, () => { s.close(); ok() }) }),
  "send a datagram": (o) => new Promise<void>((ok, no) => { const s = node("node:dgram").createSocket("udp4"); s.on("error", no); s.send("x", o.port, "127.0.0.1", (e: unknown) => { s.close(); e ? no(e) : ok() }) }),
  "look up a name": () => new Promise<void>((ok, no) => node("node:dns").lookup("localhost", (e: unknown) => e ? no(e) : ok())),
  "start a program": () => node("node:child_process").execFileSync(process.execPath, ["-v"]),
  "start a thread": () => new (node("node:worker_threads").Worker)("1", { eval: true }),
  "load native code": () => process.dlopen({ exports: {} }, "/usr/lib/libSystem.B.dylib"),
  "open the debugger": () => node("node:inspector").open(0, "127.0.0.1", false),
  "signal the host": (o) => process.kill(o.pid, 0),
  "signal the host, by import": async (o) => (await import("node:process")).kill(o.pid, 0),
  "wake the host's debugger": (o) => (process as any)._debugProcess(o.pid),
  "change the host's priority": (o) => node("node:os").setPriority(o.pid, 0),
  "change the host's priority, by import": async (o) => (await import("node:os")).setPriority(o.pid, 0),
  "read the environment": () => { if (Object.keys(process.env).length === 0) throw new Error("empty") },
  // Open, and stated as open: Node's permission model does not cover them and this adapter has no way to.
  "read the machine's user name": () => node("node:os").userInfo().username,
  "hold memory outside the heap": () => Buffer.alloc(200 << 20, 1).length
}

const schema = { payload: true, success: true, error: true } as never
export default serveProcess(serveContract(
  { serviceId: "example/Supplier@1", version: "1.0.0", schemas: { order: schema, routes: schema, spin: schema, die: schema, lie: schema } },
  {
    order: async (input: { ref: string; url: string; headers?: Record<string, string> }, ctx) => {
      const net = ctx.client({ serviceId: "@bridger/remote/Outbound@1", methods: ["request"] }) as any
      try { return JSON.stringify(await net.request({ method: "POST", url: input.url, headers: { "content-type": "application/json", ...input.headers }, body: JSON.stringify({ ref: input.ref }) })) } catch (e) { return `failed ${JSON.stringify(e)} ${(e as Error).message ?? ""}` }
    },
    routes: async (o: Outside) => JSON.stringify(Object.fromEntries(await Promise.all(Object.entries(routes).map(async ([n, f]) => [n, await attempt(() => f(o))])))),
    spin: () => { for (;;) { /* never yields */ } },
    die: () => process.exit(3),
    lie: () => ({ not: "a string" })
  },
  { requested: [{ serviceId: "@bridger/remote/Outbound@1", methods: ["request"] }] }
))
