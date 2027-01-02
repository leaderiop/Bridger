// The README as a reader follows it: the program is started as they start it, and every answer is compared.
import { Effect } from "effect"
import { execFileSync, spawn } from "node:child_process"
import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { expect, it } from "vitest"
import { directory, run } from "./helpers.ts"

const cwd = resolve(import.meta.dirname, "..")
const steps = [...readFileSync(resolve(cwd, "README.md"), "utf8").matchAll(/^```sh walkthrough\n([^]*?)^```$/gm)].flatMap(([, block = ""]) =>
  block.split(/^\$ /m).slice(1).map((step) => { const [command = "", ...answer] = step.trimEnd().split("\n"); return { command, answer: answer.join("\n") } }))

it("every answer of the walkthrough is as the README says, and the program ends when it is told to", run(Effect.gen(function* () {
  expect(steps.length).toBeGreaterThan(10)
  const env = { ...process.env, DESK_PORT: "0", DESK_DIRECTORY: yield* directory }
  const desk = yield* Effect.acquireRelease(Effect.sync(() => spawn(process.execPath, ["src/main.ts"], { cwd, env, stdio: ["ignore", "pipe", "inherit"] })), (desk) => Effect.sync(() => { desk.kill("SIGKILL") }))
  const ended = new Promise((done) => { desk.once("exit", done) })
  const port = yield* Effect.promise(() => new Promise<string>((found, failed) => {
    let log = ""
    desk.stdout.on("data", (text) => { log += String(text); const at = /order desk is at http:\/\/127\.0\.0\.1:(\d+)/.exec(log)?.[1]; if (at !== undefined) found(at) })
    desk.once("exit", () => { failed(new Error(log)) })
  }))
  const given = steps.map(({ command }) => ({ command, answer: execFileSync("bash", ["-c", command.replace("localhost:8080", `127.0.0.1:${port}`)], { cwd, encoding: "utf8" }).trimEnd() }))
  expect(given).toEqual(steps)
  desk.kill("SIGTERM")
  // 130: interrupted, and all of it is closed.
  expect(yield* Effect.promise(() => ended)).toBe(130)
})), 30_000)
