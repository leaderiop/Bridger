// What outlives the process and is of no shop: what each shop runs, who asked for which change and what became of it, and the audit trail.
import { Actor, AuditRecord, AuditWriteFailed, ReconcilePlan } from "@bridger/core"
import { Context, Effect, Schema } from "effect"
import { Shop } from "./shops.ts"
import { openSqlite } from "./sqlite.ts"

/** An entry of the list of a shop, as data. catalog.ts has the code for it. */
export const Entry = Schema.Struct({
  id: Schema.String,
  version: Schema.String,
  config: Schema.optionalKey(Schema.Json),
  disabled: Schema.optionalKey(Schema.Boolean)
})
export const Entries = Schema.Array(Entry)
export type Entries = typeof Entries.Type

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
  id: Schema.String, shop: Shop, requestedBy: Actor, reason: Schema.NonEmptyString, entries: Entries, plan: ReconcilePlan,
  /** What the shop ran when it was asked for. */
  from: Entries, progress: Progress
})
export type Change = typeof Change.Type

export class UnknownChange extends Schema.TaggedError<UnknownChange>()("UnknownChange", { id: Schema.String }) {}

const jsonOf = <S extends Schema.Codec<unknown, unknown>>(schema: S) => Schema.fromJsonString(Schema.toCodecJson(schema))
const StoredChange = jsonOf(Change), StoredEntries = jsonOf(Entries), StoredRecord = jsonOf(AuditRecord)
const decoded = <A>(schema: Schema.Decoder<A>) => (value: unknown) => Effect.orDie(Schema.decodeUnknownEffect(schema)(value))

/** Lives as long as the scope. That the database does not work is a defect, but for the audit trail, where the host has to know. */
export const makeLedger = (file: string) => Effect.gen(function* () {
  const sql = yield* openSqlite(file)
  yield* sql`create table if not exists shops (shop text primary key, entries text not null)`
  yield* sql`create table if not exists changes (id text primary key, change text not null)`
  yield* sql`create table if not exists audit (seq integer primary key, recordId text not null, record text not null, unique (recordId, record))`
  const writeChange = (change: Change) => Effect.flatMap(Schema.encodeEffect(StoredChange)(change), (json) =>
    sql`insert into changes values (${change.id}, ${json}) on conflict (id) do update set change = excluded.change`)
  const writeEntries = (shop: Shop, entries: Entries) => Effect.flatMap(Schema.encodeEffect(StoredEntries)(entries), (json) =>
    sql`insert into shops values (${shop}, ${json}) on conflict (shop) do update set entries = excluded.entries`)
  /** All of it or nothing, and no other write in between. */
  const written = <A, E>(work: Effect.Effect<A, E>) => Effect.orDie(sql.withTransaction(work))
  return {
    /** What the shop is to run, if that was ever said. */
    entriesOf: (shop: Shop) => Effect.flatMap(Effect.orDie(sql<{ readonly entries: string }>`select entries from shops where shop = ${shop}`), ([row]) =>
      row === undefined ? Effect.undefined : decoded(StoredEntries)(row.entries)),
    setEntries: (shop: Shop, entries: Entries) => Effect.asVoid(written(writeEntries(shop, entries))),
    changeOf: (id: string) => Effect.flatMap(Effect.orDie(sql<{ readonly change: string }>`select change from changes where id = ${id}`), ([row]) =>
      row === undefined ? Effect.fail(new UnknownChange({ id })) : decoded(StoredChange)(row.change)),
    /** With the next number for its id. */
    add: (asked: Omit<Change, "id">) => written(Effect.gen(function* () {
      const [row] = yield* sql<{ readonly count: number }>`select count(*) as count from changes`
      const change: Change = { ...asked, id: `change-${(row?.count ?? 0) + 1}` }
      yield* writeChange(change)
      return change
    })),
    save: (change: Change) => Effect.asVoid(written(writeChange(change))),
    /** The change, and with it what the shop runs from now on. */
    saveApplied: (change: Change) => Effect.asVoid(written(Effect.andThen(writeChange(change), writeEntries(change.shop, change.entries)))),
    /** For the `AuditSink`. The host sends a record again when it does not know whether it got here. */
    record: (record: AuditRecord) => Schema.encodeEffect(StoredRecord)(record).pipe(
      Effect.flatMap((json) => sql`insert or ignore into audit (recordId, record) values (${record.recordId}, ${json})`),
      Effect.asVoid,
      Effect.mapError(({ message }) => new AuditWriteFailed({ message }))
    ),
    trail: Effect.flatMap(Effect.orDie(sql<{ readonly record: string }>`select record from audit order by seq`), Effect.forEach(({ record }) => decoded(StoredRecord)(record)))
  }
}).pipe(Effect.catchTag("SqlError", Effect.die))
export class Ledger extends Context.Service<Ledger, Effect.Success<ReturnType<typeof makeLedger>>>()("desk/Ledger") {}
