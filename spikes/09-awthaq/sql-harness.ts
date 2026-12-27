// @ts-nocheck -- awthaq's .d.ts resolve their own effect@4.1.2 types: type-level dual copy (see RESULT.md SPK-09-02)
// Shared harness: Password + Organization over a real SqlClient (SQLite via awthaq's own sql-sqlite-node copy,
// PGlite via the spikes workspace's @effect/sql-pglite@4.2.1), served by AuthHost with migrations "apply".
import "./effect-copies.ts"
import * as Effect from "effect/Effect"
import * as Layer from "effect/Layer"
import * as HttpClient from "effect/http/HttpClient"
import * as HttpClientResponse from "effect/http/HttpClientResponse"
import * as HttpRouter from "effect/http/HttpRouter"
import * as HttpServer from "effect/http/HttpServer"
import * as Redacted from "effect/Redacted"
import * as NodeCrypto from "@effect/platform-node/NodeCrypto"
import * as PgliteClient from "@effect/sql-pglite/PgliteClient"
import * as SqliteClient from "../../../awthaq/node_modules/.pnpm/@effect+sql-sqlite-node@4.1.2_effect@4.1.2/node_modules/@effect/sql-sqlite-node/dist/SqliteClient.js"
import { Auth } from "../../../awthaq/packages/core/lib/index.js"
import { Password } from "../../../awthaq/packages/password/lib/index.js"
import { Organization } from "../../../awthaq/packages/organization/lib/index.js"
import { ClientAddress, Encryption, KeyProvider, Mailer, PasswordHasher, RateLimiter } from "../../../awthaq/packages/ports/lib/index.js"
import { AuthHost, Csrf } from "../../../awthaq/packages/server/lib/index.js"
import { RateLimiterStoreSql } from "../../../awthaq/packages/sql/lib/index.js"

export const PASSWORD = "Zx9-quartz-Lantern-7431-orbit"
export const NoBreach = Layer.succeed(
  HttpClient.HttpClient,
  HttpClient.make((req) => Effect.succeed(HttpClientResponse.fromWeb(req, new Response("", { status: 200 })))),
)
export const auth = Auth.make([Password.Password, Organization.Organization])

export const sqliteClient = () => SqliteClient.layer({ filename: ":memory:" })
export const pgliteClient = () => PgliteClient.layer({})

export const makeSqlApp = (client: Layer.Layer<any, any>, mailer: Layer.Layer<any> = Mailer.layerConsole) =>
  AuthHost.layer(auth, {
    persistence: { records: "sql", client, migrations: "apply" },
    csrf: Layer.succeed(Csrf.CsrfConfig, { secret: Redacted.make("spike-09-csrf-secret-spike-09-csrf-secret"), allowedOrigins: [] }),
  } as any).pipe(
    Layer.provide(Layer.mergeAll(
      PasswordHasher.layerArgon2id, mailer, RateLimiter.layerMemory, ClientAddress.layerDirect,
      Encryption.layer.pipe(Layer.provide(KeyProvider.layerEphemeral)), NoBreach,
    )),
    Layer.provideMerge(NodeCrypto.layer),
    Layer.provideMerge(HttpServer.layerServices),
    Layer.provideMerge(HttpRouter.layer),
  ) as Layer.Layer<any, any>
void RateLimiterStoreSql
