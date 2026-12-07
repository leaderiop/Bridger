import { describe, it, expect } from "vitest"
import { Effect, Stream, Result } from "effect"
import { Ndjson, Csv, Yaml, Json5, Xml } from "effect/encoding"

const E = <A, E>(e: Effect.Effect<A, E>) => Effect.runPromise(e)
const ndjson = (s: Stream.Stream<Uint8Array>, opts?: { maxLineBytes?: number }) =>
  s.pipe(Stream.pipeThroughChannel(Ndjson.decode(opts)), Stream.runCollect)

describe("SPK-05-07 parser safety", () => {
  it("SPK-05-07a: Ndjson.decode default maxLineBytes is unbounded: a 20 MiB single line is buffered and parsed; with the cap it fails fast", async () => {
    const line = Buffer.from(JSON.stringify({ blob: "x".repeat(20 * 1024 * 1024) }) + "\n")
    const chunks = Stream.fromIterable(Array.from({ length: Math.ceil(line.length / 65536) }, (_, i) => new Uint8Array(line.subarray(i * 65536, (i + 1) * 65536))))
    const ok = await E(ndjson(chunks))
    expect([...ok].length).toBe(1)
    const err = await E(ndjson(chunks, { maxLineBytes: 1024 * 1024 }).pipe(Effect.flip))
    expect((err as Ndjson.NdjsonError).reason).toBe("LineTooLarge")
  })
  it("SPK-05-07b: Ndjson with NO newline ever: unterminated line still accumulates unbounded by default (memory DoS on a plugin stdout)", async () => {
    const s = Stream.fromIterable(Array.from({ length: 200 }, () => new Uint8Array(65536).fill(0x20))) // 12.5 MiB of spaces, no \n
    const r = await E(ndjson(s, { maxLineBytes: 1 << 20 }).pipe(Effect.flip))
    expect((r as Ndjson.NdjsonError).reason).toBe("LineTooLarge")
  })
  it("SPK-05-07c: Csv maxRecordSize has a 1 MiB default and an override; an oversized record fails with kind RecordSize", async () => {
    const big = "a," + "x".repeat(2 * 1024 * 1024) + "\n"
    const csv = (o?: Csv.DecodeOptions) => Stream.make(big).pipe(Stream.pipeThroughChannel(Csv.decodeString(o)), Stream.runCollect)
    const err = await E(csv().pipe(Effect.flip))
    expect((err as Csv.CsvError).kind).toBe("RecordSize")
    expect([...(await E(csv({ maxRecordSize: 4 * 1024 * 1024 })))].length).toBe(1)
    expect([...(await E(csv({ maxRecordSize: Infinity })))].length).toBe(1) // opt-out exists
  })
  it("SPK-05-07d: Yaml: merge key `<<` is always on; no size/depth/alias limits (alias expansion characterized)", () => {
    const merged = Yaml.parse("base: &b {role: admin}\nuser:\n  <<: *b\n  name: bob\n") as any
    expect(merged.user).toEqual({ role: "admin", name: "bob" })
    const quoted = Yaml.parse('x:\n  "<<": 1\n') as any
    expect(quoted.x["<<"]).toBe(1)
    // depth: 5000 nested flow sequences: no maxDepth option exists
    let threw: unknown = null
    try { Yaml.parse("[".repeat(5000) + "]".repeat(5000)) } catch (e) { threw = e }
    console.log("yaml 5000-deep:", threw instanceof RangeError ? "RangeError stack overflow" : threw ? String(threw).slice(0, 80) : "parsed")
    // exponential alias fan-out (billion laughs shape)
    const lines = ["a0: &a0 [x,x,x,x,x,x,x,x,x,x]"]
    for (let i = 1; i <= 6; i++) lines.push(`a${i}: &a${i} [${Array(10).fill(`*a${i - 1}`).join(",")}]`)
    let out: unknown, err: unknown
    try { out = Yaml.parse(lines.join("\n") + "\n") } catch (e) { err = e }
    console.log("yaml alias fanout:", err ? String(err).slice(0, 100) : "parsed, shared refs: " + (JSON.stringify(out).length) + " bytes when serialized")
    expect(Yaml.parse.length).toBe(1) // single arg: no options (maxDepth, maxAliases, maxBytes) can be passed
  })
  it("SPK-05-07e: Json5.parse keeps `__proto__` as an OWN property (no prototype pollution at parse, but unsafe merge/spread sinks are Bridger's concern)", () => {
    const r = Json5.parse('{ "__proto__": { polluted: true }, a: 1 }')
    const v: any = Result.getOrThrow(r)
    expect(Object.prototype.hasOwnProperty.call(v, "__proto__")).toBe(true)
    expect(Object.getPrototypeOf(v)).toBe(Object.prototype)
    expect(({} as any).polluted).toBeUndefined()
    // classic sink: naive deep merge pollutes
    const merge = (t: any, s: any) => { for (const k of Object.keys(s)) { if (typeof s[k] === "object") merge(t[k] ??= {}, s[k]); else t[k] = s[k] } return t }
    merge({}, v)
    expect(({} as any).polluted).toBe(true) // polluted via the sink, not via the parser
    delete (Object.prototype as any).polluted
    // JSON.parse behaves the same way
    expect(Object.prototype.hasOwnProperty.call(JSON.parse('{"__proto__":{}}'), "__proto__")).toBe(true)
  })
  it("SPK-05-07f: Xml: DOCTYPE entity declarations are never expanded; custom entity refs fail; no XXE / billion laughs", async () => {
    const lol = '<?xml version="1.0"?><!DOCTYPE lolz [<!ENTITY lol "lol"><!ENTITY lol2 "&lol;&lol;&lol;&lol;">]><r>&lol2;</r>'
    const ev = (s: string) => Stream.make(s).pipe(Stream.pipeThroughChannel(Xml.decodeString()), Stream.runCollect)
    const e1 = await E(ev(lol).pipe(Effect.flip))
    expect(Xml.isXmlError(e1)).toBe(true)
    const xxe = '<!DOCTYPE d [<!ENTITY x SYSTEM "file:///etc/passwd">]><r>&x;</r>'
    expect(Xml.isXmlError(await E(ev(xxe).pipe(Effect.flip)))).toBe(true)
    const ok = await E(ev("<r>&lt;&amp;&#65;</r>"))
    expect(JSON.stringify([...ok])).toContain("<&A")
  })
  it("SPK-05-07g: Xml maxDepth/maxTokenSize options exist (and are optional) for hostile input", async () => {
    const deep = "<a>".repeat(2000) + "</a>".repeat(2000)
    const r = await E(Stream.make(deep).pipe(Stream.pipeThroughChannel(Xml.decodeString({ maxDepth: 100 })), Stream.runCollect, Effect.flip))
    expect(Xml.isXmlError(r)).toBe(true)
  })
})
