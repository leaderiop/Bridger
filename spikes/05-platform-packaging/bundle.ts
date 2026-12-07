// Spike helpers (not product code): deterministic tar bundle, hostile-archive validator, digest.
import { Effect, Layer, Stream } from "effect"
import { Tar } from "effect/encoding"
import { Digest } from "effect/crypto"
import { NodeCrypto } from "@effect/platform-node"
import { createHash } from "node:crypto"

export type Input = { readonly path: string; readonly content: string | Uint8Array }

// Bundler: sort by byte order of path, fixed mode/mtime/uid/gid (Tar.file defaults: 0644, uid/gid 0, mtime epoch).
export const buildBundle = (files: ReadonlyArray<Input>, sortInput = true) =>
  Stream.fromIterable(
    (sortInput ? [...files].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0)) : files)
      .map((f) => Tar.file(f.path, f.content))
  ).pipe(Stream.pipeThroughChannel(Tar.encode()), Stream.runCollect, Effect.map((chunks) => Buffer.concat(chunks)))

export interface Caps { readonly maxEntries: number; readonly maxEntryBytes: number; readonly maxTotalBytes: number }
export const defaultCaps: Caps = { maxEntries: 1000, maxEntryBytes: 10_000_000, maxTotalBytes: 50_000_000 }

// What Bridger must validate on every entry BEFORE touching the disk.
export const violation = (h: Tar.Header, seen: Set<string>, totals: { n: number; bytes: number }, caps: Caps): string | undefined => {
  if (h.type !== "File" && h.type !== "Directory") return `type ${h.type} not allowed (symlink/hardlink/device)`
  if (h.path.startsWith("/") || /^[A-Za-z]:/.test(h.path)) return "absolute path"
  if (h.path.includes("\\") || h.path.includes("\0")) return "backslash or NUL"
  if (h.path.split("/").some((s) => s === "..")) return "parent traversal"
  const norm = h.path.replace(/\/+$/, "")
  if (norm === "" || norm.split("/").some((s) => s === "" || s === ".")) return "empty or dot segment"
  if (seen.has(norm.toLowerCase())) return "duplicate (case-insensitive)"
  seen.add(norm.toLowerCase())
  if (++totals.n > caps.maxEntries) return "too many entries"
  if (h.size > caps.maxEntryBytes) return "entry too large (declared)"
  if ((totals.bytes += h.size) > caps.maxTotalBytes) return "total too large (declared)"
  if ((h.mode & 0o6000) !== 0) return "setuid/setgid"
  return undefined
}

export const validateBundle = (bytes: Uint8Array, caps: Caps = defaultCaps) => {
  const seen = new Set<string>(); const totals = { n: 0, bytes: 0 }
  return Stream.make(bytes).pipe(
    Stream.pipeThroughChannel(Tar.decode()),
    Stream.mapEffect((e) => {
      const v = violation(e.header, seen, totals, caps)
      return v ? Effect.fail(new Error(`${e.header.path}: ${v}`)) : Effect.succeed(e.header.path)
    }),
    Stream.runCollect
  )
}

// Digest: one-shot via effect Digest service (needs the whole bundle in memory) ...
export const sha256Hex = (bytes: Uint8Array) =>
  Effect.gen(function*() { return yield* (yield* Digest.Digest).digestHex(Digest.sha256, bytes) }).pipe(Effect.provide(NodeCrypto.layerDigest as Layer.Layer<Digest.Digest>))
// ... streaming via node:crypto for bundles that should not be buffered.
export const sha256HexStream = (s: Stream.Stream<Uint8Array>) =>
  Stream.runFold(s, () => createHash("sha256"), (h, c) => h.update(c)).pipe(Effect.map((h) => h.digest("hex")))

// BEH-LD-002 package digest, per references/loader/behaviors/01-package-and-digest.md. Pure function of bytes: handoff to spike 06 (sign/verify over this value).
const h = (...parts: Array<Uint8Array | string>) => { const x = createHash("sha256"); for (const p of parts) x.update(p); return x.digest("hex") }
const u8 = (s: string) => Buffer.from(s, "utf8")
export const packageDigest = (manifest: Uint8Array, sbom: { format: string; bytes: Uint8Array }, files: ReadonlyArray<Input>) => {
  const manifestDigest = "sha256:" + h(manifest)
  const sbomDigest = "sha256:" + h(u8(sbom.format), Buffer.from([0]), sbom.bytes)
  const sorted = [...files].map((f) => ({ p: u8(f.path), c: typeof f.content === "string" ? u8(f.content) : f.content }))
    .sort((a, b) => Buffer.compare(a.p, b.p)) // byte-wise order of UTF-8 path
  const filesDigest = "sha256:" + h(...sorted.flatMap((f) => [f.p, Buffer.from([0]), u8("sha256:" + h(f.c)), Buffer.from([0x0a])]))
  return "sha256:" + h(u8("bridger-package-v1\n" + manifestDigest + "\n" + sbomDigest + "\n" + filesDigest + "\n"))
}
