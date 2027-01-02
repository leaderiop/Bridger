// The application: one host, the carriers that all share, a realm for each shop, and the web server in front.
import { AuditSink, Bridger, Broker, OperationGate } from "@bridger/core"
import { Effect, Option, Path, Schema } from "effect"
import { desiredOf } from "./catalog.ts"
import { changes, Changes, DESK, gateOf } from "./changes.ts"
import { CarrierDown, Carriers, CarrierV1, OrderRules, Parcel, Web } from "./contracts.ts"
import { Ledger, makeLedger } from "./ledger.ts"
import { courier, post } from "./plugins/carriers.ts"
import { web } from "./plugins/web.ts"
import { CARRIER_AT_HOME, FIRST, LIST, Shop, SHOP } from "./shops.ts"

export interface DeskOptions {
  /** Where each shop has its database, and the application its own. */
  readonly directory: string
  /** 0 for any that is free. */
  readonly port: number
}
/** What the application does by itself: it brings back what was approved before. */
const STARTING = { context: { actor: DESK, reason: "the desk starts" } }
const STOPPING = { context: { actor: DESK, reason: "the desk stops" } }
const isParcel = Schema.is(Parcel), isShop = Schema.is(Shop)

/** Runs once all of it does, until the scope closes. */
export const desk = Effect.fnUntraced(function* ({ directory, port }: DeskOptions) {
  const { join } = yield* Path.Path
  const { registry, service } = yield* Broker.make(Carriers, {
    unavailable: () => Effect.fail(new CarrierDown()),
    // The one that the shop wants, and any other while that is not there.
    select: ({ entries }, { args: [parcel], realm }) => {
      const wanted = isParcel(parcel) && parcel.destination === "abroad" ? "courier" : isShop(realm) ? CARRIER_AT_HOME[realm] : undefined
      return Effect.succeed(Option.map(Option.fromUndefinedOr(entries.find(({ id }) => id === wanted) ?? entries[0]), ({ id }) => id))
    }
  })
  const ledger = yield* makeLedger(join(directory, "ledger.sqlite"))
  const host = yield* Bridger.make({
    requires: [OperationGate, AuditSink],
    attribution: { require: true },
    base: Bridger.baseOf([CarrierV1, service], [Carriers, registry], [OrderRules, yield* OrderRules.make()], [Ledger, ledger]),
    // So a service that is forgotten in `SHOP` is refused, and does not become that of both shops.
    shared: [Web, Changes],
    // The list of a shop is also rehearsed, and must not get the orders of the shop then.
    config: ({ id, realm }) => Effect.succeed(id === "desk/database" ? { file: isShop(realm) ? join(directory, `${realm}.sqlite`) : ":memory:" } : undefined),
    timeouts: { shutdown: "20 seconds" }
  }).pipe(
    Effect.provideService(OperationGate, OperationGate.fromGate(gateOf(ledger), { deferReason: ({ draftId }) => `waits for the approval of ${draftId}` })),
    Effect.provideService(AuditSink, { record: ledger.record }))

  // Before the host closes, which stops all at the same time: it does not know that the web server uses the shops. So whoever has asked already still gets an answer.
  yield* Effect.addFinalizer(() => Effect.catch(host.reconcile("front", [], STOPPING), (error) => Effect.logWarning("the web server stops with the shops", error)))

  yield* host.reconcile("carriers", [{ plugin: post }, { plugin: courier }], STARTING)
  yield* Effect.forEach(Shop.literals, (shop) => Effect.gen(function* () {
    const realm = yield* host.realms.open(shop, SHOP, STARTING), known = yield* ledger.entriesOf(shop)
    if (known === undefined) yield* ledger.setEntries(shop, FIRST[shop])
    // One shop that does not get up keeps neither the other nor the operators out.
    yield* realm.reconcile(LIST, yield* desiredOf(known ?? FIRST[shop]), STARTING).pipe(
      Effect.catchTag("ListNotApplied", (error) => Effect.logError(`${shop} is not as it should be`, error)))
  }), { concurrency: "unbounded", discard: true })
  // Last, so that nobody is let in before the shops are open.
  yield* host.reconcile("front", [{ plugin: changes }, { plugin: web, config: { port } }], STARTING)
  return { host, ledger, url: yield* host.use(Web, ({ url }) => Effect.succeed(url)) }
})
