// Report 05 R2 (DX-02): doc-typecheck.sh compiles `type-checked: yes` snippets, and fails on a broken one or a missing marker.
import { execFile } from "node:child_process"
import { mkdtempSync, writeFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import { describe, expect, it } from "vitest"

const script = resolve(__dirname, "../../../references/kit/scripts/doc-typecheck.sh")
// async: a sync spawn blocks the worker for tens of seconds and vitest's worker RPC times out (onTaskUpdate)
const run = (env: Record<string, string>) => new Promise<{ status: number | null; stdout: string }>((done) =>
  execFile("bash", [script], { encoding: "utf8", maxBuffer: 64 << 20, env: { ...process.env, ...env } }, (e, stdout) =>
    done({ status: e === null ? 0 : typeof e.code === "number" ? e.code : null, stdout })))
const check = (dir?: string) => run(dir ? { DOC_TYPECHECK_EXTRA: dir } : {})
const fence = (body: string) => "```ts\n" + body + "\n```\n"
const withDoc = async (md: string, f: (dir: string) => Promise<void>) => {
  const dir = mkdtempSync(join(tmpdir(), "doc-"))
  try { writeFileSync(join(dir, "g.md"), md); await f(dir) } finally { rmSync(dir, { recursive: true, force: true }) }
}

describe("doc-typecheck (improvement report 05, R2)", { timeout: 240_000 }, () => {
  it("the guides pass", async () => {
    const r = await check()
    expect(r.stdout).toContain("0 failure(s)")
    expect(r.status).toBe(0)
  })
  it("a snippet marked yes that does not compile fails, naming the file and line", async () => {
    await withDoc(fence('// type-checked: yes\nconst n: number = "no"'), async (dir) => {
      const r = await check(dir)
      expect(r.status).toBe(1)
      expect(r.stdout).toContain("g.md:2: snippet does not compile")
    })
  })
  it("a snippet that imports a symbol the package does not export fails", async () => {
    await withDoc(fence('// type-checked: yes\nimport { definePluginX } from "@bridger/kit"\nexport const x = definePluginX'), async (dir) => {
      expect((await check(dir)).status).toBe(1)
    })
  })
  it("a ts block without a marker fails; a not-yet block is counted, not compiled", async () => {
    await withDoc(fence("const a = 1") , async (dir) => { const r = await check(dir); expect(r.status).toBe(1); expect(r.stdout).toContain("no `// type-checked:` marker") })
    await withDoc(fence("// type-checked: not yet (absent)\nconst a: number = 'x'"), async (dir) => { expect((await check(dir)).status).toBe(0) })
  })
  it("a recipe whose body differs from its test's region fails; a missing test file fails", async () => {
    await withDoc(fence("// type-checked: test test/cookbook/01-service.test.ts\nconst different = 1"), async (dir) => {
      const r = await check(dir)
      expect(r.status).toBe(1)
      expect(r.stdout).toContain("differs from the region")
    })
    await withDoc(fence("// type-checked: test test/cookbook/nope.test.ts\nx"), async (dir) => { expect((await check(dir)).stdout).toContain("is missing or has no `// #region recipe`") })
  })
})
