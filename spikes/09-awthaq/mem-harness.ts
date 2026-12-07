// @ts-nocheck -- awthaq's .d.ts resolve their own effect@4.1.2 types: type-level dual copy (see RESULT.md SPK-09-02)
// Memory-backed AuthHost composition for an arbitrary plugin tuple (same ports as awthaq's memory-server example).
import "./effect-copies.ts"
import * as Layer from "effect/Layer"
import * as Redacted from "effect/Redacted"
import * as HttpRouter from "effect/http/HttpRouter"
import * as HttpServer from "effect/http/HttpServer"
import * as NodeCrypto from "@effect/platform-node/NodeCrypto"
import { ClientAddress, Encryption, KeyProvider, Mailer, PasswordHasher, RateLimiter } from "../../../awthaq/packages/ports/lib/index.js"
import { AuthHost, Csrf } from "../../../awthaq/packages/server/lib/index.js"
import { NoBreach } from "./sql-harness.ts"

export const CSRF_SECRET = "spike-09-csrf-secret-spike-09-csrf-secret"
export const csrfConfig = Layer.succeed(Csrf.CsrfConfig, { secret: Redacted.make(CSRF_SECRET), allowedOrigins: [] } as any)
export const Ports = Layer.mergeAll(
  PasswordHasher.layerArgon2id, Mailer.layerConsole, RateLimiter.layerMemory, ClientAddress.layerDirect,
  Encryption.layer.pipe(Layer.provide(KeyProvider.layerEphemeral)), NoBreach,
).pipe(Layer.provideMerge(NodeCrypto.layer))

export const makeMemApp = (built: any, services: Layer.Layer<any, any, any> = Layer.empty, extra: Record<string, unknown> = {}) =>
  AuthHost.layer(built, { persistence: { records: "memory" }, csrf: csrfConfig, services, ...extra } as any).pipe(
    Layer.provide(Ports),
    Layer.provideMerge(HttpServer.layerServices),
    Layer.provideMerge(HttpRouter.layer),
  ) as Layer.Layer<any, any>
