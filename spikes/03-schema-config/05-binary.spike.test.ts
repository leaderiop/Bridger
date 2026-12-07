import { describe, it, expect } from "vitest"
import { Schema } from "effect"
import { SchemaBinary as B } from "effect/encoding"

const enc = (S: Schema.Top, v: unknown, o?: B.Options) => Schema.encodeUnknownSync(B.toCodec(S as any, o) as any)(v) as Uint8Array
const dec = (S: Schema.Top, b: Uint8Array, o?: B.Options) => Schema.decodeUnknownSync(B.toCodec(S as any, o) as any)(b) as any
const tryDec = (S: Schema.Top, b: Uint8Array, o?: B.Options) => { try { return { ok: dec(S, b, o) } } catch (e: any) { return { err: String(e.message).slice(0, 160) } } }
const hex = (b: Uint8Array) => Buffer.from(b).toString("hex")

const fid = B.fieldId
const V1 = Schema.Struct({ id: Schema.String.pipe(fid(1)), qty: Schema.Number.pipe(fid(2)) })
const V2 = Schema.Struct({ id: Schema.String.pipe(fid(1)), qty: Schema.Number.pipe(fid(2)), note: Schema.optionalKey(Schema.String).pipe(fid(3)) as any })
const V2Renamed = Schema.Struct({ sku: Schema.String.pipe(fid(1)), qty: Schema.Number.pipe(fid(2)) })
const NoIds1 = Schema.Struct({ id: Schema.String, qty: Schema.Number })
const NoIds2 = Schema.Struct({ id: Schema.String, qty: Schema.Number, note: Schema.optionalKey(Schema.String) })

describe("SPK-03-05 SchemaBinary evolution", () => {
  it("SPK-03-05a: round trip of a struct", () => {
    expect(dec(V1, enc(V1, { id: "a", qty: 2 }))).toEqual({ id: "a", qty: 2 })
  })

  it("SPK-03-05b: default mode, old writer (V1) -> new reader (V2 with added optional field id 3) decodes", () => {
    const r = tryDec(V2, enc(V1, { id: "a", qty: 2 }))
    console.log("[05b]", JSON.stringify(r))
    expect(r.ok).toEqual({ id: "a", qty: 2 })
  })

  it("SPK-03-05c: default mode, new writer (V2 with extra field) -> old reader (V1): unknown field id skipped (forward compat)", () => {
    const r = tryDec(V1, enc(V2, { id: "a", qty: 2, note: "n" }))
    console.log("[05c]", JSON.stringify(r))
    expect(r.ok).toEqual({ id: "a", qty: 2 })
  })

  it("SPK-03-05d: rename with stable fieldId (id -> sku, same id 1): bytes decode into the renamed field", () => {
    const r = tryDec(V2Renamed, enc(V1, { id: "a", qty: 2 }))
    console.log("[05d]", JSON.stringify(r))
    expect(r.ok).toEqual({ sku: "a", qty: 2 })
  })

  it("SPK-03-05e: WITHOUT fieldId, are added fields compatible? (characterize)", () => {
    const wire1 = enc(NoIds1, { id: "a", qty: 2 })
    const r = tryDec(NoIds2, wire1)
    console.log("[05e] no-ids old->new:", JSON.stringify(r), hex(wire1))
    expect(r.ok).toEqual({ id: "a", qty: 2 }) // without ids the new optional field is still tolerated; renames are NOT safe without ids (names are the keys)
    const renamed = Schema.Struct({ sku: Schema.String, qty: Schema.Number })
    expect(tryDec(renamed, wire1).err).toBeDefined() // missing key "sku"
  })

  it("SPK-03-05f: fingerprint mode: V1 frame is rejected by V2 reader (layout hash mismatch), same schema round-trips", () => {
    const o = { fingerprint: true }
    expect(dec(V1, enc(V1, { id: "a", qty: 2 }, o), o)).toEqual({ id: "a", qty: 2 })
    const r = tryDec(V2, enc(V1, { id: "a", qty: 2 }, o), o)
    console.log("[05f]", JSON.stringify(r))
    expect(r.err).toBeDefined()
  })

  it("SPK-03-05g: size: with fieldIds default mode is SMALLER than fingerprint (8-byte hash + positional); without ids default carries key names and is bigger", () => {
    const mk = (ids: boolean) => Schema.Struct(Object.fromEntries(Array.from({ length: 10 }, (_, i) => ["f" + i, ids ? Schema.Number.pipe(fid(i + 1)) : Schema.Number])))
    const val = Object.fromEntries(Array.from({ length: 10 }, (_, i) => ["f" + i, i]))
    const sz = (ids: boolean, o?: B.Options) => enc(mk(ids), val, o).length
    console.log("[05g] 10 numeric fields: ids default", sz(true), "ids fingerprint", sz(true, { fingerprint: true }), "no-ids default", sz(false), "no-ids fingerprint", sz(false, { fingerprint: true }))
    expect(sz(true)).toBe(22)
    expect(sz(true, { fingerprint: true })).toBe(30)
    expect(sz(false)).toBe(62)
    expect(sz(false, { fingerprint: true })).toBe(30)
  })

  it("SPK-03-05h: mode mismatch (default frame read by fingerprint reader) is rejected, not misread", () => {
    const r = tryDec(V1, enc(V1, { id: "a", qty: 2 }), { fingerprint: true })
    expect(r.err).toBeDefined()
  })

  it("SPK-03-05i: Int32 <-> Number swap: integer values share the SAME bytes (no wire signal of the swap); the difference only appears for non-int32 values at runtime", () => {
    const WInt = Schema.Struct({ n: Schema.Int.check(Schema.isInt32()).pipe(fid(1)) })
    const WNum = Schema.Struct({ n: Schema.Number.pipe(fid(1)) })
    expect(hex(enc(WInt, { n: 7 }))).toBe(hex(enc(WNum, { n: 7 })))
    expect(dec(WInt, enc(WNum, { n: -7 }))).toEqual({ n: -7 }) // silent: swapped reader accepts
    // Writer-side Number can emit values the Int32 reader rejects: only a runtime decode error, no layout check in default mode
    const wire = enc(WNum, { n: 1.5 })
    expect(hex(wire)).toBe("04200d1e01") // different tag for floats
    expect(tryDec(WInt, wire).err).toMatch(/Missing key/) // float tag under the same id is skipped as unknown -> "Missing key", a misleading error
    expect(tryDec(WInt, enc(WNum, { n: 2 ** 31 })).err).toBeDefined()
    expect(() => enc(WInt, { n: 1.5 })).toThrow()
  })

  it("SPK-03-05j: changing a field's type (string -> number) under the same fieldId in default mode (characterize)", () => {
    const A = Schema.Struct({ x: Schema.String.pipe(fid(1)) }), Bn = Schema.Struct({ x: Schema.Number.pipe(fid(1)) })
    const r = tryDec(Bn, enc(A, { x: "hello" }))
    console.log("[05j]", JSON.stringify(r))
    expect(r.err).toBeDefined() // a type change under the same id fails loudly at decode (Missing key), never silently coerces
  })

  it("SPK-03-05k: duplicate fieldId inside one struct is rejected at codec build (or not)", () => {
    const Bad = Schema.Struct({ a: Schema.String.pipe(fid(1)), b: Schema.String.pipe(fid(1)) })
    let r = "built"
    try { B.toCodec(Bad as any) } catch (e: any) { r = "throws:" + String(e.message).slice(0, 120) }
    expect(r).toMatch(/field id collision/)
  })
})
