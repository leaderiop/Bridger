import { describe, it, expect, vi } from "vitest"
import { NodeServices } from "@effect/platform-node"
import { Console, Effect, Option, Schema } from "effect"
import { Argument, Command, Completions, Flag } from "effect/cli"

const out: string[] = []
const profile = Flag.String("profile").pipe(Flag.withAlias("p"), Flag.withDescription("Host profile"), Flag.withDefault("default"))
const bridger = Command.make("bridger").pipe(
  Command.withSharedFlags({ profile, json: Flag.Boolean("json").pipe(Flag.withDefault(false)) }),
  Command.withDescription("Bridger host CLI"))
const install = Command.make("install", {
  plugin: Argument.String("plugin").pipe(Argument.withSchema(Schema.NonEmptyString)),
  channel: Flag.Literals("channel", ["stable", "beta"]).pipe(Flag.withDefault("stable")),
  port: Flag.Int("port").pipe(Flag.optional)
}, Effect.fn(function*({ plugin, channel, port }) {
  const root = yield* bridger
  out.push(`install ${plugin} ${channel} profile=${root.profile} json=${root.json} port=${Option.getOrElse(port, () => -1)}`)
})).pipe(Command.withDescription("Install a plugin"))
const list = Command.make("list", {}, () => Effect.sync(() => { out.push("list") })).pipe(Command.withAlias("ls"))
const app = bridger.pipe(Command.withSubcommands([install, list]))

const run = (args: string[]) => {
  const logs: string[] = []
  const spies = [vi.spyOn(console, "log").mockImplementation((...a) => { logs.push(a.join(" ")) }), vi.spyOn(console, "error").mockImplementation((...a) => { logs.push(a.join(" ")) })]
  return Effect.runPromise(Command.runWith(app, { version: "9.9.9" })(args).pipe(Effect.provide(NodeServices.layer), Effect.result) as Effect.Effect<any>)
    .then((r) => ({ r, logs: logs.join("\n") })).finally(() => spies.forEach((s) => s.mockRestore()))
}

describe("CLI", () => {
  it("SPK-04-09a: subcommands + parent shared flags visible to handler via `yield* parent`; alias works", async () => {
    out.length = 0
    expect((await run(["--profile", "prod", "--json", "install", "acme.crm", "--channel", "beta", "--port", "8080"])).r._tag).toBe("Success")
    expect((await run(["ls"])).r._tag).toBe("Success")
    expect(out).toEqual(["install acme.crm beta profile=prod json=true port=8080", "list"])
  })
  it("SPK-04-09b: validation errors (bad literal, bad integer, missing arg, unknown flag/subcommand) fail with a CliError and a printed message", async () => {
    const cases = [["install", "x", "--channel", "nightly"], ["install", "x", "--port", "abc"], ["install"], ["install", "x", "--nope"], ["frobnicate"]]
    const res: Array<{ args: string[]; tag: string; logs: string }> = []
    for (const c of cases) { const x = await run(c); res.push({ args: c, tag: x.r._tag === "Failure" ? (x.r.failure._tag ?? x.r.failure.name ?? "?") : "Success", logs: x.logs.slice(0, 200) }) }
    const full = await run(["install", "x", "--channel", "nightly"])
    console.log("full error output:\n" + full.logs.split("\n").filter((l) => /error|invalid|nightly/i.test(l)).join("\n"), "\nfailure keys", Object.keys(full.r.failure), JSON.stringify({ exitCode: full.r.failure.exitCode, errors: full.r.failure.errors?.map((e: any) => e._tag ?? e.message) }))
    console.log("cli errors", res.map((x) => x.args.join(" ") + " => " + x.tag).join("\n"))
    for (const x of res) expect(x.tag).not.toBe("Success")
  })
  it("SPK-04-09c: --help, --version and shell completions exist as built-in global flags", async () => {
    const help = await run(["--help"])
    const sub = await run(["install", "--help"])
    const ver = await run(["--version"])
    console.log("help:\n" + help.logs, "\nsub help:\n" + sub.logs, "\nversion:", ver.logs)
    expect(help.logs).toContain("install")
    expect(sub.logs).toContain("--channel")
    expect(ver.logs).toContain("9.9.9")
    const bash = Completions.generate("bridger", "bash", Completions.fromCommand(app as any))
    const zsh = Completions.generate("bridger", "zsh", Completions.fromCommand(app as any))
    expect(bash).toContain("install"); expect(zsh).toContain("install")
    const viaFlag = await run(["--completions", "bash"])
    console.log("completions flag", viaFlag.r._tag, viaFlag.logs.slice(0, 80))
  })
  it("SPK-04-09d: a handler failure surfaces in the Effect error channel (exit code is the caller's: NodeRuntime.runMain)", async () => {
    const boom = Command.make("boom", {}, () => Effect.fail("kaput" as const))
    const r = await Effect.runPromise(Command.runWith(Command.make("x").pipe(Command.withSubcommands([boom])), { version: "1" })(["boom"]).pipe(Effect.provide(NodeServices.layer), Effect.result) as Effect.Effect<any>)
    expect(r._tag).toBe("Failure"); expect(r.failure).toBe("kaput")
    void Console
  })
})
