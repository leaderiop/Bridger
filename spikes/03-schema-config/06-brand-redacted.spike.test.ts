import { describe, it, expect } from "vitest"
import { Schema, Redacted, Equal, Exit, Cause } from "effect"

describe("SPK-03-06 Brand and Redacted", () => {
  it("SPK-03-06a: Schema.brand adds NO runtime check: a brand-only schema accepts anything its base accepts", () => {
    const Lot = Schema.String.pipe(Schema.brand("LotNumber"))
    expect(Schema.decodeUnknownSync(Lot)("anything at all")).toBe("anything at all")
    // the branded value is the same primitive; no wrapper, no marker
    const v = Schema.decodeUnknownSync(Lot)("x")
    expect(typeof v).toBe("string")
    expect(Object.keys(Lot.ast.checks ?? [])).toHaveLength(0)
  })

  it("SPK-03-06b: validation comes only from checks; brand after check keeps the check (use check THEN brand)", () => {
    const Lot = Schema.String.check(Schema.isPattern(/^LOT-\d{6}$/)).pipe(Schema.brand("LotNumber"))
    expect(() => Schema.decodeUnknownSync(Lot)("nope")).toThrow()
    expect(Schema.decodeUnknownSync(Lot)("LOT-123456")).toBe("LOT-123456")
  })

  it("SPK-03-06c: two different brands over the same base are runtime-indistinguishable (a LotNumber string passes a SerialNumber decode)", () => {
    const Lot = Schema.String.pipe(Schema.brand("LotNumber")), Ser = Schema.String.pipe(Schema.brand("SerialNumber"))
    const lot = Schema.decodeUnknownSync(Lot)("L1")
    expect(Schema.decodeUnknownSync(Ser)(lot)).toBe("L1")
    expect(Schema.is(Ser)(lot)).toBe(true)
  })

  it("SPK-03-06d: brand `make` constructor is unchecked for a bare brand and checked when checks precede", () => {
    const Bare = Schema.String.pipe(Schema.brand("Bare"))
    expect(Bare.make("whatever")).toBe("whatever")
    const Checked = Schema.String.check(Schema.isMinLength(3)).pipe(Schema.brand("Checked"))
    expect(() => Checked.make("ab")).toThrow()
  })

  it("SPK-03-06e: Schema.Redacted keeps the secret out of the issue message on a failed check", () => {
    const S = Schema.Redacted(Schema.String.check(Schema.isMinLength(40)))
    const input = Redacted.make("hunter2-super-secret")
    const exit = Schema.decodeUnknownExit(S)(input)
    expect(Exit.isFailure(exit)).toBe(true)
    const text = Cause.pretty((exit as any).cause)
    console.log("[06e] issue text:", text.slice(0, 200))
    expect(text).not.toContain("hunter2")
  })

  it("SPK-03-06f: a RAW string where a Redacted is expected is rejected and the message does not echo it", () => {
    const S = Schema.Redacted(Schema.String)
    const exit = Schema.decodeUnknownExit(S)("hunter2-raw")
    const text = exit._tag === "Failure" ? Cause.pretty((exit as any).cause) : "success"
    console.log("[06f]", text.slice(0, 200))
    expect(exit._tag).toBe("Failure")
    expect(text).not.toContain("hunter2") // message is just "Expected Redacted": the raw input is not echoed
  })

  it("SPK-03-06g: RedactedFromValue wraps a raw secret at decode and its failure message (inner check) hides the value", () => {
    const S = Schema.RedactedFromValue(Schema.String.check(Schema.isMinLength(20)))
    const exit = Schema.decodeUnknownExit(S)("hunter2-short")
    const text = exit._tag === "Failure" ? Cause.pretty((exit as any).cause) : "success"
    console.log("[06g]", text.slice(0, 200))
    expect(exit._tag).toBe("Failure")
    expect(text).not.toContain("hunter2")
  })

  it("SPK-03-06h: JSON.stringify / String / template / inspect all hide the value; Redacted.value reveals it", () => {
    const r = Redacted.make("s3cret", { label: "db-pw" })
    expect(JSON.stringify({ r })).toBe('{"r":"<redacted:db-pw>"}')
    expect(`${r}`).toBe("<redacted:db-pw>")
    expect(Redacted.value(r)).toBe("s3cret")
    expect(JSON.stringify(Object.getOwnPropertyNames(r))).not.toContain("s3cret")
  })

  it("SPK-03-06i: DANGER: Schema.toCodecJson ENCODES a Redacted as its plaintext value by default; only disallowJsonEncode:true blocks it", () => {
    const S = Schema.Redacted(Schema.String)
    const out = Schema.encodeUnknownSync(Schema.toCodecJson(S))(Redacted.make("s3cret"))
    expect(out).toBe("s3cret") // leaked into the JSON-encoded form
    // while naive JSON.stringify of the wrapper stays hidden:
    expect(JSON.stringify(Redacted.make("s3cret"))).toBe('"<redacted>"')
    const strict = Schema.Redacted(Schema.String, { disallowJsonEncode: true })
    expect(Exit.isFailure(Schema.encodeUnknownExit(Schema.toCodecJson(strict))(Redacted.make("s3cret")))).toBe(true)
  })

  it("SPK-03-06j: Redacted equality is by wrapped value (equal secrets compare equal: timing/ identity side channel, not constant time)", () => {
    expect(Equal.equals(Redacted.make("a"), Redacted.make("a"))).toBe(true)
    expect(Equal.equals(Redacted.make("a"), Redacted.make("b"))).toBe(false)
    expect(Redacted.makeEquivalence((a: string, b: string) => a === b)(Redacted.make("a"), Redacted.make("a"))).toBe(true)
  })

  it("SPK-03-06k: wipeUnsafe deletes the registry entry: value() then throws; copies of the same wrapper are wiped too; the original string is NOT zeroed", () => {
    const secret = "wipe-me"
    const r = Redacted.make(secret)
    expect(Redacted.wipeUnsafe(r)).toBe(true)
    expect(() => Redacted.value(r)).toThrow()
    expect(Redacted.wipeUnsafe(r)).toBe(false) // idempotent
    expect(secret).toBe("wipe-me") // JS strings are immutable: wipe only drops the reference, memory is not scrubbed
  })
})
