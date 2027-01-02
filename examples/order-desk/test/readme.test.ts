// The README as a reader follows it: the program is started as they start it, and every answer is compared.
import { Deferred, Effect, FileSystem, Path, Stream } from "effect"
import { ChildProcess, ChildProcessSpawner } from "effect/process"
import { expect, it } from "vitest"
import { directory, run } from "./helpers.ts"

const stepsOf = (readme: string) => [...readme.matchAll(/^```sh walkthrough\n([^]*?)^```$/gm)].flatMap(([, block = ""]) =>
  block.split(/^\$ /m).slice(1).map((step) => { const [command = "", ...answer] = step.trimEnd().split("\n"); return { command, answer: answer.join("\n") } }))

it("every answer of the walkthrough is as the README says, and the program ends when it is told to", run(Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem, path = yield* Path.Path, spawner = yield* ChildProcessSpawner.ChildProcessSpawner
  const cwd = yield* path.fromFileUrl(new URL("..", import.meta.url)), steps = stepsOf(yield* fs.readFileString(path.join(cwd, "README.md")))
  expect(steps.length).toBeGreaterThan(10)
  const env = { DESK_PORT: "0", DESK_DIRECTORY: yield* directory }
  const desk = yield* spawner.spawn(ChildProcess.make("node", ["src/main.ts"], { cwd, env, extendEnv: true, stdin: "ignore", stderr: "inherit", killSignal: "SIGKILL" }))
  const found = yield* Deferred.make<string, Error>()
  let log = ""
  // Reads on after it has the port: a full pipe would hold the program up. When the program ends without one, the test does too.
  yield* Effect.forkScoped(desk.stdout.pipe(Stream.decodeText(), Stream.runForEach((text) => {
    log += text
    const at = /order desk is at http:\/\/127\.0\.0\.1:(\d+)/.exec(log)?.[1]
    return at === undefined ? Effect.void : Deferred.succeed(found, at)
  }), Effect.ensuring(Effect.suspend(() => Deferred.fail(found, new Error(log))))))
  const port = yield* Deferred.await(found)
  const given = yield* Effect.forEach(steps, ({ command }) => Effect.map(
    spawner.string(ChildProcess.make("bash", ["-c", command.replace("localhost:8080", `127.0.0.1:${port}`)], { cwd })), (answer) => ({ command, answer: answer.trimEnd() })))
  expect(given).toEqual(steps)
  yield* desk.kill({ killSignal: "SIGTERM" })
  // 130: interrupted, and all of it is closed.
  expect(yield* desk.exitCode).toBe(130)
})), 30_000)
