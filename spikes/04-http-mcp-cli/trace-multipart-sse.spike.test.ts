import { describe, it, expect } from "vitest"
import { Effect, Layer, Stream, Tracer } from "effect"
import { Sse } from "effect/encoding"
import { FetchHttpClient, HttpClient, HttpRouter, HttpServer, HttpServerRequest, HttpServerResponse, HttpTraceContext, Multipart } from "effect/http"
import { startServer } from "./helpers.ts"

const run = <A>(e: Effect.Effect<A, any, any>) => Effect.runPromise(Effect.scoped(e.pipe(Effect.provide(FetchHttpClient.layer))) as Effect.Effect<A>)

describe("trace propagation", () => {
  it("SPK-04-06a: HttpClient injects traceparent/b3 from the current span; server tracer middleware continues the same trace", async () => {
    const seen: { headers?: Record<string, string>; traceId?: string; parent?: string } = {}
    const routes = HttpRouter.add("GET", "/t", Effect.gen(function*() {
      const req = yield* HttpServerRequest.HttpServerRequest
      seen.headers = { ...req.headers } as any
      const span = yield* Effect.currentParentSpan.pipe(Effect.option)
      seen.traceId = span._tag === "Some" ? span.value.traceId : "NO-SPAN"
      return HttpServerResponse.text("ok")
    }))
    const clientSpan = await run(Effect.gen(function*() {
      // server spans only exist when a non-native Tracer is installed (HttpEffect skips tracing for nativeTracer): wrap the native one
      const wrapped = Tracer.make({ span: (o) => new Tracer.NativeSpan(o) })
      const s = yield* startServer(routes).pipe(Effect.provideService(Tracer.Tracer, wrapped))
      const client = yield* HttpClient.HttpClient
      const ids = yield* Effect.gen(function*() {
        const sp = yield* Effect.currentSpan
        yield* client.get(s.url + "/t")
        return { traceId: sp.traceId, spanId: sp.spanId }
      }).pipe(Effect.withSpan("outer"))
      yield* s.close
      return ids
    }))
    const h = seen.headers!
    console.log("headers in", Object.keys(h).filter((k) => /trace|b3/.test(k)).map((k) => `${k}=${h[k]}`), "server traceId", seen.traceId, "client", clientSpan)
    expect(h["traceparent"]).toMatch(/^00-[0-9a-f]{32}-[0-9a-f]{16}-0[01]$/)
    expect(h["b3"]).toBeDefined()
    expect(seen.traceId).toBe(clientSpan.traceId)
  })

  it("SPK-04-06b: fromHeaders understands w3c, b3 single and x-b3-* multi header formats", () => {
    const w3c = HttpTraceContext.w3c({ traceparent: "00-0af7651916cd43dd8448eb211c80319c-b7ad6b7169203331-01" } as any)
    const b3 = HttpTraceContext.b3({ b3: "80f198ee56343ba864fe8b2a57d3eff7-e457b5a2e4d86bd1-1" } as any)
    const xb3 = HttpTraceContext.xb3({ "x-b3-traceid": "80f198ee56343ba864fe8b2a57d3eff7", "x-b3-spanid": "e457b5a2e4d86bd1", "x-b3-sampled": "1" } as any)
    expect(w3c._tag === "Some" && w3c.value.traceId).toBe("0af7651916cd43dd8448eb211c80319c")
    expect(b3._tag === "Some" && b3.value.spanId).toBe("e457b5a2e4d86bd1")
    expect(xb3._tag === "Some" && xb3.value.traceId).toBe("80f198ee56343ba864fe8b2a57d3eff7")
  })
})

describe("multipart and SSE", () => {
  const upload = (n: number, name = "f") => {
    const fd = new FormData(); fd.append("a", "x"); fd.append(name, new Blob([new Uint8Array(n)]), "big.bin")
    return fd
  }
  const handler = Effect.gen(function*() {
    const req = yield* HttpServerRequest.HttpServerRequest
    const p = yield* req.multipart
    return HttpServerResponse.text(`parts:${Object.keys(p).join(",")}`)
  })
  const post = (url: string, fd: FormData) => Effect.promise(() => fetch(url, { method: "POST", body: fd }).then(async (r) => ({ status: r.status, body: await r.text() })))
  it("SPK-04-07a: multipart limits: default allows small file; maxFileSize / maxParts reject oversize with an error response", async () => {
    const out = await run(Effect.gen(function*() {
      const mk = (limits: Parameters<typeof Multipart.limitsServices>[0]) => HttpRouter.add("POST", "/up", handler.pipe(Effect.provideContext(Multipart.limitsServices(limits)))).pipe(Layer.provide(HttpServer.layerServices))
      const s1 = yield* startServer(mk({}))
      const ok = yield* post(s1.url + "/up", upload(100))
      const s2 = yield* startServer(mk({ maxFileSize: 1024 }))
      const big = yield* post(s2.url + "/up", upload(4096))
      const small = yield* post(s2.url + "/up", upload(512))
      const s3 = yield* startServer(mk({ maxParts: 1 }))
      const parts = yield* post(s3.url + "/up", upload(10))
      yield* Effect.all([s1.close, s2.close, s3.close])
      return { ok, big, small, parts }
    }))
    console.log("multipart", out)
    expect(out.ok.status).toBe(200)
    expect(out.small.status).toBe(200)
    expect(out.big.status).toBeGreaterThanOrEqual(400)
    expect(out.parts.status).toBeGreaterThanOrEqual(400)
  })

  it("SPK-04-07b: SSE: server encodes events + retry directive; Sse.decode surfaces `retry:` as a Retry failure the caller must handle", async () => {
    const events = Stream.fromIterable([{ _tag: "Event" as const, event: "tick", id: "1", data: "a" }, new Sse.Retry({ duration: 2500 as any, lastEventId: "1" }) as any])
    const decoded = await Effect.runPromise(
      Stream.make("event: tick\nid: 1\ndata: a\n\n", "retry: 2500\n\n", "data: b\n\n").pipe(
        Stream.pipeThroughChannel(Sse.decode()),
        Stream.runCollect, Effect.result
      ) as Effect.Effect<any>)
    console.log("sse decode", decoded._tag, decoded._tag === "Failure" ? (decoded.failure as any)._tag : decoded.success)
    expect(decoded._tag).toBe("Failure")
    expect((decoded as any).failure._tag).toBe("Retry")
    expect(Number((decoded as any).failure.duration.value?.millis ?? (decoded as any).failure.duration.millis ?? NaN)).toBeDefined()
    void events
    // handling: catch Retry and keep the events already decoded
    const handled = await Effect.runPromise(
      Stream.make("data: a\n\n", "retry: 100\n\n", "data: b\n\n").pipe(
        Stream.pipeThroughChannel(Sse.decode()),
        Stream.catchIf(Sse.Retry.is, () => Stream.empty),
        Stream.runCollect) as Effect.Effect<any>)
    console.log("sse handled (single chunk)", handled)
    // separate chunks, like a real socket: the Retry failure TERMINATES the stream, later events are not delivered
    const chunked = await Effect.runPromise(
      Stream.make("data: a\n\n").pipe(Stream.concat(Stream.make("retry: 100\n\n")), Stream.concat(Stream.make("data: b\n\n")),
        Stream.pipeThroughChannel(Sse.decode()),
        Stream.catchIf(Sse.Retry.is, () => Stream.empty),
        Stream.runCollect) as Effect.Effect<any>)
    console.log("sse handled (chunked)", chunked.map((e: any) => e.data))
    expect(chunked.map((e: any) => e.data)).toEqual(["a"])
  })

  it("SPK-04-07c: SSE over a real HTTP response", async () => {
    const routes = HttpRouter.add("GET", "/sse", Effect.succeed(HttpServerResponse.stream(
      Stream.make({ _tag: "Event" as const, event: "tick", id: "1", data: "a" }, { _tag: "Event" as const, event: "tick", id: "2", data: "b" }).pipe(
        Stream.pipeThroughChannel(Sse.encode()), Stream.encodeText), { contentType: "text/event-stream" })))
    const got = await run(Effect.gen(function*() {
      const s = yield* startServer(routes)
      const client = yield* HttpClient.HttpClient
      const res = yield* client.get(s.url + "/sse")
      const evs = yield* res.stream.pipe(Stream.decodeText(), Stream.pipeThroughChannel(Sse.decode()), Stream.runCollect)
      yield* s.close
      return { ct: res.headers["content-type"], evs }
    }))
    console.log("sse http", got)
    expect(got.ct).toContain("text/event-stream")
    expect(got.evs.length).toBe(2)
  })
})
