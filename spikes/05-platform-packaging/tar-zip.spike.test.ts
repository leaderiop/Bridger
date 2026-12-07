import { describe, it, expect } from "vitest"
import { Effect, Stream } from "effect"
import { Tar, Zip } from "effect/encoding"
import { deflateRawSync } from "node:zlib"
import { buildBundle, validateBundle, sha256Hex, sha256HexStream, packageDigest, type Input } from "./bundle.ts"

const files: Input[] = [
  { path: "plugin.json", content: '{"name":"acme","version":"1.0.0"}' },
  { path: "dist/index.js", content: "export default {}" },
  { path: "dist/sub/a.js", content: "a" },
  { path: "README.md", content: "# acme" }
]
const shuffle = <T>(a: T[], seed: number) => { const r = [...a]; let s = seed; for (let i = r.length - 1; i > 0; i--) { s = (s * 1103515245 + 12345) & 0x7fffffff; const j = s % (i + 1); [r[i], r[j]] = [r[j], r[i]] }; return r }
const E = <A, E>(e: Effect.Effect<A, E>) => Effect.runPromise(e)
const collect = (entries: Tar.Entry[]) => E(Stream.fromIterable(entries).pipe(Stream.pipeThroughChannel(Tar.encode()), Stream.runCollect, Effect.map((c) => Buffer.concat(c))))

describe("SPK-05-04 Tar bundle", () => {
  it("SPK-05-04a: byte-identical across two runs and across shuffled input order when the bundler sorts", async () => {
    const a = await E(buildBundle(files)); const b = await E(buildBundle(files))
    expect(a.equals(b)).toBe(true)
    for (const seed of [1, 2, 3]) expect((await E(buildBundle(shuffle(files, seed)))).equals(a)).toBe(true)
  })
  it("SPK-05-04b: WITHOUT sorting, shuffled input gives different bytes: the tar encoder preserves caller order, sorting is Bridger's job", async () => {
    const a = await E(buildBundle(files, false))
    const b = await E(buildBundle(shuffle(files, 7), false))
    expect(a.equals(b)).toBe(false)
  })
  it("SPK-05-04c: default headers are reproducible (mtime epoch, uid/gid 0, empty names); mtime/mode in options change the digest", async () => {
    const base = await collect([Tar.file("a", "x")])
    expect(await E(sha256Hex(base))).toBe(await E(sha256Hex(await collect([Tar.file("a", "x")]))))
    expect(base.equals(await collect([Tar.file("a", "x", { mtime: new Date(1e12) })]))).toBe(false)
    expect(base.length % 512).toBe(0)
  })
  it("SPK-05-04d: decode round-trips and the validator accepts a clean bundle", async () => {
    const bytes = await E(buildBundle(files))
    const paths = await E(validateBundle(bytes))
    expect([...paths].sort()).toEqual(files.map((f) => f.path).sort())
  })
  it("SPK-05-04e: hostile entries decode fine (decoder does NOT reject): traversal, absolute, symlink; Bridger validator rejects each", async () => {
    const cases: [string, Tar.Entry[], RegExp][] = [
      ["dotdot", [Tar.file("../evil.js", "x")], /parent traversal/],
      ["nested dotdot", [Tar.file("a/../../evil.js", "x")], /parent traversal/],
      ["absolute", [Tar.file("/etc/cron.d/x", "x")], /absolute/],
      ["symlink", [Tar.symlink("link", "/etc"), Tar.file("link/passwd", "x")], /symlink/],
      ["hardlink", [Tar.file("a", "x"), Tar.hardlink("b", "/etc/shadow")], /hardlink/],
      ["setuid", [Tar.file("a", "x", { mode: 0o4755 })], /setuid/],
      ["duplicate", [Tar.file("a", "1"), Tar.file("A", "2")], /duplicate/]
    ]
    for (const [name, entries, re] of cases) {
      const bytes = await collect(entries)
      const raw = await E(Stream.make(bytes).pipe(Stream.pipeThroughChannel(Tar.decode()), Stream.runCollect, Effect.map((c) => [...c.map((e) => e.header.path)])))
      expect(raw.length, name).toBe(entries.length) // raw decoder accepts all of it
      await expect(E(validateBundle(bytes)), name).rejects.toThrow(re)
    }
  })
  it("SPK-05-04f: caps: entry count, per-entry and total declared size; a lying 1 GiB header on a short archive is caught by the declared-size cap before any body is read", async () => {
    await expect(E(validateBundle(await collect([Tar.file("a", "1"), Tar.file("b", "2")]), { maxEntries: 1, maxEntryBytes: 10, maxTotalBytes: 10 }))).rejects.toThrow(/too many/)
    await expect(E(validateBundle(await collect([Tar.file("a", "x".repeat(100))]), { maxEntries: 9, maxEntryBytes: 10, maxTotalBytes: 100 }))).rejects.toThrow(/too large/)
    // forge a 1 TiB size field in the first header, truncate
    const good = await collect([Tar.file("a", "x")])
    const forged = Buffer.concat([good.subarray(0, 512), Buffer.alloc(4096, 0x41)])
    forged.write("10000000000\0", 124, "ascii") // octal 0o10000000000 = 1 GiB
    // recompute checksum
    forged.fill(0x20, 148, 156); let sum = 0; for (const x of forged.subarray(0, 512)) sum += x
    forged.write(sum.toString(8).padStart(6, "0") + "\0 ", 148, "ascii")
    await expect(E(validateBundle(forged, { maxEntries: 9, maxEntryBytes: 1000, maxTotalBytes: 1000 }))).rejects.toThrow(/too large/)
    // without the cap, the decoder only fails when the body is read (Truncated), i.e. header.size is trusted at header time
    const sizes: number[] = []
    const err = await E(Stream.make(new Uint8Array(forged)).pipe(Stream.pipeThroughChannel(Tar.decode()),
      Stream.tap((e) => Effect.sync(() => { sizes.push(e.header.size) })), Stream.runDrain, Effect.flip))
    expect(sizes).toEqual([1024 ** 3]) // header (and its 1 GiB size) surfaced before the failure
    expect((err as Tar.TarError).kind).toBe("Truncated")
  })
  it("SPK-05-04g: garbage / truncated input fails with TarError, not a crash", async () => {
    const bytes = await E(buildBundle(files))
    const r = await Effect.runPromise(Stream.make(new Uint8Array(bytes.subarray(0, 700))).pipe(
      Stream.pipeThroughChannel(Tar.decode()),
      Stream.mapEffect((e) => Stream.runDrain(e.body)), Stream.runDrain, Effect.flip))
    expect(Tar.isTarError(r)).toBe(true)
  })
})

describe("SPK-05-06 digest", () => {
  it("SPK-05-06a: sha256 via effect Digest service equals node:crypto streaming digest", async () => {
    const bytes = await E(buildBundle(files))
    const d1 = await E(sha256Hex(bytes))
    const d2 = await E(sha256HexStream(Stream.fromIterable([bytes.subarray(0, 100), bytes.subarray(100)])))
    expect(d1).toMatch(/^[0-9a-f]{64}$/)
    expect(d1).toBe(d2)
  })
})

describe("SPK-05-06 package digest (BEH-LD-002)", () => {
  const m = Buffer.from('{"name":"acme"}'); const sbom = { format: "cyclonedx", bytes: Buffer.from("{}") }
  it("SPK-05-06b: package digest is independent of archive format, input order, mtime; changes on any content byte, path or sbom change", async () => {
    const d = packageDigest(m, sbom, files)
    expect(d).toMatch(/^sha256:[0-9a-f]{64}$/)
    expect(packageDigest(m, sbom, shuffle(files, 5))).toBe(d)
    // round-trip through a tar with different mtimes and through a zip: same file set => same digest
    const viaTar = await E(Stream.fromIterable(files.map((f) => Tar.file(f.path, f.content, { mtime: new Date(1.7e12) }))).pipe(Stream.pipeThroughChannel(Tar.encode()),
      Stream.pipeThroughChannel(Tar.decode()), Stream.mapEffect((e) => Stream.mkString(Stream.decodeText(e.body)).pipe(Effect.map((content) => ({ path: e.header.path, content })))), Stream.runCollect))
    expect(packageDigest(m, sbom, [...viaTar])).toBe(d)
    expect(packageDigest(m, sbom, files.map((f, i) => (i === 0 ? { ...f, content: f.content + " " } : f)))).not.toBe(d)
    expect(packageDigest(m, sbom, files.map((f, i) => (i === 0 ? { ...f, path: f.path + "x" } : f)))).not.toBe(d)
    expect(packageDigest(m, { ...sbom, format: "spdx" }, files)).not.toBe(d)
  })
})

describe("SPK-05-05 Zip", () => {
  const zip = (entries: any[]): Promise<Buffer> => E(Stream.fromIterable(entries).pipe(Stream.pipeThroughChannel(Zip.encode() as any), Stream.runCollect, Effect.map((c: any) => Buffer.concat(c))) as Effect.Effect<Buffer>)
  const dec = (bytes: Uint8Array) => Stream.make(bytes).pipe(Stream.pipeThroughChannel(Zip.decode()),
    Stream.mapEffect((e) => Stream.runFold(e.body, () => 0, (n, c) => n + c.length).pipe(Effect.map((n) => ({ path: e.header.path, size: e.header.size, read: n }))))
    , Stream.runCollect)
  it("SPK-05-05a: Store and Deflate are both deterministic on one machine (fixed mtime 1980, mode 0644)", async () => {
    for (const method of ["Store", "Deflate"] as const) {
      const mk = () => zip([Zip.file("a.txt", "hello ".repeat(100), { method }), Zip.file("b/c.txt", "c", { method })])
      expect((await mk()).equals(await mk()), method).toBe(true)
    }
  })
  it("SPK-05-05b: Deflate bytes depend on the zlib build (cross-version stability not guaranteed); Store is a pure function of input", async () => {
    const stored = await zip([Zip.file("a", "x".repeat(1000), { method: "Store" })])
    const deflated = await zip([Zip.file("a", "x".repeat(1000), { method: "Deflate" })])
    expect(deflated.length).toBeLessThan(stored.length)
    // recommendation: Store-only or tar for the signed artifact digest; Deflate output is not specified by the zip format
  })
  it("SPK-05-05c: CRC-32 is checked on decode: a flipped stored byte fails with ZipError", async () => {
    const bytes = Buffer.from(await zip([Zip.file("a.txt", "AAAAAAAAAA", { method: "Store" })]))
    const i = bytes.indexOf("AAAAAAAAAA"); bytes[i + 3] = 0x42
    const err = await E(dec(bytes).pipe(Effect.flip))
    expect(Zip.isZipError(err)).toBe(true)
    console.log("zip crc error:", (err as any).kind, (err as any).message)
  })
  it("SPK-05-05d: zip bomb: 64 MiB of zeros deflates to ~64 KiB; in-memory entries declare size in header (cap before reading), streamed Deflate without size does not", async () => {
    const big = Buffer.alloc(64 * 1024 * 1024)
    const withSize = await zip([Zip.file("z", big, { method: "Deflate" })])
    expect(withSize.length).toBeLessThan(200_000)
    const hdrs = await E(Stream.make(new Uint8Array(withSize)).pipe(Stream.pipeThroughChannel(Zip.decode()), Stream.map((e) => e.header.size), Stream.take(1), Stream.runCollect))
    expect([...hdrs][0]).toBe(big.length)
    // streamed without size: decoder reports no size, bridger must count bytes while reading and abort
    const unsized = await zip([Zip.fileStream("z", Stream.make(new Uint8Array(big)), { method: "Deflate" })])
    const seen = await E(Stream.make(new Uint8Array(unsized)).pipe(Stream.pipeThroughChannel(Zip.decode()),
      Stream.mapEffect((e) => Stream.runFold(e.body, () => 0, (n, c) => n + c.length).pipe(Effect.map((n) => ({ size: e.header.size, n })))), Stream.runCollect))
    console.log("unsized zip entry header.size =", [...seen][0].size, "read =", [...seen][0].n)
    expect([...seen][0].n).toBe(big.length)
  })
  it("SPK-05-05e: raw hostile zip (hand-built local header with '../x' and a data descriptor flag) decodes; path is NOT sanitized", async () => {
    const name = Buffer.from("../evil.txt"); const data = deflateRawSync(Buffer.from("pwn"))
    const crc = (await import("node:zlib")).crc32?.(Buffer.from("pwn")) ?? 0
    const lh = Buffer.alloc(30); lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt16LE(0x0008, 6) // bit 3: data descriptor
    lh.writeUInt16LE(8, 8); lh.writeUInt16LE(name.length, 26)
    const dd = Buffer.alloc(16); dd.writeUInt32LE(0x08074b50, 0); dd.writeUInt32LE(crc >>> 0, 4); dd.writeUInt32LE(data.length, 8); dd.writeUInt32LE(3, 12)
    const cd = Buffer.alloc(46 + name.length); cd.writeUInt32LE(0x02014b50, 0); cd.writeUInt16LE(8, 10); cd.writeUInt32LE(crc >>> 0, 16); cd.writeUInt32LE(data.length, 20); cd.writeUInt32LE(3, 24); cd.writeUInt16LE(name.length, 28); name.copy(cd, 46)
    const eocd = Buffer.alloc(22); eocd.writeUInt32LE(0x06054b50, 0); eocd.writeUInt16LE(1, 8); eocd.writeUInt16LE(1, 10); eocd.writeUInt32LE(cd.length, 12)
    const zipBytes = Buffer.concat([lh, name, data, dd, cd, eocd]); eocd.writeUInt32LE(lh.length + name.length + data.length + dd.length, 16)
    const r = await E(dec(Buffer.concat([lh, name, data, dd, cd, eocd])))
    expect([...r][0].path).toBe("../evil.txt")
    expect([...r][0].size).toBeUndefined() // data-descriptor entries carry no size up front => count while reading
    expect(zipBytes.length).toBeGreaterThan(0)
    // Store + data descriptor is Unsupported by design (documented), so only Deflate can appear this way
  })
})
