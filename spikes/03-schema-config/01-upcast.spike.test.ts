import { describe, it, expect } from "vitest"
import { Schema, SchemaGetter, Exit } from "effect"

// Versioned payloads: v1 { name } -> v2 { firstName, lastName } -> v3 { fullName, locale }
const V1 = Schema.Struct({ v: Schema.Literal(1), name: Schema.String })
const V2 = Schema.Struct({ v: Schema.Literal(2), firstName: Schema.String, lastName: Schema.String })
const V3 = Schema.Struct({ v: Schema.Literal(3), fullName: Schema.String, locale: Schema.String })

const V1toV2 = V1.pipe(
  Schema.decodeTo(V2, {
    decode: SchemaGetter.transform((a: any) => {
      const [firstName, ...rest] = a.name.split(" ")
      return { v: 2 as const, firstName, lastName: rest.join(" ") }
    }),
    encode: SchemaGetter.transform((b: any) => ({ v: 1 as const, name: `${b.firstName} ${b.lastName}`.trim() }))
  })
)
const V2toV3 = V2.pipe(
  Schema.decodeTo(V3, {
    decode: SchemaGetter.transform((a: any) => ({ v: 3 as const, fullName: `${a.firstName} ${a.lastName}`.trim(), locale: "en" })),
    encode: SchemaGetter.transform((b: any) => {
      const [firstName, ...rest] = b.fullName.split(" ")
      return { v: 2 as const, firstName, lastName: rest.join(" ") }
    })
  })
)
// Chain: each step is "previous type -> next encoded". Union of all registered versions decodes to the LATEST type.
const Latest = Schema.Union([V3, V2toV3, V2toV3.pipe(() => V1toV2.pipe(Schema.decodeTo(V3, {
  decode: SchemaGetter.transform((a: any) => ({ v: 3 as const, fullName: `${a.firstName} ${a.lastName}`.trim(), locale: "en" })),
  encode: SchemaGetter.transform((b: any) => { const [firstName, ...rest] = b.fullName.split(" "); return { v: 2 as const, firstName, lastName: rest.join(" ") } })
})))])

// A registry: version -> schema of that version's wire form, plus step upcasters. Compose generically.
type Step = { from: number; schema: Schema.Top; up: (a: any) => any }
const registry: Step[] = [
  { from: 1, schema: V1, up: (a) => { const [firstName, ...r] = a.name.split(" "); return { v: 2, firstName, lastName: r.join(" ") } } },
  { from: 2, schema: V2, up: (a) => ({ v: 3, fullName: `${a.firstName} ${a.lastName}`.trim(), locale: "en" }) }
]
const LATEST = 3
const Envelope = Schema.Struct({ v: Schema.Int })
const upcastAll = (raw: unknown) => {
  const { v } = Schema.decodeUnknownSync(Envelope)(raw)
  if (v > LATEST) throw new Error(`UnknownFutureVersion:${v}`)
  let cur: any = raw
  for (const step of registry.filter((s) => s.from >= v)) cur = step.up(Schema.decodeUnknownSync(step.schema as any)(cur))
  return Schema.decodeUnknownSync(V3)(cur)
}

describe("SPK-03-01 versioned payload upcasting", () => {
  it("SPK-03-01a: decodeTo chain V1->V2 decodes and encodes back (reversible step)", () => {
    expect(Schema.decodeUnknownSync(V1toV2)({ v: 1, name: "Ada Lovelace" })).toEqual({ v: 2, firstName: "Ada", lastName: "Lovelace" })
    expect(Schema.encodeSync(V1toV2)({ v: 2, firstName: "Ada", lastName: "Lovelace" })).toEqual({ v: 1, name: "Ada Lovelace" })
  })

  it("SPK-03-01b: Union of [V3, V2->V3, V1->V2->V3] upcasts any known version to the latest type", () => {
    const dec = Schema.decodeUnknownSync(Latest)
    expect(dec({ v: 3, fullName: "A B", locale: "fr" })).toEqual({ v: 3, fullName: "A B", locale: "fr" })
    expect(dec({ v: 2, firstName: "A", lastName: "B" })).toEqual({ v: 3, fullName: "A B", locale: "en" })
    expect(dec({ v: 1, name: "A B" })).toEqual({ v: 3, fullName: "A B", locale: "en" })
  })

  it("SPK-03-01c: encoding the latest through the union is an encode of the FIRST matching member, i.e. writes latest wire form", () => {
    const enc = Schema.encodeSync(Latest)
    const out: any = enc({ v: 3, fullName: "A B", locale: "fr" })
    // Union encode tries members in order; V3 is first so it is a pure V3 identity round trip
    expect(out).toEqual({ v: 3, fullName: "A B", locale: "fr" })
  })

  it("SPK-03-01d: unknown future version (v=4) is rejected by the union with a parse error, not a typed 'future version' error", () => {
    const exit = Schema.decodeUnknownExit(Latest)({ v: 4, fullName: "x", locale: "en" })
    expect(Exit.isFailure(exit)).toBe(true)
    const msg = String((exit as any).cause?.toString?.() ?? exit)
    expect(msg.length).toBeGreaterThan(0)
  })

  it("SPK-03-01e: a hand-rolled version registry (envelope peek, step list) gives a typed UnknownFutureVersion and is ~12 lines", () => {
    expect(upcastAll({ v: 1, name: "A B" })).toEqual({ v: 3, fullName: "A B", locale: "en" })
    expect(upcastAll({ v: 2, firstName: "A", lastName: "B" })).toEqual({ v: 3, fullName: "A B", locale: "en" })
    expect(() => upcastAll({ v: 9 })).toThrow(/UnknownFutureVersion:9/)
  })

  it("SPK-03-01f: extra fields on a stored v2 payload are silently stripped by default (data loss risk for round trip)", () => {
    const out: any = Schema.decodeUnknownSync(V2)({ v: 2, firstName: "A", lastName: "B", extra: "keep-me" })
    expect(out.extra).toBeUndefined()
    const strict = Schema.decodeUnknownExit(V2, { onExcessProperty: "error" })({ v: 2, firstName: "A", lastName: "B", extra: 1 })
    expect(Exit.isFailure(strict)).toBe(true)
    // v4 has only "ignore" | "error": there is NO "preserve" mode (v3 had none either); "preserve" is a silent no-op
    const kept: any = Schema.decodeUnknownSync(V2, { onExcessProperty: "preserve" as any })({ v: 2, firstName: "A", lastName: "B", extra: "keep-me" })
    expect(kept.extra).toBeUndefined()
    // Opt-in preservation needs an explicit rest record
    const WithRest = Schema.StructWithRest(V2, [Schema.Record(Schema.String, Schema.Unknown)])
    expect((Schema.decodeUnknownSync(WithRest)({ v: 2, firstName: "A", lastName: "B", extra: "keep-me" }) as any).extra).toBe("keep-me")
  })
})
