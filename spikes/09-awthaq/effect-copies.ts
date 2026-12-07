// @ts-nocheck -- awthaq's .d.ts resolve their own effect@4.1.2 types: type-level dual copy (see RESULT.md SPK-09-02)
// Diagnostics for the dual-copy hazard. awthaq (and its published @qadi/* deps) resolve effect@4.1.2
// from ../../awthaq/node_modules/.pnpm; the spikes workspace has 4.1.4. Vitest's resolve.dedupe collapses
// inlined awthaq code onto ours, but externalized node_modules (qadi, @effect/platform-node 4.1.2) load
// through Node and keep their own copy. This hook records every effect package root Node actually loads.
// Default: rewrite the awthaq copy onto ours (mitigation). SPIKE_DEDUPE=0 disables it and shows the break (SPK-09-01 returns 500).
import { registerHooks } from "node:module"
const OURS = new URL("../node_modules/effect/", import.meta.url).href
const THEIRS = /^file:\/\/\/.*\/\.pnpm\/effect@[^/]+\/node_modules\/effect\//
export const roots = new Set<string>()
registerHooks({
  resolve(spec, ctx, next) {
    let r = next(spec, ctx)
    if (process.env.SPIKE_DEDUPE !== "0" && THEIRS.test(r.url)) r = { ...r, url: r.url.replace(THEIRS, OURS) }
    const m = /^(file:\/\/\/.*\/node_modules\/effect)\/dist\//.exec(r.url)
    if (m) roots.add(m[1]!.replace(/^.*Perso\//, ""))
    return r
  },
})
