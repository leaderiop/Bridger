import { globSync, readFileSync } from "node:fs"
import { basename } from "node:path"
import { expect, it } from "vitest"
import { codeOf, driftOf, isExempt, namesIn, statedIn } from "./check-formal-drift.js"

const model = (names: string, stated = "Next == x' = 1") => `(* Code in packages/core/src:\n   A.ts: ${names} *)\n${stated}`
const read = (tla: string, source: string) => (path: string) => path === "formal/M.tla" ? tla : path === "packages/core/src/A.ts" ? source : ""
const drift = (before: [string, string], after: [string, string]) => driftOf("M", read(...before), read(...after))

it("reports a named function that changes without its model", () => {
  const was: [string, string] = [model("f, g"), "const f = () => !a\nconst g = () => 1\nconst h = 1"]
  expect(drift(was, [was[0], "const f = () => a\nconst g = () => 1\nconst h = 2"])).toEqual(["A.ts: f"])
  expect(drift(was, [was[0], ""])).toEqual(["A.ts: f", "A.ts: g"])
  // Taking the name off the list is no way around it.
  expect(drift(was, [model("g"), "const f = () => a\nconst g = () => 1"])).toEqual(["A.ts: f"])
})

it("takes a change of the model for an answer, but not one of its comments", () => {
  const was: [string, string] = [model("f"), "const f = () => 1"], source = "const f = () => 2"
  expect(drift(was, [model("f", "Next == x' = 2"), source])).toEqual([])
  expect(drift(was, [model("f", "Next ==  x' = 1 \\* now 2 (* really"), source])).toEqual(["A.ts: f"])
  expect(statedIn("a (* b (* c *) d *) e \\* f\ng")).toBe("a e g")
})

it("leaves out comments and layout of the code, and finds a function wherever it is declared", () => {
  const f = codeOf("const f = () => !x", "f")
  expect(f).not.toBe("")
  expect(codeOf("/** What it does */\nconst f = () =>\n  // why\n  !x", "f")).toBe(f)
  expect(codeOf("const f = () => x", "f")).not.toBe(f)
  for (const source of ["const make = () => { const g = 1 }", "const o = { g: () => 1 }", "function g() {}", "const o = { g() {} }"]) expect(codeOf(source, "g")).not.toBe("")
})

it("exempts only the model that the line names, with a reason", () => {
  expect(isExempt("M", "Rename f\n\nformal-exempt: M: a rename")).toBe(true)
  for (const no of ["formal-exempt: M:", "formal-exempt: Other: a rename", "see formal-exempt: M: a rename"]) expect(isExempt("M", no)).toBe(false)
})

it("every model lists its code, and all that it lists is there", { timeout: 30_000 }, () => {
  const unlisted: Array<string> = [], gone: Array<string> = []
  for (const path of globSync("formal/*.tla")) {
    const names = namesIn(readFileSync(path, "utf8"))
    if (names.length === 0) unlisted.push(basename(path))
    for (const { file, name } of names) if (codeOf(readFileSync(`packages/core/src/${file}`, "utf8"), name) === "") gone.push(`${path}: ${file}: ${name}`)
  }
  expect(gone).toEqual([])
  // It only gives the cases of StopProtocol their plugins.
  expect(unlisted).toEqual(["StopProtocolBounds.tla"])
})
