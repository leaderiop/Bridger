#!/usr/bin/env node
// A change to a function that a model in formal/ names must change that model too, or a commit must say why not:
//   formal-exempt: <model>: <reason>
// Usage: node scripts/check-formal-drift.ts <rev>     Compares what is committed with where the branch left <rev>.
import { execFileSync } from "node:child_process"
import { pathToFileURL } from "node:url"
import ts from "typescript"

const SOURCE = "packages/core/src/"
/** The text of a file, or "" when there is none. */
export type Read = (path: string) => string
export interface Named { readonly file: string; readonly name: string }

/** The list in a model: a comment that begins with "Code in packages/core/src", then a line `File.ts: name, name` for each file. */
export const namesIn = (model: string): Array<Named> => {
  const list = /\(\* Code in packages\/core\/src\b([\s\S]*?)\*\)/.exec(model)?.[1] ?? ""
  return [...list.matchAll(/^\s*([\w/]+\.ts): (.+)$/gm)].flatMap(([, file = "", names = ""]) => names.split(",").map((name) => ({ file, name: name.trim() })))
}

const tokensOf = (node: ts.Node): Array<string> => {
  if (ts.isJSDoc(node)) return []
  const children = node.getChildren()
  return children.length === 0 ? [node.getText()] : children.flatMap(tokensOf)
}
/** By its text: the models name many functions of one file. */
const parsed = new Map<string, ts.SourceFile>()
const parse = (source: string): ts.SourceFile => {
  const known = parsed.get(source) ?? ts.createSourceFile("source.ts", source, ts.ScriptTarget.Latest, true)
  parsed.set(source, known)
  return known
}
/** Every declaration of that name in a file, without comments and layout; "" when there is none. */
export const codeOf = (source: string, name: string): string => {
  const found: Array<string> = []
  const visit = (node: ts.Node): void => {
    if ((ts.isFunctionDeclaration(node) || ts.isVariableDeclaration(node) || ts.isMethodDeclaration(node) || ts.isPropertyAssignment(node))
      && node.name && ts.isIdentifier(node.name) && node.name.text === name) found.push(tokensOf(node).join(" "))
    ts.forEachChild(node, visit)
  }
  visit(parse(source))
  return found.join("\n")
}

/** What a model states, without its comments and layout. */
export const statedIn = (model: string): string => {
  let depth = 0, stated = ""
  for (const [part] of model.matchAll(/\(\*|\*\)|\\\*.*|[\s\S]/g)) {
    if (part === "(*") depth++
    else if (part === "*)") depth--
    else if (depth === 0) stated += part.startsWith("\\*") ? " " : part
  }
  return stated.replace(/\s+/g, " ").trim()
}

/** The functions that have changed while their model has not. A name counts when either side lists it, so that taking it off the list hides nothing. */
export const driftOf = (model: string, before: Read, after: Read): Array<string> => {
  const path = `formal/${model}.tla`, was = before(path), is = after(path)
  if (statedIn(was) !== statedIn(is)) return []
  const names = new Map([...namesIn(was), ...namesIn(is)].map((named) => [`${named.file}: ${named.name}`, named]))
  return [...names].flatMap(([label, { file, name }]) => codeOf(before(SOURCE + file), name) === codeOf(after(SOURCE + file), name) ? [] : [label])
}
export const isExempt = (model: string, messages: string): boolean => new RegExp(`^formal-exempt: ${model}: \\S`, "m").test(messages)

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const rev = process.argv[2]
  if (!rev) throw new Error("usage: node scripts/check-formal-drift.ts <rev>")
  const git = (...args: Array<string>) => execFileSync("git", args, { encoding: "utf8", maxBuffer: 2 ** 26 })
  const base = git("merge-base", rev, "HEAD").trim()
  const files = (at: string) => new Set(git("ls-tree", "-r", "--name-only", at, "--", "formal", SOURCE).split("\n").filter(Boolean))
  const reader = (at: string, known: Set<string>): Read => (path) => known.has(path) ? git("show", `${at}:${path}`) : ""
  const had = files(base), has = files("HEAD"), messages = git("log", `${base}..HEAD`, "--format=%B")
  const models = [...new Set([...had, ...has])].flatMap((path) => /^formal\/(\w+)\.tla$/.exec(path)?.[1] ?? [])
  if (models.length === 0) throw new Error("check-formal-drift: no models; run it from the repository root")
  let failures = 0
  for (const model of models) {
    const changed = driftOf(model, reader(base, had), reader("HEAD", has))
    if (changed.length === 0) continue
    const exempt = isExempt(model, messages)
    if (!exempt) failures++
    console.log(`${exempt ? "exempt" : "FAIL  "} ${model}: changed, but not the model: ${changed.join("; ")}`)
  }
  if (failures > 0) console.log("Change the model, or add a line to a commit message: formal-exempt: <model>: <reason>")
  console.log(`check-formal-drift: ${models.length} model(s), ${failures} failure(s)`)
  if (failures > 0) process.exitCode = 1
}
