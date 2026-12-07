import { describe, it, expect, afterAll } from "vitest"
import * as fs from "node:fs"
import * as path from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"
import { Schema, SchemaRepresentation } from "effect"
import { SchemaAOTCompiler } from "effect/schema"
import "effect/schema/SchemaJITCompiler/enable" // global opt-in; vitest isolates modules per test file, so this does not leak to other spikes

const here = path.dirname(fileURLToPath(import.meta.url))
const fresh = () => Schema.Struct({ sku: Schema.String.check(Schema.isMinLength(3)), qty: Schema.Int, tags: Schema.Array(Schema.String) })
const good = { sku: "abc", qty: 1, tags: ["a"] }

// Count dynamic function construction by wrapping globalThis.Function
const RealFunction = globalThis.Function
const spyFunction = () => {
  let calls = 0
  const Spy: any = new Proxy(RealFunction, { apply: (t, th, a) => { calls++; return Reflect.apply(t, th, a) }, construct: (t, a) => { calls++; return Reflect.construct(t, a) } })
  globalThis.Function = Spy
  return { get calls() { return calls }, restore: () => { globalThis.Function = RealFunction } }
}
const blockFunction = () => {
  const Blocked: any = new Proxy(RealFunction, {
    apply: () => { throw new EvalError("Code generation from strings disallowed for this context") },
    construct: () => { throw new EvalError("Code generation from strings disallowed for this context") }
  })
  globalThis.Function = Blocked
  return { restore: () => { globalThis.Function = RealFunction } }
}
const tmpFiles: string[] = []
afterAll(() => { for (const f of tmpFiles) fs.rmSync(f, { force: true }); globalThis.Function = RealFunction })

describe("SPK-03-11 Schema AOT / JIT", () => {
  it("SPK-03-11a: with the enable import, decode works in Node and DOES use new Function (JIT is active)", () => {
    const spy = spyFunction()
    try {
      const S = fresh()
      expect(Schema.decodeUnknownSync(S)(good)).toEqual(good)
      expect(() => Schema.decodeUnknownSync(S)({ ...good, sku: "ab" })).toThrow()
      console.log("[11a] Function() calls during first decode:", spy.calls)
      expect(spy.calls).toBeGreaterThan(0)
    } finally { spy.restore() }
  })

  it("SPK-03-11b: workerd-like constraint (Function throws EvalError): JIT probe fails and decode silently falls back to the interpreter, same results and same errors", () => {
    const blocked = blockFunction()
    try {
      const S = fresh()
      expect(Schema.decodeUnknownSync(S)(good)).toEqual(good)
      let msg = ""
      try { Schema.decodeUnknownSync(S)({ ...good, sku: "ab" }) } catch (e: any) { msg = e.message }
      expect(msg).toMatch(/at least 3/)
      expect(Schema.is(S)(good)).toBe(true)
      expect(Schema.is(S)({ ...good, qty: 1.5 })).toBe(false)
    } finally { blocked.restore() }
  })

  it("SPK-03-11c: the probe is re-evaluated when globalThis.Function changes (restored Function re-enables JIT for new schemas)", () => {
    const spy = spyFunction()
    try {
      Schema.decodeUnknownSync(fresh())(good)
      expect(spy.calls).toBeGreaterThan(0)
    } finally { spy.restore() }
  })

  it("SPK-03-11d: AOT compile() output shape: ES module source exporting install(asts), no dynamic code construction in the source", () => {
    const S = fresh()
    const src = SchemaAOTCompiler.compile([{ ast: S.ast, operations: ["decode", "is"] }])
    console.log("[11d] AOT source length:", src.length, "head:", JSON.stringify(src.slice(0, 160)))
    expect(src).toContain("install")
    expect(src).toMatch(/export/)
    expect(src).not.toMatch(/new Function|\beval\(|[^.\w]Function\(/)
    expect(SchemaAOTCompiler.compile([])).toContain("install")
  })

  it("SPK-03-11e: AOT module installed under a BLOCKED Function: decoding works and does not call Function (static functions)", async () => {
    const S = fresh()
    const src = SchemaAOTCompiler.compile([{ ast: S.ast, operations: ["decode", "is"] }])
    const file = path.join(here, `.aot-${process.pid}.mjs`)
    fs.writeFileSync(file, src)
    tmpFiles.push(file)
    const mod: any = await import(pathToFileURL(file).href)
    expect(typeof mod.install).toBe("function")
    const S2 = fresh() // a structurally identical but DIFFERENT AST identity
    mod.install([S.ast]) // install keys by exact AST identity: must pass the same AST objects used at build time
    const spy = spyFunction()
    try {
      expect(Schema.decodeUnknownSync(S)(good)).toEqual(good)
      expect(spy.calls).toBe(0)
      // a structurally identical schema that was NOT installed still goes via JIT -> proves identity keyed
      Schema.decodeUnknownSync(S2)(good)
      console.log("[11e] Function() calls for the non-installed twin:", spy.calls)
      expect(spy.calls).toBeGreaterThan(0)
    } finally { spy.restore() }
  })

  it("SPK-03-11g: a schema revived at runtime from a persisted representation (plugin catalog) has no build-time AST: under blocked Function it still decodes via the interpreter", () => {
    const revivers = Object.entries(SchemaRepresentation).filter(([k]) => k.endsWith("Reviver")).map(([, v]) => v as SchemaRepresentation.AnyReviver)
    const json = JSON.parse(JSON.stringify(SchemaRepresentation.toJson(SchemaRepresentation.toRepresentation(fresh().ast))))
    const blocked = blockFunction()
    try {
      const revived = SchemaRepresentation.fromRepresentation(SchemaRepresentation.fromJson(json), { revivers })
      expect(Schema.decodeUnknownSync(revived as any)(good)).toEqual(good)
      expect(() => Schema.decodeUnknownSync(revived as any)({ ...good, sku: "x" })).toThrow()
    } finally { blocked.restore() }
  })
})
