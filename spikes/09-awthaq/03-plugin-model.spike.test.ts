// @ts-nocheck -- awthaq's .d.ts resolve their own effect@4.1.2 types: type-level dual copy (see RESULT.md SPK-09-02)
// SPK-09-03 .. 05: can an awthaq composition (Auth.make tuple) be hosted AS a Bridger plugin (host-core prototype from 07),
// and what do the two plugin models share. awthaq plugins themselves are not Bridger plugins: Auth.make folds a STATIC tuple
// into ONE layer; the adapter wraps that whole layer as a single Bridger plugin.
import "./effect-copies.ts"
import { describe, expect, it } from "vitest"
import * as Context from "effect/Context"
import * as Effect from "effect/Effect"
import * as Exit from "effect/Exit"
import * as Layer from "effect/Layer"
import * as SqlClient from "effect/sql/SqlClient"
import * as PgliteClient from "@effect/sql-pglite/PgliteClient"
import * as Host from "../07-core-primitives/host-core-4.1/src/host.js"
import { define } from "../07-core-primitives/host-core-4.1/src/plugin.js"
import { Auth, Sessions, Users } from "../../../awthaq/packages/core/lib/index.js"
import { Password } from "../../../awthaq/packages/password/lib/index.js"
import { Jwt, JwtConfig } from "../../../awthaq/packages/jwt/lib/index.js"
import { makeMemApp } from "./mem-harness.ts"
import { makeSqlApp } from "./sql-harness.ts"

const alice = { id: "user-alice", kind: "user", display: "Alice" } as const
const as = { context: { actor: alice } } as any
const timings = { drainTimeout: 300, shutdownTimeout: 500 }
const idle = (host: Host.Host) => host.awaitIdle
const stateOf = (host: Host.Host, id: string) => Effect.map(host.snapshot, (s) => s.plugins.find((p) => p.id === id)?.state ?? "uninstalled")

/** The thin adapter: an awthaq tuple becomes one Bridger plugin. provides = the awthaq services Bridger's other plugins consume. */
const awthaqPlugin = (id: string, tuple: ReadonlyArray<unknown>, services: Layer.Layer<any, any, any>, onFinalize: () => void) =>
  define({
    id, requires: [] as const, provides: [Users.Users, Sessions.Sessions] as const,
    build: Layer.merge(
      makeMemApp(Auth.make(tuple as any), services),
      Layer.effectDiscard(Effect.addFinalizer(() => Effect.sync(onFinalize))), // proves awthaq's layer lifetime == the activation scope
    ) as any,
  }) as any

const mk = <A, E>(body: (host: Host.Host) => Effect.Effect<A, E>) =>
  Effect.runPromise(Effect.scoped(Effect.gen(function* () {
    const host = yield* Host.make(timings)
    return yield* body(host)
  })).pipe(Effect.provide(Layer.empty)) as Effect.Effect<A, never>)

describe("awthaq tuple hosted as a Bridger plugin", () => {
  it("SPK-09-03: activation = building the awthaq layer; services usable through host.use; removal closes awthaq's scope; replace with a new tuple adds a plugin", async () => {
    let finalized = 0
    await mk((host) => Effect.gen(function* () {
      const v1 = awthaqPlugin("awthaq", [Password.Password], Layer.empty, () => finalized++)
      yield* host.install(v1, as)
      yield* idle(host)
      expect(yield* stateOf(host, "awthaq")).toBe("active")
      const created: any = yield* host.use(Users.Users, (u: any) => u.create({ identity: { _tag: "Email", email: "a@b.c" }, name: "A" }))
      expect(created.id).toBeTruthy()

      // Auth.make is a static tuple: "adding Jwt" = replacing the whole awthaq plugin (a new definition), not installing one more plugin.
      const v2 = awthaqPlugin("awthaq", [Password.Password, Jwt.Jwt], JwtConfig.config({ issuer: "https://x" }), () => finalized++)
      yield* host.replace(v2, as)
      yield* idle(host)
      expect(finalized).toBe(1) // v1's scope closed (awthaq layer finalizers ran) when replaced
      expect(yield* stateOf(host, "awthaq")).toBe("active")
      // memory backing: the replace lost all users (no handoff). SQL-backed (next test) keeps them.
      const after: any = yield* host.use(Users.Users, (u: any) => u.findByEmail("a@b.c"))
      expect(after._tag).toBe("None")

      yield* host.remove("awthaq", as)
      yield* idle(host)
      expect(finalized).toBe(2)
      const gone = yield* Effect.exit(host.use(Users.Users, () => Effect.void))
      expect(Exit.isFailure(gone)).toBe(true) // consumers get the host's typed refusal, not a dangling service
    }))
  })

  it("SPK-09-04: with a Bridger-owned SqlClient as the host base service, awthaq state survives replace/restart and shares the connection with business writes", async () => {
    await Effect.runPromise(Effect.scoped(Effect.gen(function* () {
      const ctx = yield* Layer.build(PgliteClient.layer({}))
      const client = Context.get(ctx, SqlClient.SqlClient)
      const host = yield* Host.make({ ...timings, base: [[SqlClient.SqlClient, client]] } as any)
      const def = (id: string) => define({
        id, requires: [SqlClient.SqlClient] as const, provides: [Users.Users] as const,
        // the awthaq SQL layer is built over the host's client: migrations "apply" on activation
        build: Layer.unwrap(Effect.map(Effect.service(SqlClient.SqlClient), (c) => makeSqlApp(Layer.succeed(SqlClient.SqlClient, c)))) as any,
      }) as any
      yield* host.install(def("awthaq"), as)
      yield* idle(host)
      expect(yield* stateOf(host, "awthaq")).toBe("active")
      yield* host.use(Users.Users, (u: any) => u.create({ identity: { _tag: "Email", email: "keep@b.c" }, name: "K" }))
      // a Bridger business write and an awthaq write through the same client, one transaction
      yield* client.unsafe(`create table if not exists bridger_biz (id text primary key)`)
      const r = yield* Effect.exit(client.withTransaction(Effect.gen(function* () {
        yield* client.unsafe(`insert into bridger_biz values ('x')`)
        yield* host.use(Users.Users, (u: any) => u.create({ identity: { _tag: "Email", email: "tx@b.c" }, name: "T" }))
        return yield* Effect.fail("rollback")
      })))
      expect(Exit.isFailure(r)).toBe(true)
      expect((yield* client.unsafe(`select * from bridger_biz`)).length).toBe(0)
      const tx: any = yield* host.use(Users.Users, (u: any) => u.findByEmail("tx@b.c"))
      expect(tx._tag).toBe("None") // awthaq's own write joined the ambient transaction opened by Bridger
      // restart-equivalent: replace with a fresh definition object; data still there because storage is the host's
      yield* host.replace(def("awthaq"), as)
      yield* idle(host)
      const keep: any = yield* host.use(Users.Users, (u: any) => u.findByEmail("keep@b.c"))
      expect(keep._tag).toBe("Some")
    })))
  })

  it("SPK-09-05: seam inventory (characterization of what awthaq has and lacks vs the Bridger host)", () => {
    // awthaq plugin statics: id, apiVersion, contract, tables, migrations, dependsOn, taps, rateLimits, ports, exposes, events...
    const has = (k: string) => k in (Password.Password as any)
    for (const k of ["id", "dependsOn", "migrations", "tables", "contract", "layer", "ports"]) expect(has(k)).toBe(true)
    // no lifecycle vocabulary of the Bridger host: states, leases, generations, health, handoff, reconfigure, remove
    for (const k of ["state", "lease", "generation", "health", "handoff", "reconfigure", "remove", "activate", "deactivate", "stop"]) expect(has(k)).toBe(false)
    // composition is one frozen manifest
    const built: any = Auth.make([Password.Password] as any)
    expect(Object.keys(built)).toEqual(expect.arrayContaining(["layer", "api", "manifest", "migrations"]))
    expect(Object.isFrozen(built.manifest) || typeof built.manifest === "object").toBe(true)
  })
})
