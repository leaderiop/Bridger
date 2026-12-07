import { describe, it, expect } from "vitest"
import { Graph, Option } from "effect"

type Mod = { id: string; deps: string[] }
// Edge dep -> dependent, so topo order = load order (dependencies first).
const build = (mods: Mod[]) => {
  const idx = new Map<string, number>()
  const g = Graph.directed<string, string>((m) => {
    for (const x of mods) idx.set(x.id, Graph.addNode(m, x.id))
    for (const x of mods) for (const d of x.deps) {
      if (!idx.has(d)) throw new Error(`missing dependency ${d} for ${x.id}`)
      Graph.addEdge(m, idx.get(d)!, idx.get(x.id)!, "requires")
    }
  })
  return { g, idx }
}
const order = (g: Graph.Graph<string, string>) => Array.from(Graph.values(Graph.topo(g)))

const mods: Mod[] = [
  { id: "bridger.core", deps: [] },
  { id: "kit", deps: ["bridger.core"] },
  { id: "erp.records", deps: ["kit"] },
  { id: "erp.inventory", deps: ["erp.records"] },
  { id: "gxp", deps: ["erp.records", "audit-chain"] },
  { id: "audit-chain", deps: ["bridger.core"] }
]

describe("SPK-03-09 Graph for module dependency order", () => {
  it("SPK-03-09a: topo gives a valid load order (every dep before its dependent)", () => {
    const { g } = build(mods)
    const o = order(g)
    expect(o).toHaveLength(mods.length)
    for (const m of mods) for (const d of m.deps) expect(o.indexOf(d)).toBeLessThan(o.indexOf(m.id))
  })

  it("SPK-03-09b: topo order is deterministic (insertion-index tie-break) so installs are reproducible", () => {
    const a = order(build(mods).g), b = order(build([...mods]).g)
    expect(a).toEqual(b)
    console.log("[09b] order:", a.join(" > "))
  })

  it("SPK-03-09c: cycle: isAcyclic false, topo THROWS GraphError, findCycle returns the offending path for diagnostics", () => {
    const cyc: Mod[] = [{ id: "a", deps: ["c"] }, { id: "b", deps: ["a"] }, { id: "c", deps: ["b"] }, { id: "ok", deps: [] }]
    const { g } = build(cyc)
    expect(Graph.isAcyclic(g)).toBe(false)
    expect(() => Graph.topo(g)).toThrow(/cyclic/)
    const cycle = Graph.findCycle(g)
    expect(Option.isSome(cycle)).toBe(true)
    const names = (cycle as any).value.path.map((i: number) => Graph.getNode(g, i).pipe(Option.getOrThrow))
    console.log("[09c] cycle path:", names.join(" -> "))
    expect(names[0]).toBe(names[names.length - 1])
    expect(new Set(names)).toEqual(new Set(["a", "b", "c"]))
  })

  it("SPK-03-09d: self dependency is a one-edge cycle", () => {
    const { g } = build([{ id: "x", deps: ["x"] }])
    expect(Graph.isAcyclic(g)).toBe(false)
    expect(Option.isSome(Graph.findCycle(g))).toBe(true)
  })

  it("SPK-03-09e: toMermaid renders flowchart with escaped labels", () => {
    const { g } = build(mods)
    const m = Graph.toMermaid(g)
    expect(m.startsWith("flowchart TD")).toBe(true)
    expect(m).toContain('["erp.records"]')
    expect(m).toContain('-->|"requires"|')
    const bad = Graph.directed<string, string>((mm) => { Graph.addNode(mm, 'a"<b>') })
    expect(Graph.toMermaid(bad)).not.toContain('a"<b>')
  })

  it("SPK-03-09f: reverse topo (shutdown order) via Graph.mutate(g, Graph.reverse) (reverse only works on a mutable graph); dependents (transitive) of a module via dfs on the dependent edges", () => {
    const { g, idx } = build(mods)
    const down = Array.from(Graph.values(Graph.topo(Graph.mutate(g, (m) => { Graph.reverse(m) }))))
    expect(down.indexOf("gxp")).toBeLessThan(down.indexOf("erp.records"))
    const impacted = Array.from(Graph.values(Graph.dfs(g, { start: [idx.get("erp.records")!] })))
    expect(new Set(impacted)).toEqual(new Set(["erp.records", "erp.inventory", "gxp"]))
  })

  it("SPK-03-09g: no built-in version-range resolution or diamond-conflict detection: Graph is topology only (SemVerRange lives elsewhere)", () => {
    expect(Object.keys(Graph).some((k) => /semver|version|resolve/i.test(k))).toBe(false)
  })

  it("SPK-03-09h: unknown dependency is NOT detected by Graph (addEdge on a missing node throws); registry must validate first", () => {
    expect(() => build([{ id: "a", deps: ["ghost"] }])).toThrow(/missing dependency/)
    expect(() => Graph.directed<string, string>((m) => { const a = Graph.addNode(m, "a"); { Graph.addEdge(m, a, 99, "x") } })).toThrow()
  })
})
