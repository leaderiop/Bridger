// Outbound requests for a guest that has no network (remote BEH-RM-075; ADR-RM-012): the host sends them, to listed origins only, and adds the credentials.
import { Context, Effect, Redacted, Schema } from "effect"
import type { CallbackContext } from "./callback.js"
import { Contract } from "./contract.js"
import { OutboundRefused, OutboundUnknown } from "./errors.js"

const Request = Schema.Struct({ method: Schema.String, url: Schema.String, headers: Schema.optionalKey(Schema.Record(Schema.String, Schema.String)), body: Schema.optionalKey(Schema.String) })
const Response = Schema.Struct({ status: Schema.Number, headers: Schema.Record(Schema.String, Schema.String), body: Schema.String })
export type OutboundRequest = typeof Request.Type
export type OutboundResponse = typeof Response.Type
export class OutboundKey extends Context.Service<OutboundKey, { readonly request: (r: OutboundRequest) => Effect.Effect<OutboundResponse, OutboundRefused | OutboundUnknown> }>()("@bridger/remote/Outbound@1") {}
export const Outbound = Contract.make(OutboundKey, { version: "1.0.0", methods: { request: Contract.method({ payload: Request, success: Response, error: Schema.Union([OutboundRefused, OutboundUnknown]) }) } })

export interface OutboundRule {
  /** Scheme, host and port, compared whole: "https://api.example.com". */
  readonly origin: string
  readonly methods: ReadonlyArray<string>
  /** A path, or a prefix ending in "/". */
  readonly paths: ReadonlyArray<string>
  /** Request headers the guest may set, besides `accept` and `content-type`. */
  readonly headers?: ReadonlyArray<string>
  /** Set by the host on every request of this rule; the guest never receives them and cannot override them. */
  readonly credentials?: Readonly<Record<string, Redacted.Redacted<string>>>
}
export interface OutboundOptions { readonly rules: ReadonlyArray<OutboundRule>; readonly timeout: number; readonly maxRequestBytes?: number; readonly maxResponseBytes?: number; readonly fetch?: typeof globalThis.fetch }

const RETURNED = ["content-type", "retry-after"]
const refused = (reason: OutboundRefused["reason"]) => new OutboundRefused({ reason })

export const makeOutbound = (o: OutboundOptions): Context.Service.Shape<typeof OutboundKey> => ({
  request: (r) => Effect.gen(function* () {
    const url = URL.canParse(r.url) ? new URL(r.url) : undefined
    const rule = url && o.rules.find((x) => x.origin === url.origin)
    if (!url || !rule || url.username !== "" || url.password !== "") return yield* Effect.fail(refused("origin"))
    // An encoded separator could name another path to the server than the one checked here.
    if (/%2f|%5c/i.test(url.pathname) || !rule.paths.some((p) => p.endsWith("/") ? url.pathname.startsWith(p) : url.pathname === p)) return yield* Effect.fail(refused("path"))
    if (!rule.methods.includes(r.method)) return yield* Effect.fail(refused("method"))
    const own = new Set(Object.keys(rule.credentials ?? {}).map((h) => h.toLowerCase()))
    const may = new Set(["accept", "content-type", ...(rule.headers ?? []).map((h) => h.toLowerCase())])
    const headers = yield* Effect.try({ try: () => new Headers(r.headers ?? {}), catch: () => refused("header") })
    for (const h of headers.keys()) if (own.has(h) || !may.has(h)) return yield* Effect.fail(refused("header"))
    if (r.body !== undefined && Buffer.byteLength(r.body) > (o.maxRequestBytes ?? 1 << 20)) return yield* Effect.fail(refused("size"))
    for (const [k, v] of Object.entries(rule.credentials ?? {})) headers.set(k, Redacted.value(v))
    const max = o.maxResponseBytes ?? 1 << 20
    // From here the request may have been received: whatever goes wrong, the outcome is unknown and nothing is sent again.
    return yield* Effect.tryPromise({
      try: async (signal) => {
        const res = await (o.fetch ?? globalThis.fetch)(url, { method: r.method, headers, signal, redirect: "manual", ...(r.body !== undefined ? { body: r.body } : {}) })
        const parts: Array<Uint8Array> = []; let size = 0
        if (res.body) for await (const part of res.body as unknown as AsyncIterable<Uint8Array>) { size += part.length; if (size > max) throw new Error("size"); parts.push(part) }
        return { status: res.status, headers: Object.fromEntries(RETURNED.flatMap((h) => { const v = res.headers.get(h); return v === null ? [] : [[h, v]] })), body: Buffer.concat(parts).toString("utf8") }
      },
      catch: () => new OutboundUnknown()
    }).pipe(Effect.timeoutOrElse({ duration: o.timeout, orElse: () => Effect.fail(new OutboundUnknown()) }))
  })
})

/** Grants a guest's link the broker and nothing else (06, BEH-RM-043). */
export const outboundCallbacks = (service: Context.Service.Shape<typeof OutboundKey>): Pick<CallbackContext, "grants" | "decode" | "run" | "offeredLabels"> => ({
  offeredLabels: [], grants: [{ contract: Outbound.descriptor.serviceId, methods: Outbound.descriptor.methods }],
  decode: (_c, _m, payload) => Schema.decodeUnknownEffect(Request)(payload),
  run: (_claims, _c, _m, payload) => service.request(payload as OutboundRequest)
})
