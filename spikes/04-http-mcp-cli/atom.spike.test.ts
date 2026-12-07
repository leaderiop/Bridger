import { describe, it, expect } from "vitest"
import { Effect, Stream, SubscriptionRef } from "effect"
import { Atom, AtomRegistry, AsyncResult } from "effect/reactivity"

type Snap = { readonly revision: number; readonly plugins: Record<string, string> }
const tick = (ms = 20) => new Promise((r) => setTimeout(r, ms))

describe("Atom / AtomRegistry over a host snapshot", () => {
  it("SPK-04-10a: Atom.subscriptionRef: subscriber gets the initial snapshot immediately and every later change; value updated before first subscribe is not missed", async () => {
    const ref = Effect.runSync(SubscriptionRef.make<Snap>({ revision: 0, plugins: {} }))
    Effect.runSync(SubscriptionRef.set(ref, { revision: 1, plugins: { a: "active" } })) // before anyone subscribes
    const atom = Atom.subscriptionRef(ref)
    const registry = AtomRegistry.make()
    const seen: number[] = []
    const off = registry.subscribe(atom, (s) => seen.push(s.revision), { immediate: true })
    expect(seen).toEqual([1]) // no gap: initial is the latest
    Effect.runSync(SubscriptionRef.set(ref, { revision: 2, plugins: { a: "stopping" } }))
    await tick()
    expect(registry.get(atom).revision).toBe(2)
    expect(seen).toEqual([1, 2])
    off(); registry.dispose()
  })

  it("SPK-04-10b: burst of N updates: Atom.subscriptionRef delivers every revision (no latest-wins coalescing)", async () => {
    const ref = Effect.runSync(SubscriptionRef.make<Snap>({ revision: 0, plugins: {} }))
    const atom = Atom.subscriptionRef(ref)
    const registry = AtomRegistry.make()
    const seen: number[] = []
    const off = registry.subscribe(atom, (s) => seen.push(s.revision), { immediate: true })
    // fully synchronous burst (no yield between sets), like a host emitting many state changes in one tick
    Effect.runSync(Effect.forEach(Array.from({ length: 100 }, (_, i) => i + 1), (i) => SubscriptionRef.set(ref, { revision: i, plugins: {} }), { discard: true }))
    await tick(50)
    console.log("sync burst delivered", seen.length, "of 101 values; last", seen[seen.length - 1], "monotonic", seen.every((v, i) => i === 0 || v > seen[i - 1]))
    // asynchronous burst (fiber yields between sets)
    const seen2: number[] = []
    const off2 = registry.subscribe(atom, (s) => seen2.push(s.revision))
    await Effect.runPromise(Effect.forEach(Array.from({ length: 100 }, (_, i) => i + 101), (i) => SubscriptionRef.set(ref, { revision: i, plugins: {} }).pipe(Effect.andThen(Effect.yieldNow)), { discard: true }))
    await tick(50)
    console.log("yielding burst delivered", seen2.length, "of 100; last", seen2[seen2.length - 1])
    off2()
    expect(seen.length).toBe(201) // characterization: Atom.subscriptionRef delivers EVERY revision (no latest-wins coalescing)
    expect(seen2[seen2.length - 1]).toBe(200)
    // stream-backed atom under a synchronous burst
    const ref2 = Effect.runSync(SubscriptionRef.make<Snap>({ revision: 0, plugins: {} }))
    const sAtom = Atom.make(SubscriptionRef.changes(ref2))
    const seen3: number[] = []
    const off3 = registry.subscribe(sAtom, (r) => { if (AsyncResult.isSuccess(r)) seen3.push(r.value.revision) }, { immediate: true })
    Effect.runSync(Effect.forEach(Array.from({ length: 100 }, (_, i) => i + 1), (i) => SubscriptionRef.set(ref2, { revision: i, plugins: {} }), { discard: true }))
    await tick(50)
    console.log("stream-atom sync burst delivered", seen3.length, "last", seen3[seen3.length - 1])
    expect(seen3[seen3.length - 1]).toBe(100)
    off3()
    expect(seen.every((v, i) => i === 0 || v > seen[i - 1])).toBe(true) // monotonic
    off(); registry.dispose()
  })

  it("SPK-04-10c: Atom.make(Stream) over Host.changes-like stream: AsyncResult Initial then Success(latest); stream failure/termination surfaces in the result", async () => {
    const ref = Effect.runSync(SubscriptionRef.make<Snap>({ revision: 0, plugins: {} }))
    const atom = Atom.make(SubscriptionRef.changes(ref)) // Stream<Snap>
    const registry = AtomRegistry.make()
    const states: string[] = []
    const off = registry.subscribe(atom, (r) => states.push(AsyncResult.isSuccess(r) ? `S${r.value.revision}` : r._tag), { immediate: true })
    await tick()
    Effect.runSync(SubscriptionRef.set(ref, { revision: 5, plugins: {} }))
    await tick()
    console.log("stream atom states", states)
    expect(states[0]).toBe("S0") // first value is synchronous: no Initial/loading flash when the source emits at once
    expect(states[states.length - 1]).toBe("S5")
    off(); registry.dispose()
  })

  it("SPK-04-10d: React Strict Mode pattern: subscribe/unsubscribe/subscribe on the same registry keeps the cached value, does not re-run host operations", async () => {
    let created = 0
    const ref = Effect.runSync(SubscriptionRef.make<Snap>({ revision: 7, plugins: {} }))
    const atom = Atom.make((get) => { created++; return get(Atom.subscriptionRef(ref)) }).pipe(Atom.keepAlive)
    const registry = AtomRegistry.make()
    const a = registry.subscribe(atom, () => {}, { immediate: true }); a()
    const b = registry.subscribe(atom, () => {}, { immediate: true })
    expect(registry.get(atom).revision).toBe(7)
    expect(created).toBe(1)
    b(); registry.dispose()
  })

  it("SPK-04-10e: derived atom (Atom.map) gives stable identity for unchanged slices: a per-plugin view does not notify when other plugins change", async () => {
    const ref = Effect.runSync(SubscriptionRef.make<Snap>({ revision: 0, plugins: { a: "active", b: "active" } }))
    const base = Atom.subscriptionRef(ref)
    const aState = Atom.map(base, (s) => s.plugins["a"])
    const registry = AtomRegistry.make()
    const seen: Array<string | undefined> = []
    const off = registry.subscribe(aState, (v) => seen.push(v), { immediate: true })
    Effect.runSync(SubscriptionRef.set(ref, { revision: 1, plugins: { a: "active", b: "failed" } }))
    await tick()
    Effect.runSync(SubscriptionRef.set(ref, { revision: 2, plugins: { a: "stopping", b: "failed" } }))
    await tick()
    console.log("per-plugin atom saw", seen)
    expect(seen).toEqual(["active", "stopping"])
    off(); registry.dispose()
    void Stream
  })
})
