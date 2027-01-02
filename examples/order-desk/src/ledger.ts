// What outlives the process and is of no shop: what each shop runs, who asked for which change and what became of it, and the audit trail.
import { AuditRecord, AuditWriteFailed, ReconcilePlan } from "@bridger/core"
import { Context, Effect, Schema } from "effect"
import { DatabaseSync } from "node:sqlite"
import { Shop } from "./shops.ts"

/** An entry of the list of a shop, as data. catalog.ts has the code for it. */
export const Entry = Schema.Struct({
  id: Schema.String,
  version: Schema.String,
  config: Schema.optionalKey(Schema.Json),
  disabled: Schema.optionalKey(Schema.Boolean)
})
export const Entries = Schema.Array(Entry)
export type Entries = typeof Entries.Type

/** The core has a schema for an actor only as a part of a record. */
const { actor: Actor } = AuditRecord.fields

/** What has become of a change. Only one that is "approved" can be applied, and only once. */
export const Progress = Schema.Union([
  Schema.Struct({ state: Schema.Literal("waiting") }),
  Schema.Struct({ state: Schema.Literal("approved"), approvedBy: Actor }),
  Schema.Struct({ state: Schema.Literal("applied"), approvedBy: Actor, appliedBy: Actor }),
  /** The shop, or the host, is not what the plan was made for any more. It takes a new request. */
  Schema.Struct({ state: Schema.Literal("stale"), why: Schema.String }),
  /** It was tried and taken back. */
  Schema.Struct({ state: Schema.Literal("failed"), why: Schema.String })
])
export const Change = Schema.Struct({
  id: Schema.String, shop: Shop, requestedBy: Actor, reason: Schema.NonEmptyString, entries: Entries, plan: ReconcilePlan, progress: Progress
})
export type Change = typeof Change.Type

export class UnknownChange extends Schema.TaggedError<UnknownChange>()("UnknownChange", { id: Schema.String }) {}

const jsonOf = <S extends Schema.Codec<unknown, unknown>>(schema: S) => Schema.fromJsonString(Schema.toCodecJson(schema))
const StoredChange = jsonOf(Change), StoredEntries = jsonOf(Entries), StoredRecord = jsonOf(AuditRecord)
const decoded = <A>(schema: Schema.Decoder<A>) => (value: unknown) => Effect.orDie(Schema.decodeUnknownEffect(schema)(value))

/** Lives as long as the scope. That the database does not work is a defect, but for the audit trail, where the host has to know. */
export const makeLedger = (file: string) => Effect.gen(function* () {
  const db = yield* Effect.acquireRelease(Effect.sync(() => new DatabaseSync(file)), (db) => Effect.sync(() => { db.close() }))
  db.exec(`create table if not exists shops (shop text primary key, entries text not null);
    create table if not exists changes (id text primary key, change text not null);
    create table if not exists audit (seq integer primary key, recordId text not null, record text not null, unique (recordId, record))`)
  const writeChange = (change: Change) => Effect.map(Effect.orDie(Schema.encodeEffect(StoredChange)(change)), (json) => () => {
    db.prepare("insert into changes values (?, ?) on conflict (id) do update set change = excluded.change").run(change.id, json)
  })
  const writeEntries = (shop: Shop, entries: Entries) => Effect.map(Effect.orDie(Schema.encodeEffect(StoredEntries)(entries)), (json) => () => {
    db.prepare("insert into shops values (?, ?) on conflict (shop) do update set entries = excluded.entries").run(shop, json)
  })
  const all = (sql: string, column: string, ...values: ReadonlyArray<string>) => Effect.sync(() => db.prepare(sql).all(...values).map((row) => row[column]))
  return {
    /** What the shop is to run, if that was ever said. */
    entriesOf: (shop: Shop) => Effect.flatMap(all("select entries from shops where shop = ?", "entries", shop), ([json]) =>
      json === undefined ? Effect.undefined : decoded(StoredEntries)(json)),
    setEntries: (shop: Shop, entries: Entries) => Effect.map(writeEntries(shop, entries), (write) => { write() }),
    changeOf: (id: string) => Effect.flatMap(all("select change from changes where id = ?", "change", id), ([json]) =>
      json === undefined ? Effect.fail(new UnknownChange({ id })) : decoded(StoredChange)(json)),
    /** With the next number for its id. */
    add: (asked: Omit<Change, "id">) => Effect.gen(function* () {
      const [count] = yield* all("select count(*) as count from changes", "count"), change: Change = { ...asked, id: `change-${Number(count) + 1}` }
      const write = yield* writeChange(change)
      write()
      return change
    }),
    save: (change: Change) => Effect.map(writeChange(change), (write) => { write() }),
    /** The change, and with it what the shop runs from now on. */
    saveApplied: (change: Change) => Effect.zipWith(writeChange(change), writeEntries(change.shop, change.entries), (change, entries) => {
      db.exec("begin")
      try { change(); entries(); db.exec("commit") } catch (error) { db.exec("rollback"); throw error }
    }),
    /** For the `AuditSink`. The host sends a record again when it does not know whether it got here. */
    record: (record: AuditRecord) => Schema.encodeEffect(StoredRecord)(record).pipe(
      Effect.flatMap((json) => Effect.try(() => { db.prepare("insert or ignore into audit (recordId, record) values (?, ?)").run(record.recordId, json) })),
      Effect.mapError(({ message }) => new AuditWriteFailed({ message }))
    ),
    trail: Effect.flatMap(all("select record from audit order by seq", "record"), Effect.forEach(decoded(StoredRecord)))
  }
})
export class Ledger extends Context.Service<Ledger, Effect.Success<ReturnType<typeof makeLedger>>>()("desk/Ledger") {}
