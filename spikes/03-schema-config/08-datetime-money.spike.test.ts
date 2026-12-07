import { describe, it, expect } from "vitest"
import { DateTime, BigDecimal as BD, Option } from "effect"

const ny = DateTime.zoneMakeNamedUnsafe("America/New_York")
const mk = (parts: any, disambiguation: DateTime.Disambiguation) => DateTime.makeZoned(parts, { timeZone: ny, adjustForTimeZone: true, disambiguation })
const iso = (o: Option.Option<DateTime.Zoned>) => Option.isNone(o) ? "NONE" : DateTime.formatIso(o.value)

describe("SPK-03-08 DateTime", () => {
  const fall = { year: 2025, month: 11, day: 2, hour: 1, minute: 30 } // repeated hour
  const gap = { year: 2025, month: 3, day: 9, hour: 2, minute: 30 } // skipped hour

  it("SPK-03-08a: repeated local time: earlier/later/compatible choose different instants; reject -> None (or throws)", () => {
    expect(iso(mk(fall, "earlier"))).toBe("2025-11-02T05:30:00.000Z")
    expect(iso(mk(fall, "later"))).toBe("2025-11-02T06:30:00.000Z")
    expect(iso(mk(fall, "compatible"))).toBe("2025-11-02T05:30:00.000Z")
    let rej: string
    try { rej = iso(mk(fall, "reject")) } catch (e: any) { rej = "throws:" + e.constructor.name }
    console.log("[08a] reject ->", rej)
    expect(rej).toMatch(/NONE|throws:RangeError/)
  })

  it("SPK-03-08b: nonexistent (gap) local time: earlier/later differ; compatible = later interpretation", () => {
    expect(iso(mk(gap, "earlier"))).toBe("2025-03-09T06:30:00.000Z")
    expect(iso(mk(gap, "later"))).toBe("2025-03-09T07:30:00.000Z")
    expect(iso(mk(gap, "compatible"))).toBe("2025-03-09T07:30:00.000Z")
  })

  it("SPK-03-08c: UTC instant -> zoned wall clock is unambiguous; add 1 day across DST keeps wall-clock (23h/25h days)", () => {
    const start = DateTime.makeZonedUnsafe("2025-03-08T12:00:00Z", { timeZone: ny }) // 07:00 EST
    const next = DateTime.add(start, { days: 1 })
    const hours = (DateTime.toEpochMillis(next) - DateTime.toEpochMillis(start)) / 3_600_000
    console.log("[08c] +1 day across spring-forward =", hours, "h;", DateTime.formatIsoZoned(next))
    expect(hours).toBe(23)
    const plus24h = DateTime.add(start, { hours: 24 })
    expect((DateTime.toEpochMillis(plus24h) - DateTime.toEpochMillis(start)) / 3_600_000).toBe(24)
  })

  it("SPK-03-08d: invalid zone id -> None via zoneMakeNamed; throws via Unsafe", () => {
    expect(Option.isNone(DateTime.zoneMakeNamed("Mars/Olympus"))).toBe(true)
    expect(() => DateTime.zoneMakeNamedUnsafe("Mars/Olympus")).toThrow()
  })

  it("SPK-03-08e: startOf('day') in zone for GxP daily cut-off and ISO string with zone round trips", () => {
    const z = DateTime.makeZonedUnsafe("2025-11-02T12:00:00Z", { timeZone: ny })
    const sod = DateTime.startOf(z, "day")
    expect(DateTime.formatIso(sod)).toBe("2025-11-02T04:00:00.000Z") // midnight EDT
    const s = DateTime.formatIsoZoned(z)
    expect(Option.getOrThrow(DateTime.makeZonedFromString(s)).zone).toEqual(z.zone)
  })
})

// ---- Money --------------------------------------------------------------------------------------
const D = BD.fromStringUnsafe
const fmt = BD.format
// The operations Bridger needs, written on top of BigDecimal:
const add = BD.sum
const mul = BD.multiply
const round2 = (x: BD.BigDecimal) => BD.round(x, { scale: 2, mode: "half-even" })
const lineTotal = (price: BD.BigDecimal, qty: BD.BigDecimal, rate: BD.BigDecimal) => round2(mul(mul(price, qty), rate))

describe("SPK-03-08 BigDecimal money", () => {
  it("SPK-03-08f: add and multiply are exact (no float drift)", () => {
    expect(0.1 + 0.2).not.toBe(0.3)
    expect(fmt(add(D("0.1"), D("0.2")))).toBe("0.3")
    expect(fmt(mul(D("19.99"), D("3")))).toBe("59.97")
  })

  it("SPK-03-08g: multiply by a rate grows scale; round half-even to 2dp gives banker's rounding", () => {
    expect(fmt(mul(D("10.00"), D("1.0825")))).toBe("10.825") // scale 6 -> normalized on format
    expect(fmt(round2(D("10.825")))).toBe("10.82") // tie -> even
    expect(fmt(round2(D("10.835")))).toBe("10.84")
    expect(fmt(round2(D("2.675")))).toBe("2.68") // tie -> even (8)
    expect(fmt(round2(D("-2.665")))).toBe("-2.66")
    expect(fmt(lineTotal(D("9.99"), D("3"), D("1.2")))).toBe("35.96") // 35.964
  })

  it("SPK-03-08h: PITFALL: BigDecimal.scale(n) to a LOWER scale TRUNCATES toward zero (not rounding) and is silent", () => {
    expect(fmt(BD.scale(D("1.999"), 2))).toBe("1.99")
    expect(fmt(BD.scale(D("-1.999"), 2))).toBe("-1.99")
    expect(fmt(BD.scale(D("0.005"), 2))).toBe("0")
  })

  it("SPK-03-08i: PITFALL: divide(1,3) returns a 100-digit scale result, not a currency amount; money division needs explicit round", () => {
    const q = BD.divideUnsafe(D("1"), D("3"))
    expect(q.scale).toBe(100)
    expect(fmt(round2(q))).toBe("0.33")
    // division then multiply does not return the original: 1/3*3 != 1 (precision loss at digit 100)
    expect(BD.equals(mul(q, D("3")), D("1"))).toBe(false)
    expect(BD.isZero(BD.round(BD.subtract(mul(q, D("3")), D("1")), { scale: 50 }))).toBe(true)
  })

  it("SPK-03-08j: PITFALL: allocation (split 100.00 into 3) loses a cent if each share is rounded; needs largest-remainder", () => {
    const total = D("100.00")
    const share = round2(BD.divideUnsafe(total, D("3")))
    const naive = add(add(share, share), share)
    expect(fmt(naive)).toBe("99.99")
    // minimal conformant allocation in integer cents
    const cents = BD.scale(total, 2).value, n = 3n
    const base = cents / n, rem = cents % n
    const parts = [0n, 1n, 2n].map((i) => base + (i < rem ? 1n : 0n))
    expect(parts.reduce((a, b) => a + b)).toBe(cents)
  })

  it("SPK-03-08k: equality/compare is numeric (1.0 == 1.00) but structural JSON/Equal on raw (value,scale) differs", () => {
    expect(BD.equals(D("1.0"), D("1.00"))).toBe(true)
    expect(D("1.0").scale).not.toBe(D("1.00").scale)
    expect(JSON.stringify(D("1.50"))).toBeDefined()
  })

  it("SPK-03-08l: fromNumber of a float captures binary noise; fromString is the only safe money constructor", () => {
    const fromNum = BD.fromNumberUnsafe(0.1 + 0.2)
    console.log("[08l] fromNumber(0.1+0.2) =", fmt(fromNum))
    expect(fmt(fromNum)).not.toBe("0.3")
    expect(Option.isNone(BD.fromString("1,5"))).toBe(true)
    expect(Option.isNone(BD.fromString("abc"))).toBe(true)
  })

  it("SPK-03-08m: Schema.BigDecimal round trips through a string codec for JSON/DB (decimal text, scale preserved?)", async () => {
    const { Schema } = await import("effect")
    const codec = Schema.toCodecJson(Schema.BigDecimal)
    const enc = Schema.encodeUnknownSync(codec)(D("12.50"))
    console.log("[08m] json encode of 12.50 ->", JSON.stringify(enc))
    expect(typeof enc).toBe("string")
    expect(BD.equals(Schema.decodeUnknownSync(codec)(enc) as any, D("12.5"))).toBe(true)
  })

  it("SPK-03-08n: no currency type: BigDecimal carries no currency, and mixed-currency add is not prevented (Bridger must brand it)", () => {
    const eur = D("1.00"), usd = D("1.00")
    expect(fmt(add(eur, usd))).toBe("2") // type-level only; also note trailing zeros normalized away on format
  })
})
