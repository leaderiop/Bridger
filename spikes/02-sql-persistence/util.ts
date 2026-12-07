// @ts-nocheck -- spike helper
import { Effect, Layer } from "effect"
import { SqlClient } from "effect/sql"
import * as SqliteClient from "@effect/sql-sqlite-node/SqliteClient"
import * as PgliteClient from "@effect/sql-pglite/PgliteClient"

export type Dialect = "sqlite" | "pglite"
export const dialects: ReadonlyArray<Dialect> = ["sqlite", "pglite"]

export const layerFor = (d: Dialect, filename = ":memory:") =>
  d === "sqlite" ? SqliteClient.layer({ filename }) : PgliteClient.layer({})

/** Run an effect against a fresh in-memory database of the given dialect. */
export const run = <A, E>(d: Dialect, eff: Effect.Effect<A, E, SqlClient.SqlClient>) =>
  Effect.runPromise(Effect.scoped(Effect.provide(eff, layerFor(d)) as Effect.Effect<A, E, never>) as Effect.Effect<A, E, never>)

export const runLayer = <A, E, R>(layer: Layer.Layer<R, any, any>, eff: Effect.Effect<A, E, R>) =>
  Effect.runPromise(Effect.provide(eff, layer) as Effect.Effect<A, E, never>)
