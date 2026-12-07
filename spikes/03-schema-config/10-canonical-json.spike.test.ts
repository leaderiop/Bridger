import { describe, it, expect } from "vitest"
import * as fs from "node:fs"
import * as path from "node:path"
import { fileURLToPath } from "node:url"
import { Schema, BigDecimal as BD, DateTime } from "effect"

// ---- Minimal RFC 8785 (JCS) canonicaliser that Bridger would own (BEH-AC-003) ----
// shortcut: relies on ECMAScript Number->string, which RFC 8785 section 3.2.2.3 mandates; no BigInt/Date support (callers pass I-JSON only).
export const canonicalize = (v: unknown): string => {
  if (v === null) return "null"
  switch (typeof v) {
    case "boolean": return v ? "true" : "false"
    case "number":
      if (!Number.isFinite(v)) throw new TypeError("not I-JSON: non-finite number")
      return Object.is(v, -0) ? "0" : String(v)
    case "string": return JSON.stringify(v) // well-formed JSON.stringify: lone surrogates become lower-case \udXXX ("jcs-escaped")
    case "object": {
      if (Array.isArray(v)) return "[" + v.map(canonicalize).join(",") + "]"
      const o = v as Record<string, unknown>
      return "{" + Object.keys(o).filter((k) => o[k] !== undefined).sort().map((k) => JSON.stringify(k) + ":" + canonicalize(o[k])).join(",") + "}" // default sort = UTF-16 code units, as RFC 8785 requires
    }
    default: throw new TypeError(`not JSON: ${typeof v}`)
  }
}

const here = path.dirname(fileURLToPath(import.meta.url))
const effectSrc = path.resolve(here, "../../../effect/packages/effect/src")

describe("SPK-03-10 canonical JSON (RFC 8785)", () => {
  it("SPK-03-10a: GAP PROOF: effect source has no JCS / canonical-JSON serializer; the only 'sortKeys' is the XML encoder (and a swagger helper), 'canonicalize' is BigDecimal normalisation", () => {
    const strict: string[] = [], loose = new Set<string>()
    const walk = (d: string) => {
      for (const e of fs.readdirSync(d, { withFileTypes: true })) {
        const p = path.join(d, e.name)
        if (e.isDirectory()) { if (e.name !== "node_modules") walk(p) } else if (p.endsWith(".ts")) {
          const t = fs.readFileSync(p, "utf8")
          if (/\bjcs\b|rfc ?8785|canonicalJson|stableStringify/i.test(t)) strict.push(path.relative(effectSrc, p))
          if (/sortKeys|canonicalize/i.test(t)) loose.add(path.relative(effectSrc, p))
        }
      }
    }
    expect(fs.existsSync(effectSrc)).toBe(true)
    walk(effectSrc)
    expect(strict).toEqual([])
    console.log("[10a] sortKeys/canonicalize mentions (none is a JSON canonicaliser):", [...loose].sort())
    expect(loose.has("internal/schema/toEncoderXml.ts")).toBe(true) // sortKeys exists only for the XML encoder
  })

  it("SPK-03-10b: JSON.stringify and Schema JSON codecs keep insertion/schema order: two equal records serialize differently", () => {
    expect(JSON.stringify({ a: 1, b: 2 })).not.toBe(JSON.stringify({ b: 2, a: 1 }))
    const S = Schema.Struct({ b: Schema.Number, a: Schema.Number })
    const out = Schema.encodeUnknownSync(Schema.toCodecJson(S))({ a: 1, b: 2 })
    expect(JSON.stringify(out)).toBe('{"b":2,"a":1}') // schema field order, not sorted
  })

  it("SPK-03-10c: RFC 8785 section 3.2.3 reference vector", () => {
    const input = JSON.parse('{"numbers":[333333333.33333329,1E30,4.50,2e-3,0.000000000000000000000000001],"string":"\\u20ac$\\u000F\\u000aA\'\\u0042\\u0022\\u005c\\\\\\"/","literals":[null,true,false]}')
    expect(canonicalize(input)).toBe('{"literals":[null,true,false],"numbers":[333333333.3333333,1e+30,4.5,0.002,1e-27],"string":"€$\\u000f\\nA\'B\\"\\\\\\\\\\"/"}')
  })

  it("SPK-03-10d: RFC 8785 section 3.2.3 key sorting by UTF-16 code units (astral char before U+FB33 despite higher code point)", () => {
    const o: Record<string, number> = { "€": 1, "\r": 2, "דּ": 3, "1": 4, "\u0080": 5, "😀": 6, "ö": 7 }
    // compare on the string: JSON.parse + Object.keys would reorder integer-like keys ("1") first
    const keysInOrder = [...canonicalize(o).matchAll(/"((?:[^"\\]|\\.)*)":\d/g)].map((m) => JSON.parse('"' + m[1] + '"'))
    expect(keysInOrder).toEqual(["\r", "1", "\u0080", "\u00f6", "\u20ac", "\ud83d\ude00", "\ufb33"])
  })

  it("SPK-03-10e: number formatting: -0 -> 0, 1e21 -> 1e+21, 1e-7 -> 1e-7, 4.50 -> 4.5, 100 -> 100; NaN/Infinity rejected", () => {
    expect(canonicalize([-0, 1e21, 1e-7, 4.5, 100, 0.1 + 0.2])).toBe("[0,1e+21,1e-7,4.5,100,0.30000000000000004]")
    expect(() => canonicalize(NaN)).toThrow()
    expect(() => canonicalize(Infinity)).toThrow()
  })

  it("SPK-03-10f: absent (undefined) fields stay absent and are never turned into null (BEH-AC-003 requirement)", () => {
    expect(canonicalize({ a: 1, b: undefined })).toBe('{"a":1}')
  })

  it("SPK-03-10g: lone surrogate: JSON.stringify emits the lower-case \\udXXX escape that BEH-AC-003 'jcs-escaped' names", () => {
    expect(canonicalize("a\ud800b")).toBe('"a\\ud800b"')
  })

  it("SPK-03-10h: pipeline gap: Schema encode (toCodecJson) does not yield I-JSON for BigInt/Date/BigDecimal until codec'd, and bigint beyond 2^53 loses precision as number", () => {
    expect(() => canonicalize({ n: 10n })).toThrow(/not JSON/)
    expect(canonicalize({ n: 2 ** 53 + 1 })).toBe('{"n":9007199254740992}') // silent precision loss: money/ids must be strings
    const S = Schema.Struct({ amount: Schema.BigDecimal, at: Schema.DateTimeUtc })
    const j = Schema.encodeUnknownSync(Schema.toCodecJson(S))({ amount: BD.fromStringUnsafe("1.50"), at: DateTime.makeUnsafe("2025-01-01T00:00:00Z") } as any)
    console.log("[10h] json codec output:", JSON.stringify(j))
    expect(() => canonicalize(j)).not.toThrow()
  })

  it("SPK-03-10i: determinism: same record, different construction order -> identical canonical bytes", () => {
    const a = { z: [1, { y: 1, x: 2 }], a: "é" }, b = { a: "é", z: [1, { x: 2, y: 1 }] }
    expect(canonicalize(a)).toBe(canonicalize(b))
    expect(new TextEncoder().encode(canonicalize(a)).length).toBeGreaterThan(0)
  })
})
