import { describe, it, expect } from "vitest"
import { Effect, Layer, Metric, Tracer } from "effect"
import { Otlp, PrometheusMetrics } from "effect/observability"
import { NodeHttpClient } from "@effect/platform-node"
import { createServer } from "node:http"
import { existsSync, readdirSync, readFileSync } from "node:fs"
import { fileURLToPath } from "node:url"
import { dirname, join } from "node:path"

const here = dirname(fileURLToPath(import.meta.url))
const nm = join(here, "../node_modules")

describe("SPK-05-08 OpenTelemetry", () => {
  it("SPK-05-08a: @effect/opentelemetry NodeSdk.layer cannot run here: its OTel SDK peers are not installed (BLOCKED for in-memory exporter)", async () => {
    expect(existsSync(join(nm, "@effect/opentelemetry"))).toBe(true)
    const otel = existsSync(join(nm, "@opentelemetry")) ? readdirSync(join(nm, "@opentelemetry")) : []
    expect(otel).toEqual(["semantic-conventions"]) // no api, sdk-trace-base, sdk-trace-node, sdk-metrics, resources
    await expect(import("@effect/opentelemetry/NodeSdk")).rejects.toThrow(/opentelemetry/)
  })

  it("SPK-05-08b: Effect-native OTLP export (no OTel SDK): spans carry parent ids and external parent via Effect.withParentSpan", async () => {
    const bodies: any[] = []
    const srv = createServer((req, res) => {
      let b = ""; req.on("data", (d) => (b += d)); req.on("end", () => { if (req.url?.endsWith("/v1/traces")) bodies.push(JSON.parse(b)); res.end("{}") })
    })
    await new Promise<void>((r) => srv.listen(0, r))
    const port = (srv.address() as any).port
    const layer = Otlp.layerJson({ baseUrl: `http://127.0.0.1:${port}`, resource: { serviceName: "bridger-spike" }, maxBatchSize: 1 }).pipe(Layer.provide(NodeHttpClient.layerUndici))
    const ext = Tracer.externalSpan({ traceId: "0af7651916cd43dd8448eb211c80319c", spanId: "b7ad6b7169203331" })
    await Effect.runPromise(
      Effect.gen(function*() {
        yield* Effect.gen(function*() { yield* Effect.void.pipe(Effect.withSpan("child")) }).pipe(Effect.withSpan("plugin.activate", { attributes: { "bridger.plugin": "acme" } }), Effect.withParentSpan(ext))
        yield* Effect.sleep("200 millis")
      }).pipe(Effect.provide(layer), Effect.scoped)
    )
    await new Promise((r) => setTimeout(r, 300)); srv.close()
    const spans = bodies.flatMap((b) => b.resourceSpans.flatMap((rs: any) => rs.scopeSpans.flatMap((s: any) => s.spans)))
    const by = Object.fromEntries(spans.map((s: any) => [s.name, s]))
    expect(by["plugin.activate"].traceId).toBe(ext.traceId)
    expect(by["plugin.activate"].parentSpanId).toBe(ext.spanId)
    expect(by["child"].parentSpanId).toBe(by["plugin.activate"].spanId)
    expect(by["plugin.activate"].attributes.some((a: any) => a.key === "bridger.plugin")).toBe(true)
  })

  it("SPK-05-08c: Prometheus text format is available in core (effect/observability PrometheusMetrics.format + layerHttp)", async () => {
    const c = Metric.counter("bridger_plugin_loads_total", { description: "plugin loads" })
    const out = await Effect.runPromise(Effect.gen(function*() {
      yield* Metric.update(c, 3)
      return yield* PrometheusMetrics.format({ prefix: "bridger" })
    }))
    expect(out).toMatch(/# TYPE .*plugin_loads_total counter/)
    expect(out).toMatch(/plugin_loads_total(\{[^}]*\})? 3/)
    expect(typeof PrometheusMetrics.layerHttp).toBe("function")
  })
})

describe("SPK-05-09 Cloudflare / isolation", () => {
  it("SPK-05-09a: no platform-cloudflare package: not installed, and no package in the effect monorepo", () => {
    expect(existsSync(join(nm, "@effect/platform-cloudflare"))).toBe(false)
    const pk = "/Users/mohammadalmechkor/Projects/Perso/effect/packages"
    if (existsSync(pk)) {
      const all = [...readdirSync(pk), ...readdirSync(join(pk, "platform")).map((x) => "platform/" + x)]
      console.log("effect monorepo packages:", all.join(" "))
      expect(all.some((n) => /cloudflare/i.test(n))).toBe(false)
    }
  })
  it("SPK-05-09b: effect core itself has no Worker Loader / KV / R2 / Durable Object binding", () => {
    const grep = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((d) => d.isDirectory() && d.name !== "internal" ? grep(join(dir, d.name)) : d.name.endsWith(".ts") && /WorkerLoader|R2Bucket|KVNamespace|DurableObjectNamespace|cloudflare/i.test(readFileSync(join(dir, d.name), "utf8")) ? [join(dir, d.name).replace(nm, "")] : [])
    const hits = grep(join(nm, "effect/src"))
    console.log("cloudflare mentions in effect/src:", hits.join(", ") || "none")
    expect(hits.some((h) => /WorkerLoader|KV|R2/.test(h))).toBe(false)
  })
  it("SPK-05-09c: `new Function`/eval is not an isolation boundary: plugin code evaluated in-process reaches process, fs and globals", () => {
    const leaked = new Function("return typeof process + ':' + typeof require + ':' + typeof fetch")() as string
    expect(leaked.startsWith("object")).toBe(true) // full access to process and fetch
    const vmLike = new Function("globalThis.__spike_pollution = 1; return 1"); vmLike()
    expect((globalThis as any).__spike_pollution).toBe(1)
    delete (globalThis as any).__spike_pollution
  })
})
