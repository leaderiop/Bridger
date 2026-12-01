// The federation plugin over core `reconcile` (federation 01, 02): project a verified manifest to a desired list, overlay the
// permitted local patches, remove kills, disable `requiresFresh` entries while stale, and apply it as one attributed reconcile.
import { Clock, Effect } from "effect"
import { Desired, type DesiredPlugin } from "./desired.js"
import type { AnyPlugin } from "./plugin.js"
import { applyFreshness, applyKills, freshness, type FreshnessInput, type KillEntry, type StaleReason } from "./federation.js"
import { makeSync, verifyManifest, type Envelope, type SyncOptions, type SyncOutcome } from "./sync.js"
import type { StateStore } from "./durable.js"
import type { Listed } from "./federation.js"
import type { ReconcileOptions, ReconcileReport } from "./host.js"

export interface ManifestPlugin { readonly id: string; readonly digest: string; readonly version?: string; readonly realm?: string; readonly config?: unknown; readonly disabled?: boolean; readonly requiresFresh?: boolean; readonly mandatoryInterceptions?: ReadonlyArray<string>; readonly allowChildren?: boolean }
export type OverridableField = { readonly id: string; readonly realm?: string; readonly fields: ReadonlyArray<"config" | "disabled"> }
export interface HostManifest {
  readonly format: "bridger.host-manifest/1"; readonly authority: string; readonly host: string; readonly revision: number
  readonly issuedAt: number; readonly validUntil?: number
  readonly plugins: ReadonlyArray<ManifestPlugin>; readonly kill?: ReadonlyArray<KillEntry & { readonly reason?: string }>; readonly overridable?: ReadonlyArray<OverridableField>
}
export interface LocalPatch { readonly id: string; readonly realm?: string; readonly config?: unknown; readonly disabled?: boolean | undefined; readonly plugin?: unknown; readonly actor: string }
export type ResolveFailure = { readonly reason: "revocation-stale" | string }
export type Resolver = (digest: string) => Effect.Effect<AnyPlugin, ResolveFailure>

/** BEH-FD-001: another `format` is refused; unknown fields are ignored. */
export const decodeManifest = (raw: unknown): HostManifest | { readonly _tag: "ManifestRejected"; readonly reason: "unknown-format" } =>
  (raw as { format?: string })?.format === "bridger.host-manifest/1" ? raw as HostManifest : { _tag: "ManifestRejected", reason: "unknown-format" }

export interface Projection {
  readonly desired: ReadonlyArray<DesiredPlugin>
  readonly dropped: ReadonlyArray<{ readonly id: string; readonly reason: string }>
  readonly pending: ReadonlyArray<{ readonly id: string; readonly reason: "revocation-stale" }>
  readonly patchReports: ReadonlyArray<{ readonly id: string; readonly reason: "not-overridable" | "not-in-manifest" }>
}
/**
 * BEH-FD-005, 006, 007, 012. An entry that does not resolve is dropped from the list; one already owned keeps its last resolved
 * definition (`lastResolved`) while pending for "revocation-stale". Patches only reach `overridable` fields of entries the manifest lists.
 */
export const projectManifest = (m: HostManifest, o: { readonly resolver: Resolver; readonly patches?: ReadonlyArray<LocalPatch>; readonly fresh: boolean; readonly pendingKills?: ReadonlyArray<KillEntry>; readonly lastResolved?: ReadonlyMap<string, AnyPlugin> }): Effect.Effect<Projection> => Effect.gen(function* () {
  const dropped: Array<{ id: string; reason: string }> = [], pending: Array<{ id: string; reason: "revocation-stale" }> = []
  const base: Array<DesiredPlugin & { requiresFresh?: boolean }> = []
  for (const p of m.plugins) {
    const r = yield* o.resolver(p.digest).pipe(Effect.map((plugin) => ({ plugin })), Effect.catch((e) => Effect.succeed({ fail: e })))
    const plugin = "plugin" in r ? r.plugin : (r.fail.reason === "revocation-stale" ? o.lastResolved?.get(p.id) : undefined)
    if (!plugin) { dropped.push({ id: p.id, reason: "fail" in r ? r.fail.reason : "unresolved" }); if ("fail" in r && r.fail.reason === "revocation-stale") pending.push({ id: p.id, reason: "revocation-stale" }); continue }
    if ("fail" in r) pending.push({ id: p.id, reason: "revocation-stale" })       // kept on its last definition while pending
    base.push({ id: p.id, plugin, ...(p.realm ? { realm: p.realm } : {}), ...(p.config !== undefined ? { config: p.config } : {}), ...(p.disabled ? { disabled: true } : {}),
      ...(p.mandatoryInterceptions ? { mandatoryInterceptions: p.mandatoryInterceptions } : {}), ...(p.allowChildren ? { allowChildren: true } : {}), ...(p.requiresFresh ? { requiresFresh: true } : {}) })
  }
  const patchReports: Array<{ id: string; reason: "not-overridable" | "not-in-manifest" }> = []
  const allowed: Array<Partial<DesiredPlugin> & { id: string }> = []
  for (const pt of o.patches ?? []) {
    const realm = pt.realm ?? "default"
    if (!m.plugins.some((p) => p.id === pt.id && (p.realm ?? "default") === realm) || pt.plugin !== undefined) { patchReports.push({ id: pt.id, reason: "not-in-manifest" }); continue }   // a patch never adds an entry
    const fields = m.overridable?.find((x) => x.id === pt.id && (x.realm ?? "default") === realm)?.fields ?? []
    const keep: Partial<DesiredPlugin> & { id: string } = { id: pt.id }
    for (const f of ["config", "disabled"] as const) {
      if (pt[f] === undefined) continue
      if (fields.includes(f)) (keep as Record<string, unknown>)[f] = pt[f]; else patchReports.push({ id: pt.id, reason: "not-overridable" })
    }
    if (Object.keys(keep).length > 1) allowed.push(keep)
  }
  const overlaid = Desired.overlay(base, allowed) as ReadonlyArray<DesiredPlugin & { requiresFresh?: boolean }>
  const withFlag = overlaid.map((d) => ({ ...d, requiresFresh: base.find((b) => b.id === d.id)?.requiresFresh }))
  const killed = applyKills(withFlag.map((d) => ({ ...d, digest: m.plugins.find((p) => p.id === d.id)?.digest })), [...(m.kill ?? []), ...(o.pendingKills ?? [])])   // last, and not overridable
  const final = applyFreshness(killed.desired, o.fresh).map(({ requiresFresh: _r, digest: _d, ...d }) => d as DesiredPlugin)
  return { desired: final, dropped, pending, patchReports }
})

export interface FederationOptions extends Omit<SyncOptions, "apply" | "authority" | "host"> {
  readonly authority: string; readonly host: string
  readonly reconcile: (desired: ReadonlyArray<DesiredPlugin>, opts: ReconcileOptions & { readonly reason?: string }) => Effect.Effect<ReconcileReport, unknown>
  readonly resolver: Resolver
  readonly patches?: (() => ReadonlyArray<LocalPatch>) | undefined
  readonly now: Effect.Effect<number>
  readonly freshness: { readonly maxOffline: number | "forever"; readonly skewTolerance: number }
  readonly firstActivation: number
  /** Durable state; absent: nothing survives a restart. */
  readonly state?: StateStore
  /** Plugins installed outside the federation scope, for `kill-unowned`. */
  readonly outside?: () => ReadonlyArray<Listed>
  /** Disable a plugin the federation owns (kills that act without a manifest, BEH-FD-048). */
  readonly disable?: (ref: { readonly id: string; readonly realm: string }, reason: string) => Effect.Effect<void, unknown>
  /** BEH-FD-042: a kill pending longer than this (ms, from `Clock`) is reported `kill-overdue` with its age; default none. */
  readonly killPendingMaxAge?: number
}
/** Ties the sync attempt, projection, kills and freshness to one attributed reconcile in the federation's scope. */
export const makeFederation = (o: FederationOptions) => Effect.gen(function* () {
  let last: HostManifest | undefined; let lastFresh = true
  const lastResolved = new Map<string, AnyPlugin>()
  const status: { pending: Projection["pending"]; dropped: Projection["dropped"]; patchReports: Projection["patchReports"]; stale: ReadonlyArray<StaleReason>; events: Array<{ _tag: string }> } = { pending: [], dropped: [], patchReports: [], stale: [], events: [] }
  let contact: number | undefined
  const input = (m: HostManifest, now: number): FreshnessInput => ({ now, issuedAt: m.issuedAt, ...(m.validUntil !== undefined ? { validUntil: m.validUntil } : {}), ...(contact !== undefined ? { lastContact: contact } : {}), firstActivation: o.firstActivation, ...o.freshness })
  const applyWith = (m: HostManifest, fresh: boolean, why: string, stored?: { envelope: Envelope; acceptedAt: number }) => Effect.gen(function* () {
    const patches = o.patches?.() ?? []
    const pendingKills = (yield* (o.state?.read ?? Effect.succeed({ pendingKills: [] }))).pendingKills
    const revokedKills = ((yield* readState()).revoked ?? []).map((digest) => ({ digest }))
    const proj = yield* projectManifest(m, { resolver: o.resolver, patches, fresh, pendingKills: [...pendingKills, ...revokedKills], lastResolved })
    const unowned = applyKills([], [...(m.kill ?? []), ...pendingKills], o.outside?.() ?? []).events
    for (const e of unowned) status.events.push(e)                                 // kill-unowned is published, nothing is done to the plugin
    for (const d of proj.desired) lastResolved.set(d.id, d.plugin)
    status.pending = proj.pending; status.dropped = proj.dropped; status.patchReports = proj.patchReports
    const actors = [...new Set(patches.map((p) => p.actor))].sort()
    yield* o.reconcile(proj.desired, { scope: `federation:${o.authority}`, prune: true, reason: `federation ${why} revision ${m.revision}${actors.length ? ` patches by ${actors.join(",")}` : ""}` })
    last = m; lastFresh = fresh
    if (o.state && stored) yield* o.state.update((s) => ({ ...s,
      lastApplied: { ...stored, revision: m.revision, requiresFresh: m.plugins.filter((p) => p.requiresFresh).map((p) => ({ id: p.id, realm: p.realm ?? "default" })), plugins: m.plugins.map((p) => ({ id: p.id, realm: p.realm ?? "default", digest: p.digest })) },
      pendingKills: s.pendingKills.filter((k) => k.revision > m.revision) }))      // a full apply clears the kills up to its revision
  })
  if (o.state) { const hs = (yield* o.state.read).highest; if (hs) o.store.seed({ authority: o.authority, host: o.host, revision: hs.revision, digest: hs.envelope.payload, acceptedAt: hs.acceptedAt }) }   // the persisted floor survives a restart
  const sync = yield* makeSync({ ...o,
    apply: (m, env, at) => Effect.gen(function* () {
      // the highest verified manifest is stored BEFORE it is applied: a crash re-applies it instead of bringing back a killed plugin
      if (o.state) yield* o.state.update((s) => ({ ...s, highest: { envelope: env, acceptedAt: at, revision: m.revision } }))
      const cur = yield* readState()
      if (cur.marker) {                                                            // a re-bootstrap is pending: a kill-only apply, its kills recorded as pending
        const kills = ((m as unknown as HostManifest).kill ?? []).map((k) => ({ ...k, revision: m.revision }))
        yield* o.state!.update((s) => ({ ...s, pendingKills: [...s.pendingKills, ...kills] }))
        yield* killsActWithout(yield* readState())
        return
      }
      yield* applyWith(m as unknown as HostManifest, true, "apply", { envelope: env, acceptedAt: at })
    }).pipe(Effect.orDie) })
  /** On a fresh/stale transition, re-apply the same revision with the new freshness; staleness removes and reconfigures nothing. */
  const checkFreshness = Effect.gen(function* () {
    if (!last) return "no-manifest" as const
    contact = sync.lastContact()
    const f = freshness(input(last, yield* o.now)); status.stale = f.reasons
    if (f.reasons.includes("offline-capped") && !status.events.some((e) => e._tag === "offline-capped")) status.events.push({ _tag: "offline-capped" })
    if (f.reasons.includes("clock-skew")) status.events.push({ _tag: "clock-skew" })
    if (f.fresh !== lastFresh && o.state) {
      // BEH-FD-042: every re-apply verifies the last applied manifest again; a refusal reconciles nothing, keeps the stored manifest and lets the kills act.
      const st = yield* readState()
      if (st.lastApplied) {
        const v = yield* Effect.exit(verifyManifest(o.policy, st.lastApplied.envelope, { acceptedAt: st.lastApplied.acceptedAt }))
        if (v._tag === "Failure") { status.events.push({ _tag: "store-invalid" }); lastFresh = f.fresh; yield* killsActWithout(st, !f.fresh); return f.fresh ? "fresh" as const : "stale" as const }
      }
    }
    if (f.fresh !== lastFresh) { yield* applyWith(last, f.fresh, f.fresh ? "freshness restored" : "freshness lost").pipe(Effect.orDie); return f.fresh ? "fresh" as const : "stale" as const }
    return "unchanged" as const
  })
  const pendingSince = new Map<string, number>()          // (realm/id) -> first time a kill of it was refused
  /** Disable what a pending kill matches without any manifest (BEH-FD-048): by id and realm, or by the digest the stored manifest lists. */
  const killsActWithout = (s: import("./durable.js").DurableState, stale = false) => Effect.gen(function* () {
    if (!o.disable) return
    const digests = new Map<string, { id: string; realm: string }[]>()
    for (const p of s.lastApplied?.plugins ?? []) digests.set(p.digest, [...(digests.get(p.digest) ?? []), { id: p.id, realm: p.realm }])   // stored with the manifest: no parsing of bytes
    // BEH-FD-042: a stale host that cannot re-verify its last applied manifest still disables what that manifest marked `requiresFresh`.
    const freshEntries = stale ? (s.lastApplied?.requiresFresh ?? []).map((r) => ({ digest: undefined, id: r.id, realm: r.realm, why: "freshness lost" })) : []
    for (const k of [...freshEntries, ...s.pendingKills.map((k) => ({ ...k, why: `pending kill of revision ${k.revision}` })), ...(s.revoked ?? []).map((digest) => ({ digest, id: undefined, realm: undefined, why: "revoked digest" }))]) {
      const targets = [...(k.id ? [{ id: k.id, realm: k.realm ?? "default" }] : []), ...(k.digest ? digests.get(k.digest) ?? [] : [])]
      for (const t of targets) {
        const key = `${t.realm}/${t.id}`
        yield* o.disable(t, k.why).pipe(
          Effect.tap(() => Effect.sync(() => { pendingSince.delete(key) })),
          Effect.catch(() => Effect.gen(function* () {
            const now = yield* Clock.currentTimeMillis
            const since = pendingSince.get(key) ?? now; pendingSince.set(key, since)
            status.events.push({ _tag: "kill-pending" })
            if (o.killPendingMaxAge !== undefined && now - since > o.killPendingMaxAge) status.events.push({ _tag: "kill-overdue", id: t.id, realm: t.realm, ageMs: now - since } as { _tag: string })
          })))
      }
    }
  })
  const readState = () => (o.state?.read ?? Effect.succeed({ pendingKills: [] } as import("./durable.js").DurableState))
  /**
   * BEH-FD-010, 048: re-verify the last applied manifest from its stored bytes with `reverify { acceptedAt }`, then apply it. A refusal
   * reports `store-invalid`, reconciles nothing, keeps the stored manifest, and lets the pending kills act by disabling.
   */
  const boot = Effect.gen(function* () {
    const s = yield* readState()
    if (s.firstActivation === undefined && o.state) yield* o.state.update((x) => ({ ...x, firstActivation: o.firstActivation }))   // stored once, before the boot apply
    const target = !s.marker && s.highest && (!s.lastApplied || s.highest.revision > s.lastApplied.revision) ? s.highest : s.lastApplied   // stored before applied: a crash re-applies it
    if (!target) return "no-state" as const
    const v = yield* Effect.exit(verifyManifest(o.policy, target.envelope, { acceptedAt: target.acceptedAt }))
    if (v._tag === "Failure") { status.events.push({ _tag: "store-invalid" }); yield* killsActWithout(s); return "store-invalid" as const }
    const m = v.value as unknown as HostManifest
    contact = undefined
    const f = freshness(input(m, yield* o.now))
    yield* applyWith(m, f.fresh, s.marker ? "boot (re-bootstrap pending)" : "boot", { envelope: target.envelope, acceptedAt: target.acceptedAt }).pipe(Effect.orDie)     // pending kills are removed from the list (projectManifest)
    return (s.marker ? "marker-pending" : "applied") as "marker-pending" | "applied"
  })
  /**
   * A released revocation list (BEH-FD-042): applied at once, in any state, before any manifest. Its digests are recorded, killed at every
   * later apply, and disabled now by what the last applied manifest lists; the list is accepted into the relay by the caller.
   */
  const revoke = (digests: ReadonlyArray<string>) => Effect.gen(function* () {
    if (!o.state) return
    yield* o.state.update((s) => ({ ...s, revoked: [...new Set([...(s.revoked ?? []), ...digests])] }))
    const s = yield* readState()
    if (last && !s.marker) yield* applyWith(last, lastFresh, "revocation").pipe(Effect.orDie)     // reconcile removes what the revoked digests match
    else yield* killsActWithout(s)                                                               // without a usable manifest the kills still act by disabling
  })
  /** The running loop: sync, check freshness, wait the (jittered, backed-off) interval; ends with its fiber. */
  const loop = Effect.forever(Effect.gen(function* () { yield* sync.sync; yield* checkFreshness; yield* Effect.sleep(yield* sync.nextInterval) }))
  return { boot, loop, revoke, sync: sync.sync as Effect.Effect<SyncOutcome>, nextInterval: sync.nextInterval, checkFreshness, status, applied: () => last }
})
