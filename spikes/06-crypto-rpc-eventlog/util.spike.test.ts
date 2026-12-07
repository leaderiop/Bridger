import { describe, it, expect } from "vitest"
import { Cron, HashRing, SemVerRange, SemVer, TextDiff, JsonPatch } from "effect"
import * as PrimaryKey from "effect/PrimaryKey"

import { createHash } from "node:crypto"
const node = (id: string) => ({ id, [PrimaryKey.symbol]: () => id })
// Ring node ids and tenant keys go through Effect's Hash.string: it is a weak string hash, so short sequential names ("n1".."n8")
// cluster on the ring. Bridger must feed digest-derived ids (sha) into the ring.
const sha = (s: string) => createHash("sha256").update(s).digest("hex").slice(0, 16)
const ringOf = (ids: string[], weights: Record<string, number> = {}) => {
  const r = HashRing.make<ReturnType<typeof node>>()
  for (const id of ids) HashRing.add(r, node(id), { weight: weights[id] ?? 1 })
  return r
}
const tenants = Array.from({ length: 5000 }, (_, i) => `tenant-${i}`)
const hashedTenants = tenants.map(sha)
const assign = (r: ReturnType<typeof ringOf>, ts = tenants) => new Map(ts.map((t) => [t, HashRing.get(r, t)!.id]))
const moved = (a: Map<string, string>, b: Map<string, string>) => [...a].filter(([k, v]) => b.get(k) !== v).length / a.size
const shares = (m: Map<string, string>) => { const c: Record<string, number> = {}; for (const v of m.values()) c[v] = (c[v] ?? 0) + 1; return Object.fromEntries(Object.entries(c).map(([k, v]) => [k, v / m.size])) }

describe("SPK-06 hashring", () => {
  const names = (n: number) => Array.from({ length: n }, (_, i) => sha(`node-${i + 1}`))
  it("SPK-06-21: with digest-derived ids, adding a node moves ~1/(n+1) of tenants, only to the new node; removing moves only its tenants; insertion order is irrelevant", () => {
    const n8 = names(8), n9 = names(9)
    const base = assign(ringOf(n8), hashedTenants), plus = assign(ringOf(n9), hashedTenants)
    const movedAdd = moved(base, plus)
    expect([...base].every(([k, v]) => plus.get(k) === v || plus.get(k) === n9[8])).toBe(true)
    const minus = assign(ringOf(n8.slice(0, 7)), hashedTenants)
    expect([...base].every(([k, v]) => v === n8[7] || minus.get(k) === v)).toBe(true)
    expect(moved(base, assign(ringOf([...n8].reverse()), hashedTenants))).toBe(0) // same mapping on every host, any build order
    expect(movedAdd).toBeGreaterThan(0.05); expect(movedAdd).toBeLessThan(0.2) // ideal 1/9 = 0.111
  })

  it("SPK-06-22: GAP-in-practice: with short sequential names ('n1'..'n8', 'tenant-N') the ring is badly skewed and moves 3x the ideal; hashing the ids fixes it", () => {
    const seq = Array.from({ length: 8 }, (_, i) => `n${i + 1}`)
    const base = assign(ringOf(seq)), plus = assign(ringOf([...seq, "n9"]))
    const sh = Object.values(shares(base))
    console.log("SPK-06-22 sequential names: moved on add", moved(base, plus), "share min/max", Math.min(...sh), Math.max(...sh))
    expect(moved(base, plus)).toBeGreaterThan(0.25) // ideal 0.111
    expect(Math.max(...sh)).toBeGreaterThan(0.4) // one node owns >40% of tenants of 8 equal nodes
    const good = Object.values(shares(assign(ringOf(names(8)), hashedTenants)))
    expect(Math.max(...good)).toBeLessThan(0.16); expect(Math.min(...good)).toBeGreaterThan(0.09) // ideal 0.125
  })

  it("SPK-06-23: weighted nodes get a proportional share (hashed ids); getShards returns distinct nodes", () => {
    const [a, b, c] = names(3)
    const r = ringOf([a!, b!, c!], { [c!]: 2 })
    const sh = shares(assign(r, hashedTenants))
    expect(sh[c!]).toBeGreaterThan(0.4); expect(sh[c!]).toBeLessThan(0.6) // ideal 0.5
    expect(new Set(HashRing.getShards(r, 3)!.map((x) => x.id)).size).toBe(3)
    // Gap: ring answers "who" only; no ownership epoch / fencing / replication factor. Fencing must come from lease + cluster.
  })
})

describe("SPK-06 semver", () => {
  const m = (range: string, v: string, o?: { includePrerelease?: boolean }) => SemVerRange.matches(SemVerRange.parseUnsafe(range), SemVer.parseUnsafe(v), o)
  it("SPK-06-25: caret/tilde stay within one major/minor; 0.x caret is minor-locked; prerelease excluded unless opted in", () => {
    expect(["1.2.3", "1.9.0", "1.2.4"].every((v) => m("^1.2.3", v))).toBe(true)
    expect(m("^1.2.3", "2.0.0")).toBe(false); expect(m("^1.2.3", "1.2.2")).toBe(false)
    expect(m("~1.2.3", "1.2.9")).toBe(true); expect(m("~1.2.3", "1.3.0")).toBe(false)
    expect(m("^0.2.3", "0.2.9")).toBe(true); expect(m("^0.2.3", "0.3.0")).toBe(false)
    expect(m("^0.0.3", "0.0.4")).toBe(false)
    expect(m("^1.2.3", "1.3.0-alpha")).toBe(false) // prerelease of a newer minor excluded by default
    expect(m("^1.2.3", "1.3.0-alpha", { includePrerelease: true })).toBe(true)
    expect(m("^1.2.3-beta.2", "1.2.3-beta.3")).toBe(true) // prerelease allowed on the same core
    expect(m("^1.2.3-beta.2", "1.2.3-beta.1")).toBe(false)
    expect(m("^1.2.3", "1.2.3+build.5")).toBe(true) // build metadata ignored
    expect(String(SemVerRange.maxSatisfying(SemVerRange.parseUnsafe("^1.2.0"), ["1.2.0", "1.9.9", "2.0.0", "1.10.0-rc.1"]))).toContain("1.9.9")
    // Bridger: "within one major" = ^M.m.p. A plugin host contract range check is one call.
    expect(SemVer.isLessThan(SemVer.parseUnsafe("1.0.0-rc.1"), SemVer.parseUnsafe("1.0.0"))).toBe(true)
  })
})

describe("SPK-06 consent diffs", () => {
  it("SPK-06-26: TextDiff.lines + unified render a manifest/consent text diff; applyText and invert round trip", () => {
    const before = "read:orders\nwrite:orders\n", after = "read:orders\nread:invoices\nwrite:orders\nadmin:tenants\n"
    const edits = TextDiff.lines(before, after)
    const u = TextDiff.unified(edits, {})
    expect(u).toContain("+read:invoices"); expect(u).toContain("+admin:tenants")
    expect(TextDiff.applyText(before, edits)).toEqual({ success: after }) // returns a result object, not a string
    expect(TextDiff.applyText(after, TextDiff.invert(edits))).toEqual({ success: before })
  })

  it("SPK-06-27: JsonPatch yields add/replace/remove only (no move/copy/test); array moves are index replaces; apply throws on invalid patch", () => {
    const before = { perms: ["read"], name: "x", gone: 1 }, after = { perms: ["read", "write"], name: "y", added: true }
    const p = JsonPatch.get(before, after)
    expect(new Set(p.map((o) => o.op))).toEqual(new Set(["add", "remove", "replace"]))
    expect(JsonPatch.apply(p, before)).toEqual(after)
    const mv = JsonPatch.get([1, 2, 3], [3, 1, 2])
    expect(mv.every((o) => o.op === "replace")).toBe(true) // no move detection: noisy consent diff for reordered lists
    expect(() => JsonPatch.apply([{ op: "move", from: "/a", path: "/b" } as any], { a: 1 })).toThrow()
    // Gap: no per-path severity/consent classification (e.g. a new scope = escalation); Bridger maps ops -> consent items.
    const escalation = p.filter((o) => o.path.startsWith("/perms") && o.op === "add")
    expect(escalation).toHaveLength(1)
  })
})

describe("SPK-06 cron", () => {
  const nexts = (c: Cron.Cron, from: string, n: number) => { const out: string[] = []; let d = new Date(from); for (let i = 0; i < n; i++) { d = Cron.next(c, d); out.push(d.toISOString()) } return out }

  it("SPK-06-28: Cron.next is timezone aware; spring-forward gap runs once shifted; fall-back overlap runs once by default (earlier), 'both' runs twice; hourly default loses the repeated hour", () => {
    const daily = Cron.parseUnsafe("30 2 * * *", "America/New_York")
    const spring = nexts(daily, "2025-03-07T12:00:00Z", 4)
    expect(spring).toEqual(["2025-03-08T07:30:00.000Z", "2025-03-09T07:30:00.000Z" /* 03:30 EDT: gap day shifted, still runs once */, "2025-03-10T06:30:00.000Z", "2025-03-11T06:30:00.000Z"])
    const overlap = Cron.parseUnsafe("30 1 * * *", "America/New_York")
    expect(nexts(overlap, "2025-11-01T12:00:00Z", 3)).toEqual(["2025-11-02T05:30:00.000Z", "2025-11-03T06:30:00.000Z", "2025-11-04T06:30:00.000Z"])
    const both = Cron.parseUnsafe("30 1 * * *", "America/New_York", { onDstOverlap: "both" })
    expect(nexts(both, "2025-11-01T12:00:00Z", 3)).toEqual(["2025-11-02T05:30:00.000Z", "2025-11-02T06:30:00.000Z", "2025-11-03T06:30:00.000Z"])
    const hourly = Cron.parseUnsafe("0 * * * *", "America/New_York")
    const h = nexts(hourly, "2025-11-02T04:30:00Z", 3)
    expect(h).toEqual(["2025-11-02T05:00:00.000Z", "2025-11-02T07:00:00.000Z", "2025-11-02T08:00:00.000Z"]) // 06:00Z (second 01:00) skipped: 2h gap
  })

  // Bridger-owned: Cron only answers "next after t". Missed-run policy is not in Effect (ClusterCron/Schedule have none).
  type CatchUp = "all" | "latest" | "skip"
  const catchUp = (cron: Cron.Cron, lastRun: Date, now: Date, policy: CatchUp, max = 1000): Array<Date> => {
    const missed: Array<Date> = []
    for (let d = Cron.next(cron, lastRun); d <= now && missed.length < max; d = Cron.next(cron, d)) missed.push(d)
    return policy === "all" ? missed : policy === "latest" ? missed.slice(-1) : []
  }

  it("SPK-06-29: catchUp all|latest|skip is a ~5-line Bridger function on top of Cron.next (bounded, DST-correct)", () => {
    const c = Cron.parseUnsafe("0 9 * * *", "Europe/Berlin")
    const last = new Date("2025-03-28T08:00:00Z"), now = new Date("2025-04-01T12:00:00Z") // host down over a DST change (Mar 30)
    const all = catchUp(c, last, now, "all").map((d) => d.toISOString())
    expect(all).toEqual(["2025-03-29T08:00:00.000Z", "2025-03-30T07:00:00.000Z" /* 09:00 CEST */, "2025-03-31T07:00:00.000Z", "2025-04-01T07:00:00.000Z"])
    expect(catchUp(c, last, now, "latest").map((d) => d.toISOString())).toEqual(["2025-04-01T07:00:00.000Z"])
    expect(catchUp(c, last, now, "skip")).toEqual([])
    expect(catchUp(c, last, now, "all", 2)).toHaveLength(2) // cap guards against a year-long outage replay storm
    expect(catchUp(c, now, now, "all")).toEqual([]) // nothing missed
  })
})
