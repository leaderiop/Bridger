#!/usr/bin/env node
// House rules oxlint cannot express. INV-BR-024: core reads time and identifiers only through services.
import { globSync, readFileSync } from "node:fs"
import { pathToFileURL } from "node:url"

const AMBIENT = /\bDate\.now\(|\bnew Date\(\s*\)|\bperformance\.now\(|\brandomUUID\(|\bMath\.random\(/
/** The one default allowed to be ambient (ADR-BR-025). */
const EXEMPT = new Set(["packages/core/src/IdGenerator.ts"])

/** @type {(path: string, source: string) => Array<string>} */
export const violations = (path, source) => EXEMPT.has(path) ? [] : source.split("\n").flatMap((line, i) => {
  const found = AMBIENT.exec(line.replace(/\/\/.*$/, ""))
  return found ? [`${path}:${i + 1}: ambient ${found[0]}…) (INV-BR-024)`] : []
})

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const files = globSync("packages/core/src/**/*.ts")
  if (files.length === 0) throw new Error("check-house-style: no source files; run it from the repository root")
  const all = files.flatMap((f) => violations(f, readFileSync(f, "utf8")))
  for (const v of all) console.error(v)
  console.log(`check-house-style: ${files.length} file(s), ${all.length} violation(s)`)
  if (all.length > 0) process.exitCode = 1
}
