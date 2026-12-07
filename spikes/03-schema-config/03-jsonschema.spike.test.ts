import { describe, it, expect } from "vitest"
import { Schema, SchemaRepresentation as SR, JsonSchema } from "effect"

const Manifest = Schema.Struct({
  name: Schema.String.check(Schema.isPattern(/^[a-z][a-z0-9-]*$/u)),
  version: Schema.String.check(Schema.isPattern(/^\d+\.\d+\.\d+$/u)),
  capabilities: Schema.Array(Schema.Literals(["db", "http", "fs"])),
  config: Schema.optionalKey(Schema.Record(Schema.String, Schema.Json)),
  priority: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 100 }))
}).annotate({ title: "PluginManifest" })

const imp = (js: JsonSchema.JsonSchema, opts?: any) => SR.fromJsonSchemaDocument({ dialect: "draft-2020-12", schema: js, definitions: {} } as any, opts)
const rejects = (js: JsonSchema.JsonSchema, re: RegExp) => {
  let m = ""
  try { imp(js) } catch (e: any) { m = String(e.message) }
  console.log("[03] reject:", JSON.stringify(js).slice(0, 70), "->", m.split("\n")[0].slice(0, 140))
  expect(m).toMatch(re)
}

describe("SPK-03-03 JSON Schema import/export", () => {
  it("SPK-03-03a: Schema -> JSON Schema 2020-12 for a plugin manifest (toJsonSchemaDocument)", () => {
    const doc = Schema.toJsonSchemaDocument(Manifest)
    expect(doc.dialect).toBe("draft-2020-12")
    const s: any = doc.schema
    console.log("[03a]", JSON.stringify(doc).slice(0, 600))
    expect(s.type).toBe("object")
    expect(s.required).toEqual(expect.arrayContaining(["name", "version", "capabilities", "priority"]))
    expect(s.required).not.toContain("config")
    expect(s.properties.name.pattern).toBe("^[a-z][a-z0-9-]*$")
    expect(s.properties.priority).toMatchObject({ type: "integer", minimum: 0, maximum: 100 })
  })

  it("SPK-03-03b: same via SchemaRepresentation.toJsonSchemaDocument(toRepresentation(ast))", () => {
    const doc = SR.toJsonSchemaDocument(SR.toRepresentation(Manifest.ast))
    expect((doc.schema as any).properties.capabilities.items.enum ?? (doc.schema as any).properties.capabilities.items).toBeDefined()
  })

  it("SPK-03-03c: custom (opaque) check is approximated: JSON Schema loses it", () => {
    const S = Schema.String.check(Schema.makeFilter((s: string) => s.length % 2 === 0 || "even length"))
    const doc = Schema.toJsonSchemaDocument(S)
    console.log("[03c]", JSON.stringify(doc))
    expect(doc.schema).toEqual({ type: "string" })
  })

  it("SPK-03-03c2: isPattern WITHOUT the u flag is silently dropped from the exported JSON Schema (canExport needs flag u)", () => {
    const noU = Schema.toJsonSchemaDocument(Schema.String.check(Schema.isPattern(/^LOT-\d{6}$/)))
    expect(noU.schema).not.toHaveProperty("pattern")
    const withU = Schema.toJsonSchemaDocument(Schema.String.check(Schema.isPattern(/^LOT-\d{6}$/u)))
    expect((withU.schema as any).pattern).toBe("^LOT-\\d{6}$")
  })

  it("SPK-03-03d: import round trip of the exported manifest schema validates like the original", () => {
    const doc = Schema.toJsonSchemaDocument(Manifest)
    const back = SR.fromJsonSchemaDocument(doc, { patterns: "apply" } as any)
    const ok = { name: "my-plugin", version: "1.2.3", capabilities: ["db"], priority: 5 }
    expect(() => Schema.decodeUnknownSync(back as any)(ok)).not.toThrow()
    expect(() => Schema.decodeUnknownSync(back as any)({ ...ok, version: "x" })).toThrow()
    expect(() => Schema.decodeUnknownSync(back as any)({ ...ok, priority: 101 })).toThrow()
  })

  it("SPK-03-03e: patterns are rejected by default on import (safety), accepted only with patterns:'apply'", () => {
    const doc = Schema.toJsonSchemaDocument(Manifest)
    expect(() => SR.fromJsonSchemaDocument(doc)).toThrow(/pattern/i)
  })

  it("SPK-03-03f: rejection list, each keyword confirmed", () => {
    rejects({ type: "array", contains: { type: "string" } }, /contains/)
    rejects({ type: "object", if: { properties: { a: { const: 1 } } }, then: { required: ["b"] }, else: { required: ["c"] } }, /if|then|else|conditional/i)
    rejects({ type: "object", unevaluatedProperties: false }, /unevaluatedProperties/)
    rejects({ type: "array", unevaluatedItems: false }, /unevaluatedItems/)
    rejects({ $dynamicRef: "#node" }, /dynamicRef/)
    rejects({ const: { a: 1 } }, /const|object/i)
    rejects({ enum: [[1], [2]] }, /enum|array|object/i)
    rejects({ type: "object", dependentRequired: { a: ["b"] } }, /dependentRequired/)
    rejects({ type: "object", dependentSchemas: { a: { required: ["b"] } } }, /dependentSchemas/)
  })

  it("SPK-03-03g: other 'not' uses unsupported, {not:{}} is Never", () => {
    rejects({ not: { type: "string" } }, /not/)
    const never = imp({ not: {} })
    expect(() => Schema.decodeUnknownSync(never as any)(1)).toThrow()
  })

  it("SPK-03-03h: draft-07 input (definitions, tuple items array) converts through fromSchemaDraft07 then imports", () => {
    const d07: any = {
      $schema: "http://json-schema.org/draft-07/schema#",
      type: "object",
      properties: { sku: { $ref: "#/definitions/Sku" }, dims: { type: "array", items: [{ type: "number" }, { type: "number" }], additionalItems: false } },
      required: ["sku"],
      definitions: { Sku: { type: "string", minLength: 3 } }
    }
    const doc = JsonSchema.fromSchemaDraft07(d07)
    expect(doc.dialect).toBe("draft-2020-12")
    const S = SR.fromJsonSchemaDocument(doc)
    expect(() => Schema.decodeUnknownSync(S as any)({ sku: "abc", dims: [1, 2] })).not.toThrow()
    expect(() => Schema.decodeUnknownSync(S as any)({ sku: "ab" })).toThrow()
    expect(() => Schema.decodeUnknownSync(S as any)({ sku: "abc", dims: [1, 2, 3] })).toThrow()
  })

  it("SPK-03-03i: OpenAPI 3.1 input (nullable via type array) converts and imports", () => {
    const oa: any = { type: "object", properties: { note: { type: ["string", "null"] }, n: { type: "integer", exclusiveMinimum: 0 } }, required: ["n"] }
    const doc = JsonSchema.fromSchemaOpenApi3_1(oa)
    const S = SR.fromJsonSchemaDocument(doc)
    expect(() => Schema.decodeUnknownSync(S as any)({ note: null, n: 1 })).not.toThrow()
    expect(() => Schema.decodeUnknownSync(S as any)({ n: 0 })).toThrow()
  })

  it("SPK-03-03j: OpenAPI 3.0 (nullable:true) input converts", () => {
    const doc = JsonSchema.fromSchemaOpenApi3_0({ type: "string", nullable: true } as any)
    const S = SR.fromJsonSchemaDocument(doc)
    expect(() => Schema.decodeUnknownSync(S as any)(null)).not.toThrow()
  })

  it("SPK-03-03k: export to draft-07 and OpenAPI 3.1 documents", () => {
    const doc = Schema.toJsonSchemaDocument(Manifest)
    const d7 = JsonSchema.toDocumentDraft07(doc)
    expect(d7.dialect).toBe("draft-07")
    const oa = JsonSchema.toMultiDocumentOpenApi3_1({ dialect: "draft-2020-12", schemas: [doc.schema], definitions: doc.definitions } as any)
    expect(oa.dialect).toBe("openapi-3.1")
  })

  it("SPK-03-03l: imported object schema strips excess props by default; additionalProperties:false does not reject unless onExcessProperty:'error'", () => {
    const S = imp({ type: "object", properties: { a: { type: "string" } }, required: ["a"], additionalProperties: false })
    expect(Schema.decodeUnknownSync(S as any)({ a: "x", b: 1 })).toEqual({ a: "x" })
    expect(() => Schema.decodeUnknownSync(S as any, { onExcessProperty: "error" })({ a: "x", b: 1 })).toThrow()
  })
})
