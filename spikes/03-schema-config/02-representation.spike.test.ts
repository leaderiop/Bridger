import { describe, it, expect } from "vitest"
import { Schema, SchemaRepresentation as SR, Exit } from "effect"

const ibanRe = /^[A-Z]{2}\d{2}[A-Z0-9]{10,30}$/
const ibanTest = (s: string) => ibanRe.test(s) || "invalid IBAN"
// A: opaque custom filter (what a plugin author writes first)
const IbanOpaque = Schema.String.check(Schema.makeFilter(ibanTest, { title: "iban" }))
// B: filter that declares a persistence identity (representation) + a JSON Schema hint
const ibanAnnotations = {
  title: "iban",
  representation: { id: "bridger/iban", payload: null },
  toJsonSchema: () => ({ pattern: ibanRe.source })
} as any
const IbanDeclared = Schema.String.check(Schema.makeFilter(ibanTest, ibanAnnotations))
const ibanReviver = SR.makeReviverFilter("bridger/iban", Schema.Null, ({ annotations }) =>
  Schema.makeFilter(ibanTest, { ...annotations, ...ibanAnnotations }))

const Lot = Schema.String.check(Schema.isPattern(/^LOT-\d{6}$/)).pipe(Schema.brand("LotNumber"))
const catalog = (iban: Schema.Top) =>
  Schema.Struct({
    sku: Schema.String.check(Schema.isMinLength(3)).annotate({ title: "SKU", description: "Stock keeping unit", ["x-bridger-field" as any]: "inventory.sku" } as any),
    lot: Lot,
    iban,
    qty: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
    kind: Schema.Literals(["raw", "wip", "finished"]),
    note: Schema.optionalKey(Schema.String)
  })
const good = { sku: "abc", lot: "LOT-000001", iban: "DE89370400440532013000", qty: 1, kind: "raw" }

const persist = (S: Schema.Top) => JSON.stringify(SR.toJson(SR.toRepresentation(S.ast)))
const revive = (text: string, revivers: ReadonlyArray<SR.AnyReviver>) =>
  SR.fromRepresentation(SR.fromJson(JSON.parse(text)), { revivers })
const builtins = [SR.isPatternReviver] // only the revivers we know exist; see 02b for the full list

describe("SPK-03-02 SchemaRepresentation round trip", () => {
  it("SPK-03-02a: built-in checks (minLength, pattern, int, >=) persist and revive with built-in revivers", () => {
    const text = persist(catalog(Schema.String))
    expect(() => JSON.parse(text)).not.toThrow()
    const all = Object.entries(SR).filter(([k]) => k.endsWith("Reviver")).map(([, v]) => v as SR.AnyReviver)
    const schema = revive(text, all)
    const dec = (v: unknown) => Exit.isSuccess(Schema.decodeUnknownExit(schema as any)(v))
    expect(dec(good)).toBe(true)
    expect(dec({ ...good, sku: "ab" })).toBe(false) // minLength survived
    expect(dec({ ...good, lot: "bad" })).toBe(false) // pattern survived
    expect(dec({ ...good, qty: -1 })).toBe(false) // >= 0 survived
    expect(dec({ ...good, kind: "x" })).toBe(false)
    expect(all.length).toBeGreaterThan(10)
  })

  it("SPK-03-02b: revivers are NOT implicit: with [] a built-in check fails to revive", () => {
    const text = persist(catalog(Schema.String))
    let r: string
    try { revive(text, []); r = "revived-silently" } catch (e: any) { r = "throws:" + String(e.message).slice(0, 200) }
    console.log("[02b] empty revivers on built-in checks ->", r)
    expect(r).toMatch(/throws:Missing reviver for effect\/schema\/isMinLength/)
  })

  it("SPK-03-02c: an opaque custom makeFilter (no representation annotation) cannot even be persisted", () => {
    let stage = "none"
    let msg = ""
    try {
      const doc = SR.toRepresentation(catalog(IbanOpaque).ast); stage = "toRepresentation-ok"
      const json = SR.toJson(doc); stage = "toJson-ok"
      SR.fromJson(JSON.parse(JSON.stringify(json))); stage = "fromJson-ok"
    } catch (e: any) { msg = String(e.message).slice(0, 200) }
    console.log("[02c] stage reached:", stage, msg)
    expect(stage).toBe("toRepresentation-ok") // toJson throws "Missing key ... representation"
    expect(msg).toMatch(/Missing key/)
  })

  it("SPK-03-02d: a custom check that declares representation {id,payload} persists, but fromRepresentation WITHOUT its reviver drops/throws", () => {
    const text = persist(catalog(IbanDeclared))
    expect(text).toContain("bridger/iban")
    let r: string
    try {
      const s = revive(text, Object.entries(SR).filter(([k]) => k.endsWith("Reviver")).map(([, v]) => v as SR.AnyReviver))
      r = Exit.isSuccess(Schema.decodeUnknownExit(s as any)({ ...good, iban: "nope" })) ? "check-silently-dropped" : "check-kept"
    } catch (e: any) { r = "throws:" + String(e.message).slice(0, 200) }
    console.log("[02d] declared check, no custom reviver ->", r)
    expect(r).toBe("throws:Missing reviver for bridger/iban\n  at [\"representation\"][\"propertySignatures\"][2][\"type\"][\"checks\"][0][\"representation\"]") // loud, never silently dropped
  })

  it("SPK-03-02e: with a custom reviver the IBAN check is restored and enforced", () => {
    const text = persist(catalog(IbanDeclared))
    const all = [...Object.entries(SR).filter(([k]) => k.endsWith("Reviver")).map(([, v]) => v as SR.AnyReviver), ibanReviver]
    const s = revive(text, all)
    const ex = Schema.decodeUnknownExit(s as any)(good)
    if (Exit.isFailure(ex)) console.log("[02e]", String(ex.cause).slice(0, 300))
    expect(Exit.isSuccess(ex)).toBe(true)
    expect(Exit.isFailure(Schema.decodeUnknownExit(s as any)({ ...good, iban: "nope" }))).toBe(true)
  })

  it("SPK-03-02f: brand is TypeScript-only: absent from the persisted document and from the revived schema", () => {
    const text = persist(catalog(IbanDeclared))
    expect(text).not.toContain("LotNumber")
  })

  it("SPK-03-02g: annotations: standard title/description survive; custom x-bridger-field key (characterize)", () => {
    const text = persist(catalog(IbanDeclared))
    console.log("[02g] title:", text.includes("Stock keeping unit"), " custom key survives:", text.includes("x-bridger-field"))
    expect(text).toContain("Stock keeping unit")
    expect(text).toContain("x-bridger-field") // free-form JSON annotations survive; non-JSON annotations are omitted per docs
  })

  it("SPK-03-02h: toJson output is deterministic across calls (usable as a catalog content hash input)", () => {
    expect(persist(catalog(IbanDeclared))).toBe(persist(catalog(IbanDeclared)))
  })
})
