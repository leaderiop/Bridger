// The guides, as a reader has them: the `ts product` blocks of a page are the files of one program, which is compiled against
// packages/ and run. The first line of a block is the name of its file. A `text output of <file>` block is all that file prints,
// and a `text error without <text>` block what the compiler says of the last `ts product` block above it when <text> is taken out.
import { Effect, Schema } from "effect"
import { globSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { basename, resolve } from "node:path"
import { afterAll, describe, expect, it, vi } from "vitest"
import { compile } from "./compile.js"
import { blocksOf, type Block } from "./guideBlocks.js"

const root = resolve(import.meta.dirname, "..")
// Not below packages/ or scripts/, which other checks read at the same time.
const OUT = `.turbo/guides-${process.pid}`
const pages = globSync("docs/guides/**/*.md", { cwd: root }).sort()
  .map((page, index) => ({ page, dir: `${OUT}/${index}`, ...blocksOf(readFileSync(resolve(root, page), "utf8")) }))
  .filter(({ files, faults }) => files.length + faults.length > 0)

const without = ({ dir, errors }: typeof pages[number]) => errors.map((error, i) => ({ ...error, dir: `${dir}-without-${i}` }))
const sources = (dir: string, files: ReadonlyArray<Block>) => files.map(({ name, source }) => [`${dir}/${name}`, source] as const)
const found = compile(Object.fromEntries(pages.flatMap((page) => [
  ...sources(page.dir, page.files),
  ...without(page).flatMap(({ dir, name, removed }) => sources(dir, page.files.map((file) => file.name === name ? { ...file, source: file.source.replace(removed, "") } : file)))
])))

mkdirSync(resolve(root, OUT), { recursive: true })
afterAll(() => rmSync(resolve(root, OUT), { recursive: true, force: true }))
writeFileSync(resolve(root, OUT, "tsconfig.json"), JSON.stringify({ extends: "../../tsconfig.base.json" }))
for (const { dir, files } of pages) {
  mkdirSync(resolve(root, dir))
  for (const [path, source] of sources(dir, files)) writeFileSync(resolve(root, path), source)
}

it("there are guides to check, and nothing is wrong outside of them", () => {
  expect(pages.map(({ page }) => basename(page))).toEqual(expect.arrayContaining(["bridger-in-5-minutes.md", "lazy-plugins.md", "plugin-author-guide.md", ...globSync("0*.md", { cwd: resolve(root, "docs/guides/cookbook") })]))
  expect(found.filter(({ file }) => !file.startsWith(OUT))).toEqual([])
})
it("a guide has its reader install the versions that it is checked with", () => {
  const { devDependencies } = Schema.decodeSync(Schema.fromJsonString(Schema.Struct({ devDependencies: Schema.Record(Schema.String, Schema.String) })))(readFileSync(resolve(root, "package.json"), "utf8"))
  const told = globSync("docs/guides/**/*.md", { cwd: root }).flatMap((page) => [...readFileSync(resolve(root, page), "utf8").matchAll(/^npm install .*$/gm)])
    .flatMap(([line]) => [...line.matchAll(/ (@?[\w/-]+)@([\d.]+)/g)]).map(([, name = "", version = ""]) => ({ name, version }))
  expect(told.map(({ name }) => name)).toEqual(expect.arrayContaining(["effect", "typescript", "vitest", "@effect/vitest"]))
  expect(told.filter(({ name, version }) => !devDependencies[name]?.replace("^", "").startsWith(version))).toEqual([])
})
for (const page of pages) {
  const { dir, faults, files, outputs } = page
  const compiles = files.every(({ name }) => !found.some(({ file }) => file === `${dir}/${name}`))
  describe(page.page, () => {
    it("every block says what it is", () => expect(faults).toEqual([]))
    it.each(files)("$name, line $line, compiles", ({ line, name }) => {
      const said = found.filter(({ file }) => file === `${dir}/${name}`).map((error) => `${page.page}:${line + error.line - 1}: ${error.message}`)
      expect(said, said.join("\n")).toEqual([])
    })
    it.each(without(page))("$name, line $line: the error without `$removed`", ({ dir, expected, name }) => {
      expect(found.filter(({ file }) => file === `${dir}/${name}`).map(({ message }) => message).join("\n")).toContain(expected)
    })
    it.each(outputs)("$name, line $line: what it prints", async ({ expected, name }) => {
      const printed: Array<string> = [], log = vi.spyOn(console, "log").mockImplementation((...line) => { printed.push(line.join(" ")) })
      try { await Effect.runPromise(Effect.timeout(Effect.promise(() => import(resolve(root, dir, name))), "10 seconds")) } finally { log.mockRestore() }
      expect(printed.join("\n")).toBe(expected)
    })
  })
  // Its own tests, when it compiles: importing the file registers them here.
  if (compiles) for (const { name } of files.filter(({ name }) => name.endsWith(".test.ts"))) await import(resolve(root, dir, name))
}
