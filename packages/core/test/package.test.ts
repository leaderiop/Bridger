// What the package gives to whoever installs it (references/core overview, "Packages").
import { expect, it } from "vitest"
import { readFileSync } from "node:fs"

it("each module that the index exports as a namespace has a path of its own, or others could not export what has its types", () => {
  const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8")
  const namespaces = [...read("../src/index.ts").matchAll(/^export \* as (\w+) from "\.\/(.+)\.js"$/gm)].map(([, name = "", path = ""]) => [`./${name}`, { types: `./lib/${path}.d.ts`, default: `./lib/${path}.js` }] as const)
  expect(namespaces.length).toBeGreaterThan(0)
  const manifest: unknown = JSON.parse(read("../package.json"))
  expect(manifest).toMatchObject({ exports: Object.fromEntries(namespaces) })
})
